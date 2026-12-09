import express from 'express';
import { noopLogger } from '../Utils/logger.js';

/**
 * Server's own settings endpoints (not proxied to MediaMTX).
 * GET   /api/settings    → current settings (secrets masked, incl. runtimeKeys/restartKeys)
 * PATCH /api/settings    → apply partial patch + persist
 * GET   /api/mcp/tools   → preview payload of the MCP tools/prompts (for the UI in Phase 6)
 */
class SettingsRouter {
    /**
     * @param {Config} config
     * @param {Logger} [logger]
     * @param {McpService} [mcpService] - for GET /api/mcp/tools
     */
    constructor(config, logger, mcpService = null) {
        this.config = config;
        this.mcpService = mcpService;
        this.label = '[SettingsRouter]';
        this.logger = logger || noopLogger();
        this.router = express.Router();

        this.router.get('/api/settings', this.handleGet.bind(this));
        this.router.patch('/api/settings', this.handlePatch.bind(this));
        this.router.get('/api/mcp/tools', this.handleMcpTools.bind(this));
    }

    handleGet(req, res) {
        res.status(200).json({ success: true, data: this.config.getSettings() });
    }

    handlePatch(req, res) {
        try {
            const result = this.config.updateSettings(req.body || {});
            this.logger.info(this.label,
                `Settings aktualisiert: applied=[${result.applied.join(', ')}] restart=[${result.restartRequired.join(', ')}]`);
            res.status(200).json({ success: true, data: result });
        } catch (err) {
            const status = err.status || 500;
            this.logger.error(this.label, `Settings-Update fehlgeschlagen: ${err.message}`);
            res.status(status).json({ success: false, error: err.message, code: err.code || 'internal_error' });
        }
    }

    handleMcpTools(req, res) {
        if (!this.mcpService) {
            return res.status(503).json({ success: false, error: 'MCP-Service nicht verfügbar', code: 'mcp_unavailable' });
        }
        try {
            res.status(200).json({ success: true, data: this.mcpService.buildToolsPreview() });
        } catch (err) {
            this.logger.error(this.label, `MCP-Tools-Vorschau fehlgeschlagen: ${err.message}`);
            res.status(500).json({ success: false, error: err.message, code: 'internal_error' });
        }
    }
}

export { SettingsRouter };