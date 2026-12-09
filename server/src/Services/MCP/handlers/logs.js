import { jsonResult, serviceUnavailable, toolHandler } from './helpers.js';

/**
 * Handler domain „Logs": most recent lines from the LogTailService
 * ring buffer (no MediaMTX API call).
 * @param {{ logTailService: import('../../LogTailService.js').LogTailService|null }} services
 * @returns {Record<string, Function>} tool name → handler
 */
function createLogHandlers({ logTailService }) {
    return {
        /** Get most recent log lines; 'alle' = no level filter, count default 50. */
        get_recent_logs: toolHandler(async ({ level, count }) => {
            if (!logTailService) throw serviceUnavailable('LogTailService');
            const filterLevel = level && level !== 'alle' ? level : undefined;
            const lines = logTailService.getRecent({ level: filterLevel, count: count ?? 50 });
            return jsonResult({ count: lines.length, lines });
        })
    };
}

export { createLogHandlers };