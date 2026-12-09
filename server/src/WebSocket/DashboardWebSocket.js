import { WebSocketServer } from 'ws';
import { noopLogger } from '../Utils/logger.js';

/**
 * WebSocket server for the dashboard live status, endpoint `/dashboard`.
 *
 * Runs in noServer mode (like LogsWebSocket): it does NOT attach directly to
 * the httpServer and does not register its own upgrade listener. The
 * upgrade event is routed centrally in the router (Router.setupUpgradeRouting
 * → registerWebSocket('/dashboard', …)). This way it doesn't interfere with
 * Vite's HMR WebSocket.
 *
 * Protocol (JSON) — `data` has exactly the shape of GET /api/status → `data`:
 *   Server → Client:
 *     { type: 'snapshot', data: status } — once on connect
 *     { type: 'update',   data: status } — on every change
 */
class DashboardWebSocket {
    /**
     * @param {object} [params] - Service dependencies
     * @param {import('../Services/DashboardService.js').DashboardService} [params.dashboardService] - Status source
     * @param {Logger} [params.logger] - Logger instance
     */
    constructor({ dashboardService = null, logger } = {}) {
        this.label = '[DashboardWebSocket]';
        this.logger = logger || noopLogger();
        this.dashboardService = dashboardService || null;
        this.closed = false;
        this.wss = new WebSocketServer({ noServer: true });
        this.wss.on('connection', (ws) => this.onConnection(ws));
        this.wss.on('error', (err) => this.logger.error(this.label, `wss error: ${err.message}`));
    }

    /**
     * Upgrade delegation to the inner WebSocketServer (noServer mode).
     * Called by the central upgrade routing (Router.setupUpgradeRouting) —
     * the router registry expects this object as a
     * `{ handleUpgrade(), emit() }` handler.
     * @param {import('node:http').IncomingMessage} request
     * @param {import('node:stream').Duplex} socket
     * @param {Buffer} head
     * @param {(client: import('ws').WebSocket) => void} callback
     */
    handleUpgrade(request, socket, head, callback) {
        this.wss.handleUpgrade(request, socket, head, callback);
    }

    /**
     * Event delegation to the inner WebSocketServer. The central
     * upgrade routing calls `emit('connection', client, request)`
     * after handleUpgrade() has completed.
     * @returns {boolean}
     */
    emit(...args) {
        return this.wss.emit(...args);
    }

    /**
     * New client: subscribe to updates first (no missed
     * changes during the asynchronous snapshot build), then send the
     * current snapshot.
     * @param {import('ws').WebSocket} ws
     */
    onConnection(ws) {
        this.logger.log(this.label, `Client verbunden (${this.wss.clients.size} aktiv)`);

        // 1) Subscribe to updates (DashboardService provides ready-made
        //    JSON payloads `{ type: 'update', data }`).
        const unsubscribe = this.dashboardService?.addListener((payload) => {
            if (ws.readyState === ws.OPEN) ws.send(payload);
        }) ?? (() => {});

        // 2) Send the snapshot (builds the first one on demand; errors are
        //    logged — the connection stays, the next update delivers
        //    fresh data).
        this.#sendSnapshot(ws);

        const cleanup = () => {
            unsubscribe();
            this.logger.log(this.label, `Client getrennt (${this.wss.clients.size} aktiv)`);
        };
        ws.on('close', cleanup);
        ws.on('error', cleanup);
    }

    /**
     * Sends the current snapshot to the client.
     * @param {import('ws').WebSocket} ws
     */
    async #sendSnapshot(ws) {
        if (!this.dashboardService) return;
        try {
            const snap = await this.dashboardService.getSnapshot();
            if (ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify({ type: 'snapshot', data: snap }));
            }
        } catch (err) {
            this.logger.error(this.label, `Snapshot konnte nicht gesendet werden: ${err.message}`);
        }
    }

    /**
     * Terminates all connected clients and closes the WebSocket server.
     * Important on shutdown: httpServer.close() waits for open sockets —
     * without terminate() the process would hang. Idempotent.
     */
    close() {
        if (this.closed) return;
        this.closed = true;
        for (const client of this.wss.clients) {
            client.terminate();
        }
        this.wss.close();
    }
}

export { DashboardWebSocket };