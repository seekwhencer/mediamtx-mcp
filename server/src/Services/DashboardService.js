import { broadcastToListeners } from '../Utils/listeners.js';
import { throttleTrailing } from '../Utils/throttle.js';
import { noopLogger } from '../Utils/logger.js';

/**
 * Aggregates the live status for the dashboard and broadcasts updates.
 *
 * The dashboard (client) does NOT poll: it receives a snapshot over the
 * WebSocket (/dashboard) upon connecting and then updates whenever
 * something changes. The data shape is identical to GET /api/status → `data`
 * (shared aggregation via StatusService):
 *
 *   { version, started, paths, metrics, mcp: { …, sessions, count }, degraded, error? }
 *
 * Snapshot freshness:
 *   - Event-driven: McpSessionsService reports client changes →
 *     immediate refresh (throttled to max. 1 per 300 ms, trailing —
 *    request bursts do not cause a refresh wave).
 *   - Periodic: refresh timer keeps paths/metrics fresh (default 10 s,
 *     analogous to the previous frontend polling).
 */
class DashboardService {
    /**
     * @param {object} [params] - Service dependencies
     * @param {StatusService} [params.statusService] - status aggregation (same shape as /api/status)
     * @param {McpSessionsService} [params.mcpSessions] - session changes as refresh trigger
     * @param {Logger} [params.logger] - logger instance
     * @param {number} [params.refreshIntervalMs] - periodic refresh interval
     */
    constructor({ statusService = null, mcpSessions = null, logger, refreshIntervalMs = 10 * 1000 } = {}) {
        this.label = '[Dashboard]';
        this.logger = logger || noopLogger();
        this.statusService = statusService;
        this.mcpSessions = mcpSessions;
        this.refreshIntervalMs = refreshIntervalMs;
        this.listeners = new Set(); // (payload: string) => void
        this.timer = null;
        this._unsubMcp = null;
        this.lastSnapshot = null;
        // Throttle session changes: a request burst leads to at most one
        // refresh per 300 ms (trailing emit, like McpSessionsService).
        this._onSessionChange = throttleTrailing(() => {
            this.refresh().catch((err) => this.logger.error(this.label, `refresh failed: ${err.message}`));
        }, 300);
    }

    /**
     * Starts: subscribes to MCP session changes, builds the initial snapshot
     * and starts the periodic refresh timer. Idempotent.
     */
    start() {
        if (this.timer) return;
        this._unsubMcp = this.mcpSessions?.addListener(this._onSessionChange) ?? null;
        this.refresh().catch((err) => this.logger.error(this.label, `initial refresh failed: ${err.message}`));
        this.timer = setInterval(() => {
            this.refresh().catch((err) => this.logger.error(this.label, `refresh failed: ${err.message}`));
        }, this.refreshIntervalMs);
        if (this.timer.unref) this.timer.unref();
    }

    /** Stops timer + subscription and removes all listeners. Idempotent. */
    stop() {
        this._unsubMcp?.();
        this._unsubMcp = null;
        this._onSessionChange.cancel();
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.listeners.clear();
    }

    /**
     * Builds a snapshot and broadcasts it as a JSON string
     * `{ type: 'update', data: <snapshot> }` to all listeners.
     * Build errors are not swallowed: they propagate to the caller
     * (logged there); the previous snapshot is preserved.
     * @returns {Promise<object>} the built snapshot
     */
    async refresh() {
        const snap = await this.statusService.buildSnapshot();
        this.lastSnapshot = snap;
        const payload = JSON.stringify({ type: 'update', data: snap });
        broadcastToListeners(this.listeners, payload, { logger: this.logger, label: this.label });
        return snap;
    }

    /**
     * Current snapshot (for new WS clients). Builds a fresh one if needed
     * (the periodic refresh keeps lastSnapshot fresh anyway).
     * @returns {Promise<object>}
     */
    async getSnapshot() {
        if (this.lastSnapshot) return this.lastSnapshot;
        return this.statusService.buildSnapshot();
    }

    /**
     * Subscribe a listener (payload: JSON string `{ type: 'update', data }`).
     * Listener errors are isolated during the broadcast (Utils/listeners).
     * @param {(payload: string) => void} fn
     * @returns {() => void} unsubscribe function
     */
    addListener(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }
}

export { DashboardService };