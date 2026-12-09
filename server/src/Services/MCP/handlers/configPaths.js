import { apiCall, jsonResult, pageQuery, toolHandler } from './helpers.js';

/**
 * Handler domain „Config": path management + global/settings configuration.
 * Mutations (add/patch/delete) trigger the ConfigStore persistence hook
 * of MediaMTXService (path contains `/config/` + 2xx + ConfigPath set).
 * @param {{ mediaMTXService: import('../../MediaMTXService.js').MediaMTXService|null }} services
 * @returns {Record<string, Function>} tool name → handler
 */
function createConfigPathHandlers({ mediaMTXService }) {
    return {
        /** List configured paths (`GET /config/paths/list`). */
        list_config_paths: toolHandler(async ({ page, itemsPerPage }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', '/config/paths/list', { query: pageQuery({ page, itemsPerPage }) }))),

        /** Get a single configured path (`GET /config/paths/get/{name}`). */
        get_config_path: toolHandler(async ({ name }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', `/config/paths/get/${encodeURIComponent(name)}`))),

        /** Create a new path (`POST /config/paths/add/{name}`). */
        add_config_path: toolHandler(async ({ name, body }) =>
            jsonResult(await apiCall(mediaMTXService, 'POST', `/config/paths/add/${encodeURIComponent(name)}`, { body }))),

        /** Patch a configured path (`PATCH /config/paths/patch/{name}`). */
        patch_config_path: toolHandler(async ({ name, patch }) =>
            jsonResult(await apiCall(mediaMTXService, 'PATCH', `/config/paths/patch/${encodeURIComponent(name)}`, { body: patch }))),

        /** Delete a configured path (`DELETE /config/paths/delete/{name}`). */
        delete_config_path: toolHandler(async ({ name }) =>
            jsonResult(await apiCall(mediaMTXService, 'DELETE', `/config/paths/delete/${encodeURIComponent(name)}`))),

        /** Get global configuration (`GET /config/global/get`). */
        get_global_config: toolHandler(async () => jsonResult(await apiCall(mediaMTXService, 'GET', '/config/global/get'))),

        /** Patch global configuration (`PATCH /config/global/patch`). */
        patch_global_config: toolHandler(async ({ patch }) =>
            jsonResult(await apiCall(mediaMTXService, 'PATCH', '/config/global/patch', { body: patch }))),

        /** Get path defaults (`GET /config/path-defaults/get`). */
        get_path_defaults: toolHandler(async () => jsonResult(await apiCall(mediaMTXService, 'GET', '/config/path-defaults/get'))),

        /** Patch path defaults (`PATCH /config/path-defaults/patch`). */
        patch_path_defaults: toolHandler(async ({ patch }) =>
            jsonResult(await apiCall(mediaMTXService, 'PATCH', '/config/path-defaults/patch', { body: patch })))
    };
}

export { createConfigPathHandlers };