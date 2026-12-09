import express from 'express';
import { noopLogger } from '../Utils/logger.js';
import { StatusService } from '../Services/StatusService.js';

/**
 * Status router (Phase 5): dashboard data endpoint.
 * GET /api/status → aggregate from MediaMTX info, metrics and MCP catalog counts.
 * The aggregation lives together with the dashboard WebSocket (/dashboard)
 * in the StatusService — both consumers receive the same snapshot shape.
 * Upstream errors do not result in 500, but in `degraded: true`
 * (the dashboard should still render).
 */
class StatusRouter {
    /**
     * @param {object} [params] - Dependencies
     * @param {Config} [params.config] - Config
     * @param {Logger} [params.logger] - Logger instance
     * @param {MediaMTXService} [params.mediaMTXService] - for the instance version
     * @param {MetricsService} [params.metricsService] - for paths/throughput
     * @param {McpService} [params.mcpService] - for tool/prompt counts
     * @param {McpSessionsService} [params.mcpSessions] - for counting connected MCP client sessions
     * @param {StatusService} [params.statusService] - pre-built status aggregation
     *   (shared with the DashboardService); otherwise it is built internally from
     *   the raw dependencies
     */
    constructor({ config = null, logger, mediaMTXService = null, metricsService = null, mcpService = null, mcpSessions = null, statusService = null } = {}) {
        this.config = config;
        this.label = '[StatusRouter]';
        this.logger = logger || noopLogger();
        this.statusService = statusService || new StatusService({
            config: this.config,
            logger: this.logger,
            mediaMTXService,
            metricsService,
            mcpService,
            mcpSessions
        });

        this.router = express.Router();

        this.define();
    }

    /**
     * Defines the /api/status route.
     */
    define() {
        this.router.get('/api/status', this.handleStatus.bind(this));
    }

    /**
     * GET /api/status: `{ success:true, data:{ version, started, paths, metrics, mcp, degraded } }`.
     * On upstream errors: `degraded: true` + `error: { code, message }` instead of HTTP 500.
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async handleStatus(req, res) {
        const data = await this.statusService.buildSnapshot();
        res.status(200).json({ success: true, data });
    }
}

export { StatusRouter };