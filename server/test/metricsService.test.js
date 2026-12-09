import { describe, it, expect, vi, beforeEach } from 'vitest';

const getMock = vi.hoisted(() => vi.fn());

vi.mock('axios', () => ({
    default: { get: getMock }
}));

import { MetricsService } from '../src/Services/MetricsService.js';
import { noopLogger } from '../src/Utils/logger.js';

/** Realistic Prometheus text (excerpt from a MediaMTX instance). */
const SAMPLE_TEXT = [
    '# HELP paths MediaMTX path state',
    '# TYPE paths gauge',
    'paths{name="cam1",state="ready"} 1',
    'paths{name="cam2",state="notReady"} 1',
    'paths_readers{name="cam1"} 2',
    'paths_readers{name="cam2"} 0',
    'paths_inbound_bytes{name="cam1"} 1000',
    'paths_outbound_bytes{name="cam1"} 500',
    'paths_inbound_frames_in_error{name="cam1"} 3',
    'hls_muxers 1',
    'hls_sessions{id="abc"} 1',
    'hls_sessions_outbound_bytes{id="abc"} 123',
    'rtsp_conns 0',
    'rtmp_conns 1',
    'srt_conns 0',
    'webrtc_sessions 0',
    'moq_sessions 0',
    'forward_dests{id="d1",path="cam1",type="rtmp",state="ready"} 1',
    'forward_dests_outbound_bytes{id="d1"} 77',
    'up 1'
].join('\n');

const makeConfig = (overrides = {}) => ({
    mediamtxMetricsUrl: 'http://localhost:9998',
    mediamtxAuthToken: '',
    mediamtxBridgeTimeout: 10000,
    ...overrides
});

beforeEach(() => {
    getMock.mockReset();
});

describe('MetricsService.parsePrometheus()', () => {
    it('parst Serien mit Labels und Werten', () => {
        const series = MetricsService.parsePrometheus(SAMPLE_TEXT);
        expect(series.get('paths')).toEqual([
            { labels: { name: 'cam1', state: 'ready' }, value: 1 },
            { labels: { name: 'cam2', state: 'notReady' }, value: 1 }
        ]);
        expect(series.get('up')).toEqual([{ labels: {}, value: 1 }]);
    });

    it('ignoriert Kommentarzeilen und leere Zeilen', () => {
        const series = MetricsService.parsePrometheus('# HELP x\n# TYPE x gauge\n\n   \nsome_metric 5\n');
        expect(series.size).toBe(1);
        expect(series.get('some_metric')).toEqual([{ labels: {}, value: 5 }]);
    });

    it('entescapt Label-Escapes (\\" \\\\ \\n)', () => {
        const series = MetricsService.parsePrometheus('weird{name="a\\"b\\\\c\\nd"} 5\n');
        expect(series.get('weird')[0].labels.name).toBe('a"b\\c\nd');
    });

    it('ignoriert Zeilen ohne gültiges Format und nicht-numerische Werte', () => {
        const series = MetricsService.parsePrometheus('garbage line\nmetric NaN\nok_metric 7\n');
        expect(series.has('garbage')).toBe(false);
        expect(series.has('metric')).toBe(false);
        expect(series.get('ok_metric')).toEqual([{ labels: {}, value: 7 }]);
    });
});

describe('MetricsService.buildSnapshot()', () => {
    it('baut die Snapshot-Form (ts, totals, paths, protocols, forwardDests)', () => {
        const series = MetricsService.parsePrometheus(SAMPLE_TEXT);
        const snapshot = MetricsService.buildSnapshot(series, null, Date.parse('2024-01-01T12:00:00Z'));

        expect(snapshot.ts).toBe('2024-01-01T12:00:00.000Z');
        expect(snapshot.totals).toEqual({
            pathsOnline: 1,
            pathsAvailable: 1,
            readers: 2,
            bytesReceived: 1000,
            bytesSent: 500,
            throughputInBps: 0,
            throughputOutBps: 0,
            framesInError: 3
        });
        expect(snapshot.paths).toEqual([
            { name: 'cam1', state: 'ready', readers: 2, bytesReceived: 1000, bytesSent: 500, framesInError: 3 },
            { name: 'cam2', state: 'notReady', readers: 0, bytesReceived: 0, bytesSent: 0, framesInError: 0 }
        ]);
        expect(snapshot.protocols.hls).toEqual({ muxers: 1, sessions: 1, bytesSent: 123 });
        expect(snapshot.protocols.rtsp).toEqual({ conns: 0, sessions: 0, bytesReceived: 0, bytesSent: 0 });
        expect(snapshot.protocols.rtmp.conns).toBe(1);
        expect(snapshot.protocols.srt.conns).toBe(0);
        expect(snapshot.protocols.webrtc.sessions).toBe(0);
        expect(snapshot.protocols.moq.sessions).toBe(0);
        expect(snapshot.forwardDests).toEqual([
            { id: 'd1', path: 'cam1', type: 'rtmp', state: 'ready', bytesSent: 77 }
        ]);
    });

    it('zählt ready UND online als online, notReady nicht', () => {
        const series = MetricsService.parsePrometheus(
            'paths{name="a",state="ready"} 1\npaths{name="b",state="online"} 1\npaths{name="c",state="notReady"} 1\n'
        );
        const snapshot = MetricsService.buildSnapshot(series, null, Date.now());
        expect(snapshot.totals.pathsOnline).toBe(2);
        expect(snapshot.totals.pathsAvailable).toBe(2);
    });

    it('berechnet den Throughput aus der Delta zum letzten Snapshot', () => {
        const now = Date.parse('2024-01-01T12:00:02Z');
        const prev = {
            ts: '2024-01-01T12:00:00.000Z',
            totals: { bytesReceived: 400, bytesSent: 100 }
        };
        const series = MetricsService.parsePrometheus(
            'paths_inbound_bytes 1400\npaths_outbound_bytes 700\n'
        );
        const snapshot = MetricsService.buildSnapshot(series, prev, now);
        expect(snapshot.totals.throughputInBps).toBe(500); // (1400-400)/2s
        expect(snapshot.totals.throughputOutBps).toBe(300); // (700-100)/2s
    });

    it('throughput ist 0 ohne prev sowie bei Counter-Reset (nicht negativ)', () => {
        const series = MetricsService.parsePrometheus('paths_inbound_bytes 100\npaths_outbound_bytes 50\n');
        expect(MetricsService.buildSnapshot(series, null, Date.now()).totals.throughputInBps).toBe(0);

        const prev = { ts: new Date(Date.now() - 1000).toISOString(), totals: { bytesReceived: 5000, bytesSent: 5000 } };
        const snapshot = MetricsService.buildSnapshot(series, prev, Date.now());
        expect(snapshot.totals.throughputInBps).toBe(0);
        expect(snapshot.totals.throughputOutBps).toBe(0);
    });

    it('nutzt Fallback-Metriknamen (paths_bytes_received/_sent), wenn Primärnamen fehlen', () => {
        const series = MetricsService.parsePrometheus('paths_bytes_received 800\npaths_bytes_sent 200\n');
        const snapshot = MetricsService.buildSnapshot(series, null, Date.now());
        expect(snapshot.totals.bytesReceived).toBe(800);
        expect(snapshot.totals.bytesSent).toBe(200);
    });

    it('summiert Primär- und Fallback-Namen nicht doppelt', () => {
        const series = MetricsService.parsePrometheus('paths_inbound_bytes 100\npaths_bytes_received 999\n');
        const snapshot = MetricsService.buildSnapshot(series, null, Date.now());
        expect(snapshot.totals.bytesReceived).toBe(100);
    });

    it('nutzt Protocol-Fallbacks (hls_muxers_bytes_sent, rtmp_conns_bytes_received)', () => {
        const series = MetricsService.parsePrometheus('hls_muxers_bytes_sent 55\nrtmp_conns_bytes_received 300\n');
        const snapshot = MetricsService.buildSnapshot(series, null, Date.now());
        expect(snapshot.protocols.hls.bytesSent).toBe(55);
        expect(snapshot.protocols.rtmp.bytesReceived).toBe(300);
    });
});

describe('MetricsService.fetchSnapshot()', () => {
    it('holt /metrics von der Metrics-URL (BaseURL ohne trailing slash), parst und cached last', async () => {
        getMock.mockResolvedValue({ status: 200, data: SAMPLE_TEXT });
        const service = new MetricsService({ config: makeConfig({ mediamtxMetricsUrl: 'http://localhost:9998///', mediamtxAuthToken: 'tok', mediamtxBridgeTimeout: 3000 }) });

        const snapshot = await service.fetchSnapshot();

        expect(getMock).toHaveBeenCalledWith(
            'http://localhost:9998/metrics',
            expect.objectContaining({
                timeout: 3000,
                headers: { Authorization: 'Bearer tok' },
                validateStatus: expect.any(Function)
            })
        );
        expect(getMock.mock.calls[0][1].validateStatus(500)).toBe(true);
        expect(snapshot.totals.pathsOnline).toBe(1);
        expect(snapshot.totals.bytesReceived).toBe(1000);
        expect(service.last).toBe(snapshot);
    });

    it('sendet keinen Authorization-Header ohne Token', async () => {
        getMock.mockResolvedValue({ status: 200, data: 'up 1\n' });
        const service = new MetricsService({ config: makeConfig() });
        await service.fetchSnapshot();
        expect(getMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
    });

    it('berechnet den Throughput über zwei aufeinanderfolgende fetches', async () => {
        getMock
            .mockResolvedValueOnce({ status: 200, data: 'paths_inbound_bytes 1000\npaths_outbound_bytes 100\n' })
            .mockResolvedValueOnce({ status: 200, data: 'paths_inbound_bytes 1500\npaths_outbound_bytes 300\n' });
        const service = new MetricsService({ config: makeConfig() });

        await service.fetchSnapshot();
        // Small time gap so the throughput delta is measurably > 0.
        await new Promise((r) => setTimeout(r, 10));
        const second = await service.fetchSnapshot();

        expect(second.totals.bytesReceived).toBe(1500);
        expect(second.totals.throughputInBps).toBeGreaterThan(0);
        expect(second.totals.throughputOutBps).toBeGreaterThan(0);
    });

    it('ECONNREFUSED → upstream_unreachable (502)', async () => {
        getMock.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9998'), { code: 'ECONNREFUSED' }));
        const service = new MetricsService({ config: makeConfig() });
        await expect(service.fetchSnapshot()).rejects.toMatchObject({ code: 'upstream_unreachable', status: 502 });
    });

    it('ECONNABORTED → upstream_timeout (504)', async () => {
        getMock.mockRejectedValue(Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' }));
        const service = new MetricsService({ config: makeConfig() });
        await expect(service.fetchSnapshot()).rejects.toMatchObject({ code: 'upstream_timeout', status: 504 });
    });

    it('anderer Fehler → internal_error (500)', async () => {
        getMock.mockRejectedValue(new Error('boom'));
        const service = new MetricsService({ config: makeConfig() });
        await expect(service.fetchSnapshot()).rejects.toMatchObject({ code: 'internal_error', status: 500 });
    });

    it('non-2xx-Status → upstream_unreachable (502)', async () => {
        getMock.mockResolvedValue({ status: 500, data: 'oops' });
        const service = new MetricsService({ config: makeConfig() });
        await expect(service.fetchSnapshot()).rejects.toMatchObject({ code: 'upstream_unreachable', status: 502 });
    });

    it('logged Fehler, verschluckt sie aber nicht (last bleibt unverändert)', async () => {
        const errors = [];
        const logger = { ...noopLogger(), error: (...args) => errors.push(args) };
        getMock.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
        const service = new MetricsService({ config: makeConfig(), logger });
        await expect(service.fetchSnapshot()).rejects.toBeDefined();
        expect(service.last).toBeNull();
        expect(errors.length).toBe(1);
    });
});