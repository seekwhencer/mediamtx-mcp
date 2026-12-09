import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RequestMonitorService } from '../src/Services/RequestMonitorService.js';
import { McpSessionsService } from '../src/Services/MCP/McpSessionsService.js';
import { noopLogger } from '../src/Utils/logger.js';

/**
 * RequestMonitorService tests: record→snapshot (newest-first), cap enforcement,
 * client statistics (counter/lastAt/name resolution), listener + unsubscribe,
 * throttled broadcast (fake timers) and stop()-cleanup.
 */

let service;

beforeEach(() => {
    service = new RequestMonitorService({ logger: noopLogger() });
});

afterEach(() => {
    service.stop();
});

/** Minimal record for record(). */
function makeEntry(overrides = {}) {
    return {
        clientKey: '10.0.0.1|ua',
        ip: '10.0.0.1',
        userAgent: 'ua',
        method: 'GET',
        path: '/api/status',
        status: 200,
        durationMs: 5,
        ...overrides
    };
}

describe('RequestMonitorService — record() / getSnapshot()', () => {
    it('liefert den vollständigen Record mitDefaults (rpcMethod/Previews null, Flags false)', () => {
        const record = service.record(makeEntry());
        expect(record.id).toBe(1);
        expect(record.clientKey).toBe('10.0.0.1|ua');
        expect(record.method).toBe('GET');
        expect(record.path).toBe('/api/status');
        expect(record.status).toBe(200);
        expect(record.durationMs).toBe(5);
        expect(Number.isNaN(Date.parse(record.at))).toBe(false);
        expect(record.rpcMethod).toBeNull();
        expect(record.requestPreview).toBeNull();
        expect(record.responsePreview).toBeNull();
        expect(record.streamed).toBe(false);
        expect(record.truncated).toBe(false);
    });

    it('ids sind fortlaufend; Snapshot ist newest-first', () => {
        service.record(makeEntry({ path: '/api/a' }));
        service.record(makeEntry({ path: '/api/b' }));
        service.record(makeEntry({ path: '/api/c' }));

        const snap = service.getSnapshot();
        expect(snap.requests.map((r) => r.path)).toEqual(['/api/c', '/api/b', '/api/a']);
        expect(snap.requests.map((r) => r.id)).toEqual([3, 2, 1]);
    });

    it('Cap-Enforcement: älteste Records fallen raus, newest bleiben', () => {
        const capped = new RequestMonitorService({ logger: noopLogger(), maxEntries: 3 });
        try {
            for (let i = 1; i <= 5; i++) capped.record(makeEntry({ path: `/api/${i}` }));
            const snap = capped.getSnapshot();
            expect(snap.requests).toHaveLength(3);
            expect(snap.requests.map((r) => r.path)).toEqual(['/api/5', '/api/4', '/api/3']);
            // id counting keeps running unaffected
            expect(snap.requests[0].id).toBe(5);
        } finally {
            capped.stop();
        }
    });

    it('liefert Kopien: Mutation des Snapshots ändert interne Records nicht', () => {
        service.record(makeEntry());
        const snap = service.getSnapshot();
        snap.requests[0].status = 999;
        snap.clients[0].requests = 999;

        expect(service.getSnapshot().requests[0].status).toBe(200);
        expect(service.getSnapshot().clients[0].requests).toBe(1);
    });
});

describe('RequestMonitorService — Client-Statistik', () => {
    it('zählt Requests pro Client-Key und aktualisiert lastAt (firstSeen bleibt)', () => {
        service.record(makeEntry({ clientKey: 'a|ua', ip: 'a', userAgent: 'ua' }));
        service.record(makeEntry({ clientKey: 'a|ua', ip: 'a', userAgent: 'ua' }));
        service.record(makeEntry({ clientKey: 'b|ua', ip: 'b', userAgent: 'ua' }));

        const snap = service.getSnapshot();
        expect(snap.clients).toHaveLength(2);
        const a = snap.clients.find((c) => c.key === 'a|ua');
        expect(a).toMatchObject({ key: 'a|ua', ip: 'a', userAgent: 'ua', requests: 2, name: '', version: '' });
        expect(Number.isNaN(Date.parse(a.firstSeen))).toBe(false);
        expect(Number.isNaN(Date.parse(a.lastAt))).toBe(false);
    });

    it('clients sind nach lastAt newest-first sortiert', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'));
            service.record(makeEntry({ clientKey: 'alt|ua', ip: 'alt', userAgent: 'ua' }));
            vi.setSystemTime(new Date('2024-01-01T00:00:01.000Z'));
            service.record(makeEntry({ clientKey: 'neu|ua', ip: 'neu', userAgent: 'ua' }));

            const keys = service.getSnapshot().clients.map((c) => c.key);
            expect(keys).toEqual(['neu|ua', 'alt|ua']);
        } finally {
            vi.useRealTimers();
        }
    });

    it('löst name/version best-effort aus dem McpSessionsService-Snapshot auf', () => {
        const mcpSessions = new McpSessionsService({ logger: noopLogger() });
        try {
            mcpSessions.touch({
                ip: '10.0.0.1',
                userAgent: 'kilo',
                clientInfo: { name: 'kilo', version: '1.2.3' }
            });
            const withSessions = new RequestMonitorService({ mcpSessions, logger: noopLogger() });
            try {
                withSessions.record(makeEntry({ clientKey: '10.0.0.1|kilo', ip: '10.0.0.1', userAgent: 'kilo' }));
                const client = withSessions.getSnapshot().clients.find((c) => c.key === '10.0.0.1|kilo');
                expect(client.name).toBe('kilo');
                expect(client.version).toBe('1.2.3');
            } finally {
                withSessions.stop();
            }
        } finally {
            mcpSessions.stop();
        }
    });

    it('ohne McpSessionsService bleiben name/version leer (kein Fehler)', () => {
        service.record(makeEntry());
        const client = service.getSnapshot().clients[0];
        expect(client.name).toBe('');
        expect(client.version).toBe('');
    });
});

describe('RequestMonitorService — Listener', () => {
    it('addListener erhält den Snapshot beim record(); Unsubscribe deaktiviert ihn', () => {
        const fn = vi.fn();
        const unsubscribe = service.addListener(fn);

        service.record(makeEntry());
        expect(fn).toHaveBeenCalledTimes(1);
        const snap = fn.mock.calls[0][0];
        expect(snap.requests).toHaveLength(1);
        expect(snap.clients).toHaveLength(1);

        unsubscribe();
        service.record(makeEntry());
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it('Fehler eines Listeners werden isoliert (andere Listener bleiben unberührt)', () => {
        const ok = vi.fn();
        service.addListener(() => {
            throw new Error('kaputt');
        });
        service.addListener(ok);

        expect(() => service.record(makeEntry())).not.toThrow();
        expect(ok).toHaveBeenCalledTimes(1);
    });

    it('Broadcast ist gedrosselt: erster record sofort, Folge-records trailing (~200 ms)', () => {
        vi.useFakeTimers();
        try {
            const fn = vi.fn();
            service.addListener(fn);

            // First call: last=0 → immediate emit
            service.record(makeEntry({ path: '/api/1' }));
            expect(fn).toHaveBeenCalledTimes(1);

            // Second call immediately afterwards: throttled, no emit yet
            service.record(makeEntry({ path: '/api/2' }));
            expect(fn).toHaveBeenCalledTimes(1);

            // After the throttle window: trailing emit with the current snapshot
            vi.advanceTimersByTime(200);
            expect(fn).toHaveBeenCalledTimes(2);
            expect(fn.mock.calls[1][0].requests).toHaveLength(2);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('RequestMonitorService — Lifecycle', () => {
    it('stop() entfernt alle Listener', () => {
        const fn = vi.fn();
        service.addListener(fn);
        service.stop();

        expect(service.listeners.size).toBe(0);
        service.doEmit();
        expect(fn).not.toHaveBeenCalled();
    });

    it('stop() cancelt einen ausstehenden trailing-Broadcast', () => {
        vi.useFakeTimers();
        try {
            const fn = vi.fn();
            service.addListener(fn);

            // First record: immediate emit, second schedules trailing emit (+200ms)
            service.record(makeEntry({ path: '/api/1' }));
            expect(fn).toHaveBeenCalledTimes(1);
            service.record(makeEntry({ path: '/api/2' }));

            service.stop();
            vi.advanceTimersByTime(1000);
            expect(fn).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('stop() ist idempotent', () => {
        service.stop();
        expect(() => service.stop()).not.toThrow();
    });
});