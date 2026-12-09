import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readdirSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { MediaMTXConfigStore, REDACTED_MARKER } from '../src/Services/MediaMTXConfigStore.js';
import { noopLogger } from '../src/Utils/logger.js';

let dir;

/**
 * Builds a fake MediaMTXService (mirrors the request() interface:
 * returns `{ status, data }` or throws). Handlers are matched via
 * startsWith path matching (without query).
 * @param {Array<[string, Function]>} handlers - [pathPrefix, handler(fullPath)]
 */
function makeFakeService(handlers) {
    return {
        request: vi.fn(async (method, path) => {
            const bare = path.split('?')[0];
            for (const [pattern, handler] of handlers) {
                if (bare.startsWith(pattern)) return handler(path);
            }
            throw new Error(`unerwarteter Request: ${method} ${path}`);
        })
    };
}

/** Success response in { status, data } format. */
const ok = (data) => ({ status: 200, data });

/** Standard API responses (global config, path defaults, one path). */
const defaultHandlers = (extra = {}) => [
    ['/config/global/get', () => ok({
        rtsp: true,
        rtspEncryption: 'no',
        authInternalUsers: [{ user: 'admin', pass: 'changeme' }],
        ...extra.global
    })],
    ['/config/path-defaults/get', () => ok({ record: false, ...extra.pathDefaults })],
    ['/config/paths/list', (fullPath) => ok({
        items: [{ name: 'cam1', rtspTransport: 'tcp' }, ...(extra.paths || [])],
        pageCount: extra.pageCount ?? 1
    })]
];

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mediamtx-mcp-configstore-'));
});

afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('MediaMTXConfigStore.save()', () => {
    it('schreibt die geladene Config als YAML in der Zielform', async () => {
        const configPath = join(dir, 'mediamtx.yml');
        const service = makeFakeService(defaultHandlers());
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: configPath }, logger: noopLogger(), service });

        const result = await store.save();

        expect(result).toEqual({ saved: true, path: configPath });
        expect(existsSync(configPath)).toBe(true);

        // YAML-1.1 fixes in the raw text (MediaMTX parses "no" as false).
        const raw = readFileSync(configPath, 'utf8');
        expect(raw).toContain('rtspEncryption: "no"');
        expect(raw).toContain('pathDefaults:');
        expect(raw).toContain('paths:');

        // Semantic round trip: values parsed correctly, `name` removed from paths.
        const doc = YAML.parse(raw);
        expect(doc.rtsp).toBe(true);
        expect(doc.rtspEncryption).toBe('no'); // String, not Boolean
        expect(doc.authInternalUsers).toEqual([{ user: 'admin', pass: 'changeme' }]);
        expect(doc.pathDefaults.record).toBe(false);
        expect(doc.paths.cam1.rtspTransport).toBe('tcp');
        expect(doc.paths.cam1.name).toBeUndefined();
    });

    it('lädt ALLE Paths paginiert (itemsPerPage=100) und merged sie', async () => {
        const configPath = join(dir, 'mediamtx.yml');
        const service = makeFakeService([
            ['/config/global/get', () => ok({ rtsp: true })],
            ['/config/path-defaults/get', () => ok({})],
            ['/config/paths/list', (fullPath) =>
                ok(fullPath.includes('page=0')
                    ? { items: [{ name: 'cam1' }], pageCount: 2 }
                    : { items: [{ name: 'cam2' }], pageCount: 2 })]
        ]);
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: configPath }, logger: noopLogger(), service });

        await store.save();

        const listCalls = service.request.mock.calls.filter(([m, p]) => p.startsWith('/config/paths/list'));
        expect(listCalls).toHaveLength(2);
        expect(listCalls.map(([, p]) => p)).toContain('/config/paths/list?page=0&itemsPerPage=100');
        expect(listCalls.map(([, p]) => p)).toContain('/config/paths/list?page=1&itemsPerPage=100');

        // Semantic round trip over the written file: both pages merged.
        const parsed = YAML.parse(readFileSync(configPath, 'utf8'));
        expect(Object.keys(parsed.paths).sort()).toEqual(['cam1', 'cam2']);
    });

    it('schreibt atomar: keine .tmp-Restdatei nach erfolgreichem Save', async () => {
        const configPath = join(dir, 'mediamtx.yml');
        const service = makeFakeService(defaultHandlers());
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: configPath }, logger: noopLogger(), service });

        await store.save();

        expect(readdirSync(dir).sort()).toEqual(['mediamtx.yml']);
    });

    it('ohne configPath → { saved: false, reason: "no_path" }, keine API-Calls', async () => {
        const service = makeFakeService(defaultHandlers());
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: '' }, logger: noopLogger(), service });

        const result = await store.save();

        expect(result).toEqual({ saved: false, reason: 'no_path' });
        expect(service.request).not.toHaveBeenCalled();
    });
});

describe('MediaMTXConfigStore — Redaction-Guard', () => {
    it('überspringt den Write, wenn die geladene Config <redacted> enthält (global)', async () => {
        const configPath = join(dir, 'mediamtx.yml');
        const warns = [];
        const logger = { ...noopLogger(), warn: (...args) => warns.push(args) };
        const service = makeFakeService(defaultHandlers({
            global: { authInternalUsers: [{ user: 'admin', pass: REDACTED_MARKER }] }
        }));
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: configPath }, logger, service });

        const result = await store.save();

        expect(result).toEqual({ saved: false, reason: 'redacted' });
        expect(existsSync(configPath)).toBe(false);
        expect(readdirSync(dir)).toEqual([]);
        expect(warns.length).toBe(1);
    });

    it('verschweigt <redacted> auch in nested paths-Einträgen', async () => {
        const configPath = join(dir, 'mediamtx.yml');
        const service = makeFakeService(defaultHandlers({
            paths: [{ name: 'cam2', source: 'rtsp://user:pass@host', rtspAuthPass: REDACTED_MARKER }]
        }));
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: configPath }, logger: noopLogger(), service });

        const result = await store.save();

        expect(result).toEqual({ saved: false, reason: 'redacted' });
        expect(existsSync(configPath)).toBe(false);
    });

    it('schreibt normal, wenn keine <redacted>-Werte vorkommen', async () => {
        const configPath = join(dir, 'mediamtx.yml');
        const service = makeFakeService(defaultHandlers({
            global: { authInternalUsers: [{ user: 'admin', pass: 'changeme' }] }
        }));
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: configPath }, logger: noopLogger(), service });

        const result = await store.save();

        expect(result.saved).toBe(true);
        expect(existsSync(configPath)).toBe(true);
    });
});

describe('MediaMTXConfigStore — Retry-Verhalten', () => {
    it('retried transiente Netzwerkfehler (bis zu 2×) und erfolgreich nach Retry', async () => {
        const configPath = join(dir, 'mediamtx.yml');
        let globalAttempts = 0;
        const service = makeFakeService([
            ['/config/global/get', () => {
                globalAttempts += 1;
                if (globalAttempts === 1) {
                    throw Object.assign(new Error('socket hang up'), { code: 'upstream_unreachable', status: 502 });
                }
                return ok({ rtsp: true });
            }],
            ['/config/path-defaults/get', () => ok({})],
            ['/config/paths/list', () => ok({ items: [], pageCount: 1 })]
        ]);
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: configPath }, logger: noopLogger(), service });

        const result = await store.save();

        expect(result.saved).toBe(true);
        const globalCalls = service.request.mock.calls.filter(([, p]) => p.startsWith('/config/global/get'));
        expect(globalCalls).toHaveLength(2);
    });

    it('gibt den Fehler nach Ausschöpfung der Retries weiter', async () => {
        const service = makeFakeService([
            ['/config/global/get', () => {
                throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'upstream_unreachable', status: 502 });
            }],
            ['/config/path-defaults/get', () => ok({})],
            ['/config/paths/list', () => ok({ items: [], pageCount: 1 })]
        ]);
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: join(dir, 'mediamtx.yml') }, logger: noopLogger(), service });

        await expect(store.save()).rejects.toMatchObject({ code: 'upstream_unreachable' });
        const globalCalls = service.request.mock.calls.filter(([, p]) => p.startsWith('/config/global/get'));
        expect(globalCalls).toHaveLength(3); // 1 attempt + 2 retries
    });

    it('retryt HTTP-Status-Fehler (4xx/5xx) nicht — deterministisch', async () => {
        const service = makeFakeService([
            ['/config/global/get', () => ({ status: 500, data: {} })],
            ['/config/path-defaults/get', () => ok({})],
            ['/config/paths/list', () => ok({ items: [], pageCount: 1 })]
        ]);
        const store = new MediaMTXConfigStore({ config: { mediamtxConfigPath: join(dir, 'mediamtx.yml') }, logger: noopLogger(), service });

        await expect(store.save()).rejects.toThrow(/failed with status 500/);
        const globalCalls = service.request.mock.calls.filter(([, p]) => p.startsWith('/config/global/get'));
        expect(globalCalls).toHaveLength(1);
    });
});