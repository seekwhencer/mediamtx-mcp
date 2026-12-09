import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Config } from '../src/Config.js';
import { Server } from '../src/Server.js';
import { noopLogger } from '../src/Utils/logger.js';

/**
 * DashboardWebSocket integration test: upgrade routing on /dashboard
 * (via the real router-registry pattern), protocol on connect
 * (`{ type: 'snapshot' }`) and on MCP session changes
 * (`{ type: 'update' }`), rejection of unknown paths + shutdown close.
 */

let dir;
let configPath;
let server;
let port;

/** Finds a free port on localhost (for the test server). */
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

beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mediamtx-mcp-dashboard-ws-'));
    configPath = join(dir, 'config.json');
    port = await getFreePort();
    writeFileSync(configPath, JSON.stringify({ serverPort: port }), 'utf8');
    const config = new Config({ CONFIG_PATH: configPath }, noopLogger());
    server = new Server(config, noopLogger());
    await server.start();
});

afterAll(async () => {
    // Remove the signal handlers of the test instance again
    process.removeListener('SIGTERM', server.shutdown);
    process.removeListener('SIGINT', server.shutdown);
    server.router?.dashboardWebSocket?.close();
    server.httpServer.closeAllConnections();
    await new Promise((resolve) => server.httpServer.close(resolve));
    rmSync(dir, { recursive: true, force: true });
});

/** Connects to /dashboard; returns client + collected messages. */
async function connectDashboard() {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/dashboard`);
    const messages = [];
    ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
    await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
    });
    return { ws, messages };
}

/** Waits until at least `count` messages have arrived. */
async function waitForMessages(messages, count, { timeoutMs = 5000 } = {}) {
    const start = Date.now();
    while (messages.length < count) {
        if (Date.now() - start > timeoutMs) {
            throw new Error(`waitForMessages: Timeout nach ${messages.length}/${count} Nachrichten`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return messages;
}

describe('DashboardWebSocket — /dashboard (Integration)', () => {
    it('Upgrade auf /dashboard wird angenommen; Connect liefert { type: "snapshot" }', async () => {
        const { ws, messages } = await connectDashboard();
        try {
            await waitForMessages(messages, 1);
            const msg = messages[0];
            expect(msg.type).toBe('snapshot');

            // Data shape identical to GET /api/status → data (here without
            // upstream services → degraded).
            const data = msg.data;
            expect(data.version).toBeNull();
            expect(typeof data.started).toBe('string');
            expect(Number.isNaN(Date.parse(data.started))).toBe(false);
            expect(data.paths).toEqual({ total: 0, online: 0, available: 0 });
            expect(data.metrics).toEqual({ throughputInBps: 0, throughputOutBps: 0, readers: 0 });
            expect(typeof data.mcp.tools).toBe('number');
            expect(typeof data.mcp.prompts).toBe('number');
            expect(data.mcp.enabled).toBe(true);
            expect(data.mcp.path).toBe('/mcp');
            expect(data.mcp.sessions).toEqual([]);
            expect(data.mcp.count).toBe(0);
            expect(data.degraded).toBe(true);
            expect(data.error.code).toBe('internal_error');
        } finally {
            ws.close();
        }
    });

    it('MCP-Session-Änderung → { type: "update" } mit frischem Snapshot', async () => {
        const { ws, messages } = await connectDashboard();
        try {
            await waitForMessages(messages, 1);
            expect(messages[0].type).toBe('snapshot');

            server.router.mcpSessions.touch({ ip: '10.1.2.3', userAgent: 'vitest-dashboard' });
            await waitForMessages(messages, 2);

            const update = messages[1];
            expect(update.type).toBe('update');
            expect(update.data.mcp.count).toBe(1);
            expect(update.data.mcp.sessions[0].userAgent).toBe('vitest-dashboard');
        } finally {
            ws.close();
        }
    });

    it('Upgrade auf unbekannten Pfad → abgelehnt (kein WS-Open)', async () => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/unbekannt`);
        try {
            await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('kein Open und kein Error')), 3000);
                ws.once('open', () => {
                    clearTimeout(timeout);
                    reject(new Error('Upgrade hätte abgelehnt werden müssen'));
                });
                ws.once('error', () => {
                    clearTimeout(timeout);
                    resolve();
                });
            });
        } finally {
            ws.close();
        }
    });

    it('close() beendet verbundene Clients (Shutdown darf nicht hängen)', async () => {
        const { ws } = await connectDashboard();
        const closed = new Promise((resolve) => ws.once('close', resolve));
        server.router.dashboardWebSocket.close();
        await closed;
    });
});