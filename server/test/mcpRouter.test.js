import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import { createServer } from 'node:net';
import { McpRouter } from '../src/Router/McpRouter.js';
import { McpService } from '../src/Services/McpService.js';
import { noopLogger } from '../src/Utils/logger.js';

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
 * Builds an Express app with the MCP router (incl. JSON body parsing as in
 * the real server) and starts it on a free port.
 * @param {object} config - Config attrs (mcpEnabled, mcpPath, mcpAllowedHosts)
 * @param {{ touch: Function }} [mcpSessions] - optional fake session tracker
 *   (passed as the 4th argument to McpRouter; omitted → no tracking)
 * @returns {Promise<{ port: number, close: () => Promise<void> }>}
 */
async function startApp(config, mcpSessions = null) {
    const app = express();
    app.use(express.json());
    const mcpService = new McpService({ logger: noopLogger() });
    const mcpRouter = new McpRouter(config, mcpService, noopLogger(), mcpSessions);
    app.use(mcpRouter.router);
    // Anything the MCP router does not serve should be visible as 404.
    app.use((req, res) => res.status(404).json({ code: 'not_found' }));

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
 * Sends an HTTP request with an explicit Host header (node:http instead of
 * fetch, so the Host header is set deterministically).
 * @param {number} port
 * @param {{ method?: string, path?: string, host?: string, body?: object }} opts
 * @returns {Promise<{ status: number, headers: http.IncomingHttpHeaders, text: string }>}
 */
function request(port, { method = 'POST', path = '/mcp', host = '127.0.0.1', body } = {}) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const headers = {
            host,
            // The MCP streamable HTTP handler requires this Accept negotiation
            // (otherwise 406 Not Acceptable).
            accept: 'application/json, text/event-stream'
        };
        if (payload !== undefined) {
            headers['content-type'] = 'application/json';
            headers['content-length'] = Buffer.byteLength(payload);
        }
        const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        });
        req.on('error', reject);
        if (payload !== undefined) req.write(payload);
        req.end();
    });
}

const initializeBody = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'vitest', version: '0' }
    }
};

describe('McpRouter — Pfad-Konfiguration', () => {
    let app;

    afterAll(async () => {
        await app?.close();
    });

    it('bindet den Endpoint unter config.mcpPath (Default /mcp)', async () => {
        app = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [] });
        const res = await request(app.port, { body: initializeBody });
        expect(res.status).toBe(200);
    });

    it('nutzt einen konfigurierten Custom-Pfad; der Default-Pfad ist dann frei', async () => {
        const custom = await startApp({ mcpEnabled: true, mcpPath: '/mcp-custom', mcpAllowedHosts: [] });
        try {
            const hit = await request(custom.port, { path: '/mcp-custom', body: initializeBody });
            expect(hit.status).toBe(200);
            const miss = await request(custom.port, { path: '/mcp', body: initializeBody });
            expect(miss.status).toBe(404);
        } finally {
            await custom.close();
        }
    });

    it('lehnt mit 404 ab, wenn mcpEnabled false ist', async () => {
        const disabled = await startApp({ mcpEnabled: false, mcpPath: '/mcp', mcpAllowedHosts: [] });
        try {
            const res = await request(disabled.port, { body: initializeBody });
            expect(res.status).toBe(404);
        } finally {
            await disabled.close();
        }
    });
});

describe('McpRouter — Runtime-Änderungen (mcpEnabled / mcpAllowedHosts)', () => {
    let app;

    afterAll(async () => {
        await app?.close();
    });

    it('deaktiviert und reaktiviert den Endpoint zur Laufzeit (mcpEnabled)', async () => {
        const config = { mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [] };
        app = await startApp(config);

        const enabled = await request(app.port, { body: initializeBody });
        expect(enabled.status).toBe(200);

        config.mcpEnabled = false;
        const disabled = await request(app.port, { body: initializeBody });
        expect(disabled.status).toBe(404);

        config.mcpEnabled = true;
        const again = await request(app.port, { body: initializeBody });
        expect(again.status).toBe(200);
    });

    it('wendet die Host-Allowlist zur Laufzeit an (mcpAllowedHosts)', async () => {
        const config = { mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [] };
        app = await startApp(config);

        const open = await request(app.port, { host: 'irgendwas.example', body: initializeBody });
        expect(open.status).toBe(200);

        config.mcpAllowedHosts = ['mcp.example'];
        const blocked = await request(app.port, { host: 'anderer.example', body: initializeBody });
        expect(blocked.status).toBe(403);

        const allowed = await request(app.port, { host: 'mcp.example', body: initializeBody });
        expect(allowed.status).toBe(200);

        config.mcpAllowedHosts = [];
        const openAgain = await request(app.port, { host: 'anderer.example', body: initializeBody });
        expect(openAgain.status).toBe(200);
    });
});

describe('McpRouter — Host-Allowlist', () => {
    let app;

    afterAll(async () => {
        await app?.close();
    });

    it('lässt jeden Host durch, wenn die Allowlist leer ist', async () => {
        app = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [] });
        const res = await request(app.port, { host: 'irgendwas.example', body: initializeBody });
        expect(res.status).toBe(200);
    });

    it('erlaubt den gelisteten Host (exakt, ohne Port)', async () => {
        const allowed = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: ['mcp.example'] });
        try {
            const res = await request(allowed.port, { host: 'mcp.example', body: initializeBody });
            expect(res.status).toBe(200);
        } finally {
            await allowed.close();
        }
    });

    it('erlaubt den gelisteten Host auch mit Port (Port-Striping)', async () => {
        const allowed = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: ['mcp.example'] });
        try {
            const res = await request(allowed.port, { host: 'mcp.example:8443', body: initializeBody });
            expect(res.status).toBe(200);
        } finally {
            await allowed.close();
        }
    });

    it('verweigert einen nicht gelisteten Host mit 403', async () => {
        const restricted = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: ['mcp.example'] });
        try {
            const res = await request(restricted.port, { host: 'bösartig.example', body: initializeBody });
            expect(res.status).toBe(403);
            expect(res.text).toContain('Host not allowed');
        } finally {
            await restricted.close();
        }
    });

    it('verweigert auch Subdomains eines gelisteten Hosts', async () => {
        const restricted = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: ['mcp.example'] });
        try {
            const res = await request(restricted.port, { host: 'evil.mcp.example', body: initializeBody });
            expect(res.status).toBe(403);
        } finally {
            await restricted.close();
        }
    });

    it('ist case-insensitive (Host-Header und Allowlist)', async () => {
        const allowed = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: ['MCP.Example'] });
        try {
            const res = await request(allowed.port, { host: 'mcp.example:9000', body: initializeBody });
            expect(res.status).toBe(200);
        } finally {
            await allowed.close();
        }
    });
});

describe('McpRouter — MCP-Antwort (End-to-End, echtes SDK)', () => {
    let app;

    afterAll(async () => {
        await app?.close();
    });

    it('antwortet auf initialize mit serverInfo.name = mediamtx-mcp', async () => {
        app = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [] });
        const res = await request(app.port, { body: initializeBody });
        expect(res.status).toBe(200);
        // The handler answers with JSON or SSE depending on content negotiation.
        expect(res.text).toContain('mediamtx-mcp');
    });
});

describe('McpRouter — Client-Tracking', () => {
    it('trackt einen initialize-Client mit legacy params.clientInfo', async () => {
        const touch = vi.fn();
        const app = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [] }, { touch });
        try {
            const res = await request(app.port, { body: initializeBody });
            expect(res.status).toBe(200);
            expect(touch).toHaveBeenCalledTimes(1);
            expect(touch).toHaveBeenCalledWith(expect.objectContaining({
                host: '127.0.0.1',
                clientInfo: { name: 'vitest', version: '0' }
            }));
        } finally {
            await app.close();
        }
    });

    it('bevorzugt die moderne clientInfo aus params._meta gegenüber dem Legacy-Feld', async () => {
        const touch = vi.fn();
        const app = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [] }, { touch });
        try {
            const body = {
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: '2025-06-18',
                    capabilities: {},
                    clientInfo: { name: 'legacy', version: '1' },
                    _meta: {
                        'io.modelcontextprotocol/clientInfo': { name: 'modern', version: '9' }
                    }
                }
            };
            await request(app.port, { body });
            expect(touch).toHaveBeenCalledTimes(1);
            expect(touch).toHaveBeenCalledWith(expect.objectContaining({
                clientInfo: { name: 'modern', version: '9' }
            }));
        } finally {
            await app.close();
        }
    });

    it('trackt auch Requests ohne JSON-Body (clientInfo null)', async () => {
        const touch = vi.fn();
        const app = await startApp({ mcpEnabled: true, mcpPath: '/mcp', mcpAllowedHosts: [] }, { touch });
        try {
            await request(app.port, { method: 'GET' });
            expect(touch).toHaveBeenCalledTimes(1);
            expect(touch).toHaveBeenCalledWith(expect.objectContaining({ clientInfo: null }));
        } finally {
            await app.close();
        }
    });
});