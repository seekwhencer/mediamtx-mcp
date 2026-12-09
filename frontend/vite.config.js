import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Vite configuration for the frontend.
 *
 * `appType: 'custom'`: the server (FrontendRouter) takes over serving —
 * in dev mode it embeds Vite as middleware, in prod it serves dist statically.
 * The FrontendRouter sets the server options (root, middlewareMode, ws)
 * inline so that the same configuration applies to `vite build` and
 * middleware operation.
 */
export default defineConfig({
    base: '/',
    build: {
        outDir: 'dist'
    },
    plugins: [react()],
    appType: 'custom'
});