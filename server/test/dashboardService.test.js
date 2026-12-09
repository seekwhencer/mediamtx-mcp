import { describe, it, expect, vi } from 'vitest';
import { DashboardService } from '../src/Services/DashboardService.js';
import { StatusService } from '../src/Services/StatusService.js';
import { McpSessionsService } from '../src/Services/MCP/McpSessionsService.js';
import { noopLogger } from '../src/Utils/logger.js';

/**
 * DashboardService tests: snapshot shape (identical to GET /api/status → data),
 * event-driven + periodic refresh, error isolation, stop()-cleanup.
 */

/** Waits (real timers) until the predicate holds; throws on timeout. */
async function waitFor(predicate, { timeoutMs = 3000, intervalMs = 20 } = {}) {
    const start = Date.now();
    while (!predicate()) {
        if (Date.now() - start > timeoutMs) throw new Error('waitFor: Timeout');
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
}

/** Full metrics snapshot (like MetricsService.buildSnapshot()). */
function makeMetricsSnapshot() {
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

/**
 * Builds the harness: real McpSessionsService + StatusService with fakes
 * (the same dependencies as the StatusRouter).
 * @param {object} [overrides] - Overrides for the StatusService raw dependencies
 */
function makeHarness(overrides = {}) {
    const mcpSessions = new McpSessionsService({ logger: noopLogger() });
    const statusService = new StatusService({
        config: { mcpEnabled: true, mcpPath: '/mcp' },
        logger: noopLogger(),
        mediaMTXService: { info: async () => ({ status: 200, data: { version: 'v1.12.2' } }) },
        metricsService: { fetchSnapshot: async () => makeMetricsSnapshot() },
        mcpService: { getCounts: () => ({ tools: 27, prompts: 1 }) },
        mcpSessions,
        ...overrides
    });
    return { mcpSessions, statusService };
}

describe('DashboardService — Snapshot-Form', () => {
    it('getSnapshot liefert exakt die /api/status-Datenform', async () => {
        const { mcpSessions, statusService } = makeHarness();
        mcpSessions.touch({ ip: '10.0.0.1', userAgent: 'claude', clientInfo: { name: 'claude', version: '1.0' } });
        const dashboard = new DashboardService({ statusService, mcpSessions, logger: noopLogger() });
        try {
            const snap = await dashboard.getSnapshot();
            expect(snap.version).toBe('v1.12.2');
            expect(typeof snap.started).toBe('string');
            expect(Number.isNaN(Date.parse(snap.started))).toBe(false);
            expect(snap.paths).toEqual({ total: 2, online: 1, available: 1 });
            expect(snap.metrics).toEqual({ throughputInBps: 1500.5, throughputOutBps: 2500.25, readers: 3 });
            expect(snap.mcp.tools).toBe(27);
            expect(snap.mcp.prompts).toBe(1);
            expect(snap.mcp.enabled).toBe(true);
            expect(snap.mcp.path).toBe('/mcp');
            expect(snap.mcp.count).toBe(1);
            expect(snap.mcp.sessions[0].name).toBe('claude');
            expect(snap.degraded).toBe(false);
            expect(snap.error).toBeUndefined();
        } finally {
            dashboard.stop();
        }
    });

    it('Upstream-Fehler → degraded:true + error (analog /api/status)', async () => {
        const { statusService } = makeHarness({
            mediaMTXService: {
                info: async () => {
                    const err = new Error('connect ECONNREFUSED');
                    err.code = 'upstream_unreachable';
                    throw err;
                }
            }
        });
        const dashboard = new DashboardService({ statusService, logger: noopLogger() });
        try {
            const snap = await dashboard.getSnapshot();
            expect(snap.degraded).toBe(true);
            expect(snap.error.code).toBe('upstream_unreachable');
            expect(snap.version).toBeNull();
            // Metrics are still present (section error isolated).
            expect(snap.paths.total).toBe(2);
        } finally {
            dashboard.stop();
        }
    });

    it('ohne Services → degraded:true + internal_error', async () => {
        const statusService = new StatusService({ logger: noopLogger() });
        const dashboard = new DashboardService({ statusService, logger: noopLogger() });
        try {
            const snap = await dashboard.getSnapshot();
            expect(snap.degraded).toBe(true);
            expect(snap.error.code).toBe('internal_error');
            expect(snap.version).toBeNull();
            expect(snap.mcp.sessions).toEqual([]);
            expect(snap.mcp.count).toBe(0);
        } finally {
            dashboard.stop();
        }
    });
});

describe('DashboardService — Refresh-Trigger', () => {
    it('MCP-Session-Änderung → Listener erhält { type: "update" } mit frischem Snapshot', async () => {
        const { mcpSessions, statusService } = makeHarness();
        const dashboard = new DashboardService({ statusService, mcpSessions, logger: noopLogger() });
        const payloads = [];
        dashboard.addListener((payload) => payloads.push(JSON.parse(payload)));
        try {
            dashboard.start();
            // Initial refresh broadcasts once.
            await waitFor(() => payloads.length >= 1);
            expect(payloads[0].type).toBe('update');
            expect(payloads[0].data.mcp.count).toBe(0);

            // Session change → throttled refresh (300 ms trailing per stage).
            mcpSessions.touch({ ip: '10.0.0.2', userAgent: 'kilo' });
            await waitFor(() => payloads.length >= 2);
            const update = payloads[1];
            expect(update.type).toBe('update');
            expect(update.data.mcp.count).toBe(1);
            expect(update.data.mcp.sessions[0].userAgent).toBe('kilo');
        } finally {
            dashboard.stop();
        }
    });

    it('periodischer Refresh hält den Snapshot frisch (ohne Events)', async () => {
        const { statusService } = makeHarness();
        const dashboard = new DashboardService({ statusService, logger: noopLogger(), refreshIntervalMs: 50 });
        const payloads = [];
        dashboard.addListener((payload) => payloads.push(JSON.parse(payload)));
        try {
            dashboard.start();
            await waitFor(() => payloads.length >= 2);
            expect(payloads[1].type).toBe('update');
            expect(payloads[1].data.version).toBe('v1.12.2');
        } finally {
            dashboard.stop();
        }
    });
});

describe('DashboardService — Fehler-Isolation', () => {
    it('Snapshot-Bau-Fehler wird geloggt; vorheriger Snapshot bleibt erhalten', async () => {
        const logger = { ...noopLogger(), error: vi.fn() };
        let failing = true;
        const statusService = {
            buildSnapshot: vi.fn(async () => {
                if (failing) throw new Error('boom');
                return { version: 'v1.0.0', started: new Date().toISOString(), degraded: false };
            })
        };
        const dashboard = new DashboardService({ statusService, logger, refreshIntervalMs: 10 * 1000 });
        const payloads = [];
        dashboard.addListener((payload) => payloads.push(payload));
        try {
            dashboard.start();
            await waitFor(() => logger.error.mock.calls.length >= 1);
            expect(payloads).toHaveLength(0);
            expect(dashboard.lastSnapshot).toBeNull();

            failing = false;
            const snap = await dashboard.refresh();
            expect(snap.version).toBe('v1.0.0');
            expect(payloads).toHaveLength(1);
            expect(dashboard.lastSnapshot.version).toBe('v1.0.0');
        } finally {
            dashboard.stop();
        }
    });

    it('Listener-Fehler werden isoliert (weitere Listenerempfänger + Refresh laufen weiter)', async () => {
        const { statusService } = makeHarness();
        const dashboard = new DashboardService({ statusService, logger: noopLogger() });
        const payloads = [];
        try {
            dashboard.addListener(() => {
                throw new Error('kaputter Listener');
            });
            dashboard.addListener((payload) => payloads.push(payload));
            await dashboard.refresh();
            expect(payloads).toHaveLength(1);
            expect(dashboard.lastSnapshot).toBeTruthy();
        } finally {
            dashboard.stop();
        }
    });
});

describe('DashboardService — stop()', () => {
    it('räumt Timer, Session-Subscription und Listener auf', async () => {
        const { mcpSessions, statusService } = makeHarness();
        const dashboard = new DashboardService({ statusService, mcpSessions, logger: noopLogger(), refreshIntervalMs: 50 });
        const payloads = [];
        dashboard.addListener((payload) => payloads.push(payload));
        dashboard.start();
        await waitFor(() => payloads.length >= 1);

        dashboard.stop();
        const countAfterStop = payloads.length;
        expect(dashboard.timer).toBeNull();
        expect(dashboard.listeners.size).toBe(0);

        // Periodic refresh + session-triggered refresh stay off.
        mcpSessions.touch({ ip: '10.0.0.3', userAgent: 'nach-stop' });
        await new Promise((resolve) => setTimeout(resolve, 450));
        expect(payloads.length).toBe(countAfterStop);
        expect(mcpSessions.listeners.size).toBe(0);
    });

    it('stop() ist idempotent', () => {
        const { statusService } = makeHarness();
        const dashboard = new DashboardService({ statusService, logger: noopLogger() });
        dashboard.start();
        dashboard.stop();
        expect(() => dashboard.stop()).not.toThrow();
    });
});