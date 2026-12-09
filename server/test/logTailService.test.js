import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LogTailService, parseLine } from '../src/Services/LogTailService.js';
import { noopLogger } from '../src/Utils/logger.js';

let dir;
/** All services created in a test (stopped in afterEach). */
let services;

/** MediaMTX-like log line. */
const LINE = (level, message) => `2024-01-01 12:00:00 ${level} ${message}`;

/** Polls the predicate until true or timeout. */
async function waitFor(predicate, timeoutMs = 3000, stepMs = 25) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (predicate()) return true;
        await new Promise((r) => setTimeout(r, stepMs));
    }
    return false;
}

/** Creates a service against a fresh temp log file (with optional opts). */
function makeService(config = {}, opts = {}) {
    const service = new LogTailService({ config, logger: noopLogger(), ...opts });
    services.push(service);
    return service;
}

/** Creates a log file in the temp directory and fills it with lines. */
function makeLogFile(lines) {
    const file = join(dir, 'mediamtx.log');
    writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : LINE(...l))).join('\n') + '\n', 'utf8');
    return file;
}

afterEach(() => {
    for (const service of services) service.stop();
    services = [];
    rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mediamtx-mcp-logtail-'));
    services = [];
});

describe('parseLine()', () => {
    it('parst Level, Timestamp und Message', () => {
        expect(parseLine('2024-01-01 12:00:00 INF mediamtx 1.12.0 starting')).toEqual({
            ts: '2024-01-01 12:00:00',
            level: 'INF',
            message: 'mediamtx 1.12.0 starting',
            raw: '2024-01-01 12:00:00 INF mediamtx 1.12.0 starting'
        });
    });

    it('akzeptiert / und - als Datums-Trennzeichen sowie alle Level', () => {
        expect(parseLine('2024/01/01 12:00:00 DBG debug').level).toBe('DBG');
        expect(parseLine('2024-01-01 12:00:00 WAR warn').level).toBe('WAR');
        expect(parseLine('2024-01-01 12:00:00 WRN wrn').level).toBe('WRN');
        expect(parseLine('2024-01-01 12:00:00 ERR err').level).toBe('ERR');
        expect(parseLine('2024-01-01 12:00:00 FTL fatal').level).toBe('FTL');
    });

    it('liefert null für Fortsetzungszeilen (kein Level-Prefix)', () => {
        expect(parseLine('    at foo.js:1:2')).toBeNull();
        expect(parseLine('beliebiger Text')).toBeNull();
    });
});

describe('LogTailService — Start-Bedingungen', () => {
    it('startet nicht ohne konfigurierten LogPath', () => {
        const service = makeService({});
        service.start();
        expect(service.proc).toBeNull();
    });

    it('wartet statt zu starten, wenn die Logdatei noch nicht existiert (kein proc)', () => {
        const service = makeService({ mediamtxLogPath: join(dir, 'missing.log') });
        service.start();
        expect(service.proc).toBeNull();
        expect(service.waitTimer).not.toBeNull(); // waits for the file to appear
    });

    it('startet den tail, sobald die fehlende Logdatei erscheint (Warte-Intervall)', async () => {
        const file = join(dir, 'late.log');
        const events = [];
        const service = makeService({ mediamtxLogPath: file }, { waitDelayMs: 50 });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();
        expect(service.proc).toBeNull();

        // File is created only after the start (Docker race simulation).
        await new Promise((r) => setTimeout(r, 100));
        writeFileSync(file, `${LINE('INF', 'spaetes Startsignal')}\n`, 'utf8');

        expect(await waitFor(() => events.some((e) => e.line.message === 'spaetes Startsignal'))).toBe(true);
        expect(service.waitTimer).toBeNull(); // Waiting ended after the file appeared
    });

    it('stop() bricht das Warten ab — kein SPAWN nach späterem Erscheinen der Datei', async () => {
        const file = join(dir, 'never.log');
        const events = [];
        const service = makeService({ mediamtxLogPath: file }, { waitDelayMs: 50 });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();
        service.stop();
        expect(service.waitTimer).toBeNull();

        writeFileSync(file, `${LINE('INF', 'zu spaet')}\n`, 'utf8');
        await new Promise((r) => setTimeout(r, 200));
        expect(events).toHaveLength(0);
        expect(service.proc).toBeNull();
    });

    it('startet nicht, wenn bereits aktiv', () => {
        const file = makeLogFile([['INF', 'erste Zeile']]);
        const service = makeService({ mediamtxLogPath: file });
        service.start();
        const proc = service.proc;
        expect(proc).not.toBeNull();
        service.start();
        expect(service.proc).toBe(proc);
    });
});

describe('LogTailService — echter Datei-Tail', () => {
    it('empfängt existente Zeilen mit korrekt extrahiertem Level (History)', async () => {
        const file = makeLogFile([
            ['INF', 'mediamtx 1.12.0 starting'],
            ['ERR', 'boom: connection refused'],
            ['WAR', 'slow client']
        ]);
        const events = [];
        const service = makeService({ mediamtxLogPath: file });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();

        expect(await waitFor(() => events.length >= 3)).toBe(true);
        expect(events[0]).toMatchObject({ kind: 'line', line: { level: 'INF', message: 'mediamtx 1.12.0 starting' } });
        expect(events[1].line).toMatchObject({ level: 'ERR', message: 'boom: connection refused' });
        expect(events[2].line).toMatchObject({ level: 'WAR', message: 'slow client' });
        expect(events[0].line.ts).toBe('2024-01-01 12:00:00');
    });

    it('empfängt nachträglich angehängte Zeilen live', async () => {
        const file = makeLogFile([['INF', 'start']]);
        const events = [];
        const service = makeService({ mediamtxLogPath: file });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();
        expect(await waitFor(() => events.length >= 1)).toBe(true);

        appendFileSync(file, `${LINE('INF', 'neue Verbindung')}\n`, 'utf8');
        expect(await waitFor(() => events.some((e) => e.line.message === 'neue Verbindung'))).toBe(true);
    });

    it('hängt Fortsetzungszeilen an die letzte Zeile an (update-Event)', async () => {
        const file = makeLogFile([['ERR', 'exception aufgetreten']]);
        const events = [];
        const service = makeService({ mediamtxLogPath: file });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();
        expect(await waitFor(() => events.length >= 1)).toBe(true);

        appendFileSync(file, '    at module.js:42\n', 'utf8');
        expect(await waitFor(() => events.length >= 2)).toBe(true);

        const update = events[1];
        expect(update.kind).toBe('update');
        expect(update.line.message).toBe('exception aufgetreten\n    at module.js:42');
        expect(update.line.raw).toBe(`${LINE('ERR', 'exception aufgetreten')}\n    at module.js:42`);
        // Buffer contains the merged line (no separate line).
        expect(service.getHistory()).toHaveLength(1);
    });

    it('begrenzt den Ring-Buffer auf maxBuffer Zeilen (älteste fallen raus)', async () => {
        const file = makeLogFile([['INF', 'zeile a'], ['INF', 'zeile b'], ['INF', 'zeile c'], ['INF', 'zeile d'], ['INF', 'zeile e']]);
        const events = [];
        const service = makeService({ mediamtxLogPath: file }, { maxBuffer: 3 });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();

        expect(await waitFor(() => events.length >= 5)).toBe(true);
        expect(service.getHistory()).toHaveLength(3);
        expect(service.getHistory().map((l) => l.message)).toEqual(['zeile c', 'zeile d', 'zeile e']);
    });

    it('getRecent liefert die letzten Zeilen, optional nach Level gefiltert', async () => {
        const file = makeLogFile([
            ['INF', 'erste'],
            ['ERR', 'zweite'],
            ['INF', 'dritte']
        ]);
        const service = makeService({ mediamtxLogPath: file });
        service.start();
        expect(await waitFor(() => service.getHistory().length >= 3)).toBe(true);

        expect(service.getRecent({ level: 'ERR' }).map((l) => l.message)).toEqual(['zweite']);
        expect(service.getRecent({ count: 2 }).map((l) => l.message)).toEqual(['zweite', 'dritte']);
        expect(service.getRecent({ level: 'ERR', count: 10 })).toHaveLength(1);
        expect(service.getRecent()).toHaveLength(3);
        expect(service.getRecent({ count: 0 })).toHaveLength(3); // invalid → default 100
    });

    it('broadcast-Fehler eines Listeners isolieren die anderen', async () => {
        const file = makeLogFile([['INF', 'wichtig']]);
        const errors = [];
        const logger = { ...noopLogger(), error: (...args) => errors.push(args) };
        const service = new LogTailService({ config: { mediamtxLogPath: file }, logger });
        services.push(service);
        let receivedByGoodListener = 0;
        service.addListener(() => {
            throw new Error('Listener explodiert');
        });
        service.addListener(() => {
            receivedByGoodListener += 1;
        });
        service.start();

        expect(await waitFor(() => receivedByGoodListener >= 1)).toBe(true);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some((args) => String(args.join(' ')).includes('Listener explodiert'))).toBe(true);
    });
});

describe('LogTailService — stop() und Auto-Restart', () => {
    it('stop() beendet den tail-Prozess (SIGTERM) und räumt Listener', async () => {
        const file = makeLogFile([['INF', 'start']]);
        const events = [];
        const service = makeService({ mediamtxLogPath: file });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();
        expect(await waitFor(() => events.length >= 1)).toBe(true);

        const pid = service.proc.pid;
        expect(pid).toBeGreaterThan(0);
        service.stop();

        expect(service.proc).toBeNull();
        // Process is really dead.
        expect(await waitFor(() => {
            try {
                process.kill(pid, 0);
                return false;
            } catch {
                return true;
            }
        })).toBe(true);

        // After stop() no lines arrive anymore (listeners cleared + process dead).
        const count = events.length;
        appendFileSync(file, `${LINE('INF', 'nach stop')}\n`, 'utf8');
        await new Promise((r) => setTimeout(r, 300));
        expect(events.length).toBe(count);
    });

    it('startet den tail nach einem unerwarteten Process-Exit automatisch neu', async () => {
        const file = makeLogFile([['INF', 'vor dem Crash']]);
        const events = [];
        const service = makeService({ mediamtxLogPath: file }, { restartDelayMs: 100 });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();
        expect(await waitFor(() => events.length >= 1)).toBe(true);

        // Kill the process hard (simulates a crash) → exit handler schedules a restart.
        const oldPid = service.proc.pid;
        service.proc.kill('SIGKILL');
        expect(await waitFor(() => service.proc !== null && service.proc.pid !== oldPid)).toBe(true);
        // The new tail needs a moment until the EOF seek; append only then.
        await new Promise((r) => setTimeout(r, 200));

        appendFileSync(file, `${LINE('INF', 'nach dem Restart')}\n`, 'utf8');
        expect(await waitFor(() => events.some((e) => e.line.message === 'nach dem Restart'))).toBe(true);
    });

    it('restart() neuert den Prozess ohne History-Replay (keine Duplikate im Buffer)', async () => {
        const file = makeLogFile([['INF', 'zeile eins']]);
        const events = [];
        const service = makeService({ mediamtxLogPath: file });
        service.addListener((line, kind) => events.push({ line, kind }));
        service.start();
        expect(await waitFor(() => events.length >= 1)).toBe(true);

        service.restart();
        expect(await waitFor(() => service.proc !== null)).toBe(true);
        // The new tail needs a moment until the EOF seek; append only then.
        await new Promise((r) => setTimeout(r, 200));

        // old process dead, new line received, buffer without duplicates
        appendFileSync(file, `${LINE('INF', 'zeile zwei')}\n`, 'utf8');
        expect(await waitFor(() => events.some((e) => e.line.message === 'zeile zwei'))).toBe(true);
        const messages = service.getHistory().map((l) => l.message);
        expect(messages.filter((m) => m === 'zeile eins')).toHaveLength(1);
        expect(messages).toContain('zeile zwei');
    });
});