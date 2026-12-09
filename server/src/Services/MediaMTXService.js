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

/**
 * API client for the MediaMTX server (core from `mediamtx-ui/server/src/MediaMTXBridge.js`,
 * without the proxy router part): builds an axios client from the config,
 * maps errors to structured codes and rewrites the deprecated
 * rtmps/rtsps endpoint names to rtmp/rtsp.
 *
 * The client is recreated via `rebuildClient()` on config changes
 * (runtimeKeys: mediamtxBaseUrl, mediamtxAuthToken, mediamtxBridgeTimeout).
 */
class MediaMTXService {
    /**
     * @param {object} [params] - Service dependencies
     * @param {Config} [params.config] - config (mediamtxBaseUrl/AuthToken/BridgeTimeout/ApiVersion/ConfigPath)
     * @param {Logger} [params.logger] - logger instance
     */
    constructor({ config, logger } = {}) {
        this.config = config || null;
        this.label = '[MediaMTXService]';
        this.logger = logger || noopLogger();
        /** Hook: fired after a successful config mutation (fire-and-forget). */
        this.onConfigMutated = null;
        this.client = this.createClient();
    }

    /**
     * Builds a fresh axios client from the current config.
     * baseURL/token/timeout take effect immediately, without restart.
     * @returns {import('axios').AxiosInstance}
     */
    createClient() {
        const baseURL = (this.config?.mediamtxBaseUrl || 'http://localhost:9997').replace(/\/+$/, '');
        const authToken = this.config?.mediamtxAuthToken || '';
        const timeout = this.config?.mediamtxBridgeTimeout || 10000;

        return axios.create({
            baseURL,
            timeout,
            // Do not throw on 4xx/5xx — the caller classifies the status itself.
            validateStatus: () => true,
            headers: {
                'Content-Type': 'application/json',
                // Bearer token comes exclusively from the config; the
                // caller's Authorization header is never passed through.
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
            }
        });
    }

    /**
     * Rebuilds the client (after a config change to runtimeKeys).
     */
    rebuildClient() {
        this.client = this.createClient();
    }

    /**
     * API version prefix from the config, e.g. `/v3`.
     * @returns {string}
     */
    get apiPrefix() {
        const v = (this.config?.mediamtxApiVersion || 'v3').replace(/^\/+|\/+$/g, '');
        return `/${v}`;
    }

    /**
     * Builds the request URL: adds the missing version prefix and rewrites
     * the deprecated secure variants (compat rewrite, because the
     * old names only return 404 upstream anymore):
     *   /v3/rtmps/… → /v3/rtmp/…
     *   /v3/rtsps/… → /v3/rtsp/…
     * @param {string} path - path relative to the API root (`/info`, `/config/paths/list`)
     *   or already versioned (`/v3/info`)
     * @returns {string}
     */
    buildUrl(path) {
        let p = String(path || '');
        if (!p.startsWith('/')) p = `/${p}`;
        const prefix = this.apiPrefix;
        if (p !== prefix && !p.startsWith(`${prefix}/`)) p = `${prefix}${p}`;
        return p
            .replace(/\/rtmps\//g, '/rtmp/')
            .replace(/\/rtsps\//g, '/rtsp/');
    }

    /**
     * Filters forwarded request headers: hop-by-hop, client-specific
     * and authentication-relevant headers are dropped (especially
     * `authorization` — the bearer token only comes from the config).
     * @param {Record<string, unknown>} [headers]
     * @returns {Record<string, string>}
     */
    filterHeaders(headers = {}) {
        const deny = new Set([
            'host', 'connection', 'content-length', 'accept-encoding',
            'authorization', 'cookie'
        ]);
        const out = {};
        for (const [key, value] of Object.entries(headers)) {
            if (!deny.has(String(key).toLowerCase()) && value !== undefined) out[key] = value;
        }
        return out;
    }

    /**
     * Core method: executes a request against the MediaMTX API.
     * HTTP statuses (including 4xx/5xx) are passed through; only
     * network/timeout errors throw (with structured `code` + `status`).
     * @param {string} method - HTTP method (GET/POST/PATCH/PUT/DELETE)
     * @param {string} path - path (relative to the API root or already versioned)
     * @param {object} [opts]
     * @param {Record<string, unknown>} [opts.query] - query parameters
     * @param {unknown} [opts.body] - JSON body
     * @param {Record<string, unknown>} [opts.headers] - additional headers
     *   (filtering see filterHeaders())
     * @returns {Promise<{ status: number, data: unknown }>}
     * @throws {Error & { code: string, status: number }} `upstream_unreachable` (502),
     *   `upstream_timeout` (504) or `internal_error` (500)
     */
    async request(method, path, { query, body, headers } = {}) {
        const url = this.buildUrl(path);
        const opts = {
            method: String(method).toUpperCase(),
            url,
            ...(query ? { params: query } : {}),
            ...(body !== undefined ? { data: body } : {})
        };
        const filteredHeaders = this.filterHeaders(headers);
        if (Object.keys(filteredHeaders).length > 0) opts.headers = filteredHeaders;

        const started = Date.now();
        let res;
        try {
            res = await this.client.request(opts);
        } catch (err) {
            throw this.mapError(err);
        }

        this.logger.debug(this.label, `${opts.method} ${url} -> ${res.status} (${Date.now() - started}ms)`);

        // Persist the MediaMTX config after a successful config mutation
        // (fire-and-forget; only if a config path is set).
        if (
            res.status >= 200 && res.status < 300
            && MediaMTXService.isConfigMutation(opts.method, path)
            && this.config?.mediamtxConfigPath
            && typeof this.onConfigMutated === 'function'
        ) {
            Promise.resolve(this.onConfigMutated()).catch((err) => {
                this.logger.error(this.label, 'Config-Speichern fehlgeschlagen', { error: err.message });
            });
        }

        return { status: res.status, data: res.data };
    }

    /**
     * True if this is a config mutation: a mutating
     * method (POST/PATCH/PUT/DELETE) on a path under `/config/`.
     * Read-only requests (GET) and non-config endpoints do not count.
     * @param {string} method
     * @param {string} path
     * @returns {boolean}
     */
    static isConfigMutation(method, path) {
        const mutating = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
        if (!mutating.has(String(method).toUpperCase())) return false;
        return String(path || '').split('?')[0].includes('/config/');
    }

    /**
     * Maps an axios error (with validateStatus: () => true exclusively
     * network/timeout errors) to a structured error.
     * @param {Error & { code?: string }} err
     * @returns {Error & { code: string, status: number }}
     */
    mapError(err) {
        const code = err?.code ?? '';
        const message = err?.message ?? String(err ?? 'unknown error');

        if (code === 'ECONNABORTED' || code === 'ETIMEDOUT' || /timeout/i.test(message)) {
            return MediaMTXService.#upstreamError('upstream_timeout', 504, `MediaMTX request timed out: ${message}`);
        }
        if (!AXIOS_INTERNAL_CODES.has(code) && /^E[A-Z]{2,}/.test(code)) {
            return MediaMTXService.#upstreamError('upstream_unreachable', 502, `MediaMTX unreachable: ${message}`);
        }
        return MediaMTXService.#upstreamError('internal_error', 500, message);
    }

    /**
     * Creates the structured error (code + status + message).
     * @param {string} code
     * @param {number} status
     * @param {string} message
     * @returns {Error & { code: string, status: number }}
     */
    static #upstreamError(code, status, message) {
        const err = new Error(message);
        err.code = code;
        err.status = status;
        return err;
    }

    /**
     * Convenience: connectivity check against `GET /info`.
     * @returns {Promise<{ status: number, data: unknown }>}
     */
    ping() {
        return this.request('GET', '/info');
    }

    /**
     * Convenience: server info (`GET /info`: version, RTSP/RTMP servers, …).
     * @returns {Promise<{ status: number, data: unknown }>}
     */
    info() {
        return this.request('GET', '/info');
    }
}

export { MediaMTXService };