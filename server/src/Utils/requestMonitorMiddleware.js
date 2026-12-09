import { noopLogger } from './logger.js';

/** Field name parts that count as secrets (case-insensitive substring match). */
const SECRET_FIELD_PATTERN = /token|password|secret|apikey|api_key|authorization|auth/i;

/** Maximum length of the request body preview (characters). */
const MAX_REQUEST_PREVIEW = 500;

/** Maximum number of response bytes to accumulate (memory guard). */
const MAX_RESPONSE_BYTES = 2048;

/**
 * Recursively masks secret fields: fields whose name (case-insensitive,
 * substring) contains `token|password|secret|apikey|api_key|authorization|auth`
 * get the value `***` (the content is never passed on). Mutates nothing —
 * a copy is built (req.body stays untouched).
 * @param {unknown} value
 * @returns {unknown}
 */
function maskSecrets(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => maskSecrets(v));
    const out = {};
    for (const [key, val] of Object.entries(value)) {
        if (SECRET_FIELD_PATTERN.test(key)) {
            out[key] = '***';
        } else {
            out[key] = maskSecrets(val);
        }
    }
    return out;
}

/**
 * Normalizes a chunk to a Buffer (res.write/res.end accept
 * Buffer, string, Uint8Array or callbacks). Unknown shapes → null.
 * @param {unknown} chunk
 * @returns {Buffer|null}
 */
function chunkToBuffer(chunk) {
    if (Buffer.isBuffer(chunk)) return chunk;
    if (typeof chunk === 'string') return Buffer.from(chunk);
    if (chunk instanceof Uint8Array) {
        try {
            return Buffer.from(chunk);
        } catch {
            return null;
        }
    }
    return null;
}

/**
 * Extract the JSON-RPC method from the body: first element with string
 * field `method` (for batch bodies the first one; otherwise null).
 * @param {unknown} body
 * @returns {string|null}
 */
function extractRpcMethod(body) {
    if (!body || typeof body !== 'object') return null;
    const msgs = Array.isArray(body) ? body : [body];
    for (const m of msgs) {
        if (m && typeof m === 'object' && typeof m.method === 'string') return m.method;
    }
    return null;
}

/**
 * Pathname of a request (without query/string) — as in the central
 * upgrade routing via URL parse, falling back to the raw req.url.
 * @param {import('node:http').IncomingMessage} req
 * @returns {string}
 */
function parsePathname(req) {
    try {
        return new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
    } catch {
        return req.url || '/';
    }
}

/**
 * Factory for the request-capture middleware: captures every request under
 * `/api/*` and the MCP path (config.mcpPath, default `/mcp`) — status, duration,
 * JSON-RPC method, masked body previews — and reports it to the
 * RequestMonitorService on `res.on('finish')`.
 *
 * Mount order (Server.start): AFTER `express.json()` (so `req.body`
 * is parsed) and BEFORE the router mount — this way 404/error responses are
 * also captured ('finish' fires no matter which handler wrote the
 * response). Static assets, the frontend catch-all and the
 * WS upgrades (/logs, /dashboard) either don't pass through the middleware or
 * fall through the scope filter.
 *
 * Errors in the middleware NEVER break the request: capture and
 * recording are fully in try/catch, errors are only logged.
 *
 * @param {object} opts
 * @param {import('../Services/RequestMonitorService.js').RequestMonitorService} opts.monitor - Data storage
 * @param {Config} [opts.config] - for mcpPath (default '/mcp')
 * @param {Logger} [opts.logger]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: Function) => void}
 */
function createRequestMonitorMiddleware({ monitor, config = null, logger } = {}) {
    const label = '[RequestMonitorMiddleware]';
    const log = logger || noopLogger();
    const mcpPath = typeof config?.mcpPath === 'string' && config.mcpPath ? config.mcpPath : '/mcp';

    return (req, res, next) => {
        try {
            // 1) Scope filter FIRST (cheap): only /api/* and the MCP path.
            const pathname = parsePathname(req);
            const inApi = pathname === '/api' || pathname.startsWith('/api/');
            const inMcp = pathname === mcpPath || pathname.startsWith(`${mcpPath}/`);
            if (!inApi && !inMcp) {
                next();
                return;
            }
            if (!monitor) {
                next();
                return;
            }

            const startedAt = Date.now();
            const method = req.method;
            const ip = req.socket?.remoteAddress || '';
            const userAgent = req.headers['user-agent'] || '';
            const clientKey = `${ip || 'unknown'}|${userAgent || 'unknown'}`;

            // 2) Response capture: monkey-patch res.write/res.end, accumulate
            //    up to MAX_RESPONSE_BYTES (memory guard). SSE
            //    (text/event-stream) is not evaluated — the stream can be
            //    arbitrarily large/long-lived.
            const chunks = [];
            let totalBytes = 0;
            let sse = false;
            let sseChecked = false;

            const isEventStream = (contentType) => String(contentType || '').includes('text/event-stream');

            const capture = (chunk) => {
                if (chunk === undefined || chunk === null || typeof chunk === 'function') return;
                if (totalBytes >= MAX_RESPONSE_BYTES) return;
                if (!sseChecked) {
                    sseChecked = true;
                    sse = isEventStream(res.getHeader('content-type'));
                }
                if (sse) return;
                const buf = chunkToBuffer(chunk);
                if (!buf) return;
                chunks.push(buf);
                totalBytes += buf.length;
            };

            const origWrite = res.write.bind(res);
            res.write = (chunk, encoding, callback) => {
                try {
                    capture(chunk);
                } catch (err) {
                    log.warn(label, `Response-Capture (write) fehlgeschlagen: ${err.message}`);
                }
                return origWrite(chunk, encoding, callback);
            };

            const origEnd = res.end.bind(res);
            res.end = (chunk, encoding, callback) => {
                try {
                    capture(chunk);
                } catch (err) {
                    log.warn(label, `Response-Capture (end) fehlgeschlagen: ${err.message}`);
                }
                return origEnd(chunk, encoding, callback);
            };

            // 3) Request body preview: masked + truncated to ~500 characters.
            const buildRequestPreview = () => {
                if (req.body === undefined || req.body === null) return { preview: null, truncated: false };
                try {
                    const masked = maskSecrets(req.body);
                    let text = JSON.stringify(masked);
                    if (text === undefined) return { preview: null, truncated: false };
                    if (text.length > MAX_REQUEST_PREVIEW) {
                        return { preview: text.slice(0, MAX_REQUEST_PREVIEW), truncated: true };
                    }
                    return { preview: text, truncated: false };
                } catch (err) {
                    // e.g. circular structure in JSON.stringify → no preview.
                    log.warn(label, `Request-Preview fehlgeschlagen: ${err.message}`);
                    return { preview: null, truncated: false };
                }
            };

            // 4) Response preview on finish: SSE → no preview
            //    (streamed: true); otherwise masked (twice, for safety)
            //    and truncated to MAX_RESPONSE_BYTES.
            const buildResponsePreview = () => {
                const contentType = res.getHeader('content-type');
                if (isEventStream(contentType)) return { preview: null, streamed: true, truncated: false };
                if (chunks.length === 0) return { preview: null, streamed: false, truncated: false };
                const raw = Buffer.concat(chunks);
                const truncated = raw.length > MAX_RESPONSE_BYTES;
                const text = raw.subarray(0, MAX_RESPONSE_BYTES).toString('utf8');
                try {
                    // Responses are already masked app-side; mask again
                    // as a safety net (only when it is JSON).
                    const parsed = JSON.parse(text);
                    if (parsed && typeof parsed === 'object') {
                        return { preview: JSON.stringify(maskSecrets(parsed)), streamed: false, truncated };
                    }
                } catch {
                    // Non-JSON (or truncated mid-JSON) → raw preview.
                }
                return { preview: text, streamed: false, truncated };
            };

            res.on('finish', () => {
                try {
                    const { preview: requestPreview, truncated: reqTruncated } = buildRequestPreview();
                    const { preview: responsePreview, streamed, truncated: resTruncated } = buildResponsePreview();
                    monitor.record({
                        clientKey,
                        ip,
                        userAgent,
                        method,
                        path: pathname,
                        status: res.statusCode,
                        durationMs: Date.now() - startedAt,
                        at: new Date().toISOString(),
                        rpcMethod: extractRpcMethod(req.body),
                        requestPreview,
                        responsePreview,
                        streamed,
                        truncated: reqTruncated || resTruncated
                    });
                } catch (err) {
                    log.warn(label, `Request-Aufzeichnung fehlgeschlagen: ${err.message}`);
                }
            });
        } catch (err) {
            // The middleware must never break the request.
            log.warn(label, `Middleware-Fehler: ${err.message}`);
        }
        next();
    };
}

export { createRequestMonitorMiddleware, maskSecrets };