import { broadcastToListeners } from '../../Utils/listeners.js';
import { throttleTrailing } from '../../Utils/throttle.js';
import { noopLogger } from '../../Utils/logger.js';

/**
 * Tracks connected MCP clients (systems at the MCP endpoint).
 *
 * The MCP SDK runs stateless (no session IDs), so clients are recognized
 * by their identity: source IP + user agent (both available on every
 * request). During the `initialize` request the client info (name +
 * version) is captured as well.
 *
 * A client counts as connected while it is active. After an inactivity
 * duration (idle timeout) it is removed.
 *
 * Broadcasts changes to listeners (dashboard WebSocket), so the dashboard
 * updates live without polling.
 */
class McpSessionsService {
    /**
     * @param {object} [opts]
     * @param {Logger} [opts.logger]
     * @param {number} [opts.idleTimeoutMs] - remove client after this inactivity
     * @param {number} [opts.sweepIntervalMs] - how often to sweep for inactive clients
     */
    constructor({ logger, idleTimeoutMs = 5 * 60 * 1000, sweepIntervalMs = 30 * 1000 } = {}) {
        this.label = '[McpSessions]';
        this.logger = logger || noopLogger();
        this.idleTimeoutMs = idleTimeoutMs;
        this.sweepIntervalMs = sweepIntervalMs;
        this.clients = new Map(); // key (ip|userAgent) -> record
        this.listeners = new Set(); // () => void
        this.timer = null;
        // Throttled: max. one broadcast per 300ms, with trailing emit, so
        // request bursts do not lead to too many messages.
        this.emitChange = throttleTrailing(() => this.doEmit(), 300);
    }

    /** Starts the idle sweep timer. */
    start() {
        if (this.timer) return;
        this.timer = setInterval(() => this.sweep(), this.sweepIntervalMs);
        if (this.timer.unref) this.timer.unref();
    }

    /** Stops the timers and removes all listeners. */
    stop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.emitChange.cancel();
        this.listeners.clear();
    }

    /** Identity key from IP + user agent. */
    makeKey(ip, userAgent) {
        return `${ip || 'unknown'}|${userAgent || 'unknown'}`;
    }

    /**
     * Upsert client (new client or activity).
     * @returns {boolean} true if a NEW client was added
     */
    touch({ ip, host = '', userAgent = '', clientInfo = null }) {
        const key = this.makeKey(ip, userAgent);
        const now = new Date().toISOString();
        const existing = this.clients.get(key);
        const record = existing || {
            key,
            name: clientInfo?.name || '',
            version: clientInfo?.version || '',
            host,
            userAgent,
            ip: ip || '',
            firstSeen: now,
            requests: 0
        };
        if (clientInfo) {
            record.name = clientInfo.name || record.name;
            record.version = clientInfo.version || record.version;
        }
        record.lastSeen = now;
        record.requests += 1;
        this.clients.set(key, record);

        if (!existing) {
            this.logger.log(this.label, `Client verbunden: ${record.name || record.userAgent || ip} (${this.clients.size} aktiv)`);
        }
        this.emitChange();
        return !existing;
    }

    /** Removes inactive clients. */
    sweep() {
        const now = Date.now();
        let changed = false;
        for (const [key, rec] of this.clients) {
            const last = Date.parse(rec.lastSeen);
            if (Number.isFinite(last) && now - last > this.idleTimeoutMs) {
                this.clients.delete(key);
                changed = true;
                this.logger.log(this.label, `Client inaktiv entfernt: ${rec.name || rec.userAgent || rec.ip}`);
            }
        }
        if (changed) this.emitChange();
    }

    /** Snapshot for the dashboard. */
    getSnapshot() {
        const sessions = [...this.clients.values()].map((r) => ({ ...r }));
        sessions.sort((a, b) => (a.firstSeen < b.firstSeen ? 1 : -1));
        return { sessions, count: sessions.length };
    }

    /** Subscribe a listener. Returns an unsubscribe function. */
    addListener(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    /** Actual broadcast to all listeners (errors per listener isolated). */
    doEmit() {
        broadcastToListeners(this.listeners, undefined, { logger: this.logger, label: this.label });
    }
}

export { McpSessionsService };