import express from 'express';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { noopLogger } from '../Utils/logger.js';

/**
 * MCP router: mounts the MCP endpoint (Streamable HTTP, stateless) under
 * `config.mcpPath` (route registration → restart required).
 *
 * `config.mcpEnabled` and the optional host allowlist
 * (`config.mcpAllowedHosts`) are checked per request (runtimeKeys): changes
 * take effect immediately, without a restart. Empty allowlist = all hosts
 * allowed; on violation: 403.
 */
class McpRouter {
    /**
     * @param {Config} config - Config object
     * @param {McpService} mcpService - MCP service
     * @param {Logger} [logger] - Logger instance
     * @param {McpSessionsService} [mcpSessions] - Session tracker for the dashboard
     */
    constructor(config, mcpService, logger, mcpSessions = null) {
        this.config = config;
        this.mcpService = mcpService;
        this.mcpSessions = mcpSessions;
        this.label = '[McpRouter]';
        this.logger = logger || noopLogger();

        this.router = express.Router();

        this.define();
    }

    /**
     * Defines the MCP route and the host validation middleware.
     *
     * Only `mcpPath` is read here (route registration → restart required);
     * `mcpEnabled` and `mcpAllowedHosts` are evaluated per request
     * (runtimeKeys), so changes apply immediately.
     * @returns {void}
     */
    define() {
        if (!this.mcpService) return;

        const mcpPath = this.config?.mcpPath || '/mcp';

        const stripPort = (host) => {
            const bracketed = /^\[([^\]]*)\](?::(\d+))?$/.exec(host.toLowerCase());
            if (bracketed) return `[${bracketed[1]}]`;
            const idx = host.lastIndexOf(':');
            return idx >= 0 ? host.slice(0, idx).toLowerCase() : host.toLowerCase();
        };

        // Host validation runs before the actual MCP route. The allowlist is
        // read per request (runtimeKey): not configured/empty → skip validation.
        this.router.use((req, res, next) => {
            let allowedHosts;
            try {
                const raw = Array.isArray(this.config?.mcpAllowedHosts)
                    ? this.config.mcpAllowedHosts
                    : [];
                const parsed = [...new Set(raw.map((h) => String(h).trim().toLowerCase()).filter(Boolean))];
                if (parsed.length > 0) allowedHosts = new Set(parsed);
            } catch {
                // malformed config → skip validation
            }

            if (!allowedHosts || allowedHosts.size === 0) return next();

            const rawHost = req.headers['host'] || '';
            let ok;
            for (const a of allowedHosts) {
                // exact host with port OR hostname without port
                if (stripPort(rawHost).toLowerCase() === a || rawHost.toLowerCase() === a) {
                    ok = true;
                    break;
                }
            }

            if (!ok) {
                this.logger.warn(this.label, `Host ${rawHost} nicht in der MCP-Allowlist`);
                return res.status(403).json({
                    error: 'Host not allowed',
                    message: `Host ${rawHost} is not in the MCP_ALLOWED_HOSTS whitelist.`
                });
            }

            next();
        });

        // Factory per request: stateless, no session state.
        const mcpFactory = () => this.mcpService.createServer();
        const handler = createMcpHandler(mcpFactory);
        const nodeHandler = toNodeHandler(handler);

        this.router.all(mcpPath, (req, res) => {
            // mcpEnabled is a runtimeKey: disabling takes effect immediately.
            if (!this.config?.mcpEnabled) {
                return res.status(404).json({
                    error: 'Not found',
                    message: 'MCP endpoint is disabled.'
                });
            }
            this.trackClient(req);
            void nodeHandler(req, res, req.body);
        });
    }

    /**
     * Tracks connected MCP clients for the dashboard.
     * The SDK runs stateless (no session IDs), so the identity
     * (IP + user agent) is used. Additionally, the client info (name +
     * version) is captured — modern (2026-07-28+) from the `_meta` envelope,
     * legacy from `params.clientInfo` in the `initialize` request.
     */
    trackClient(req) {
        if (!this.mcpSessions) return;
        const ip = req.socket?.remoteAddress || '';
        const host = req.headers['host'] || '';
        const userAgent = req.headers['user-agent'] || '';
        const clientInfo = this.extractClientInfo(req.body);
        this.mcpSessions.touch({ ip, host, userAgent, clientInfo });
    }

    /**
     * Extract clientInfo ({ name, version }) from the request body.
     *
     * Modern (2026-07-28+): `params._meta["io.modelcontextprotocol/clientInfo"]`
     *   — clients send it on EVERY request in the `_meta` envelope.
     * Legacy: `params.clientInfo` — only in the `initialize` request.
     *
     * Modern takes precedence; legacy serves as a fallback. Batch bodies (array)
     * are searched.
     */
    extractClientInfo(body) {
        if (!body) return null;
        const msgs = Array.isArray(body) ? body : [body];
        let legacy = null;
        for (const m of msgs) {
            if (!m || typeof m !== 'object') continue;
            const params = m.params || {};
            // Modern: _meta envelope (every request)
            const modern = params._meta?.['io.modelcontextprotocol/clientInfo'];
            if (modern && typeof modern === 'object' && (modern.name || modern.version)) {
                return modern;
            }
            // Legacy: params.clientInfo (initialize) — remember as fallback
            if (m.method === 'initialize' && !legacy && params.clientInfo && typeof params.clientInfo === 'object') {
                legacy = params.clientInfo;
            }
        }
        return legacy;
    }
}

export { McpRouter };