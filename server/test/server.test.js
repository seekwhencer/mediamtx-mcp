import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Config } from '../src/Config.js';
import { Server } from '../src/Server.js';
import { noopLogger } from '../src/Utils/logger.js';

let dir;
let configPath;
let server;
let baseUrl;

/** Finds a free port on localhost (for the test server). */
async function getFreePort() {
    return new Promise((resolve, reject) => {
        const probe = createServer();
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
            const { port } = probe.address();
            probe.close(() => resolve(port));
        });
    });
}

beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mediamtx-mcp-server-'));
    configPath = join(dir, 'config.json');
    // serverPort comes from the file (not from the env) → not env-locked,
    // so PATCH validation (e.g. invalid port) stays testable end-to-end.
    const port = await getFreePort();
    writeFileSync(configPath, JSON.stringify({ serverPort: port }), 'utf8');
    const config = new Config({
        CONFIG_PATH: configPath,
        MEDIAMTX_AUTH_TOKEN: 'geheim123456'
    }, noopLogger());
    server = new Server(config, noopLogger());
    await server.start();
    baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`;
});

afterAll(async () => {
    // Remove the signal handlers of the test instance again
    process.removeListener('SIGTERM', server.shutdown);
    process.removeListener('SIGINT', server.shutdown);
    server.httpServer.closeAllConnections();
    await new Promise((resolve) => server.httpServer.close(resolve));
    rmSync(dir, { recursive: true, force: true });
});

describe('Server — Smoke', () => {
    it('antwortet auf /health mit 200 { status: "ok" }', async () => {
        const res = await fetch(`${baseUrl}/health`);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ status: 'ok' });
    });

    it('setzt Security-Header', async () => {
        const res = await fetch(`${baseUrl}/health`);
        expect(res.headers.get('x-frame-options')).toBe('DENY');
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    });

    it('unbekannte Route (non-GET) → 404 im Fehlerformat', async () => {
        const res = await fetch(`${baseUrl}/does-not-exist`, { method: 'POST' });
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: 'Not found', status: 'error', code: 'not_found' });
    });
});

describe('Server — Settings-API', () => {
    it('GET /api/settings → maskierter Token + runtimeKeys/restartKeys', async () => {
        const res = await fetch(`${baseUrl}/api/settings`);
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data.mediamtxAuthToken).toBe('••••3456');
        expect(body.data.runtimeKeys).toContain('verbose');
        expect(body.data.restartKeys).toContain('serverPort');
        // apiVersion is read per request (MediaMTXService.apiPrefix) → runtime.
        expect(body.data.runtimeKeys).toContain('mediamtxApiVersion');
        expect(body.data.restartKeys).not.toContain('mediamtxApiVersion');
    });

    it('PATCH /api/settings { verbose: true } → applied', async () => {
        const res = await fetch(`${baseUrl}/api/settings`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ verbose: true })
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: true, data: { applied: ['verbose'], restartRequired: [] } });
    });

    it('PATCH /api/settings mit ungültigem Port → 400 invalid_settings', async () => {
        const res = await fetch(`${baseUrl}/api/settings`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ serverPort: 70000 })
        });
        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.code).toBe('invalid_settings');
    });

    it('PATCH /api/settings mit maskiertem Token → Token unverändert', async () => {
        const res = await fetch(`${baseUrl}/api/settings`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mediamtxAuthToken: '••••3456' })
        });
        expect(res.status).toBe(200);
        const settings = await (await fetch(`${baseUrl}/api/settings`)).json();
        expect(settings.data.mediamtxAuthToken).toBe('••••3456');
    });
});