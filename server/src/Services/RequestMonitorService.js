import { broadcastToListeners } from '../Utils/listeners.js';
import { throttleTrailing } from '../Utils/throttle.js';
import { noopLogger } from '../Utils/logger.js';

/**
 * Request monitor: ring buffer of the last external HTTP requests (API + MCP)
 * plus client statistics, streamed live via WebSocket (`/requests`).
 *
 * The recording itself is done by the request capture middleware
 * (Utils/requestMonitorMiddleware.js) — this service is the data store:
 *
 *   - `record(entry)` appends a record (cap enforcement: oldest out),
 *     updates the client statistics and broadcasts throttled
 *     (max. 1 per 200 ms, trailing — request bursts do not cause a
 *     message wave) the full snapshot to all listeners.
 *   - `getSnapshot()` returns copies: `{ clients, requests }` — requests
 *     newest-first, clients by `lastAt` newest-first.
 *
 * Client identity: key `${ip||'unknown'}|${userAgent||'unknown'}` — same
 * shape as McpSessionsService. `name`/`version` are resolved best-effort
 * from the snapshot of the (optionally injected) McpSessionsService.
 */
class RequestMonitorService {
    /**
     * @param {object} [opts]
     * @param {import('./MCP/McpSessionsService.js').McpSessionsService} [opts.mcpSessions] - for name resolution (name/version)
     * @param {number} [opts.maxEntries] - cap of the ring buffer (oldest requests fall out)
     * @param {number} [opts.throttleMs] - throttle window for listener broadcasts
     * @param {Logger} [opts.logger]
     */
    constructor({ mcpSessions = null, maxEntries = 200, throttleMs = 200, logger } = {}) {
        this.label = '[RequestMonitor]';
        this.logger = logger || noopLogger();
        this.mcpSessions = mcpSessions;
        this.maxEntries = maxEntries;
        this.entries = []; // ring buffer, oldest-first (append + trim)
        this.clients = new Map(); // key (ip|userAgent) -> stats record
        this.listeners = new Set(); // (snapshot: object) => void
        this.nextId = 1;
        // Throttled: max. one broadcast per throttleMs, with trailing emit
        // (like McpSessionsService/DashboardService).
        this.emitChange = throttleTrailing(() => this.doEmit(), throttleMs);
    }

    /** Starts the monitor. No timer needed: recording is event-driven. Idempotent. */
    start() {}

    /** Stops the monitor: cancels the pending broadcast and removes all listeners. Idempotent. */
    stop() {
        this.emitChange.cancel();
        this.listeners.clear();
    }

    /**
     * Records a captured request (cap enforcement: oldest out),
     * updates the client statistics and triggers a throttled
     * broadcast.
     * @param {object} entry
     * @param {string} entry.clientKey - `${ip||'unknown'}|${userAgent||'unknown'}`
     * @param {string} [entry.ip] - source IP (for the client statistics)
     * @param {string} [entry.userAgent] - user agent (for the client statistics)
     * @param {string} entry.method - HTTP method
     * @param {string} entry.path - pathname (without query)
     * @param {number} entry.status - HTTP status code of the response
     * @param {number} entry.durationMs - duration in ms (middleware entry to finish)
     * @param {string} [entry.at] - ISO timestamp (default: now)
     * @param {string|null} [entry.rpcMethod] - JSON-RPC method (MCP), else null
     * @param {string|null} [entry.requestPreview] - truncated, masked request body
     * @param {string|null} [entry.responsePreview] - truncated, masked response body
     * @param {boolean} [entry.streamed] - true for text/event-stream (no body preview)
     * @param {boolean} [entry.truncated] - true if a preview was truncated
     * @returns {object} the recorded record (incl. assigned `id`)
     */
    record(entry) {
        const record = {
            id: this.nextId++,
            clientKey: entry.clientKey,
            method: entry.method,
            path: entry.path,
            status: entry.status,
            durationMs: entry.durationMs,
            at: entry.at || new Date().toISOString(),
            rpcMethod: entry.rpcMethod ?? null,
            requestPreview: entry.requestPreview ?? null,
            responsePreview: entry.responsePreview ?? null,
            streamed: !!entry.streamed,
            truncated: !!entry.truncated
        };

        this.entries.push(record);
        if (this.entries.length > this.maxEntries) {
            this.entries.splice(0, this.entries.length - this.maxEntries);
        }

        this.#touchClient(record.clientKey, entry.ip, entry.userAgent);
        this.emitChange();
        return record;
    }

    /**
     * Upsert client statistics (new client or activity). Name/version
     * are resolved best-effort from the McpSessionsService snapshot
     * (MCP clients send their client info at initialize).
     * @param {string} clientKey
     * @param {string} [ip]
     * @param {string} [userAgent]
     */
    #touchClient(clientKey, ip, userAgent) {
        const now = new Date().toISOString();
        let client = this.clients.get(clientKey);
        if (!client) {
            client = {
                key: clientKey,
                ip: ip || '',
                userAgent: userAgent || '',
                name: '',
                version: '',
                requests: 0,
                firstSeen: now,
                lastAt: now
            };
            this.clients.set(clientKey, client);
        }
        client.requests += 1;
        client.lastAt = now;

        if (this.mcpSessions) {
            try {
                const session = (this.mcpSessions.getSnapshot()?.sessions || []).find((s) => s.key === clientKey);
                if (session) {
                    if (session.name) client.name = session.name;
                    if (session.version) client.version = session.version;
                }
            } catch {
                // Name resolution is best-effort — errors must not break the monitor.
            }
        }
    }

    /**
     * Snapshot for WS clients and tests: copies (mutation does not change
     * internal records), requests newest-first, clients by lastAt newest-first.
     * @returns {{ clients: object[], requests: object[] }}
     */
    getSnapshot() {
        const requests = [...this.entries].reverse().map((e) => ({ ...e }));
        const clients = [...this.clients.values()]
            .map((c) => ({ ...c }))
            .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
        return { clients, requests };
    }

    /**
     * Subscribe a listener (payload: full snapshot `{ clients, requests }`).
     * Listener errors are isolated during the broadcast (Utils/listeners).
     * @param {(snapshot: object) => void} fn
     * @returns {() => void} unsubscribe function
     */
    addListener(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    /** Actual broadcast to all listeners (errors per listener isolated). */
    doEmit() {
        broadcastToListeners(this.listeners, this.getSnapshot(), { logger: this.logger, label: this.label });
    }
}

export { RequestMonitorService };