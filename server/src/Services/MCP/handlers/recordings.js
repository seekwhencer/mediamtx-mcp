import { apiCall, jsonResult, pageQuery, toolHandler } from './helpers.js';

/**
 * Handler domain „Recordings": recording list, per-path recordings,
 * segment deletion.
 * @param {{ mediaMTXService: import('../../MediaMTXService.js').MediaMTXService|null }} services
 * @returns {Record<string, Function>} tool name → handler
 */
function createRecordingHandlers({ mediaMTXService }) {
    return {
        /** List all recordings (`GET /recordings/list`). */
        list_recordings: toolHandler(async ({ page, itemsPerPage }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', '/recordings/list', { query: pageQuery({ page, itemsPerPage }) }))),

        /** Get recordings of a path (`GET /recordings/get/{name}`). */
        get_path_recordings: toolHandler(async ({ name }) =>
            jsonResult(await apiCall(mediaMTXService, 'GET', `/recordings/get/${encodeURIComponent(name)}`))),

        /** Delete a recording segment (`DELETE /recordings/segments/delete`). */
        delete_recording_segment: toolHandler(async ({ path, start }) =>
            jsonResult(await apiCall(mediaMTXService, 'DELETE', '/recordings/segments/delete', {
                query: { path, start }
            })))
    };
}

export { createRecordingHandlers };