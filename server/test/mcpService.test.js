import { describe, it, expect, vi, beforeEach } from 'vitest';

// Registry in which the mocked McpServer instances collect their tools/prompts.
const registry = vi.hoisted(() => ({
    serverInfo: null,
    options: undefined,
    tools: {},
    prompts: {}
}));

vi.mock('@modelcontextprotocol/server', () => ({
    McpServer: vi.fn().mockImplementation((serverInfo, options) => {
        registry.serverInfo = serverInfo;
        registry.options = options;
        return {
            registerTool: vi.fn((name, config, handler) => {
                registry.tools[name] = { config, handler };
            }),
            registerPrompt: vi.fn((name, config, handler) => {
                registry.prompts[name] = { config, handler };
            })
        };
    })
}));

import { McpServer } from '@modelcontextprotocol/server';
import { McpService } from '../src/Services/McpService.js';
import { DEFAULT_INSTRUCTIONS } from '../src/Config.js';
import { MCP_TOOLS } from '../src/Services/MCP/mcpToolDefinitions.js';

const PING_DESCRIPTION = 'Ping the MCP server to verify connectivity; returns "pong".';
const PROMPT_DESCRIPTION = 'Create a status report for MediaMTX streams; optionally scoped to a single stream path.';

const makeService = (config) => new McpService({ config });

beforeEach(() => {
    registry.serverInfo = null;
    registry.options = undefined;
    for (const key of Object.keys(registry.tools)) delete registry.tools[key];
    for (const key of Object.keys(registry.prompts)) delete registry.prompts[key];
    McpServer.mockClear();
});

describe('McpService — createServer()', () => {
    it('registriert alle Katalog-Tools (inkl. ping) mit Default-Beschreibung', () => {
        makeService().createServer();
        expect(Object.keys(registry.tools)).toEqual(MCP_TOOLS.map((t) => t.name));
        expect(registry.tools.ping.config.description).toBe(PING_DESCRIPTION);
    });

    it('übergibt serverInfo { name: "mediamtx-mcp", version: "1.0.0" }', () => {
        makeService().createServer();
        expect(registry.serverInfo).toEqual({ name: 'mediamtx-mcp', version: '1.0.0' });
    });

    it('übergibt DEFAULT_INSTRUCTIONS, wenn keine Instructions konfiguriert sind', () => {
        makeService().createServer();
        expect(registry.options).toEqual({ instructions: DEFAULT_INSTRUCTIONS });
    });

    it('verwendet konfigurierte Instructions (getrimmt)', () => {
        makeService({ mcpInstructions: '  Meine Anleitung  ' }).createServer();
        expect(registry.options.instructions).toBe('Meine Anleitung');
    });

    it('fällt bei leeren/whitespace-only Instructions auf DEFAULT_INSTRUCTIONS zurück', () => {
        makeService({ mcpInstructions: '' }).createServer();
        expect(registry.options.instructions).toBe(DEFAULT_INSTRUCTIONS);
        makeService({ mcpInstructions: '   ' }).createServer();
        expect(registry.options.instructions).toBe(DEFAULT_INSTRUCTIONS);
    });

    it('überspringt Tools mit enabled:false aus mcpToolOverrides', () => {
        makeService({ mcpToolOverrides: { ping: { enabled: false } } }).createServer();
        expect(registry.tools.ping).toBeUndefined();
    });

    it('verwendet die Description aus dem Override', () => {
        makeService({ mcpToolOverrides: { ping: { description: 'Custom ping' } } }).createServer();
        expect(registry.tools.ping.config.description).toBe('Custom ping');
    });

    it('fällt bei leerer Override-Beschreibung auf die Default-Beschreibung zurück', () => {
        makeService({ mcpToolOverrides: { ping: { description: '' } } }).createServer();
        expect(registry.tools.ping.config.description).toBe(PING_DESCRIPTION);
        makeService({ mcpToolOverrides: { ping: { description: '   ' } } }).createServer();
        expect(registry.tools.ping.config.description).toBe(PING_DESCRIPTION);
    });

    it('registriert den Prompt stream_status_report mit argsSchema und Default-Beschreibung', () => {
        makeService().createServer();
        expect(Object.keys(registry.prompts)).toEqual(['stream_status_report']);
        expect(registry.prompts.stream_status_report.config.description).toBe(PROMPT_DESCRIPTION);
        expect(registry.prompts.stream_status_report.config.argsSchema).toBeDefined();
    });

    it('überspringt Prompts mit enabled:false aus mcpPromptOverrides', () => {
        makeService({ mcpPromptOverrides: { stream_status_report: { enabled: false } } }).createServer();
        expect(registry.prompts.stream_status_report).toBeUndefined();
    });

    it('verwendet die Description aus dem Prompt-Override', () => {
        makeService({ mcpPromptOverrides: { stream_status_report: { description: 'Custom prompt' } } }).createServer();
        expect(registry.prompts.stream_status_report.config.description).toBe('Custom prompt');
    });

    it('verwendet einen injizierten Katalog (Constructor-Injection)', () => {
        const catalog = {
            getCatalog: () => [{ name: 'ping', defaultDescription: 'ignored' }],
            resolveMeta: () => ({ enabled: true, description: 'Aus injiziertem Katalog' })
        };
        const promptCatalog = {
            getCatalog: () => [],
            resolveMeta: () => null
        };
        const svc = new McpService({ catalog, promptCatalog });
        svc.createServer();
        expect(registry.tools.ping.config.description).toBe('Aus injiziertem Katalog');
    });
});

describe('McpService — Handler', () => {
    it('ping-Handler gibt { content: [{ type: "text", text: "pong" }] } zurück', async () => {
        makeService().createServer();
        const res = await registry.tools.ping.handler({});
        expect(res).toEqual({ content: [{ type: 'text', text: 'pong' }] });
    });

    it('prompt-Handler gibt einen Text-Stub ohne path zurück', async () => {
        makeService().createServer();
        const res = await registry.prompts.stream_status_report.handler({});
        expect(res.messages).toHaveLength(1);
        expect(res.messages[0].role).toBe('user');
        expect(res.messages[0].content.type).toBe('text');
        expect(res.messages[0].content.text).toContain('alle aktiven Streams');
    });

    it('prompt-Handler nennt den übergebenen path', async () => {
        makeService().createServer();
        const res = await registry.prompts.stream_status_report.handler({ path: 'cam1' });
        expect(res.messages[0].content.text).toContain('cam1');
    });
});

describe('McpService — buildToolsPreview()', () => {
    it('liefert die Vorschau-Form mit allen Tools und Prompt stream_status_report', () => {
        const preview = makeService().buildToolsPreview();
        expect(preview.tools).toHaveLength(MCP_TOOLS.length);
        expect(preview.tools[0].name).toBe('ping');
        expect(preview.tools[0].description).toBe(PING_DESCRIPTION);
        expect(preview.tools[0].enabled).toBe(true);
        expect(preview.prompts).toHaveLength(1);
        expect(preview.prompts[0].name).toBe('stream_status_report');
        expect(preview.prompts[0].enabled).toBe(true);
        expect(preview.prompts[0].argsSchema).toBeDefined();
    });

    it('baut Schemas als JSON Schema (draft-2020-12)', () => {
        const preview = makeService().buildToolsPreview();
        const schema = preview.tools[0].schema;
        expect(schema.$schema).toContain('2020-12');
        expect(schema.type).toBe('object');
        expect(schema.properties).toEqual({});
    });

    it('listet deaktivierte Tools mit enabled:false auf (für die UI)', () => {
        const preview = makeService({ mcpToolOverrides: { ping: { enabled: false } } }).buildToolsPreview();
        expect(preview.tools[0].enabled).toBe(false);
    });

    it('verwendet einen Draft-Override statt der Config', () => {
        const preview = makeService().buildToolsPreview({
            tools: { ping: { enabled: false, description: 'Draft' } },
            prompts: { stream_status_report: { enabled: true, description: 'Draft prompt' } }
        });
        expect(preview.tools[0].enabled).toBe(false);
        expect(preview.tools[0].description).toBe('Draft');
        expect(preview.prompts[0].description).toBe('Draft prompt');
    });
});