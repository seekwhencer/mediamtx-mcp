import { apiCall, errorResult, jsonResult, toolHandler } from './helpers.js';

/**
 * Protocol→resources mapping (source: mediamtx/openapi.yml):
 *   hls:    sessions (conns: -)
 *   rtsp:   conns + sessions   (rtsps is old name → rewrite in MediaMTXService)
 *   rtmp:   conns              (conns/kick; rtmps → rewrite)
 *   srt:    conns
 *   webrtc: sessions
 *   moq:    sessions
 */
const PROTOCOL_RESOURCES = {
    hls: { conns: false, sessions: true },
    rtsp: { conns: true, sessions: true },
    rtmp: { conns: true, sessions: false },
    srt: { conns: true, sessions: false },
    webrtc: { conns: false, sessions: true },
    moq: { conns: false, sessions: true }
};

/**
 * Handler domain „Sessions": list and kick protocol sessions/connections.
 * @param {{ mediaMTXService: import('../../MediaMTXService.js').MediaMTXService|null }} services
 * @returns {Record<string, Function>} tool name → handler
 */
function createSessionHandlers({ mediaMTXService }) {
    return {
        /**
         * List sessions/connections of a protocol. Without explicit flags
         * both resource types the protocol supports are queried;
         * explicitly requested unsupported types are skipped with a note.
         */
        list_protocol_sessions: toolHandler(async ({ protocol, includeConns, includeSessions, page }) => {
            const cap = PROTOCOL_RESOURCES[protocol];
            if (!cap) throw errorResult(`Unbekanntes Protokoll "${protocol}".`, 'invalid_request');
            const wantConns = includeConns === undefined ? cap.conns : includeConns;
            const wantSessions = includeSessions === undefined ? cap.sessions : includeSessions;
            const query = page !== undefined && page !== null ? { page } : undefined;

            const result = { protocol };
            const notes = [];
            if (wantConns) {
                if (cap.conns) result.conns = await apiCall(mediaMTXService, 'GET', `/${protocol}/conns/list`, { query });
                else notes.push(`Protokoll "${protocol}" unterstützt keine Connections.`);
            }
            if (wantSessions) {
                if (cap.sessions) result.sessions = await apiCall(mediaMTXService, 'GET', `/${protocol}/sessions/list`, { query });
                else notes.push(`Protokoll "${protocol}" unterstützt keine Sessions.`);
            }
            if (notes.length > 0) result.note = notes.join(' ');
            return jsonResult(result);
        }),

        /**
         * Kick a session/connection: first `/sessions/kick/{id}` if the
         * protocol has sessions, otherwise `/conns/kick/{id}`.
         */
        kick_session: toolHandler(async ({ protocol, id }) => {
            const cap = PROTOCOL_RESOURCES[protocol];
            if (!cap) throw errorResult(`Unbekanntes Protokoll "${protocol}".`, 'invalid_request');
            const kind = cap.sessions ? 'sessions' : cap.conns ? 'conns' : null;
            if (!kind) throw errorResult(`Protokoll "${protocol}" unterstützt keine Sessions oder Connections.`, 'invalid_request');

            const data = await apiCall(mediaMTXService, 'POST', `/${protocol}/${kind}/kick/${encodeURIComponent(id)}`);
            return jsonResult({ protocol, kind, id, kicked: true, result: data ?? null });
        })
    };
}

export { createSessionHandlers, PROTOCOL_RESOURCES };