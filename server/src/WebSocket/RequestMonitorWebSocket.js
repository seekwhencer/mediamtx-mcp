import { WebSocketServer } from 'ws';
import { noopLogger } from '../Utils/logger.js';

/**
 * WebSocket server for the request monitor live stream, endpoint `/requests`.
 *
 * Runs in noServer mode (like LogsWebSocket/DashboardWebSocket): it does NOT
 * attach directly to the httpServer and does not register its own upgrade
 * listener. The upgrade event is routed centrally in the router
 * (Router.setupUpgradeRouting → registerWebSocket('/requests', …)). This way
 * it doesn't interfere with Vite's HMR WebSocket.
 *
 * Protocol (JSON) — `data` is the full monitor snapshot:
 *   Server → Client:
 *     { type: 'snapshot', data: { clients, requests } } — once on connect
 *     { type: 'update',   data: { clients, requests } } — on every change
 *       (throttled; requests newest-first, clients by lastAt newest-first)
 */
class RequestMonitorWebSocket {
    /**
     * @param {object} [params] - Service dependencies
     * @param {import('../Services/RequestMonitorService.js').RequestMonitorService} [params.requestMonitorService] - Data source
     * @param {Logger} [params.logger] - Logger instance
     */
    constructor({ requestMonitorService = null, logger } = {}) {
        this.label = '[RequestMonitorWebSocket]';
        this.logger = logger || noopLogger();
        this.requestMonitorService = requestMonitorService || null;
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
     * New client: subscribe to updates first, then send the current
     * snapshot (same order as DashboardWebSocket — here synchronous,
     * since the monitor snapshot is built without I/O).
     * @param {import('ws').WebSocket} ws
     */
    onConnection(ws) {
        this.logger.log(this.label, `Client verbunden (${this.wss.clients.size} aktiv)`);

        // 1) Subscribe to updates.
        const unsubscribe = this.requestMonitorService?.addListener((snapshot) => {
            if (ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify({ type: 'update', data: snapshot }));
            }
        }) ?? (() => {});

        // 2) Send the snapshot (errors are logged — the connection stays,
        //    the next update delivers fresh data).
        try {
            if (this.requestMonitorService && ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify({ type: 'snapshot', data: this.requestMonitorService.getSnapshot() }));
            }
        } catch (err) {
            this.logger.error(this.label, `Snapshot konnte nicht gesendet werden: ${err.message}`);
        }

        const cleanup = () => {
            unsubscribe();
            this.logger.log(this.label, `Client getrennt (${this.wss.clients.size} aktiv)`);
        };
        ws.on('close', cleanup);
        ws.on('error', cleanup);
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

export { RequestMonitorWebSocket };