import { describe, it, expect, afterAll } from 'vitest';
import express from 'express';
import http from 'node:http';
import { createServer } from 'node:net';
import { McpRouter } from '../src/Router/McpRouter.js';
import { McpService } from '../src/Services/McpService.js';
import { MCP_TOOLS, buildInputSchema } from '../src/Services/MCP/mcpToolDefinitions.js';
import { noopLogger } from '../src/Utils/logger.js';
import * as z from 'zod/v4';

/**
 * Tool coverage (Phase 5): all tools from docs/plans/PLAN_05_mcp_tools.md
 * are defined, have schema + handler and are registered.
 * The end-to-end tests run against the real MCP SDK (stateless HTTP),
 * analogous to mcpRouter.test.js.
 */

/** All 26 tools from the PLAN_05 table (hardcoded independently of the catalog). */
const SPEC_TOOL_NAMES = [
    'mediamtx_info',
    'list_config_paths',
    'get_config_path',
    'add_config_path',
    'patch_config_path',
    'delete_config_path',
    'list_runtime_paths',
    'get_runtime_path',
    'get_path_forward_dests',
    'set_path_record',
    'list_recordings',
    'get_path_recordings',
    'delete_recording_segment',
    'list_protocol_sessions',
    'kick_session',
    'get_metrics',
    'get_global_config',
    'patch_global_config',
    'get_path_defaults',
    'patch_path_defaults',
    'list_internal_users',
    'get_internal_user',
    'add_internal_user',
    'patch_internal_user',
    'delete_internal_user',
    'get_recent_logs'
];

/** Finds a free port on localhost. */
async function getFreePort() {
    return new Promise((resolve, reject) => {
        const probe = createServer();
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
            const { port } = probe.address();
            probe.close(() => resolve(port));
        });
    });
}

/**
 * Builds an Express app with the MCP router (as in the real server) and starts it.
 * @param {object} [configAttrs] - Config attrs (mcpToolOverrides etc.)
 * @returns {Promise<{ port: number, close: () => Promise<void> }>}
 */
async function startApp(configAttrs = {}) {
    const app = express();
    app.use(express.json());
    const config = { mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [], ...configAttrs };
    const mcpService = new McpService({ config, logger: noopLogger() });
    const mcpRouter = new McpRouter(config, mcpService, noopLogger());
    app.use(mcpRouter.router);

    const port = await getFreePort();
    const server = http.createServer(app);
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
    });

    return {
        port,
        close: () => new Promise((resolve) => {
            server.closeAllConnections();
            server.close(resolve);
        })
    };
}

/**
 * Sends a JSON-RPC request to the MCP endpoint and parses the
 * (SSE-)response back.
 * @param {number} port
 * @param {object} body - JSON-RPC request
 * @returns {Promise<{ status: number, messages: object[] }>}
 */
async function rpc(port, body) {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream'
        },
        body: JSON.stringify(body)
    });
    const text = await res.text();
    // Stateless responses come as SSE (`event: message` + `data: {...}`),
    // sometimes also as plain JSON — parse both.
    const messages = [];
    for (const line of text.split('\n')) {
        if (!line.startsWith('data:')) continue;
        try {
            messages.push(JSON.parse(line.slice('data:'.length).trim()));
        } catch {
            // ignore non-JSON line
        }
    }
    if (messages.length === 0) {
        try {
            messages.push(JSON.parse(text));
        } catch {
            // leave the empty response as is
        }
    }
    return { status: res.status, messages };
}

describe('mcpToolDefinitions — Katalog-Inhalt', () => {
    it('enthält alle 26 Tools aus der PLAN_05-Tabelle (plus ping)', () => {
        const names = MCP_TOOLS.map((t) => t.name);
        for (const name of SPEC_TOOL_NAMES) {
            expect(names, `Tool "${name}" fehlt im Katalog`).toContain(name);
        }
        expect(names).toContain('ping');
        expect(names).toHaveLength(SPEC_TOOL_NAMES.length + 1);
    });

    it('jedes Tool hat defaultDescription, requires[] und params[]', () => {
        for (const tool of MCP_TOOLS) {
            expect(tool.defaultDescription, `${tool.name}: defaultDescription fehlt`).toBeTruthy();
            expect(Array.isArray(tool.requires), `${tool.name}: requires fehlt`).toBe(true);
            expect(Array.isArray(tool.params), `${tool.name}: params fehlt`).toBe(true);
            for (const param of tool.params) {
                expect(param.name, `${tool.name}: Param-Name fehlt`).toBeTruthy();
                expect(param.description, `${tool.name}.${param.name}: description fehlt`).toBeTruthy();
            }
        }
    });

    it('buildInputSchema baut gültige Zod-Schemas (Pflicht/Optional/Enum/Objekt)', () => {
        const schema = buildInputSchema([
            { name: 'name', type: 'string', required: true, description: 'x' },
            { name: 'page', type: 'integer', required: false, description: 'x' },
            { name: 'flag', type: 'boolean', required: false, description: 'x' },
            { name: 'protocol', type: 'string', enum: ['hls', 'rtsp'], required: true, description: 'x' },
            { name: 'body', type: 'object', required: true, description: 'x' }
        ]);
        expect(schema.parse({ name: 'a', protocol: 'hls', body: { k: 'v' } })).toEqual({ name: 'a', protocol: 'hls', body: { k: 'v' } });
        expect(() => schema.parse({ protocol: 'hls', body: {} })).toThrow(); // name missing
        expect(() => schema.parse({ name: 'a', protocol: 'ftp', body: {} })).toThrow(); // enum
        expect(schema.parse({ name: 'a', protocol: 'hls', body: {} })).toEqual({ name: 'a', protocol: 'hls', body: {} });
    });
});

describe('McpService — Registration', () => {
    it('jedes Katalog-Tool hat ein Input-Schema und einen Handler', () => {
        const service = new McpService({ logger: noopLogger() });
        const registrations = service.buildToolRegistrations();
        for (const name of MCP_TOOLS.map((t) => t.name)) {
            const spec = registrations[name];
            expect(spec, `Registration für "${name}" fehlt`).toBeDefined();
            expect(spec.inputSchema, `"${name}": inputSchema fehlt`).toBeDefined();
            expect(typeof spec.handler, `"${name}": handler fehlt`).toBe('function');
        }
    });

    it('alle Input-Schemas sind als JSON Schema serialisierbar', () => {
        const service = new McpService({ logger: noopLogger() });
        for (const spec of Object.values(service.buildToolRegistrations())) {
            const json = z.toJSONSchema(spec.inputSchema, { target: 'draft-2020-12', io: 'input' });
            expect(json.type).toBe('object');
        }
    });

    it('buildToolsPreview listet alle Tools mit Schema und Enabled-Flag', () => {
        const preview = new McpService({ logger: noopLogger() }).buildToolsPreview();
        expect(preview.tools).toHaveLength(MCP_TOOLS.length);
        for (const tool of preview.tools) {
            expect(tool.enabled).toBe(true);
            expect(tool.schema.type).toBe('object');
        }
    });

    it('ein unbekanntes Tool hat keine Registration', () => {
        const registrations = new McpService({ logger: noopLogger() }).buildToolRegistrations();
        expect(registrations['gibt_es_nicht']).toBeUndefined();
    });
});

describe('McpService — End-to-End über das echte SDK (stateless HTTP)', () => {
    let app;

    afterAll(async () => {
        await app?.close();
    });

    it('tools/list enthält alle Tools aus der PLAN_05-Tabelle', async () => {
        app = await startApp();
        const { status, messages } = await rpc(app.port, {
            jsonrpc: '2.0', id: 1, method: 'tools/list', params: {}
        });
        expect(status).toBe(200);
        const tools = messages.flatMap((m) => m.result?.tools ?? []);
        const names = tools.map((t) => t.name);
        for (const name of SPEC_TOOL_NAMES) {
            expect(names, `"${name}" fehlt in tools/list`).toContain(name);
        }
        expect(names).toHaveLength(MCP_TOOLS.length);
    });

    it('tools/call mit unbekanntem Tool-Namen liefert einen Fehler', async () => {
        const { messages } = await rpc(app.port, {
            jsonrpc: '2.0', id: 2, method: 'tools/call',
            params: { name: 'gibt_es_nicht', arguments: {} }
        });
        const errored = messages.some((m) => m.error || m.result?.isError === true);
        expect(errored, 'Unbekanntes Tool muss einen Fehler liefern').toBe(true);
    });

    it('tools/call mediamtx_info ohne erreichbares MediaMTX liefert isError', async () => {
        // Without an injected MediaMTXService (default http://localhost:9997 not
        // reachable) the handler must answer cleanly as isError.
        const { messages } = await rpc(app.port, {
            jsonrpc: '2.0', id: 3, method: 'tools/call',
            params: { name: 'mediamtx_info', arguments: {} }
        });
        const result = messages.find((m) => m.result)?.result;
        expect(result?.isError).toBe(true);
        expect(result?.content?.[0]?.text).toMatch(/Fehler/);
    });

    it('überspringt ein Tool mit enabled:false-Override', async () => {
        const disabled = await startApp({ mcpToolOverrides: { mediamtx_info: { enabled: false } } });
        try {
            const { messages } = await rpc(disabled.port, {
                jsonrpc: '2.0', id: 4, method: 'tools/list', params: {}
            });
            const names = messages.flatMap((m) => m.result?.tools ?? []).map((t) => t.name);
            expect(names).not.toContain('mediamtx_info');
            expect(names).toHaveLength(MCP_TOOLS.length - 1);
        } finally {
            await disabled.close();
        }
    });
});