/**
 * Shared helpers for the MCP handler modules (Phase 5).
 *
 * Success shape: `{ content: [{ type: 'text', text: JSON-string }] }`.
 * Error shape:   `{ content: [{ type: 'text', text: 'Fehler [code]: ...' }], isError: true }`.
 */

/**
 * Success result: value as formatted JSON string in the text content.
 * @param {unknown} value
 * @returns {{ content: Array<{ type: 'text', text: string }> }}
 */
function jsonResult(value) {
    return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

/**
 * Error result: message with error code, isError:true.
 * @param {string} message
 * @param {string|null} [code] - structured error code (e.g. 'not_found')
 * @returns {{ content: Array<{ type: 'text', text: string }>, isError: true }}
 */
function errorResult(message, code = null) {
    const text = code ? `Fehler [${code}]: ${message}` : `Fehler: ${message}`;
    return { content: [{ type: 'text', text }], isError: true };
}

/**
 * Error message for a service that was not injected.
 * @param {string} name - service name (e.g. 'MediaMTXService')
 * @returns {Error & { code: string }}
 */
function serviceUnavailable(name) {
    const err = new Error(`${name} nicht verfügbar (Service nicht injiziert)`);
    err.code = 'internal_error';
    return err;
}

/**
 * Extract text from a MediaMTX error response
 * (MediaMTX returns `{ "error": "..." }` or a plain string).
 * @param {unknown} data
 * @returns {string}
 */
function extractUpstreamMessage(data) {
    if (typeof data === 'string') return data;
    if (data && typeof data === 'object' && typeof data.error === 'string') return data.error;
    return '';
}

/**
 * Builds a structured error for a non-2xx upstream response.
 * @param {number} status - HTTP status
 * @param {unknown} data - response body
 * @returns {Error & { code: string, status: number }}
 */
function upstreamHttpError(status, data) {
    const message = extractUpstreamMessage(data);
    const err = new Error(`MediaMTX API: HTTP ${status}${message ? ` — ${message}` : ''}`);
    err.code = status === 404 ? 'not_found' : status >= 500 ? 'upstream_unreachable' : 'invalid_request';
    err.status = status;
    return err;
}

/**
 * Executes a request via MediaMTXService and throws a structured error
 * on non-2xx (network/timeout errors are passed through).
 * @param {{ request: Function }|null} service - MediaMTXService
 * @param {string} method
 * @param {string} path
 * @param {{ query?: object, body?: unknown }} [opts]
 * @returns {Promise<unknown>} response body
 */
async function apiCall(service, method, path, opts = {}) {
    if (!service) throw serviceUnavailable('MediaMTXService');
    const { status, data } = await service.request(method, path, opts);
    if (status < 200 || status >= 300) throw upstreamHttpError(status, data);
    return data;
}

/**
 * Builds the query object only from set pagination parameters
 * (empty query → undefined, so nothing unnecessary is appended).
 * @param {{ page?: number, itemsPerPage?: number }} [opts]
 * @returns {object|undefined}
 */
function pageQuery({ page, itemsPerPage } = {}) {
    const query = {};
    if (page !== undefined && page !== null) query.page = page;
    if (itemsPerPage !== undefined && itemsPerPage !== null) query.itemsPerPage = itemsPerPage;
    return Object.keys(query).length > 0 ? query : undefined;
}

/**
 * Wrapper around a tool handler: catches all errors and maps them to
 * the error shape (isError + code), success to the jsonResult shape.
 * @param {Function} fn - async (args) => result
 * @returns {Function} MCP handler
 */
function toolHandler(fn) {
    return async (args) => {
        try {
            return await fn(args ?? {});
        } catch (err) {
            return errorResult(err?.message || String(err), err?.code || 'internal_error');
        }
    };
}

export { jsonResult, errorResult, serviceUnavailable, upstreamHttpError, apiCall, pageQuery, toolHandler };