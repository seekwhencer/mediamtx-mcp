import axios from 'axios';
import { noopLogger } from '../Utils/logger.js';

/** Axios internal error codes that must never count as „upstream problems". */
const AXIOS_INTERNAL_CODES = new Set([
    'ERR_BAD_OPTION',
    'ERR_BAD_OPTION_VALUE',
    'ERR_CANCELED',
    'ERR_BAD_REQUEST',
    'ERR_BAD_RESPONSE'
]);

/** MediaMTX path states that count as „online" (current + docs variant). */
const ONLINE_STATES = new Set(['ready', 'online']);

/**
 * Fetches metrics from the MediaMTX metrics endpoint (Prometheus text, default
 * port 9998), parses and normalizes them into a snapshot.
 *
 * On-demand (no own poller): the caller invokes fetchSnapshot() as
 * needed. The service only keeps `last` in memory to compute the throughput
 * (bytes/s) from the delta between two snapshots —
 * MediaMTX does not provide bitrates directly.
 */
class MetricsService {
    /**
     * @param {object} [params] - Service dependencies
     * @param {Config} [params.config] - config (mediamtxMetricsUrl/AuthToken/BridgeTimeout)
     * @param {Logger} [params.logger] - logger instance
     */
    constructor({ config, logger } = {}) {
        this.config = config || null;
        this.label = '[MetricsService]';
        this.logger = logger || noopLogger();
        this.last = null; // last snapshot (for throughput delta)
    }

    /**
     * Parses Prometheus text (exposure format) into a series map.
     * Pure function — unit-testable without I/O.
     *
     * - `#` comment lines and empty lines are ignored.
     * - Labels with special characters and escapes (`\"`, `\\`, `\n`) are
     *   correctly unescaped.
     * - Series without labels (`up 1`) are allowed.
     *
     * @param {string} text
     * @returns {Map<string, Array<{ labels: Record<string, string>, value: number }>>}
     */
    static parsePrometheus(text) {
        const series = new Map();
        for (const raw of String(text).split('\n')) {
            const line = raw.trim();
            if (!line || line.startsWith('#')) continue;
            const m = line.match(/^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{([^}]*)\})?\s+(.+)$/);
            if (!m) continue;
            const labels = {};
            if (m[3]) {
                const labelRe = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g;
                let lm;
                while ((lm = labelRe.exec(m[3])) !== null) {
                    labels[lm[1]] = lm[2]
                        .replace(/\\(\\|")/g, '$1')
                        .replace(/\\n/g, '\n');
                }
            }
            const value = parseFloat(m[4]);
            if (Number.isNaN(value)) continue;
            if (!series.has(m[1])) series.set(m[1], []);
            series.get(m[1]).push({ labels, value });
        }
        return series;
    }

    /**
     * Builds the normalized snapshot from the series map.
     * Pure function — unit-testable without I/O.
     *
     * Snapshot shape:
     *   { ts, totals: { pathsOnline, pathsAvailable, readers, bytesReceived,
     *     bytesSent, throughputInBps, throughputOutBps, framesInError },
     *     paths: [], protocols: { hls, rtsp, rtmp, srt, webrtc, moq }, forwardDests: [] }
     *
     * Throughput (bytes/s) is computed from the delta of the byte counters
     * between `prev` and `now`; without `prev` or Δt <= 0 → 0.
     *
     * @param {Map<string, Array<{ labels: Record<string, string>, value: number }>>} series
     * @param {object|null} prev - previous snapshot (or null)
     * @param {number} now - timestamp in ms (Date.now())
     * @returns {object} Snapshot
     */
    static buildSnapshot(series, prev, now) {
        const sum = (name, pred) =>
            (series.get(name) || [])
                .filter((s) => !pred || pred(s.labels))
                .reduce((acc, s) => acc + s.value, 0);

        // Summing the values covers both MediaMTX formats:
        //   - per-entity entries (each value 1, e.g. `hls_sessions{id=…} 1`)
        //   - global gauges (value = count, e.g. `hls_sessions 0`)
        const count = (name) => sum(name);

        // Byte metrics: prefer the primary names, fall back to the
        // `*_bytes_received`/`*_bytes_sent` names (older MediaMTX versions,
        // e.g. SRT). Never sum both — that would be double counting.
        const bytes = (primary, fallback, pred) =>
            series.has(primary) ? sum(primary, pred) : sum(fallback, pred);

        // ---------- Paths ----------

        const paths = [];
        for (const { labels, value } of series.get('paths') || []) {
            if (value !== 1) continue; // value 1 = current state
            const name = labels.name;
            paths.push({
                name,
                state: labels.state,
                readers: sum('paths_readers', (l) => l.name === name),
                bytesReceived: bytes('paths_inbound_bytes', 'paths_bytes_received', (l) => l.name === name),
                bytesSent: bytes('paths_outbound_bytes', 'paths_bytes_sent', (l) => l.name === name),
                framesInError: sum('paths_inbound_frames_in_error', (l) => l.name === name)
            });
        }

        // ---------- Totals ----------

        const bytesReceived = bytes('paths_inbound_bytes', 'paths_bytes_received');
        const bytesSent = bytes('paths_outbound_bytes', 'paths_bytes_sent');
        const pathsOnline = (series.get('paths') || []).filter(
            (s) => s.value === 1 && ONLINE_STATES.has(s.labels.state)
        ).length;

        // A ready/online path is available, a notReady path is not.
        const pathsAvailable = pathsOnline;

        const dt = prev && prev.ts ? (now - Date.parse(prev.ts)) / 1000 : 0;
        const prevReceived = prev?.totals?.bytesReceived ?? 0;
        const prevSent = prev?.totals?.bytesSent ?? 0;
        const throughputInBps = dt > 0 ? Math.max(0, (bytesReceived - prevReceived) / dt) : 0;
        const throughputOutBps = dt > 0 ? Math.max(0, (bytesSent - prevSent) / dt) : 0;

        const totals = {
            pathsOnline,
            pathsAvailable,
            readers: sum('paths_readers'),
            bytesReceived,
            bytesSent,
            throughputInBps,
            throughputOutBps,
            framesInError: sum('paths_inbound_frames_in_error')
        };

        // ---------- Protocols ----------

        const protocols = {
            hls: {
                muxers: count('hls_muxers'),
                sessions: count('hls_sessions'),
                bytesSent: bytes('hls_sessions_outbound_bytes', 'hls_muxers_bytes_sent')
            },
            rtsp: {
                conns: count('rtsp_conns'),
                sessions: count('rtsp_sessions'),
                bytesReceived: bytes('rtsp_conns_inbound_bytes', 'rtsp_conns_bytes_received'),
                bytesSent: bytes('rtsp_conns_outbound_bytes', 'rtsp_conns_bytes_sent')
            },
            rtmp: {
                conns: count('rtmp_conns'),
                bytesReceived: bytes('rtmp_conns_inbound_bytes', 'rtmp_conns_bytes_received'),
                bytesSent: bytes('rtmp_conns_outbound_bytes', 'rtmp_conns_bytes_sent')
            },
            srt: {
                conns: count('srt_conns'),
                bytesReceived: bytes('srt_conns_inbound_bytes', 'srt_conns_bytes_received'),
                bytesSent: bytes('srt_conns_outbound_bytes', 'srt_conns_bytes_sent')
            },
            webrtc: {
                sessions: count('webrtc_sessions'),
                bytesReceived: bytes('webrtc_sessions_inbound_bytes', 'webrtc_sessions_bytes_received'),
                bytesSent: bytes('webrtc_sessions_outbound_bytes', 'webrtc_sessions_bytes_sent')
            },
            moq: {
                sessions: count('moq_sessions'),
                bytesReceived: bytes('moq_sessions_inbound_bytes', 'moq_sessions_bytes_received'),
                bytesSent: bytes('moq_sessions_outbound_bytes', 'moq_sessions_bytes_sent')
            }
        };

        // ---------- Forward destinations (join via id) ----------

        const destBytes = new Map(
            (series.get('forward_dests_outbound_bytes') || [])
                .filter((s) => s.labels.id)
                .map((s) => [s.labels.id, s.value])
        );
        const forwardDests = (series.get('forward_dests') || [])
            .filter((s) => s.labels.id)
            .map((s) => ({
                id: s.labels.id,
                path: s.labels.path,
                type: s.labels.type,
                state: s.labels.state,
                bytesSent: destBytes.get(s.labels.id) || 0
            }));

        return {
            ts: new Date(now).toISOString(),
            totals,
            paths,
            protocols,
            forwardDests
        };
    }

    /**
     * Fetches metrics from upstream, parses, normalizes, computes throughput.
     *
     * @returns {Promise<object>} Snapshot
     * @throws {Error&{code:string, status:number}} `upstream_unreachable` (502,
     *         network/HTTP errors) or `upstream_timeout` (504)
     */
    async fetchSnapshot() {
        const baseURL = (this.config?.mediamtxMetricsUrl || 'http://localhost:9998').replace(/\/+$/, '');
        const authToken = this.config?.mediamtxAuthToken || '';
        const timeout = this.config?.mediamtxBridgeTimeout || 10000;
        const url = `${baseURL}/metrics`;
        const started = Date.now();

        let res;
        try {
            res = await axios.get(url, {
                timeout,
                // Do not throw on 4xx/5xx — we classify ourselves.
                validateStatus: () => true,
                headers: {
                    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
                }
            });
        } catch (err) {
            // Only network/timeout errors end up here (validateStatus: () => true).
            const code = err?.code ?? '';
            const message = err?.message ?? String(err ?? 'unknown error');
            const isTimeout = code === 'ECONNABORTED' || code === 'ETIMEDOUT' || /timeout/i.test(message);
            const isAxiosInternal = AXIOS_INTERNAL_CODES.has(code);
            const e = isTimeout
                ? this.#error('upstream_timeout', 504, `MediaMTX metrics request timed out: ${message}`)
                : !isAxiosInternal && /^E[A-Z]{2,}/.test(code)
                    ? this.#error('upstream_unreachable', 502, `MediaMTX metrics unreachable: ${message}`)
                    : this.#error('internal_error', 500, message);
            this.logger.error(this.label, `GET ${url} -> ${e.code}: ${e.message}`);
            throw e;
        }

        if (res.status < 200 || res.status >= 300) {
            const e = this.#error('upstream_unreachable', 502, `MediaMTX metrics unreachable: HTTP ${res.status}`);
            this.logger.error(this.label, `GET ${url} -> HTTP ${res.status}`);
            throw e;
        }

        const series = MetricsService.parsePrometheus(typeof res.data === 'string' ? res.data : '');
        const now = Date.now();
        const snapshot = MetricsService.buildSnapshot(series, this.last, now);
        this.last = snapshot;
        this.logger.debug(this.label, `GET ${url} -> 200 (${Date.now() - started}ms)`);
        return snapshot;
    }

    /**
     * Creates the structured error (code + status + message).
     * @param {string} code
     * @param {number} status
     * @param {string} message
     * @returns {Error & { code: string, status: number }}
     */
    #error(code, status, message) {
        const err = new Error(message);
        err.code = code;
        err.status = status;
        return err;
    }
}

export { MetricsService, ONLINE_STATES };