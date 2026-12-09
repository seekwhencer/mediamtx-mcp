import { WebSocketServer } from 'ws';
import { noopLogger } from '../Utils/logger.js';

/**
 * WebSocket server for the live log stream, endpoint `/logs`.
 *
 * Runs in noServer mode: it does NOT attach directly to the httpServer and
 * does not register its own upgrade listener. The upgrade event is routed
 * centrally in the router (Router.setupUpgradeRouting → registerWebSocket('/logs', …)).
 * This way it doesn't interfere with Vite's HMR WebSocket (a ws server bound
 * to the server would abort foreign upgrades with 400).
 *
 * Protocol (JSON):
 *   Server → Client:
 *     { type: 'history', data: [line, …] }  — once on connect
 *     { type: 'line',    data: line }       — per new line
 *     { type: 'update',  data: line }       — last line replaced (multi-line continuation)
 *   line = { ts, level, message, raw }
 */
class LogsWebSocket {
    /**
     * @param {object} [params] - Service dependencies
     * @param {import('../Services/LogTailService.js').LogTailService} [params.tailService]
     * @param {Logger} [params.logger] - Logger instance
     */
    constructor({ tailService, logger } = {}) {
        this.label = '[LogsWebSocket]';
        this.logger = logger || noopLogger();
        this.tailService = tailService || null;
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
     * after handleUpgrade() has completed (in noServer mode ws
     * does not emit the 'connection' event on its own).
     * @returns {boolean}
     */
    emit(...args) {
        return this.wss.emit(...args);
    }

    /**
     * New client: send history once, then subscribe to new lines.
     * @param {import('ws').WebSocket} ws
     */
    onConnection(ws) {
        this.logger.log(this.label, `Client verbunden (${this.wss.clients.size} aktiv)`);

        // 1) Send history (ring buffer of the tail service).
        const history = this.tailService?.getHistory() ?? [];
        ws.send(JSON.stringify({ type: 'history', data: history }));

        // 2) Subscribe to new lines.
        const unsubscribe = this.tailService?.addListener((line, kind) => {
            if (ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify({ type: kind, data: line }));
            }
        }) ?? (() => {});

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

export { LogsWebSocket };