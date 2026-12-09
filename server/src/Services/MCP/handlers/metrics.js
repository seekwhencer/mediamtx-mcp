import { jsonResult, serviceUnavailable, toolHandler } from './helpers.js';

/**
 * Handler domain „Metrics": snapshot from the metrics endpoint (port 9998).
 * @param {{ metricsService: import('../../MetricsService.js').MetricsService|null }} services
 * @returns {Record<string, Function>} tool name → handler
 */
function createMetricsHandlers({ metricsService }) {
    return {
        /** Get metrics snapshot (paths, protocols, throughput, forward dests). */
        get_metrics: toolHandler(async () => {
            if (!metricsService) throw serviceUnavailable('MetricsService');
            return jsonResult(await metricsService.fetchSnapshot());
        })
    };
}

export { createMetricsHandlers };