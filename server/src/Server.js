import express from 'express';
import { createServer as createHttpServer } from 'node:http';
import { Router } from './Router/index.js';
import { McpService } from './Services/McpService.js';
import { noopLogger } from './Utils/logger.js';
import { createRequestMonitorMiddleware } from './Utils/requestMonitorMiddleware.js';

/**
 * Central server class: builds the Express app, aggregates the routers
 * and takes care of security headers, error handling and graceful shutdown.
 */
export class Server {
    /**
     * @param {Config} config - Config object
     * @param {Logger} [logger] - Logger instance
     * @param {McpService} [mcpService] - MCP service (otherwise created here)
     * @param {object} [integrations] - Services from Phase 4:
     *   `{ mediaMTXService, metricsService, configStore, logTailService, logsWebSocket }`
     *   (logsWebSocket is routed at `/logs` in the router; logTailService and
     *   logsWebSocket are shut down on shutdown)
     */
    constructor(config, logger, mcpService = null, integrations = {}) {
        this.config = config;
        this.label = '[Server]';
        this.logger = logger || noopLogger();
        this.mcpService = mcpService || new McpService({ config: this.config, logger: this.logger });
        this.integrations = integrations || {};

        // create
        this.app = express();
        this.httpServer = createHttpServer(this.app);

        // JSON body parsing (e.g. for the Settings API and MCP requests)
        this.app.use(express.json());

        // security headers on every response (covers all routes, 404 and 500 handlers)
        this.app.use((req, res, next) => {
            res.setHeader('X-Frame-Options', 'DENY');
            if (process.env.NODE_ENV === 'production') {
                res.setHeader('Content-Security-Policy', "default-src 'self'");
            }
            res.setHeader('X-Content-Type-Options', 'nosniff');
            next();
        });
    }

    /**
     * Starts the HTTP server: aggregates the routers, registers the 404/
     * error handlers and the signal handlers for a clean shutdown.
     * Resolves once the server is listening.
     * @returns {Promise<void>}
     */
    async start() {
        // append the routes
        this.router = new Router(this.config, this.httpServer, this.logger, this.mcpService, this.integrations);
        await this.router.define();

        // Attach the request-monitor middleware app-wide. Order matters:
        // AFTER express.json() (so req.body is parsed and can be evaluated as
        // preview/JSON-RPC method) and BEFORE the router mount — this way it
        // also captures 404/error responses ('finish' fires no matter which
        // handler writes the response). Scope filtering (only /api/* + MCP
        // path) happens inside the middleware itself.
        this.app.use(
            createRequestMonitorMiddleware({
                monitor: this.router.requestMonitorService,
                config: this.config,
                logger: this.logger
            })
        );

        this.app.use(this.router.router);

        // 404
        this.app.use((req, res) => {
            res.status(404).json({ error: 'Not found', status: 'error', code: 'not_found' });
        });

        // Central error handler (structured error codes)
        this.app.use((error, req, res, next) => {
            const status = error.status || 500;
            const code = error.code || 'internal_error';
            if (status >= 500) {
                this.logger.error(this.label, 'Unhandled error', { error: error.message, code });
            }
            res.status(status).json({ error: error.message, status: 'error', code });
        });

        await new Promise((resolve, reject) => {
            const onError = (err) => reject(err);
            this.httpServer.once('error', onError);
            this.httpServer.listen(this.config.serverPort, () => {
                this.httpServer.off('error', onError);
                this.logger.info(this.label, `mediamtx-mcp running on port ${this.config.serverPort}`);
                resolve();
            });
        });

        process.on('SIGTERM', this.shutdown);
        process.on('SIGINT', this.shutdown);
    }

    /**
     * Clean shutdown: stop the MCP service, WS clients (logs + dashboard +
     * request monitor), dashboard/request-monitor services, log tail and
     * MCP client tracking, stop the Vite dev server, close the HTTP server
     * (actively terminate open connections).
     */
    shutdown = async () => {
        this.logger.info(this.label, 'Shutting down...');
        try {
            await this.mcpService?.shutdown();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Herunterfahren des MCP-Services', { error: e.message });
        }
        try {
            this.integrations.logsWebSocket?.close();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Schließen des Log-WebSocket-Servers', { error: e.message });
        }
        try {
            this.router?.dashboardWebSocket?.close();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Schließen des Dashboard-WebSocket-Servers', { error: e.message });
        }
        try {
            this.router?.dashboardService?.stop();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Stoppen des Dashboard-Services', { error: e.message });
        }
        try {
            this.router?.requestMonitorWebSocket?.close();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Schließen des Request-Monitor-WebSocket-Servers', { error: e.message });
        }
        try {
            this.router?.requestMonitorService?.stop();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Stoppen des Request-Monitor-Services', { error: e.message });
        }
        try {
            this.integrations.logTailService?.stop();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Stoppen des Log-Tails', { error: e.message });
        }
        try {
            this.router?.mcpSessions?.stop();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Stoppen des MCP-Client-Trackings', { error: e.message });
        }
        try {
            await this.router?.frontendRouter?.close();
        } catch (e) {
            this.logger.error(this.label, 'Fehler beim Schließen des Frontend-Routers', { error: e.message });
        }
        this.router?.closeUpgradedSockets?.();
        this.httpServer.close(() => process.exit(0));
        // Actively terminate open connections, otherwise close() waits forever:
        // HTTP keep-alive → closeAllConnections()
        this.httpServer.closeAllConnections();
    };
}