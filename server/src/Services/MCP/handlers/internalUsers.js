import { apiCall, jsonResult, pageQuery, toolHandler } from './helpers.js';

/**
 * Handler domain „Internal Users": CRUD on the internal MediaMTX users.
 * @param {{ mediaMTXService: import('../../MediaMTXService.js').MediaMTXService|null }} services
 * @returns {Record<string, Function>} tool name → handler
 */
function createInternalUserHandlers({ mediaMTXService }) {
    return {
        /** List internal users (`GET /config/internal-users/list`). */
        list_internal_users: toolHandler(async ({ page, itemsPerPage }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', '/config/internal-users/list', { query: pageQuery({ page, itemsPerPage }) }))),

        /** Get a single internal user (`GET /config/internal-users/get/{id}`). */
        get_internal_user: toolHandler(async ({ id }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', `/config/internal-users/get/${encodeURIComponent(id)}`))),

        /** Create a new internal user (`POST /config/internal-users/add`). */
        add_internal_user: toolHandler(async ({ body }) =>
            jsonResult(await apiCall(mediaMTXService, 'POST', '/config/internal-users/add', { body }))),

        /** Patch an internal user (`PATCH /config/internal-users/patch/{id}`). */
        patch_internal_user: toolHandler(async ({ id, patch }) =>
            jsonResult(await apiCall(mediaMTXService, 'PATCH', `/config/internal-users/patch/${encodeURIComponent(id)}`, { body: patch }))),

        /** Delete an internal user (`DELETE /config/internal-users/delete/{id}`). */
        delete_internal_user: toolHandler(async ({ id }) =>
            jsonResult(await apiCall(mediaMTXService, 'DELETE', `/config/internal-users/delete/${encodeURIComponent(id)}`)))
    };
}

export { createInternalUserHandlers };