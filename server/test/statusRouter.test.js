import { describe, it, expect, vi, afterAll } from 'vitest';
import express from 'express';
import http from 'node:http';
import { createServer } from 'node:net';
import { StatusRouter } from '../src/Router/StatusRouter.js';
import { noopLogger } from '../src/Utils/logger.js';

/**
 * StatusRouter tests (Phase 5): GET /api/status shape (ok + degraded).
 */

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
 * Builds an Express app with the StatusRouter and starts it.
 * @param {object} deps - StatusRouter dependencies
 * @returns {Promise<{ port: number, close: () => Promise<void> }>}
 */
async function startApp(deps) {
    const app = express();
    const statusRouter = new StatusRouter({ logger: noopLogger(), ...deps });
    app.use(statusRouter.router);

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

/** GET /api/status → { status, body }. */
async function getStatus(port) {
    const res = await fetch(`http://127.0.0.1:${port}/api/status`);
    return { status: res.status, body: await res.json() };
}

/** Full metrics snapshot (like MetricsService.buildSnapshot()). */
function makeSnapshot() {
    return {
        ts: new Date().toISOString(),
        totals: {
            pathsOnline: 1,
            pathsAvailable: 1,
            readers: 3,
            bytesReceived: 1000,
            bytesSent: 2000,
            throughputInBps: 1500.5,
            throughputOutBps: 2500.25,
            framesInError: 0
        },
        paths: [{ name: 'cam1', state: 'ready' }, { name: 'cam2', state: 'idle' }],
        protocols: {},
        forwardDests: []
    };
}

describe('StatusRouter — GET /api/status (ok)', () => {
    let app;

    afterAll(async () => {
        await app?.close();
    });

    it('liefert die definierte Format-Form mit degraded:false', async () => {
        app = await startApp({
            mediaMTXService: { info: vi.fn(async () => ({ status: 200, data: { version: 'v1.12.2' } })) },
            metricsService: { fetchSnapshot: vi.fn(async () => makeSnapshot()) },
            mcpService: { getCounts: () => ({ tools: 27, prompts: 1 }) }
        });

        const { status, body } = await getStatus(app.port);
        expect(status).toBe(200);
        expect(body.success).toBe(true);

        const data = body.data;
        expect(data.version).toBe('v1.12.2');
        expect(typeof data.started).toBe('string');
        expect(Number.isNaN(Date.parse(data.started))).toBe(false);
        expect(data.paths).toEqual({ total: 2, online: 1, available: 1 });
        expect(data.metrics).toEqual({ throughputInBps: 1500.5, throughputOutBps: 2500.25, readers: 3 });
        // Without Config/mcpSessions: enabled false, default path, empty session list
        expect(data.mcp).toEqual({ tools: 27, prompts: 1, enabled: false, path: '/mcp', sessions: [], count: 0 });
        expect(data.degraded).toBe(false);
        expect(data.error).toBeUndefined();
    });

    it('liefert ohne Services degraded:true mit internal_error statt 500', async () => {
        const bare = await startApp({});
        try {
            const { status, body } = await getStatus(bare.port);
            expect(status).toBe(200);
            expect(body.success).toBe(true);
            expect(body.data.degraded).toBe(true);
            expect(body.data.error.code).toBe('internal_error');
            expect(body.data.version).toBeNull();
            expect(body.data.paths).toEqual({ total: 0, online: 0, available: 0 });
            expect(body.data.mcp).toEqual({ tools: 0, prompts: 0, enabled: false, path: '/mcp', sessions: [], count: 0 });
        } finally {
            await bare.close();
        }
    });
});

describe('StatusRouter — GET /api/status (degraded)', () => {
    it('Upstream-Fehler der MediaMTX-API → degraded:true + upstream_unreachable', async () => {
        const app = await startApp({
            mediaMTXService: {
                info: vi.fn(async () => {
                    const err = new Error('connect ECONNREFUSED');
                    err.code = 'upstream_unreachable';
                    throw err;
                })
            },
            metricsService: { fetchSnapshot: vi.fn(async () => makeSnapshot()) }
        });
        try {
            const { status, body } = await getStatus(app.port);
            expect(status).toBe(200);
            expect(body.data.degraded).toBe(true);
            expect(body.data.error.code).toBe('upstream_unreachable');
            // Metrics are still present (section error isolated).
            expect(body.data.paths.total).toBe(2);
            expect(body.data.version).toBeNull();
        } finally {
            await app.close();
        }
    });

    it('Upstream-Timeout → degraded:true + upstream_timeout', async () => {
        const app = await startApp({
            mediaMTXService: { info: vi.fn(async () => ({ status: 200, data: { version: 'v1.0.0' } })) },
            metricsService: {
                fetchSnapshot: vi.fn(async () => {
                    const err = new Error('timeout');
                    err.code = 'upstream_timeout';
                    throw err;
                })
            }
        });
        try {
            const { status, body } = await getStatus(app.port);
            expect(status).toBe(200);
            expect(body.data.degraded).toBe(true);
            expect(body.data.error.code).toBe('upstream_timeout');
            expect(body.data.version).toBe('v1.0.0');
        } finally {
            await app.close();
        }
    });

    it('Non-2xx der MediaMTX-API → degraded:true + upstream_unreachable', async () => {
        const app = await startApp({
            mediaMTXService: { info: vi.fn(async () => ({ status: 503, data: { error: 'service unavailable' } })) },
            metricsService: { fetchSnapshot: vi.fn(async () => makeSnapshot()) }
        });
        try {
            const { status, body } = await getStatus(app.port);
            expect(status).toBe(200);
            expect(body.data.degraded).toBe(true);
            expect(body.data.error.code).toBe('upstream_unreachable');
        } finally {
            await app.close();
        }
    });
});

describe('StatusRouter — MCP-Session-Tracking', () => {
    it('gibt Sessions/Count aus dem mcpSessions-Snapshot durch (inkl. enabled/path aus Config)', async () => {
        const sessions = [
            { key: '10.0.0.1|claude', name: 'claude', version: '1', host: 'h', userAgent: 'claude', ip: '10.0.0.1', firstSeen: '2024-01-02T00:00:00.000Z', lastSeen: '2024-01-02T00:00:00.000Z', requests: 3 }
        ];
        const app = await startApp({
            config: { mcpEnabled: true, mcpPath: '/mcp-live' },
            mediaMTXService: { info: vi.fn(async () => ({ status: 200, data: { version: 'v1.12.2' } })) },
            metricsService: { fetchSnapshot: vi.fn(async () => makeSnapshot()) },
            mcpService: { getCounts: () => ({ tools: 27, prompts: 1 }) },
            mcpSessions: { getSnapshot: () => ({ sessions, count: 1 }) }
        });
        try {
            const { status, body } = await getStatus(app.port);
            expect(status).toBe(200);
            expect(body.data.mcp).toEqual({
                tools: 27,
                prompts: 1,
                enabled: true,
                path: '/mcp-live',
                sessions,
                count: 1
            });
        } finally {
            await app.close();
        }
    });

    it('ohne mcpSessions: data.mcp.sessions = [] und count = 0', async () => {
        const app = await startApp({
            config: { mcpEnabled: true, mcpPath: '/mcp' },
            mediaMTXService: { info: vi.fn(async () => ({ status: 200, data: { version: 'v1.12.2' } })) },
            metricsService: { fetchSnapshot: vi.fn(async () => makeSnapshot()) },
            mcpService: { getCounts: () => ({ tools: 5, prompts: 2 }) }
        });
        try {
            const { status, body } = await getStatus(app.port);
            expect(status).toBe(200);
            expect(body.data.mcp.sessions).toEqual([]);
            expect(body.data.mcp.count).toBe(0);
            expect(body.data.mcp.enabled).toBe(true);
            expect(body.data.mcp.path).toBe('/mcp');
        } finally {
            await app.close();
        }
    });
});