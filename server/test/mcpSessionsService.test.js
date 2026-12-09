import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { McpSessionsService } from '../src/Services/MCP/McpSessionsService.js';
import { noopLogger } from '../src/Utils/logger.js';

/**
 * McpSessionsService tests: client tracking (touch/sweep), snapshot,
 * listener broadcast and lifecycle (start/stop).
 */

let service;

beforeEach(() => {
    service = new McpSessionsService({ logger: noopLogger() });
});

afterEach(() => {
    service.stop();
});

describe('McpSessionsService — touch()', () => {
    it('legt einen neuen Client mit vollständigem Record an und gibt true zurück', () => {
        const isNew = service.touch({
            ip: '10.0.0.1',
            host: 'mcp.example',
            userAgent: 'my-client/1.0',
            clientInfo: { name: 'my-client', version: '1.0.0' }
        });

        expect(isNew).toBe(true);
        expect(service.clients.size).toBe(1);

        const record = service.clients.get(service.makeKey('10.0.0.1', 'my-client/1.0'));
        expect(record).toMatchObject({
            key: '10.0.0.1|my-client/1.0',
            name: 'my-client',
            version: '1.0.0',
            host: 'mcp.example',
            userAgent: 'my-client/1.0',
            ip: '10.0.0.1',
            requests: 1
        });
        expect(typeof record.firstSeen).toBe('string');
        expect(Number.isNaN(Date.parse(record.firstSeen))).toBe(false);
        expect(typeof record.lastSeen).toBe('string');
        expect(Number.isNaN(Date.parse(record.lastSeen))).toBe(false);
    });

    it('erkennt fehlende IP/User-Agent als "unknown" und leert clientInfo als ""', () => {
        service.touch({});
        const record = service.clients.get('unknown|unknown');
        expect(record).toMatchObject({ key: 'unknown|unknown', name: '', version: '', ip: '', userAgent: '', requests: 1 });
    });

    it('zweiter Touch gleicher Identität: requests++ und lastSeen aktualisiert, gibt false zurück', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'));
            const first = service.touch({ ip: '10.0.0.1', userAgent: 'ua' });
            expect(first).toBe(true);

            const record = service.clients.get('10.0.0.1|ua');
            const oldLastSeen = record.lastSeen;
            // Reset lastSeen manually so the update is visible
            record.lastSeen = '2020-01-01T00:00:00.000Z';

            // Advance the clock by 1 s: makes the timestamp difference
            // deterministic (otherwise both touches fall into the same millisecond).
            vi.setSystemTime(new Date('2024-01-01T00:00:01.000Z'));
            const second = service.touch({ ip: '10.0.0.1', userAgent: 'ua' });
            expect(second).toBe(false);
            expect(record.requests).toBe(2);
            expect(record.lastSeen).not.toBe('2020-01-01T00:00:00.000Z');
            expect(oldLastSeen).not.toBe(record.lastSeen);
            expect(service.clients.size).toBe(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('unterschiedliche User-Agent ergeben getrennte Clients', () => {
        service.touch({ ip: '10.0.0.1', userAgent: 'a' });
        service.touch({ ip: '10.0.0.1', userAgent: 'b' });
        expect(service.clients.size).toBe(2);
    });

    it('clientInfo ohne Name überschreibt den bestehenden Namen nicht; mit Name schon', () => {
        service.touch({ ip: '10.0.0.1', userAgent: 'ua', clientInfo: { name: 'alt', version: '1' } });
        const record = service.clients.get('10.0.0.1|ua');

        // Second touch without clientInfo: name/version stay
        service.touch({ ip: '10.0.0.1', userAgent: 'ua' });
        expect(record.name).toBe('alt');
        expect(record.version).toBe('1');

        // Touch with clientInfo without name: old name stays, version is updated
        service.touch({ ip: '10.0.0.1', userAgent: 'ua', clientInfo: { version: '2' } });
        expect(record.name).toBe('alt');
        expect(record.version).toBe('2');

        // Touch with a new name: overwrites
        service.touch({ ip: '10.0.0.1', userAgent: 'ua', clientInfo: { name: 'neu', version: '3' } });
        expect(record.name).toBe('neu');
        expect(record.version).toBe('3');
    });
});

describe('McpSessionsService — getSnapshot()', () => {
    it('liefert { sessions, count } newest-first nach firstSeen', () => {
        service.touch({ ip: '10.0.0.1', userAgent: 'a' });
        service.touch({ ip: '10.0.0.2', userAgent: 'b' });

        const snap = service.getSnapshot();
        expect(snap.count).toBe(2);
        expect(snap.sessions).toHaveLength(2);

        // Control firstSeen deliberately: b is "newer" than a
        const recA = service.clients.get('10.0.0.1|a');
        const recB = service.clients.get('10.0.0.2|b');
        recA.firstSeen = '2024-01-01T00:00:00.000Z';
        recB.firstSeen = '2024-06-01T00:00:00.000Z';

        const sorted = service.getSnapshot();
        expect(sorted.sessions.map((s) => s.ip)).toEqual(['10.0.0.2', '10.0.0.1']);
    });

    it('liefert Kopien: Mutation des Snapshots ändert interne Records nicht', () => {
        service.touch({ ip: '10.0.0.1', userAgent: 'ua', clientInfo: { name: 'orig' } });
        const snap = service.getSnapshot();
        snap.sessions[0].name = 'manipuliert';
        snap.sessions[0].requests = 999;

        const record = service.clients.get('10.0.0.1|ua');
        expect(record.name).toBe('orig');
        expect(record.requests).toBe(1);
        // The second snapshot is unaffected by this
        expect(service.getSnapshot().sessions[0].name).toBe('orig');
    });
});

describe('McpSessionsService — sweep()', () => {
    it('entfernt inaktive Clients, aktiver bleibt', () => {
        const idle = new McpSessionsService({ logger: noopLogger(), idleTimeoutMs: 10 });
        try {
            idle.touch({ ip: '10.0.0.1', userAgent: 'inaktiv' });
            idle.touch({ ip: '10.0.0.2', userAgent: 'aktiv' });

            // Reset the lastSeen of the inactive client (older than idleTimeoutMs)
            idle.clients.get('10.0.0.1|inaktiv').lastSeen = new Date(Date.now() - 1000).toISOString();

            idle.sweep();

            expect(idle.clients.has('10.0.0.1|inaktiv')).toBe(false);
            expect(idle.clients.has('10.0.0.2|aktiv')).toBe(true);
            expect(idle.getSnapshot().count).toBe(1);
        } finally {
            idle.stop();
        }
    });

    it('entfernt nichts, solange alle Clients aktiv sind', () => {
        service.touch({ ip: '10.0.0.1', userAgent: 'ua' });
        service.sweep();
        expect(service.clients.size).toBe(1);
    });
});

describe('McpSessionsService — Listener', () => {
    it('addListener ruft fn beim Broadcast auf; Unsubscribe deaktiviert ihn', () => {
        const fn = vi.fn();
        const unsubscribe = service.addListener(fn);

        service.doEmit();
        expect(fn).toHaveBeenCalledTimes(1);

        unsubscribe();
        service.doEmit();
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it('Fehler eines Listeners werden isoliert (andere Listener bleiben unberührt)', () => {
        const ok = vi.fn();
        service.addListener(() => {
            throw new Error('kaputt');
        });
        service.addListener(ok);

        expect(() => service.doEmit()).not.toThrow();
        expect(ok).toHaveBeenCalledTimes(1);
    });

    it('touch() stößt einen gedrosselten Broadcast an (erster Call sofort, Folge-Calls trailing)', () => {
        vi.useFakeTimers();
        try {
            const fn = vi.fn();
            service.addListener(fn);

            // First call: last=0 → immediate emit (no trailing needed)
            service.touch({ ip: '10.0.0.1', userAgent: 'ua' });
            expect(fn).toHaveBeenCalledTimes(1);

            // Second call immediately afterwards: throttled, no emit yet
            service.touch({ ip: '10.0.0.2', userAgent: 'ua' });
            expect(fn).toHaveBeenCalledTimes(1);

            // After the throttle window: trailing emit with the latest call
            vi.advanceTimersByTime(300);
            expect(fn).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('McpSessionsService — Lifecycle', () => {
    it('start() setzt den Sweep-Timer (idempotent), stop() räumt ihn ab', () => {
        service.start();
        expect(service.timer).not.toBeNull();

        // Idempotent: a second start() does not create a second timer
        service.start();
        expect(service.timer).not.toBeNull();

        service.stop();
        expect(service.timer).toBeNull();
    });

    it('stop() entfernt alle Listener', () => {
        const fn = vi.fn();
        service.addListener(fn);
        service.stop();

        expect(service.listeners.size).toBe(0);
        service.doEmit();
        expect(fn).not.toHaveBeenCalled();
    });

    it('stop() cancelt einen ausstehenden trailing-Broadcast (emitChange.cancel())', () => {
        vi.useFakeTimers();
        try {
            const fn = vi.fn();
            service.addListener(fn);

            // First touch: immediate emit, second touch schedules trailing emit (+300ms)
            service.touch({ ip: '10.0.0.1', userAgent: 'ua' });
            expect(fn).toHaveBeenCalledTimes(1);
            service.touch({ ip: '10.0.0.2', userAgent: 'ua' });

            service.stop();
            vi.advanceTimersByTime(1000);
            // The pending trailing emit was cancelled — no second call
            expect(fn).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });
});