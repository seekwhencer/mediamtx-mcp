import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { noopLogger } from '../Utils/logger.js';
import { DEFAULT_INSTRUCTIONS } from '../Config.js';
import { McpToolCatalog } from './MCP/McpToolCatalog.js';
import { McpPromptCatalog } from './MCP/McpPromptCatalog.js';
import { buildInputSchema } from './MCP/mcpToolDefinitions.js';
import { buildStreamStatusReport } from './MCP/statusReport.js';
import { createInfoHandlers } from './MCP/handlers/info.js';
import { createConfigPathHandlers } from './MCP/handlers/configPaths.js';
import { createRuntimePathHandlers } from './MCP/handlers/runtimePaths.js';
import { createRecordingHandlers } from './MCP/handlers/recordings.js';
import { createSessionHandlers } from './MCP/handlers/sessions.js';
import { createMetricsHandlers } from './MCP/handlers/metrics.js';
import { createInternalUserHandlers } from './MCP/handlers/internalUsers.js';
import { createLogHandlers } from './MCP/handlers/logs.js';

/**
 * MCP-Service: builds a fresh McpServer from the
 * tool/prompt catalog per request (stateless; the factory is called by the
 * McpRouter per HTTP request).
 *
 * Enabled/description overrides come from the flat config
 * (`config.mcpToolOverrides` / `config.mcpPromptOverrides`).
 * The tool handlers live in domain modules under `MCP/handlers/`;
 * schemas are built generically from the catalog param definitions.
 */
class McpService {
    /**
     * @param {object} [params] - Service dependencies
     * @param {Config} [params.config] - config (controls mcpInstructions + overrides)
     * @param {Logger} [params.logger] - logger instance
     * @param {McpToolCatalog} [params.catalog] - tool catalog (tests can inject it)
     * @param {McpPromptCatalog} [params.promptCatalog] - prompt catalog (tests can inject it)
     * @param {MediaMTXService} [params.mediaMTXService] - API client (MediaMTX tools)
     * @param {MetricsService} [params.metricsService] - metrics (get_metrics + prompt)
     * @param {LogTailService} [params.logTailService] - log ring buffer (get_recent_logs)
     */
    constructor({ config, logger, catalog, promptCatalog, mediaMTXService = null, metricsService = null, logTailService = null } = {}) {
        this.config = config || null;
        this.catalog = catalog || new McpToolCatalog();
        this.promptCatalog = promptCatalog || new McpPromptCatalog();
        this.mediaMTXService = mediaMTXService;
        this.metricsService = metricsService;
        this.logTailService = logTailService;
        this.mcpServer = null;
        this.label = '[McpService]';
        this.logger = logger || noopLogger();
    }

    /**
     * Initializes the MCP service.
     * @returns {Promise<void>}
     */
    init() {
        this.logger.log(this.label, `Service initialisiert (${this.catalog.names().length} Tools, ${this.promptCatalog.names().length} Prompts im Katalog)`);
        return Promise.resolve();
    }

    /**
     * Shuts the MCP service down (discards the cached server instance).
     * @returns {Promise<void>}
     */
    shutdown() {
        this.mcpServer = null;
        return Promise.resolve();
    }

    /**
     * Builds the tool handlers from the domain modules (Phase 5).
     * A tool without a handler is skipped during registration.
     * @returns {Record<string, Function>} tool name → handler
     */
    buildToolHandlers() {
        const services = {
            mediaMTXService: this.mediaMTXService,
            metricsService: this.metricsService,
            logTailService: this.logTailService
        };
        return {
            ping: async () => ({ content: [{ type: 'text', text: 'pong' }] }),
            ...createInfoHandlers(services),
            ...createConfigPathHandlers(services),
            ...createRuntimePathHandlers(services),
            ...createRecordingHandlers(services),
            ...createSessionHandlers(services),
            ...createMetricsHandlers(services),
            ...createInternalUserHandlers(services),
            ...createLogHandlers(services)
        };
    }

    /**
     * Builds the tool registrations per tool (inputSchema + handler).
     * The input schema is built generically from the catalog param
     * definitions (single source of truth); the registration meta
     * (description/enabled) comes from the catalog.
     * Handlers return `{ content: [{ type: 'text', text }] }`
     * (errors additionally with `isError: true`).
     * @returns {Record<string, { inputSchema: object, handler: Function }>}
     */
    buildToolRegistrations() {
        const handlers = this.buildToolHandlers();
        const registrations = {};
        for (const entry of this.catalog.getCatalog()) {
            const handler = handlers[entry.name];
            if (!handler) continue;
            registrations[entry.name] = {
                inputSchema: buildInputSchema(entry.params),
                handler
            };
        }
        return registrations;
    }

    /**
     * Builds the prompt registrations per prompt (argsSchema + handler).
     * @returns {Record<string, { argsSchema?: object, handler: Function }>}
     */
    buildPromptRegistrations() {
        return {
            stream_status_report: {
                argsSchema: z.object({
                    path: z.string().optional().describe('Optional: MediaMTX-Stream-Pfad (z. B. "cam1")')
                }),
                handler: async ({ path }) => ({
                    messages: [
                        {
                            role: 'user',
                            content: {
                                type: 'text',
                                text: await buildStreamStatusReport(
                                    { mediaMTXService: this.mediaMTXService, metricsService: this.metricsService },
                                    path
                                )
                            }
                        }
                    ]
                })
            }
        };
    }

    /**
     * Counts the enabled tools/prompts (overrides respected) —
     * for `GET /api/status`.
     * @returns {{ tools: number, prompts: number }}
     */
    getCounts() {
        const count = (catalog, overrides) => {
            let n = 0;
            for (const name of catalog.names()) {
                const meta = catalog.resolveMeta(name, overrides);
                if (meta && meta.enabled !== false) n++;
            }
            return n;
        };
        return {
            tools: count(this.catalog, this.config?.mcpToolOverrides ?? {}),
            prompts: count(this.promptCatalog, this.config?.mcpPromptOverrides ?? {})
        };
    }

    /**
     * Builds the preview payload for `GET /api/mcp/tools` (UI in Phase 6):
     * all catalog entries with effective description, enabled flag and
     * JSON schema (draft-2020-12) — including disabled entries, so the
     * UI can show toggles.
     * @param {{ tools?: object, prompts?: object }|null} [overrides] - draft overrides;
     *   `null` uses the currently configured settings.
     * @returns {{ tools: Array<{ name: string, description: string, enabled: boolean, schema: object }>, prompts: Array<{ name: string, description: string, enabled: boolean, argsSchema?: object }> }}
     */
    buildToolsPreview(overrides = null) {
        const toolOverrides = overrides?.tools ?? this.config?.mcpToolOverrides ?? {};
        const promptOverrides = overrides?.prompts ?? this.config?.mcpPromptOverrides ?? {};

        const registrations = this.buildToolRegistrations();
        const promptRegistrations = this.buildPromptRegistrations();

        const tools = [];
        for (const entry of this.catalog.getCatalog()) {
            const meta = this.catalog.resolveMeta(entry.name, toolOverrides);
            if (!meta) continue;
            const spec = registrations[entry.name];
            if (!spec) continue;
            tools.push({
                name: entry.name,
                description: meta.description,
                enabled: meta.enabled,
                schema: z.toJSONSchema(spec.inputSchema, { target: 'draft-2020-12', io: 'input' })
            });
        }

        const prompts = [];
        for (const entry of this.promptCatalog.getCatalog()) {
            const meta = this.promptCatalog.resolveMeta(entry.name, promptOverrides);
            if (!meta) continue;
            const spec = promptRegistrations[entry.name];
            if (!spec) continue;
            prompts.push({
                name: entry.name,
                description: meta.description,
                enabled: meta.enabled,
                ...(spec.argsSchema
                    ? { argsSchema: z.toJSONSchema(spec.argsSchema, { target: 'draft-2020-12', io: 'input' }) }
                    : {})
            });
        }

        return { tools, prompts };
    }

    /**
     * Creates and configures a fresh McpServer with all
     * enabled tools/prompts. Skips entries with `enabled: false`.
     * @returns {McpServer}
     */
    createServer() {
        const instructions = (this.config?.mcpInstructions || '').trim() || DEFAULT_INSTRUCTIONS;
        this.mcpServer = new McpServer({ name: 'mediamtx-mcp', version: '1.0.0' }, { instructions });

        const registrations = this.buildToolRegistrations();
        for (const entry of this.catalog.getCatalog()) {
            const meta = this.catalog.resolveMeta(entry.name, this.config?.mcpToolOverrides);
            if (!meta || meta.enabled === false) continue;
            const spec = registrations[entry.name];
            if (!spec) continue;
            this.mcpServer.registerTool(
                entry.name,
                {
                    description: meta.description,
                    inputSchema: spec.inputSchema
                },
                spec.handler
            );
        }

        const promptRegistrations = this.buildPromptRegistrations();
        for (const entry of this.promptCatalog.getCatalog()) {
            const meta = this.promptCatalog.resolveMeta(entry.name, this.config?.mcpPromptOverrides);
            if (!meta || meta.enabled === false) continue;
            const spec = promptRegistrations[entry.name];
            if (!spec) continue;
            this.mcpServer.registerPrompt(
                entry.name,
                {
                    description: meta.description,
                    ...(spec.argsSchema ? { argsSchema: spec.argsSchema } : {})
                },
                spec.handler
            );
        }

        return this.mcpServer;
    }
}

export { McpService };