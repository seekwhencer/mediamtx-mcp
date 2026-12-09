import { apiCall, jsonResult, toolHandler } from './helpers.js';

/**
 * Handler domain „Info": server info of the MediaMTX instance.
 * @param {{ mediaMTXService: import('../../MediaMTXService.js').MediaMTXService|null }} services
 * @returns {Record<string, Function>} tool name → handler
 */
function createInfoHandlers({ mediaMTXService }) {
    return {
        /** MediaMTX server info (`GET /info`). */
        mediamtx_info: toolHandler(async () => jsonResult(await apiCall(mediaMTXService, 'GET', '/info')))
    };
}

export { createInfoHandlers };