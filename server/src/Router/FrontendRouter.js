import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { noopLogger } from '../Utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Placeholder response until the frontend is (built/installed). */
const PLACEHOLDER_HTML = `<!doctype html>
<html lang="de">
<head><meta charset="utf-8"><title>mediamtx-mcp</title></head>
<body style="font-family: sans-serif; padding: 2rem;">
<h1>Frontend nicht verfügbar</h1>
<p>Das Frontend ist noch nicht gebaut bzw. nicht instaliiert (<code>frontend/dist</code> fehlt).</p>
<p>Entwicklung: Vite-Devserver starten (<code>npm run dev</code> in <code>frontend/</code>).
Produktion: Frontend bauen (<code>npm run build</code> in <code>frontend/</code>).</p>
</body>
</html>`;

/**
 * Frontend router: static files (prod) or the Vite dev server (dev).
 *
 * The router handles gracefully that `frontend/dist` or `frontend/node_modules`
 * are missing (e.g. a fresh clone without npm install):
 * dev without Vite/index.html or prod without dist → 503 with a clear notice page.
 */
class FrontendRouter {
    /**
     * @param {Config} config - Config object
     * @param {import('node:http').Server} httpServer - HTTP server instance
     * @param {Logger} [logger] - Logger instance
     */
    constructor(config, httpServer, logger) {
        this.config = config;
        this.httpServer = httpServer;
        this.label = '[FrontendRouter]';
        this.logger = logger || noopLogger();

        this.router = express.Router();

        this.projectRoot = this.resolveProjectRoot();
        this.uiDir = this.config?.uiDir || 'frontend';
        this.buildDir = path.resolve(this.projectRoot, this.uiDir, 'dist');
        this.indexHtml = path.resolve(this.projectRoot, this.uiDir, 'index.html');
        this.viteServer = null;
    }

    /**
     * Determines the project root directory (the folder containing the frontend directory)
     * by walking up from here until frontend/package.json is found.
     * @returns {string}
     */
    resolveProjectRoot() {
        let dir = __dirname;
        for (let i = 0; i < 6; i++) {
            if (fs.existsSync(path.join(dir, 'frontend', 'package.json'))) {
                return dir;
            }
            const parent = path.dirname(dir);
            if (parent === dir) break;
            dir = parent;
        }
        return path.resolve(__dirname, '..', '..', '..');
    }

    /**
     * True for paths the Vite dev server must serve itself (assets, modules,
     * internal endpoints). Everything else is an SPA route → index.html.
     * @param {string} url
     * @returns {boolean}
     */
    isAssetPath(url) {
        const p = (url || '').split('?')[0].split('#')[0];
        return (
            p.startsWith('/@') ||
            p.startsWith('/src/') ||
            p.startsWith('/node_modules/') ||
            p.startsWith('/@fs') ||
            p === '/favicon.ico' ||
            /\.[a-zA-Z0-9]{1,8}$/.test(p)
        );
    }

    /**
     * Initializes the frontend router: Vite dev server in dev mode,
     * static files in prod mode. If something is missing, there is a 503 + notice.
     * @returns {Promise<void>}
     */
    async init() {
        if (process.env.NODE_ENV === 'development') {
            await this.initDev();
        } else {
            this.initProd();
        }
    }

    /**
     * Dev mode: Vite middleware server, if Vite is resolvable and
     * frontend/index.html exists. Otherwise placeholder + clear notice log.
     * @returns {Promise<void>}
     */
    async initDev() {
        const vite = await this.loadVite();
        if (!vite) {
            this.logger.warn(this.label, 'Vite nicht auflösbar (frontend/node_modules fehlt?) — Platzhalter wird ausgeliefert');
            this.registerPlaceholder();
            return;
        }
        if (!fs.existsSync(this.indexHtml)) {
            this.logger.warn(this.label, 'frontend/index.html fehlt — Platzhalter wird ausgeliefert');
            this.registerPlaceholder();
            return;
        }

        this.viteServer = await vite.createServer({
            root: path.resolve(this.projectRoot, this.uiDir),
            server: {
                middlewareMode: true,
                ws: this.httpServer ? { server: this.httpServer } : {}
            },
            appType: 'custom'
        });

        // SPA fallback: deep links serve index.html instead of 404.
        // Registered BEFORE the Vite middleware; asset paths go to Vite.
        const serveIndex = async (req, res) => {
            let html = fs.readFileSync(this.indexHtml, 'utf-8');
            html = await this.viteServer.transformIndexHtml(req.url, html);
            res.send(html);
        };
        this.router.get('/', serveIndex);
        this.router.get('/*splat', (req, res, next) => {
            if (this.isAssetPath(req.url)) return next();
            serveIndex(req, res);
        });
        this.router.use(this.viteServer.middlewares);
    }

    /**
     * Prod mode: express.static(frontend/dist) + catch-all → index.html.
     * Missing dist → 503 with notice page.
     */
    initProd() {
        if (fs.existsSync(this.buildDir)) {
            this.router.use(express.static(this.buildDir));
        } else {
            this.logger.warn(this.label, 'frontend/dist fehlt — npm run build in frontend/ ausführen');
        }
        const serveCatchAll = (req, res) => {
            const indexPath = path.join(this.buildDir, 'index.html');
            if (fs.existsSync(indexPath)) {
                res.sendFile(indexPath);
            } else {
                res.status(503).type('html').send(PLACEHOLDER_HTML);
            }
        };
        // Note: Express 5 ('/*splat' via path-to-regexp v8) does NOT match '/'
        // — register the root separately.
        this.router.get('/', serveCatchAll);
        this.router.get('/*splat', serveCatchAll);
    }

    /** Registers the 503 placeholder (catch-all) for all GET requests. */
    registerPlaceholder() {
        const sendPlaceholder = (req, res) => res.status(503).type('html').send(PLACEHOLDER_HTML);
        this.router.get('/', sendPlaceholder);
        this.router.get('/*splat', sendPlaceholder);
    }

    /**
     * Starts a Vite dev server in middleware mode (if Vite is resolvable).
     * @returns {Promise<object | null>}
     */
    async loadVite() {
        try {
            const uiRoot = path.resolve(this.projectRoot, this.uiDir);
            const require = createRequire(path.join(uiRoot, 'package.json'));
            const vite = await import(require.resolve('vite'));
            return vite;
        } catch (e) {
            this.logger.error(this.label, 'Vite nicht auflösbar', { error: e.message });
            return null;
        }
    }

    /** Stops the Vite dev server (shutdown). */
    async close() {
        if (this.viteServer) {
            await this.viteServer.close();
            this.viteServer = null;
        }
    }
}

export { FrontendRouter };