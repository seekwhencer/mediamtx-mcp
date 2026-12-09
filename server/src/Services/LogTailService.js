import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { noopLogger } from '../Utils/logger.js';

// MediaMTX line: "YYYY/MM/DD HH:MM:SS LEVEL message" (separator / or -)
// Levels: DBG, INF, WAR, ERR, FTL (WRN as fallback for other loggers).
const LINE_RE = /^(\d{4}[/-]\d{2}[/-]\d{2} \d{2}:\d{2}:\d{2})\s+(DBG|INF|WAR|WRN|ERR|FTL)\s+([\s\S]*)$/;

/**
 * Parses a MediaMTX log line.
 * @param {string} raw
 * @returns {{ ts: string, level: string, message: string, raw: string } | null} null = no level match (continuation)
 */
function parseLine(raw) {
    const m = LINE_RE.exec(raw);
    if (!m) return null;
    return { ts: m[1], level: m[2], message: m[3], raw };
}

/**
 * Manages ONE permanent `tail -f` process on the MediaMTX log file.
 * Parses stdout, keeps a ring buffer (history) and broadcasts to listeners.
 *
 * If the log file does not exist yet at start (e.g. Docker race: the
 * MediaMTX container writes only later), the service waits in
 * `waitDelayMs` intervals for it to appear and then starts automatically.
 *
 * Continuation lines (no level prefix, e.g. stacktraces) are appended to
 * the last line (`update` event instead of `line` event).
 */
class LogTailService {
    /**
     * @param {object} [params] - Service dependencies
     * @param {Config} [params.config] - config (mediamtxLogPath)
     * @param {Logger} [params.logger] - logger instance
     * @param {number} [params.maxBuffer] - ring buffer size (lines)
     * @param {number} [params.restartDelayMs] - restart delay after process exit
     * @param {number} [params.waitDelayMs] - check interval until the log file appears
     */
    constructor({ config, logger, maxBuffer = 1000, restartDelayMs = 2000, waitDelayMs = 2000 } = {}) {
        this.config = config || null;
        this.label = '[LogTailService]';
        this.logger = logger || noopLogger();
        this.maxBuffer = maxBuffer;
        this.restartDelayMs = restartDelayMs;
        this.waitDelayMs = waitDelayMs;

        this.proc = null;
        this.buffer = [];          // ring buffer: last maxBuffer lines (history)
        this.listeners = new Set(); // (line, kind) => void — WebSocket clients
        this.partial = '';          // incomplete line (chunk boundary)
        this.stopped = false;
        this.restartTimer = null;
        this.waitTimer = null;      // interval check for the still-missing log file
    }

    /** Log path (resolved relative to the CWD) or null if not configured. */
    resolveLogPath() {
        const p = this.config?.mediamtxLogPath;
        return p ? resolve(p) : null;
    }

    /**
     * Starts the tail process. No-op if already active or already waiting.
     * If the file is (still) missing, the service waits in intervals until
     * it appears (see `#spawnOrWait`).
     */
    start() {
        if (this.proc || this.waitTimer) return; // already active or waiting
        this.stopped = false;
        const logPath = this.resolveLogPath();
        if (!logPath) {
            this.logger.log(this.label, 'mediamtxLogPath nicht gesetzt — Log-Tail deaktiviert');
            return;
        }
        this.#spawnOrWait(logPath, /* withHistory */ true);
    }

    /**
     * Restarts the tail (on config change to mediamtxLogPath):
     * terminates the old process, starts a new one WITHOUT history playback
     * (the ring buffer is preserved; replicating the last lines would
     * create duplicates). If the file is (still) missing, the service
     * waits for it to appear analogously to `start()`.
     */
    restart() {
        if (this.stopped) return;
        this.#killProcess();
        const logPath = this.resolveLogPath();
        if (!logPath) {
            this.logger.log(this.label, 'mediamtxLogPath nicht gesetzt — Log-Tail deaktiviert');
            return;
        }
        this.#spawnOrWait(logPath, /* withHistory */ false);
    }

    /**
     * Starts `tail` when the file exists — otherwise schedules a
     * `waitDelayMs` interval that waits for it to appear and then
     * starts. Covers the case where the log file does not exist yet at
     * service start (e.g. Docker race: the mediamtx container
     * writes only later).
     * @param {string} logPath - resolved path to the log file
     * @param {boolean} withHistory - history playback on (re)start
     */
    #spawnOrWait(logPath, withHistory) {
        if (existsSync(logPath)) {
            this.spawnTail(logPath, withHistory);
            return;
        }
        this.logger.warn(this.label, `Log-Datei existiert nicht (${logPath}) — warte in ${this.waitDelayMs} ms-Intervallen auf das Erscheinen`);
        this.waitTimer = setInterval(() => {
            if (this.stopped) {
                this.#clearWaitTimer();
                return;
            }
            if (existsSync(logPath)) {
                this.#clearWaitTimer();
                this.logger.log(this.label, `Log-Datei erschienen (${logPath}) — tail startet`);
                this.spawnTail(logPath, withHistory);
            }
        }, this.waitDelayMs);
    }

    /**
     * Spawns the tail process: `tail -n 500 -f` (start, with history playback
     * of the last 500 lines) or `tail -n 0 -f` (restart, WITHOUT
     * replay — a bare `tail -f` would replay the last 10 lines and
     * create duplicates in the ring buffer).
     */
    spawnTail(logPath, withHistory) {
        const args = withHistory ? ['-n', '500', '-f', logPath] : ['-n', '0', '-f', logPath];
        this.proc = spawn('tail', args, { stdio: ['ignore', 'pipe', 'pipe'] });
        const spawned = this.proc;
        this.proc.stdout.setEncoding('utf8');
        this.proc.stdout.on('data', (chunk) => this.handleData(chunk));
        this.proc.stderr.on('data', (chunk) => {
            const msg = chunk.toString().trim();
            if (msg) this.logger.error(this.label, `tail stderr: ${msg}`);
        });
        this.proc.on('error', (err) => {
            this.logger.error(this.label, `tail spawn error: ${err.message}`);
        });
        this.proc.on('exit', (code, signal) => {
            this.logger.log(this.label, `tail beendet (code=${code}, signal=${signal})`);
            // Stale handler (process already replaced by restart()/stop())?
            if (this.proc !== spawned) return;
            this.proc = null;
            if (this.stopped) return;
            if (!existsSync(logPath)) {
                this.logger.warn(this.label, `Log-Datei fehlt (${logPath}) — kein Neustart`);
                return;
            }
            this.logger.log(this.label, `tail-Neustart in ${this.restartDelayMs} ms`);
            this.restartTimer = setTimeout(() => this.spawnTail(logPath, false), this.restartDelayMs);
        });
        this.logger.log(this.label, `tail gestartet: tail ${args.join(' ')}`);
    }

    /** stdout chunk → split into lines (buffer partial) → parse → buffer + broadcast. */
    handleData(chunk) {
        this.partial += chunk;
        const parts = this.partial.split('\n');
        this.partial = parts.pop(); // keep the last (possibly incomplete) piece
        for (const raw of parts) {
            if (raw === '') continue;
            this.ingest(raw);
        }
    }

    /**
     * Ingest one complete line.
     * - Level match → new line (push, `line` event).
     * - No match   → continuation (stacktrace etc.): extend the last line (`update` event).
     */
    ingest(raw) {
        const parsed = parseLine(raw);
        if (parsed) {
            this.push(parsed);
            return;
        }
        if (this.buffer.length > 0) {
            const last = this.buffer[this.buffer.length - 1];
            const updated = { ...last, message: `${last.message}\n${raw}`, raw: `${last.raw}\n${raw}` };
            this.buffer[this.buffer.length - 1] = updated;
            this.emit(updated, 'update');
            return;
        }
        this.push({ ts: null, level: null, message: raw, raw });
    }

    /** Put a line into the ring buffer + broadcast to all listeners. */
    push(line) {
        this.buffer.push(line);
        if (this.buffer.length > this.maxBuffer) this.buffer.shift();
        this.emit(line, 'line');
    }

    /** Broadcast to all listeners (errors per listener isolated). */
    emit(line, kind) {
        for (const listener of this.listeners) {
            try {
                listener(line, kind);
            } catch (err) {
                this.logger.error(this.label, `broadcast fehlgeschlagen: ${err.message}`);
            }
        }
    }

    /** History (copy of the ring buffer) for new clients. */
    getHistory() {
        return this.buffer.slice();
    }

    /**
     * Most recent lines from the ring buffer (for the MCP tool in Phase 5).
     * @param {object} [opts]
     * @param {string} [opts.level] - only this level (e.g. 'ERR'; exact match)
     * @param {number} [opts.count] - max. count (default 100)
     * @returns {Array<{ ts: string|null, level: string|null, message: string, raw: string }>}
     */
    getRecent({ level, count = 100 } = {}) {
        let lines = this.buffer;
        if (level) {
            const wanted = String(level).toUpperCase();
            lines = lines.filter((l) => l.level === wanted);
        }
        const n = Number.isInteger(count) && count > 0 ? count : 100;
        return lines.slice(-n);
    }

    /** Subscribe a listener. Returns an unsubscribe function. */
    addListener(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    /** Stops the wait interval for the still-missing log file. */
    #clearWaitTimer() {
        if (this.waitTimer) {
            clearInterval(this.waitTimer);
            this.waitTimer = null;
        }
    }

    /** Kills the tail process and all timers (incl. restart/wait timers). */
    #killProcess() {
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
        }
        this.#clearWaitTimer();
        if (this.proc) {
            this.proc.kill('SIGTERM');
            this.proc = null;
        }
    }

    /** Stops the tail process and cleans up all listeners (on server shutdown). */
    stop() {
        this.stopped = true;
        this.#killProcess();
        this.listeners.clear();
    }
}

export { LogTailService, parseLine };