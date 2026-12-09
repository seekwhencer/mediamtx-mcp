import { describe, it, expect, vi } from 'vitest';
import { McpService } from '../src/Services/McpService.js';
import { MediaMTXService } from '../src/Services/MediaMTXService.js';
import { noopLogger } from '../src/Utils/logger.js';

/**
 * Handler tests (Phase 5) against stubbed services: path/query/body
 * forwarding, protocol→endpoint mapping, error format.
 */

/**
 * Builds a stubbed MediaMTXService (request() = vi.fn).
 * @param {Function} [impl] - Alternative request implementation
 * @returns {{ request: import('vitest').Mock }}
 */
function stubMediaMTX(impl) {
    return { request: vi.fn(impl ?? (async () => ({ status: 200, data: { ok: true } }))) };
}

/**
 * Invokes a tool handler via the registration of an McpService.
 * @param {McpService} service
 * @param {string} name
 * @param {object} args
 * @returns {Promise<object>} Handler result
 */
async function callTool(service, name, args) {
    const spec = service.buildToolRegistrations()[name];
    expect(spec, `Tool "${name}" hat keine Registration`).toBeDefined();
    return spec.handler(args);
}

/** Returns the result parsed as JSON (success shape). */
function parseText(result) {
    return JSON.parse(result.content[0].text);
}

function makeService(overrides = {}) {
    return new McpService({ logger: noopLogger(), ...overrides });
}

describe('Handler — mediaMTX_info / Config-Pfade', () => {
    it('mediamtx_info ruft GET /info auf und liefert JSON', async () => {
        const mediaMTXService = stubMediaMTX();
        const result = await callTool(makeService({ mediaMTXService }), 'mediamtx_info', {});
        expect(mediaMTXService.request).toHaveBeenCalledWith('GET', '/info', {});
        expect(result.isError).toBeUndefined();
        expect(parseText(result)).toEqual({ ok: true });
    });

    it('list_config_paths gibt page/itemsPerPage als Query weiter', async () => {
        const mediaMTXService = stubMediaMTX();
        await callTool(makeService({ mediaMTXService }), 'list_config_paths', { page: 2, itemsPerPage: 5 });
        expect(mediaMTXService.request).toHaveBeenCalledWith('GET', '/config/paths/list', { query: { page: 2, itemsPerPage: 5 } });
    });

    it('list_config_paths ohne Parameter sendet keine Query', async () => {
        const mediaMTXService = stubMediaMTX();
        await callTool(makeService({ mediaMTXService }), 'list_config_paths', {});
        expect(mediaMTXService.request).toHaveBeenCalledWith('GET', '/config/paths/list', { query: undefined });
    });

    it('get_config_path kodiert den Pfadnamen URL-sicher', async () => {
        const mediaMTXService = stubMediaMTX();
        await callTool(makeService({ mediaMTXService }), 'get_config_path', { name: 'a/b' });
        expect(mediaMTXService.request).toHaveBeenCalledWith('GET', '/config/paths/get/a%2Fb', {});
    });

    it('add_config_path sendet POST mit Body', async () => {
        const mediaMTXService = stubMediaMTX();
        await callTool(makeService({ mediaMTXService }), 'add_config_path', { name: 'cam1', body: { source: 'rtsp://x' } });
        expect(mediaMTXService.request).toHaveBeenCalledWith('POST', '/config/paths/add/cam1', { body: { source: 'rtsp://x' } });
    });

    it('patch_config_path sendet PATCH mit Teilobjekt', async () => {
        const mediaMTXService = stubMediaMTX();
        await callTool(makeService({ mediaMTXService }), 'patch_config_path', { name: 'cam1', patch: { record: true } });
        expect(mediaMTXService.request).toHaveBeenCalledWith('PATCH', '/config/paths/patch/cam1', { body: { record: true } });
    });

    it('delete_config_path sendet DELETE', async () => {
        const mediaMTXService = stubMediaMTX();
        await callTool(makeService({ mediaMTXService }), 'delete_config_path', { name: 'cam1' });
        expect(mediaMTXService.request).toHaveBeenCalledWith('DELETE', '/config/paths/delete/cam1', {});
    });

    it('get_global_config / patch_global_config / path-defaults hitzen die richtigen Endpunkte', async () => {
        const mediaMTXService = stubMediaMTX();
        const service = makeService({ mediaMTXService });
        await callTool(service, 'get_global_config', {});
        await callTool(service, 'patch_global_config', { patch: { logLevel: 'debug' } });
        await callTool(service, 'get_path_defaults', {});
        await callTool(service, 'patch_path_defaults', { patch: { record: false } });
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(1, 'GET', '/config/global/get', {});
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(2, 'PATCH', '/config/global/patch', { body: { logLevel: 'debug' } });
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(3, 'GET', '/config/path-defaults/get', {});
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(4, 'PATCH', '/config/path-defaults/patch', { body: { record: false } });
    });
});

describe('Handler — Runtime-Paths', () => {
    it('list_runtime_paths / get_runtime_path / forward-dests', async () => {
        const mediaMTXService = stubMediaMTX();
        const service = makeService({ mediaMTXService });
        await callTool(service, 'list_runtime_paths', { page: 0 });
        await callTool(service, 'get_runtime_path', { name: 'cam1' });
        await callTool(service, 'get_path_forward_dests', { path: 'cam1', page: 1 });
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(1, 'GET', '/paths/list', { query: { page: 0 } });
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(2, 'GET', '/paths/get/cam1', {});
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(3, 'GET', '/paths/forward-dests/list', { query: { path: 'cam1', page: 1 } });
    });

    it('set_path_record sendet {record:bool}-Patch auf /config/paths/patch/{name}', async () => {
        const mediaMTXService = stubMediaMTX();
        const result = await callTool(makeService({ mediaMTXService }), 'set_path_record', { name: 'cam1', record: true });
        expect(mediaMTXService.request).toHaveBeenCalledWith('PATCH', '/config/paths/patch/cam1', { body: { record: true } });
        expect(parseText(result)).toEqual({ name: 'cam1', record: true, patched: true });

        await callTool(makeService({ mediaMTXService }), 'set_path_record', { name: 'cam1', record: false });
        expect(mediaMTXService.request).toHaveBeenCalledWith('PATCH', '/config/paths/patch/cam1', { body: { record: false } });
    });

    it('set_path_record triggert den ConfigStore-Persistenz-Hook (echter MediaMTXService)', async () => {
        // Real MediaMTXService with a stubbed axios client: after a 2xx on
        // a /config/ path, onConfigMutated() (ConfigStore.save) must fire.
        const service = new MediaMTXService({ config: { mediamtxConfigPath: '/tmp/mediamtx.yml' } });
        service.client = { request: vi.fn(async () => ({ status: 200, data: {} })) };
        const onConfigMutated = vi.fn(() => Promise.resolve());
        service.onConfigMutated = onConfigMutated;

        await callTool(makeService({ mediaMTXService: service }), 'set_path_record', { name: 'cam1', record: true });
        expect(onConfigMutated).toHaveBeenCalledTimes(1);
    });
});

describe('Handler — Recordings', () => {
    it('list_recordings / get_path_recordings / delete_recording_segment', async () => {
        const mediaMTXService = stubMediaMTX();
        const service = makeService({ mediaMTXService });
        await callTool(service, 'list_recordings', { itemsPerPage: 10 });
        await callTool(service, 'get_path_recordings', { name: 'cam1' });
        await callTool(service, 'delete_recording_segment', { path: 'cam1', start: '2025-01-01T00:00:00Z' });
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(1, 'GET', '/recordings/list', { query: { itemsPerPage: 10 } });
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(2, 'GET', '/recordings/get/cam1', {});
        expect(mediaMTXService.request).toHaveBeenNthCalledWith(3, 'DELETE', '/recordings/segments/delete', {
            query: { path: 'cam1', start: '2025-01-01T00:00:00Z' }
        });
    });
});

describe('Handler — Sessions', () => {
    it('kick_session wählt je Protokoll den richtigen Endpoint', async () => {
        const mediaMTXService = stubMediaMTX();
        const service = makeService({ mediaMTXService });
        const cases = [
            ['hls', '/hls/sessions/kick/abc'],
            ['rtsp', '/rtsp/sessions/kick/abc'],
            ['rtmp', '/rtmp/conns/kick/abc'],
            ['srt', '/srt/conns/kick/abc'],
            ['webrtc', '/webrtc/sessions/kick/abc'],
            ['moq', '/moq/sessions/kick/abc']
        ];
        for (const [protocol, expectedPath] of cases) {
            await callTool(service, 'kick_session', { protocol, id: 'abc' });
            expect(mediaMTXService.request).toHaveBeenLastCalledWith('POST', expectedPath, {});
        }
    });

    it('list_protocol_sessions holt ohne Flags beide unterstützten Ressourcentypen', async () => {
        const mediaMTXService = stubMediaMTX();
        const result = await callTool(makeService({ mediaMTXService }), 'list_protocol_sessions', { protocol: 'rtsp' });
        expect(mediaMTXService.request).toHaveBeenCalledWith('GET', '/rtsp/conns/list', { query: undefined });
        expect(mediaMTXService.request).toHaveBeenCalledWith('GET', '/rtsp/sessions/list', { query: undefined });
        const data = parseText(result);
        expect(data.conns).toBeDefined();
        expect(data.sessions).toBeDefined();
    });

    it('list_protocol_sessions für rtmp/frage nur conns ab (keine sessions-Endpunkte)', async () => {
        const mediaMTXService = stubMediaMTX();
        await callTool(makeService({ mediaMTXService }), 'list_protocol_sessions', { protocol: 'rtmp' });
        expect(mediaMTXService.request).toHaveBeenCalledWith('GET', '/rtmp/conns/list', { query: undefined });
        expect(mediaMTXService.request).not.toHaveBeenCalledWith('GET', '/rtmp/sessions/list', expect.anything());
    });

    it('list_protocol_sessions mit explizitem Flag für nicht unterstützten Typ → Hinweis statt Fehler', async () => {
        const mediaMTXService = stubMediaMTX();
        const result = await callTool(makeService({ mediaMTXService }), 'list_protocol_sessions', {
            protocol: 'rtmp', includeSessions: true
        });
        expect(result.isError).toBeUndefined();
        expect(parseText(result).note).toContain('keine Sessions');
        expect(mediaMTXService.request).not.toHaveBeenCalledWith('GET', '/rtmp/sessions/list', expect.anything());
    });

    it('list_protocol_sessions mit unbekanntem Protokoll → isError', async () => {
        const result = await callTool(makeService({ mediaMTXService: stubMediaMTX() }), 'list_protocol_sessions', { protocol: 'ftp' });
        expect(result.isError).toBe(true);
    });
});

describe('Handler — Metriken und Logs', () => {
    it('get_metrics liefert den MetricsService-Snapshot', async () => {
        const metricsService = { fetchSnapshot: vi.fn(async () => ({ ts: 'x', totals: { readers: 2 } })) };
        const result = await callTool(makeService({ metricsService }), 'get_metrics', {});
        expect(metricsService.fetchSnapshot).toHaveBeenCalledTimes(1);
        expect(parseText(result).totals.readers).toBe(2);
    });

    it('get_recent_logs ruft getRecent mit Default count 50 und ohne Level-Filter', async () => {
        const logTailService = { getRecent: vi.fn(() => [{ level: 'INF', message: 'x' }]) };
        const result = await callTool(makeService({ logTailService }), 'get_recent_logs', {});
        expect(logTailService.getRecent).toHaveBeenCalledWith({ level: undefined, count: 50 });
        expect(parseText(result).count).toBe(1);
    });

    it('get_recent_logs filtert nach Level; "alle" = kein Filter', async () => {
        const logTailService = { getRecent: vi.fn(() => []) };
        const service = makeService({ logTailService });
        await callTool(service, 'get_recent_logs', { level: 'err' });
        expect(logTailService.getRecent).toHaveBeenLastCalledWith({ level: 'err', count: 50 });
        await callTool(service, 'get_recent_logs', { level: 'alle', count: 10 });
        expect(logTailService.getRecent).toHaveBeenLastCalledWith({ level: undefined, count: 10 });
    });
});

describe('Handler — Fehlerpfade', () => {
    it('Netzwerkfehler (upstream_unreachable) → isError mit Code in der Meldung', async () => {
        const err = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9997'), {
            code: 'upstream_unreachable', status: 502
        });
        const mediaMTXService = stubMediaMTX(async () => { throw err; });
        const result = await callTool(makeService({ mediaMTXService }), 'mediamtx_info', {});
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('upstream_unreachable');
        expect(result.content[0].text).toContain('ECONNREFUSED');
    });

    it('Timeout (upstream_timeout) → isError mit Code', async () => {
        const err = Object.assign(new Error('timeout of 10000ms exceeded'), {
            code: 'upstream_timeout', status: 504
        });
        const mediaMTXService = stubMediaMTX(async () => { throw err; });
        const result = await callTool(makeService({ mediaMTXService }), 'get_global_config', {});
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('upstream_timeout');
    });

    it('HTTP 404 → isError mit not_found und Upstream-Meldung', async () => {
        const mediaMTXService = stubMediaMTX(async () => ({ status: 404, data: { error: 'path not found' } }));
        const result = await callTool(makeService({ mediaMTXService }), 'get_runtime_path', { name: 'ghost' });
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('not_found');
        expect(result.content[0].text).toContain('404');
        expect(result.content[0].text).toContain('path not found');
    });

    it('HTTP 500 → isError mit upstream_unreachable', async () => {
        const mediaMTXService = stubMediaMTX(async () => ({ status: 500, data: 'boom' }));
        const result = await callTool(makeService({ mediaMTXService }), 'list_runtime_paths', {});
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('upstream_unreachable');
    });

    it('fehlender MediaMTXService → isError internal_error', async () => {
        const result = await callTool(makeService(), 'mediamtx_info', {});
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('internal_error');
    });

    it('fehlender MetricsService/LogTailService → isError internal_error', async () => {
        const service = makeService();
        const metrics = await callTool(service, 'get_metrics', {});
        const logs = await callTool(service, 'get_recent_logs', {});
        expect(metrics.isError).toBe(true);
        expect(logs.isError).toBe(true);
    });
});