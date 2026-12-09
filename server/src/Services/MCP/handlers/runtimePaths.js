import { apiCall, jsonResult, pageQuery, toolHandler } from './helpers.js';

/**
 * Handler domain „Runtime-Paths": running paths, forward dests, recording switch.
 * @param {{ mediaMTXService: import('../../MediaMTXService.js').MediaMTXService|null }} services
 * @returns {Record<string, Function>} tool name → handler
 */
function createRuntimePathHandlers({ mediaMTXService }) {
    return {
        /** List running paths (`GET /paths/list`). */
        list_runtime_paths: toolHandler(async ({ page, itemsPerPage }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', '/paths/list', { query: pageQuery({ page, itemsPerPage }) }))),

        /** Get a running path (`GET /paths/get/{name}`). */
        get_runtime_path: toolHandler(async ({ name }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', `/paths/get/${encodeURIComponent(name)}`))),

        /** List forward destinations of a path (`GET /paths/forward-dests/list`). */
        get_path_forward_dests: toolHandler(async ({ path, page }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', '/paths/forward-dests/list', {
                query: { path, ...(page !== undefined && page !== null ? { page } : {}) }
            }))),

        /**
         * Toggle recording for a path
         * (`PATCH /config/paths/patch/{name}` with `{ record: bool }`).
         * Triggers the ConfigStore persistence via the mutation hook.
         */
        set_path_record: toolHandler(async ({ name, record }) => {
            await apiCall(mediaMTXService, 'PATCH', `/config/paths/patch/${encodeURIComponent(name)}`, { body: { record } });
            return jsonResult({ name, record, patched: true });
        })
    };
}

export { createRuntimePathHandlers };