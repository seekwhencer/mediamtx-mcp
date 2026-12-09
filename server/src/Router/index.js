import express from 'express';
import { HealthRouter } from './HealthRouter.js';
import { SettingsRouter } from './SettingsRouter.js';
import { StatusRouter } from './StatusRouter.js';
import { McpRouter } from './McpRouter.js';
import { FrontendRouter } from './FrontendRouter.js';
import { McpSessionsService } from '../Services/MCP/McpSessionsService.js';
import { StatusService } from '../Services/StatusService.js';
import { DashboardService } from '../Services/DashboardService.js';
import { DashboardWebSocket } from '../WebSocket/DashboardWebSocket.js';
import { RequestMonitorService } from '../Services/RequestMonitorService.js';
import { RequestMonitorWebSocket } from '../WebSocket/RequestMonitorWebSocket.js';
import { noopLogger } from '../Utils/logger.js';

/**
 * Central router class that aggregates all server routes.
 * Order matters: /health → Settings → MCP → (upgrade routing) → FrontendRouter (catch-all last).
 */
class Router {
    /**
     * @param {Config} config - Config object
     * @param {import('node:http').Server} httpServer - HTTP server instance
     * @param {Logger} [logger] - Logger instance
     * @param {McpService} [mcpService] - MCP service (for /mcp + /api/mcp/tools)
     * @param {object} [integrations] - Services from Phase 4 (logsWebSocket is
     *   routed to the `/logs` path; mediaMTXService/metricsService/configStore/
     *   logTailService are available to routers from Phase 5 on via Server.integrations)
     */
    constructor(config, httpServer, logger, mcpService = null, integrations = {}) {
        this.config = config;
        this.httpServer = httpServer;
        this.mcpService = mcpService;
        this.integrations = integrations || {};
        this.label = '[Router]';
        this.logger = logger || noopLogger();

        this.router = express.Router();

        // WS handler registry: pathname → WebSocket-server-like instance
        // (interface: handleUpgrade() + emit('connection')).
        this.wsHandlers = new Map();
        this.upgradedSockets = new Set();
        this.frontendRouter = null;

        // Status aggregation + dashboard live status (initialized in define()).
        this.statusService = null;
        this.dashboardService = null;
        this.dashboardWebSocket = null;

        // Request monitor (ring buffer + client statistics, WS stream /requests;
        // initialized in define()).
        this.requestMonitorService = null;
        this.requestMonitorWebSocket = null;
    }

    /**
     * Defines all routes in the required order:
     * 1. /health (before the frontend catch-all)
     * 2. Settings (server's own endpoints)
     * 3. Status (dashboard data, Phase 5)
     * 4. MCP endpoint (only when mcpEnabled)
     * 5. Central upgrade routing + WS handler registration (/logs, /dashboard, /requests)
     * 6. Frontend (catch-all, MUST come last)
     * @returns {Promise<void>}
     */
    async define() {
        // 1. Health
        const healthRouter = new HealthRouter(this.logger);
        this.router.use('/', healthRouter.router);

        // 2. Settings (server's own endpoints)
        const settingsRouter = new SettingsRouter(this.config, this.logger, this.mcpService);
        this.router.use('/', settingsRouter.router);

        // 3. Status (dashboard data; upstream errors → degraded:true)
        // MCP client tracking: the StatusRouter exposes the snapshot via
        // GET /api/status, the McpRouter tracks clients on every request.
        this.mcpSessions = new McpSessionsService({ logger: this.logger });

        // Shared status aggregation: the REST endpoint (/api/status) and the
        // dashboard WebSocket (/dashboard) use the same instance —
        // identical snapshot shape, no drifting duplicate logic.
        this.statusService = new StatusService({
            config: this.config,
            logger: this.logger,
            mediaMTXService: this.integrations?.mediaMTXService || null,
            metricsService: this.integrations?.metricsService || null,
            mcpService: this.mcpService,
            mcpSessions: this.mcpSessions
        });

        const statusRouter = new StatusRouter({
            config: this.config,
            logger: this.logger,
            statusService: this.statusService
        });
        this.router.use('/', statusRouter.router);

        // 4. MCP endpoint (stateless; only binds when mcpEnabled)
        const mcpRouter = new McpRouter(this.config, this.mcpService, this.logger, this.mcpSessions);
        this.router.use('/', mcpRouter.router);

        // 5. Central upgrade routing on the shared httpServer
        this.setupUpgradeRouting();

        // Register WS handlers (Phase 4: live log stream under /logs;
        // dashboard live status under /dashboard)
        if (this.integrations?.logsWebSocket) {
            this.registerWebSocket('/logs', this.integrations.logsWebSocket);
        }

        // Dashboard: status aggregation (shared StatusService) +
        // WebSocket (/dashboard). The central upgrade routing (above, step 5)
        // routes the '/dashboard' path through the wsHandlers registry.
        this.dashboardService = new DashboardService({
            statusService: this.statusService,
            mcpSessions: this.mcpSessions,
            logger: this.logger
        });
        this.dashboardWebSocket = new DashboardWebSocket({
            dashboardService: this.dashboardService,
            logger: this.logger
        });
        this.registerWebSocket('/dashboard', this.dashboardWebSocket);

        // Request monitor: captures all API/MCP requests live (ring buffer +
        // client statistics) and streams them via the `/requests` WebSocket.
        // Name resolution (name/version) best-effort via the already
        // available McpSessionsService. The actual recording is done by the
        // request-capture middleware (Utils/requestMonitorMiddleware), which
        // Server.start() mounts before the router mount.
        this.requestMonitorService = new RequestMonitorService({
            mcpSessions: this.mcpSessions,
            logger: this.logger
        });
        this.requestMonitorWebSocket = new RequestMonitorWebSocket({
            requestMonitorService: this.requestMonitorService,
            logger: this.logger
        });
        this.registerWebSocket('/requests', this.requestMonitorWebSocket);
        this.requestMonitorService.start();

        // 6. Frontend (Catch-all, MUSS zuletzt kommen)
        this.frontendRouter = new FrontendRouter(this.config, this.httpServer, this.logger);
        await this.frontendRouter.init();
        this.router.use('/', this.frontendRouter.router);

        // Start the idle sweep for MCP client tracking + dashboard live status
        // (periodic refresh + refresh on MCP session changes)
        this.mcpSessions.start();
        this.dashboardService.start();
    }

    /**
     * Registers a WebSocket handler for a pathname (e.g. '/logs').
     * Used by the WS services in Phase 4.
     * @param {string} pathname
     * @param {{handleUpgrade: Function, emit: Function}} ws
     */
    registerWebSocket(pathname, ws) {
        this.wsHandlers.set(pathname, ws);
    }

    /**
     * Central upgrade routing on the shared httpServer.
     *
     * Dispatches WebSocket upgrade requests by pathname to the registered
     * handlers (wsHandlers map; currently `/logs` via LogsWebSocket). If no
     * handler is registered for the path:
     *   - Dev with an active Vite server → do nothing (Vite's own selective
     *     listener handles the HMR upgrades),
     *   - otherwise → reject with 404.
     */
    setupUpgradeRouting() {
        // Track all upgraded sockets (WebSocket): httpServer.close() and
        // closeAllConnections() do NOT end them (after the upgrade they no
        // longer belong to the server) — without explicit destruction the
        // shutdown would hang on open WS connections.
        this.httpServer.on('upgrade', (request, socket, head) => {
            this.upgradedSockets.add(socket);
            socket.on('close', () => this.upgradedSockets.delete(socket));

            let pathname;
            try {
                pathname = new URL(request.url, `http://${request.headers.host || 'localhost'}`).pathname;
            } catch {
                socket.destroy();
                return;
            }

            const ws = this.wsHandlers.get(pathname);
            if (ws && typeof ws.handleUpgrade === 'function') {
                ws.handleUpgrade(request, socket, head, (client) => {
                    ws.emit('connection', client, request);
                });
                return;
            }

            // No handler for this path: in dev mode Vite's own listener handles
            // the HMR upgrades — do nothing further here.
            if (this.frontendRouter?.viteServer) return;
            socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
            socket.destroy();
        });
    }

    /** Terminates all open WebSocket connections (shutdown). */
    closeUpgradedSockets() {
        for (const socket of this.upgradedSockets) {
            socket.destroy();
        }
        this.upgradedSockets.clear();
    }
}

export { Router };