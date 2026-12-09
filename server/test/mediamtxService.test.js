import { describe, it, expect, vi, beforeEach } from 'vitest';

const api = vi.hoisted(() => {
    const request = vi.fn();
    // Every create() call returns a new client instance (like real axios.create),
    // but the same request spy (controllable in the tests).
    const create = vi.fn(() => ({ request }));
    return { request, create };
});

vi.mock('axios', () => ({
    default: { create: api.create }
}));

import { MediaMTXService } from '../src/Services/MediaMTXService.js';
import { noopLogger } from '../src/Utils/logger.js';

/** Config fixture with defaults (MediaMTX parameters). */
const makeConfig = (overrides = {}) => ({
    mediamtxBaseUrl: 'http://localhost:9997',
    mediamtxAuthToken: '',
    mediamtxBridgeTimeout: 10000,
    mediamtxApiVersion: 'v3',
    mediamtxConfigPath: '',
    ...overrides
});

/** Logger with error recording (for hook error tests). */
const makeRecordingLogger = () => {
    const errors = [];
    return { logger: { ...noopLogger(), error: (...args) => errors.push(args) }, errors };
};

beforeEach(() => {
    api.request.mockReset();
    api.create.mockClear();
});

describe('MediaMTXService — Client-Aufbau', () => {
    it('erzeugt den axios-Client mit BaseURL (ohne trailing slashes), Timeout und validateStatus', () => {
        new MediaMTXService({ config: makeConfig({ mediamtxBaseUrl: 'http://localhost:9997///', mediamtxBridgeTimeout: 5000 }) });
        expect(api.create).toHaveBeenCalledTimes(1);
        const opts = api.create.mock.calls[0][0];
        expect(opts.baseURL).toBe('http://localhost:9997');
        expect(opts.timeout).toBe(5000);
        // validateStatus: () => true — even 4xx/5xx do not throw.
        expect(opts.validateStatus(200)).toBe(true);
        expect(opts.validateStatus(404)).toBe(true);
        expect(opts.validateStatus(500)).toBe(true);
    });

    it('setzt das Bearer-Token aus der Config als Authorization-Header', () => {
        new MediaMTXService({ config: makeConfig({ mediamtxAuthToken: 'geheim123456' }) });
        const opts = api.create.mock.calls[0][0];
        expect(opts.headers.Authorization).toBe('Bearer geheim123456');
        expect(opts.headers['Content-Type']).toBe('application/json');
    });

    it('lässt den Authorization-Header weg, wenn kein Token konfiguriert ist', () => {
        new MediaMTXService({ config: makeConfig() });
        const opts = api.create.mock.calls[0][0];
        expect(opts.headers.Authorization).toBeUndefined();
    });

    it('rebuildClient() baut den Client mit aktueller Config neu auf', () => {
        const service = new MediaMTXService({ config: makeConfig() });
        const first = service.client;
        service.config.mediamtxBaseUrl = 'http://other:9997';
        service.rebuildClient();
        expect(service.client).not.toBe(first);
        expect(api.create).toHaveBeenCalledTimes(2);
        expect(api.create.mock.calls[1][0].baseURL).toBe('http://other:9997');
    });
});

describe('MediaMTXService — request()', () => {
    it('baut die URL mit Versions-Präfix und gibt { status, data } zurück', async () => {
        api.request.mockResolvedValue({ status: 200, data: { serverInfo: 'mediamtx' } });
        const service = new MediaMTXService({ config: makeConfig() });
        const res = await service.request('GET', '/info');
        expect(res).toEqual({ status: 200, data: { serverInfo: 'mediamtx' } });
        expect(api.request).toHaveBeenCalledWith(
            expect.objectContaining({ method: 'GET', url: '/v3/info' })
        );
    });

    it('präfixiert bereits versionierte Pfade nicht doppelt', async () => {
        api.request.mockResolvedValue({ status: 200, data: {} });
        const service = new MediaMTXService({ config: makeConfig() });
        await service.request('GET', '/v3/info');
        expect(api.request).toHaveBeenCalledWith(
            expect.objectContaining({ url: '/v3/info' })
        );
    });

    it('nutzt die konfigurierte API-Version', async () => {
        api.request.mockResolvedValue({ status: 200, data: {} });
        const service = new MediaMTXService({ config: makeConfig({ mediamtxApiVersion: 'v4' }) });
        await service.request('GET', '/info');
        expect(api.request).toHaveBeenCalledWith(
            expect.objectContaining({ url: '/v4/info' })
        );
    });

    it('rewrite: /rtmps/… → /v3/rtmp/… und /rtsps/… → /v3/rtsp/…', async () => {
        api.request.mockResolvedValue({ status: 200, data: {} });
        const service = new MediaMTXService({ config: makeConfig() });
        await service.request('GET', '/rtmps/conf/list');
        expect(api.request).toHaveBeenCalledWith(
            expect.objectContaining({ url: '/v3/rtmp/conf/list' })
        );
        await service.request('GET', '/rtsps/conf/paths/list');
        expect(api.request).toHaveBeenCalledWith(
            expect.objectContaining({ url: '/v3/rtsp/conf/paths/list' })
        );
    });

    it('gibt query als params und body als data durch', async () => {
        api.request.mockResolvedValue({ status: 200, data: {} });
        const service = new MediaMTXService({ config: makeConfig() });
        await service.request('POST', '/config/paths/set', { query: { force: true }, body: { name: 'cam1' } });
        expect(api.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'POST',
                url: '/v3/config/paths/set',
                params: { force: true },
                data: { name: 'cam1' }
            })
        );
    });

    it('filtert verbotene Header (host, connection, content-length, accept-encoding, authorization, cookie)', async () => {
        api.request.mockResolvedValue({ status: 200, data: {} });
        const service = new MediaMTXService({ config: makeConfig({ mediamtxAuthToken: 'config-token' }) });
        await service.request('GET', '/info', {
            headers: {
                host: 'example.com',
                connection: 'keep-alive',
                'content-length': '5',
                'accept-encoding': 'gzip',
                authorization: 'Bearer evil',
                cookie: 'session=abc',
                'content-type': 'application/json',
                'x-custom': 'ja'
            }
        });
        const opts = api.request.mock.calls[0][0];
        expect(opts.headers).toEqual({ 'content-type': 'application/json', 'x-custom': 'ja' });
        // The client token stays untouched (not overridable by caller headers).
        expect(opts.headers.authorization).toBeUndefined();
    });

    it('setzt keine Request-Header, wenn keine übergeben wurden', async () => {
        api.request.mockResolvedValue({ status: 200, data: {} });
        const service = new MediaMTXService({ config: makeConfig() });
        await service.request('GET', '/info');
        expect(api.request.mock.calls[0][0].headers).toBeUndefined();
    });
});

describe('MediaMTXService — Error-Mapping', () => {
    const rejectWith = (service, err) => {
        api.request.mockRejectedValue(err);
        return service.request('GET', '/info');
    };

    it('ECONNREFUSED → upstream_unreachable (502)', async () => {
        const service = new MediaMTXService({ config: makeConfig() });
        await expect(rejectWith(service, Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9997'), { code: 'ECONNREFUSED' })))
            .rejects.toMatchObject({ code: 'upstream_unreachable', status: 502 });
    });

    it('ECONNRESET/ENOTFOUND → upstream_unreachable (502)', async () => {
        const service = new MediaMTXService({ config: makeConfig() });
        await expect(rejectWith(service, Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })))
            .rejects.toMatchObject({ code: 'upstream_unreachable', status: 502 });
        await expect(rejectWith(service, Object.assign(new Error('getaddrinfo ENOTFOUND mediamtx'), { code: 'ENOTFOUND' })))
            .rejects.toMatchObject({ code: 'upstream_unreachable', status: 502 });
    });

    it('ECONNABORTED → upstream_timeout (504)', async () => {
        const service = new MediaMTXService({ config: makeConfig() });
        await expect(rejectWith(service, Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' })))
            .rejects.toMatchObject({ code: 'upstream_timeout', status: 504 });
    });

    it('ETIMEDOUT bzw. Timeout-Nachricht → upstream_timeout (504)', async () => {
        const service = new MediaMTXService({ config: makeConfig() });
        await expect(rejectWith(service, Object.assign(new Error('connect timed out'), { code: 'ETIMEDOUT' })))
            .rejects.toMatchObject({ code: 'upstream_timeout', status: 504 });
        await expect(rejectWith(service, new Error('request timeout exceeded')))
            .rejects.toMatchObject({ code: 'upstream_timeout', status: 504 });
    });

    it('anderer Fehler → internal_error (500)', async () => {
        const service = new MediaMTXService({ config: makeConfig() });
        await expect(rejectWith(service, new Error('boom'))).rejects.toMatchObject({ code: 'internal_error', status: 500 });
    });

    it('axios-interne Fehler (z. B. ERR_BAD_OPTION) → internal_error (500)', async () => {
        const service = new MediaMTXService({ config: makeConfig() });
        await expect(rejectWith(service, Object.assign(new Error('Invalid options'), { code: 'ERR_BAD_OPTION' })))
            .rejects.toMatchObject({ code: 'internal_error', status: 500 });
    });
});

describe('MediaMTXService — Mutation-Hook (ConfigStore)', () => {
    it('triggert onConfigMutated nach erfolgreicher Config-Mutation (2xx)', async () => {
        const hook = vi.fn().mockResolvedValue(undefined);
        const service = new MediaMTXService({ config: makeConfig({ mediamtxConfigPath: '/tmp/mediamtx.yml' }) });
        service.onConfigMutated = hook;
        api.request.mockResolvedValue({ status: 200, data: {} });
        await service.request('POST', '/config/global/set', { body: { rtsp: true } });
        expect(hook).toHaveBeenCalledTimes(1);
    });

    it('triggert bei PATCH/PUT/DELETE auf /config/-Pfaden', async () => {
        const hook = vi.fn().mockResolvedValue(undefined);
        const service = new MediaMTXService({ config: makeConfig({ mediamtxConfigPath: '/tmp/mediamtx.yml' }) });
        service.onConfigMutated = hook;
        api.request.mockResolvedValue({ status: 204, data: null });
        await service.request('PATCH', '/config/paths/set', { body: {} });
        await service.request('PUT', '/config/path-defaults/set', { body: {} });
        await service.request('DELETE', '/config/paths/delete', { body: {} });
        expect(hook).toHaveBeenCalledTimes(3);
    });

    it('triggert nicht bei GET (read-only)', async () => {
        const hook = vi.fn().mockResolvedValue(undefined);
        const service = new MediaMTXService({ config: makeConfig({ mediamtxConfigPath: '/tmp/mediamtx.yml' }) });
        service.onConfigMutated = hook;
        api.request.mockResolvedValue({ status: 200, data: {} });
        await service.request('GET', '/config/global/get');
        expect(hook).not.toHaveBeenCalled();
    });

    it('triggert nicht bei Mutation außerhalb von /config/', async () => {
        const hook = vi.fn().mockResolvedValue(undefined);
        const service = new MediaMTXService({ config: makeConfig({ mediamtxConfigPath: '/tmp/mediamtx.yml' }) });
        service.onConfigMutated = hook;
        api.request.mockResolvedValue({ status: 200, data: {} });
        await service.request('POST', '/kick/session', { body: {} });
        expect(hook).not.toHaveBeenCalled();
    });

    it('triggert nicht bei fehlgeschlagenem Status (4xx)', async () => {
        const hook = vi.fn().mockResolvedValue(undefined);
        const service = new MediaMTXService({ config: makeConfig({ mediamtxConfigPath: '/tmp/mediamtx.yml' }) });
        service.onConfigMutated = hook;
        api.request.mockResolvedValue({ status: 400, data: {} });
        await service.request('POST', '/config/global/set', { body: {} });
        expect(hook).not.toHaveBeenCalled();
    });

    it('triggert nicht, wenn configPath nicht gesetzt ist', async () => {
        const hook = vi.fn().mockResolvedValue(undefined);
        const service = new MediaMTXService({ config: makeConfig({ mediamtxConfigPath: '' }) });
        service.onConfigMutated = hook;
        api.request.mockResolvedValue({ status: 200, data: {} });
        await service.request('POST', '/config/global/set', { body: {} });
        expect(hook).not.toHaveBeenCalled();
    });

    it('Hook-Fehler werden geloggt, ohne die request() auszuwerfen', async () => {
        const { logger, errors } = makeRecordingLogger();
        const hook = vi.fn().mockRejectedValue(new Error('save failed'));
        const service = new MediaMTXService({ config: makeConfig({ mediamtxConfigPath: '/tmp/mediamtx.yml' }), logger });
        service.onConfigMutated = hook;
        api.request.mockResolvedValue({ status: 200, data: {} });
        const res = await service.request('POST', '/config/global/set', { body: {} });
        expect(res.status).toBe(200);
        // Fire-and-forget: the catch runs on the next tick.
        await new Promise((r) => setTimeout(r, 10));
        expect(hook).toHaveBeenCalledTimes(1);
        expect(errors.length).toBe(1);
        expect(errors[0].at(-1)).toMatchObject({ error: 'save failed' });
    });
});

describe('MediaMTXService — isConfigMutation (statisch)', () => {
    it('kennt mutierende Methoden auf /config/-Pfaden', () => {
        expect(MediaMTXService.isConfigMutation('POST', '/config/paths/set')).toBe(true);
        expect(MediaMTXService.isConfigMutation('PATCH', '/config/global/set')).toBe(true);
        expect(MediaMTXService.isConfigMutation('PUT', '/config/path-defaults/set')).toBe(true);
        expect(MediaMTXService.isConfigMutation('DELETE', '/config/paths/delete')).toBe(true);
    });

    it('lehnt GET und Nicht-Config-Pfade ab', () => {
        expect(MediaMTXService.isConfigMutation('GET', '/config/global/get')).toBe(false);
        expect(MediaMTXService.isConfigMutation('POST', '/kick/session')).toBe(false);
        expect(MediaMTXService.isConfigMutation('POST', '/configx/global/set')).toBe(false);
    });
});

describe('MediaMTXService — ping()/info()', () => {
    it('beide rufen GET /info (via Versions-Präfix)', async () => {
        api.request.mockResolvedValue({ status: 200, data: { serverInfo: 'mediamtx v1.12.0' } });
        const service = new MediaMTXService({ config: makeConfig() });
        const info = await service.info();
        expect(info).toEqual({ status: 200, data: { serverInfo: 'mediamtx v1.12.0' } });
        expect(api.request).toHaveBeenLastCalledWith(
            expect.objectContaining({ method: 'GET', url: '/v3/info' })
        );
        const ping = await service.ping();
        expect(ping.status).toBe(200);
        expect(api.request).toHaveBeenLastCalledWith(
            expect.objectContaining({ method: 'GET', url: '/v3/info' })
        );
    });
});