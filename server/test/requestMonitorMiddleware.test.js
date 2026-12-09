import { describe, it, expect, afterAll } from 'vitest';
import express from 'express';
import http from 'node:http';
import { createServer } from 'node:net';
import { RequestMonitorService } from '../src/Services/RequestMonitorService.js';
import { createRequestMonitorMiddleware, maskSecrets } from '../src/Utils/requestMonitorMiddleware.js';
import { noopLogger } from '../src/Utils/logger.js';

/**
 * Request capture middleware integration test: real Express app with
 * express.json() + middleware (mount order as in Server.start), fake
 * monitor service. Checks scope filter, record fields (status/durationMs/
 * rpcMethod/previews), SSE handling, secret masking and error responses.
 */

/** Finds a free port on localhost. */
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

/**
 * Builds a test app: express.json() → monitor middleware → routes →
 * error handler (order as in the real server).
 * @param {object} [config] - Config attrs for the middleware (mcpPath)
 * @returns {Promise<{ port: number, monitor: RequestMonitorService, close: () => Promise<void> }>}
 */
async function startApp(config = { mcpPath: '/mcp' }) {
    const monitor = new RequestMonitorService({ logger: noopLogger() });
    const app = express();
    app.use(express.json());
    app.use(createRequestMonitorMiddleware({ monitor, config, logger: noopLogger() }));

    // Outside the scope: static path / frontend catch-all-like.
    app.get('/', (req, res) => res.type('html').send('<h1>static</h1>'));
    // No record, although /mcp starts as a prefix (exact path counts).
    app.get('/mcpfoo', (req, res) => res.json({ ok: true }));

    // API routes.
    app.get('/api/thing', (req, res) => res.json({ ok: true }));
    app.post('/api/echo', (req, res) => res.json({ echo: req.body ?? null }));
    app.get('/api/leaky', (req, res) => res.json({ token: 'resp-geheim', safe: 1 }));
    app.get('/api/boom', () => {
        throw new Error('kaputt');
    });

    // MCP endpoint (JSON response) + SSE simulation under /api (scope).
    app.post('/mcp', (req, res) => res.json({ jsonrpc: '2.0', id: req.body?.id ?? 1, result: {} }));
    app.get('/api/sse', (req, res) => {
        res.setHeader('content-type', 'text/event-stream');
        res.write('data: hallo\n\n');
        res.end();
    });

    // Central error handler (like Server.js): error responses are captured.
    app.use((error, req, res, next) => {
        res.status(500).json({ error: error.message, status: 'error', code: 'internal_error' });
    });

    const port = await getFreePort();
    const server = http.createServer(app);
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
    });

    return {
        port,
        monitor,
        close: () => new Promise((resolve) => {
            server.closeAllConnections();
            server.close(resolve);
        })
    };
}

let app;

afterAll(async () => {
    await app?.close();
    app = null;
});

describe('RequestMonitorMiddleware — Scope-Filter', () => {
    it('erfasst /api-Requests nicht erfasst statische Pfade', async () => {
        app = await startApp();
        try {
            await fetch(`http://127.0.0.1:${app.port}/`);
            expect(app.monitor.getSnapshot().requests).toHaveLength(0);

            await fetch(`http://127.0.0.1:${app.port}/mcpfoo`);
            expect(app.monitor.getSnapshot().requests).toHaveLength(0);

            await fetch(`http://127.0.0.1:${app.port}/api/thing`);
            expect(app.monitor.getSnapshot().requests).toHaveLength(1);
        } finally {
            await app.close();
            app = null;
        }
    });

    it('erfasst Health-Endpoints nicht (nur /api/* und MCP-Pfad)', async () => {
        app = await startApp();
        try {
            const res = await fetch(`http://127.0.0.1:${app.port}/health`);
            expect(res.status).toBe(404);
            expect(app.monitor.getSnapshot().requests).toHaveLength(0);
        } finally {
            await app.close();
            app = null;
        }
    });
});

describe('RequestMonitorMiddleware — Record-Felder', () => {
    it('POST /api/echo mit JSON-Body → Record mit status/durationMs/Previews', async () => {
        app = await startApp();
        try {
            const res = await fetch(`http://127.0.0.1:${app.port}/api/echo`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ hello: 'welt' })
            });
            expect(res.status).toBe(200);

            const requests = app.monitor.getSnapshot().requests;
            expect(requests).toHaveLength(1);
            const record = requests[0];
            expect(record.method).toBe('POST');
            expect(record.path).toBe('/api/echo');
            expect(record.status).toBe(200);
            expect(typeof record.durationMs).toBe('number');
            expect(record.durationMs).toBeGreaterThanOrEqual(0);
            expect(Number.isNaN(Date.parse(record.at))).toBe(false);
            expect(record.rpcMethod).toBeNull();
            expect(record.requestPreview).toBe('{"hello":"welt"}');
            expect(record.responsePreview).toBe('{"echo":{"hello":"welt"}}');
            expect(record.streamed).toBe(false);
            expect(record.truncated).toBe(false);
        } finally {
            await app.close();
            app = null;
        }
    });

    it('POST /mcp mit JSON-RPC-Body → rpcMethod gesetzt', async () => {
        app = await startApp();
        try {
            const res = await fetch(`http://127.0.0.1:${app.port}/mcp`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
            });
            expect(res.status).toBe(200);

            const record = app.monitor.getSnapshot().requests[0];
            expect(record.rpcMethod).toBe('initialize');
            expect(record.path).toBe('/mcp');
        } finally {
            await app.close();
            app = null;
        }
    });

    it('erfasst auch Fehler-Antworten (500 über Error-Handler)', async () => {
        app = await startApp();
        try {
            const res = await fetch(`http://127.0.0.1:${app.port}/api/boom`);
            expect(res.status).toBe(500);

            const record = app.monitor.getSnapshot().requests[0];
            expect(record.path).toBe('/api/boom');
            expect(record.status).toBe(500);
        } finally {
            await app.close();
            app = null;
        }
    });

    it('kürzt lange Request-Previews auf ~500 Zeichen (truncated-Flag)', async () => {
        app = await startApp();
        try {
            const long = 'x'.repeat(800);
            await fetch(`http://127.0.0.1:${app.port}/api/echo`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ data: long })
            });

            const record = app.monitor.getSnapshot().requests[0];
            expect(record.requestPreview).toHaveLength(500);
            expect(record.truncated).toBe(true);
        } finally {
            await app.close();
            app = null;
        }
    });
});

describe('RequestMonitorMiddleware — SSE', () => {
    it('text/event-stream → streamed:true, responsePreview null (Body wird nicht ausgewertet)', async () => {
        app = await startApp();
        try {
            const res = await fetch(`http://127.0.0.1:${app.port}/api/sse`);
            expect(res.status).toBe(200);
            await res.text();

            const record = app.monitor.getSnapshot().requests[0];
            expect(record.path).toBe('/api/sse');
            expect(record.streamed).toBe(true);
            expect(record.responsePreview).toBeNull();
            expect(record.truncated).toBe(false);
        } finally {
            await app.close();
            app = null;
        }
    });
});

describe('RequestMonitorMiddleware — Secret-Masking', () => {
    it('Request-Body mit token-Feld → Preview enthält *** nicht den Klartext', async () => {
        app = await startApp();
        try {
            await fetch(`http://127.0.0.1:${app.port}/api/echo`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ token: 'geheim', other: 'wert' })
            });

            const record = app.monitor.getSnapshot().requests[0];
            expect(record.requestPreview).toContain('***');
            expect(record.requestPreview).not.toContain('geheim');
            expect(record.requestPreview).toContain('wert');
        } finally {
            await app.close();
            app = null;
        }
    });

    it('Authorization-Header wird nie geloggt (Record enthält keine Headers)', async () => {
        app = await startApp();
        try {
            await fetch(`http://127.0.0.1:${app.port}/api/thing`, {
                headers: { authorization: 'Bearer super-geheim' }
            });

            const record = app.monitor.getSnapshot().requests[0];
            expect(JSON.stringify(record)).not.toContain('super-geheim');
        } finally {
            await app.close();
            app = null;
        }
    });

    it('Antwort-Body wird doppelt maskiert (Sicherheitsnetz)', async () => {
        app = await startApp();
        try {
            await fetch(`http://127.0.0.1:${app.port}/api/leaky`);

            const record = app.monitor.getSnapshot().requests[0];
            expect(record.responsePreview).toContain('***');
            expect(record.responsePreview).not.toContain('resp-geheim');
            expect(record.responsePreview).toContain('"safe":1');
        } finally {
            await app.close();
            app = null;
        }
    });
});

describe('maskSecrets (Unit)', () => {
    it('maskiert Secret-Felder case-insensitive per Substring', () => {
        const masked = maskSecrets({
            token: 'a',
            password: 'b',
            apiKey: 'c',
            api_key: 'd',
            authorization: 'e',
            auth: 'f',
            mySecret: 'g',
            unsuspicious: 'wert'
        });
        expect(masked).toEqual({
            token: '***',
            password: '***',
            apiKey: '***',
            api_key: '***',
            authorization: '***',
            auth: '***',
            mySecret: '***',
            unsuspicious: 'wert'
        });
    });

    it('maskiert rekursiv auch verschachtelte Felder und Array-Elemente', () => {
        const masked = maskSecrets({
            outer: { nested: { apikey: 'deep' }, keep: 1 },
            list: [{ password: 'x' }, { ok: true }]
        });
        expect(masked).toEqual({
            outer: { nested: { apikey: '***' }, keep: 1 },
            list: [{ password: '***' }, { ok: true }]
        });
    });

    it('mutiert die Eingabe nicht', () => {
        const input = { token: 'geheim' };
        maskSecrets(input);
        expect(input.token).toBe('geheim');
    });

    it('nicht-Objekte unverändert (Primitiv/Array-Struktur bleibt)', () => {
        expect(maskSecrets('text')).toBe('text');
        expect(maskSecrets(42)).toBe(42);
        expect(maskSecrets(null)).toBeNull();
        expect(maskSecrets([1, 'zwei'])).toEqual([1, 'zwei']);
    });
});