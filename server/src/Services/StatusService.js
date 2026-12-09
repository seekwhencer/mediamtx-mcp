import { noopLogger } from '../Utils/logger.js';

/**
 * Shared status aggregation for the REST endpoint GET /api/status
 * (StatusRouter) and the dashboard WebSocket (/dashboard, DashboardService):
 * both consumers receive the same snapshot shape — no duplicate logic
 * that can drift.
 *
 * Upstream errors do not lead to exceptions: each section is built in
 * isolation and, on error, aggregated as `degraded: true` + `error: { code, message }`
 * (the dashboard should still render).
 */
class StatusService {
    /**
     * @param {object} [params] - dependencies
     * @param {Config} [params.config] - config
     * @param {Logger} [params.logger] - logger instance
     * @param {MediaMTXService} [params.mediaMTXService] - for the instance version
     * @param {MetricsService} [params.metricsService] - for paths/throughput
     * @param {McpService} [params.mcpService] - for tool/prompt counting
     * @param {McpSessionsService} [params.mcpSessions] - for counting connected MCP clients
     */
    constructor({ config = null, logger, mediaMTXService = null, metricsService = null, mcpService = null, mcpSessions = null } = {}) {
        this.config = config;
        this.mediaMTXService = mediaMTXService;
        this.metricsService = metricsService;
        this.mcpService = mcpService;
        this.mcpSessions = mcpSessions;
        this.startedAt = new Date().toISOString();
        this.label = '[StatusService]';
        this.logger = logger || noopLogger();
    }

    /**
     * MCP tool/prompt count (0 if no MCP service is available).
     * @returns {{ tools: number, prompts: number }}
     */
    #mcpCounts() {
        if (!this.mcpService || typeof this.mcpService.getCounts !== 'function') return { tools: 0, prompts: 0 };
        try {
            return this.mcpService.getCounts();
        } catch {
            return { tools: 0, prompts: 0 };
        }
    }

    /**
     * MCP status data: count + configuration (enabled/path) +
     * snapshot of connected clients (empty if no session tracker is injected).
     * @returns {{ tools: number, prompts: number, enabled: boolean, path: string, sessions: Array<object>, count: number }}
     */
    #mcpData() {
        const snapshot = this.mcpSessions?.getSnapshot() || { sessions: [], count: 0 };
        return {
            ...this.#mcpCounts(),
            enabled: !!this.config?.mcpEnabled,
            path: this.config?.mcpPath || '/mcp',
            sessions: snapshot.sessions,
            count: snapshot.count
        };
    }

    /**
     * Builds the full status snapshot:
     * `{ version, started, paths, metrics, mcp, degraded, error? }` —
     * identical to the `data` shape of GET /api/status.
     * Upstream errors are aggregated (`degraded: true`), never thrown.
     * @returns {Promise<object>}
     */
    async buildSnapshot() {
        const data = {
            version: null,
            started: this.startedAt,
            paths: { total: 0, online: 0, available: 0 },
            metrics: { throughputInBps: 0, throughputOutBps: 0, readers: 0 },
            mcp: this.#mcpData(),
            degraded: false
        };
        const errors = [];

        // ---------- MediaMTX info (version) ----------
        if (!this.mediaMTXService) {
            errors.push(this.#missingService('MediaMTXService'));
        } else {
            try {
                const { status, data: info } = await this.mediaMTXService.info();
                if (status >= 200 && status < 300) {
                    data.version = info?.version ?? null;
                } else {
                    errors.push(this.#upstreamError(status, `MediaMTX API: HTTP ${status}`));
                }
            } catch (err) {
                errors.push(err);
            }
        }

        // ---------- Metrics (paths + throughput) ----------
        if (!this.metricsService) {
            errors.push(this.#missingService('MetricsService'));
        } else {
            try {
                const snapshot = await this.metricsService.fetchSnapshot();
                const totals = snapshot?.totals || {};
                data.paths = {
                    total: Array.isArray(snapshot?.paths) ? snapshot.paths.length : 0,
                    online: totals.pathsOnline ?? 0,
                    available: totals.pathsAvailable ?? 0
                };
                data.metrics = {
                    throughputInBps: totals.throughputInBps ?? 0,
                    throughputOutBps: totals.throughputOutBps ?? 0,
                    readers: totals.readers ?? 0
                };
            } catch (err) {
                errors.push(err);
            }
        }

        // Upstream errors → degraded instead of 500 (dashboard renders anyway).
        if (errors.length > 0) {
            data.degraded = true;
            data.error = {
                code: errors[0].code || 'upstream_unreachable',
                message: errors[0].message || String(errors[0])
            };
            this.logger.warn(this.label, `Status degraded: ${errors[0].code || 'upstream_unreachable'}: ${errors[0].message}`);
        }

        return data;
    }

    /**
     * Structured error for a missing service.
     * @param {string} name
     * @returns {Error & { code: string }}
     */
    #missingService(name) {
        const err = new Error(`${name} nicht verfügbar`);
        err.code = 'internal_error';
        return err;
    }

    /**
     * Structured upstream error for a non-2xx response.
     * @param {number} status
     * @param {string} message
     * @returns {Error & { code: string, status: number }}
     */
    #upstreamError(status, message) {
        const err = new Error(message);
        err.code = 'upstream_unreachable';
        err.status = status;
        return err;
    }
}

export { StatusService };