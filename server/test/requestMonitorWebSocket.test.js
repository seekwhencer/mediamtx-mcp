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
 * RequestMonitorWebSocket integration test: upgrade routing on /requests
 * (via the real router-registry pattern), protocol on connect
 * (`{ type: 'snapshot' }`) and on new records (`{ type: 'update' }`),
 * end-to-end via a real API request (middleware mount) as well as
 * rejection of unknown paths + shutdown close.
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
    dir = mkdtempSync(join(tmpdir(), 'mediamtx-mcp-request-ws-'));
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
    server.router?.requestMonitorWebSocket?.close();
    server.router?.requestMonitorService?.stop();
    server.httpServer.closeAllConnections();
    await new Promise((resolve) => server.httpServer.close(resolve));
    rmSync(dir, { recursive: true, force: true });
});

/** Connects to /requests; returns client + collected messages. */
async function connectRequests() {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/requests`);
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

describe('RequestMonitorWebSocket — /requests (Integration)', () => {
    it('Upgrade auf /requests wird angenommen; Connect liefert { type: "snapshot" } mit leerem Monitor', async () => {
        const { ws, messages } = await connectRequests();
        try {
            await waitForMessages(messages, 1);
            const msg = messages[0];
            expect(msg.type).toBe('snapshot');
            expect(msg.data.clients).toEqual([]);
            expect(msg.data.requests).toEqual([]);
        } finally {
            ws.close();
        }
    });

    it('neuer Record → { type: "update" } mit dem vollständigen Snapshot (neuester Record zuerst)', async () => {
        const { ws, messages } = await connectRequests();
        try {
            await waitForMessages(messages, 1);
            expect(messages[0].type).toBe('snapshot');

            server.router.requestMonitorService.record({
                clientKey: '10.9.8.7|vitest-request-ws',
                ip: '10.9.8.7',
                userAgent: 'vitest-request-ws',
                method: 'POST',
                path: '/api/echo',
                status: 201,
                durationMs: 12,
                rpcMethod: null,
                requestPreview: '{"a":1}',
                responsePreview: null,
                streamed: false,
                truncated: false
            });
            await waitForMessages(messages, 2);

            const update = messages[1];
            expect(update.type).toBe('update');
            expect(update.data.requests).toHaveLength(1);
            const record = update.data.requests[0];
            expect(record.clientKey).toBe('10.9.8.7|vitest-request-ws');
            expect(record.method).toBe('POST');
            expect(record.path).toBe('/api/echo');
            expect(record.status).toBe(201);
            expect(record.durationMs).toBe(12);
            expect(typeof record.id).toBe('number');
            expect(Number.isNaN(Date.parse(record.at))).toBe(false);
            expect(update.data.clients).toHaveLength(1);
            expect(update.data.clients[0].requests).toBe(1);
        } finally {
            ws.close();
        }
    });

    it('Ende-zu-Ende: echter API-Request (Middleware-Mount) → update mit dem erfassten Record', async () => {
        const { ws, messages } = await connectRequests();
        try {
            await waitForMessages(messages, 1);

            const res = await fetch(`http://127.0.0.1:${port}/api/status`);
            expect(res.status).toBe(200);

            // Snapshot + exactly one update (the API request; throttled emit).
            await waitForMessages(messages, 2);
            const update = messages[1];
            expect(update.type).toBe('update');
            const record = update.data.requests.find((r) => r.path === '/api/status');
            expect(record).toBeDefined();
            expect(record.method).toBe('GET');
            expect(record.status).toBe(200);
            expect(typeof record.durationMs).toBe('number');
            expect(record.durationMs).toBeGreaterThanOrEqual(0);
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
        const { ws } = await connectRequests();
        const closed = new Promise((resolve) => ws.once('close', resolve));
        server.router.requestMonitorWebSocket.close();
        await closed;
    });
});