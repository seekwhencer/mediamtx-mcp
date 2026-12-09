/**
 * API client (native fetch — deliberately no axios/react-query, see PLAN_00).
 *
 * All endpoints are on the same origin as the frontend.
 * Server responses: `{ success: true, data }` or `{ success: false, error, code }`.
 * `request()` throws an Error with `code` (from `body.code`) when !res.ok.
 */

/**
 * Performs a JSON request and returns the parsed response body.
 * @param {string} path - API path (e.g. '/api/status')
 * @param {object} [options] - Options
 * @param {string} [options.method='GET'] - HTTP method
 * @param {unknown} [options.body=null] - Body (object → JSON.stringify)
 * @returns {Promise<object>} The parsed response body
 */
async function request(path, { method = 'GET', body = null } = {}) {
    let res;
    try {
        res = await fetch(path, {
            method,
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: body === null ? undefined : JSON.stringify(body)
        });
    } catch {
        const err = new Error('Server nicht erreichbar');
        err.code = 'connection_failed';
        throw err;
    }

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
        const err = new Error(payload.error || `Anfrage fehlgeschlagen (HTTP ${res.status})`);
        err.code = payload.code || 'request_failed';
        err.status = res.status;
        throw err;
    }
    return payload;
}

/**
 * Fetches the server status (GET /api/status).
 * The dashboard uses the live stream `useDashboardStream` (WebSocket
 * `/dashboard`); this method remains available as REST access to the same
 * status.
 * `data.mcp` contains the connected MCP clients: `enabled`, `path`, `count`
 * as well as `sessions` (newest-first by `firstSeen`; inactive clients
 * expire server-side after 5 minutes).
 * @returns {Promise<{version: string|null, started: string, paths: {total: number, online: number, available: number}, metrics: {throughputInBps: number, throughputOutBps: number, readers: number}, mcp: {tools: number, prompts: number, enabled: boolean, path: string, count: number, sessions: Array<{key: string, name: string|null, version: string|null, host: string|null, userAgent: string|null, ip: string|null, firstSeen: string, lastSeen: string, requests: number}>}, degraded: boolean}>}
 */
export async function getStatus() {
    const res = await request('/api/status');
    return res.data;
}

/**
 * Fetches the current settings (GET /api/settings; secrets masked,
 * incl. runtimeKeys/restartKeys/envLocked/configPath).
 * @returns {Promise<object>}
 */
export async function getSettings() {
    const res = await request('/api/settings');
    return res.data;
}

/**
 * Applies a settings patch (PATCH /api/settings).
 * @param {object} patch - Partial object of the settings (e.g. `{ verbose: true }`)
 * @returns {Promise<{applied: string[], restartRequired: string[]}>}
 */
export async function patchSettings(patch) {
    const res = await request('/api/settings', { method: 'PATCH', body: patch });
    return res.data;
}

/**
 * Fetches the MCP tool/prompt preview (GET /api/mcp/tools).
 * @returns {Promise<{tools: Array<{name: string, description: string, enabled: boolean, schema: object}>, prompts: Array<{name: string, description: string, enabled: boolean, argsSchema?: object}>}>}
 */
export async function getMcpTools() {
    const res = await request('/api/mcp/tools');
    return res.data;
}