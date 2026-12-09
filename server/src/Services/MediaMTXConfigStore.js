import { writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import YAML from 'yaml';
import { noopLogger } from '../Utils/logger.js';

/** Marker the MediaMTX API returns for protected values (passwords, tokens). */
const REDACTED_MARKER = '<redacted>';

/**
 * Persists the MediaMTX configuration as a YAML file.
 *
 * After a successful config mutation (see MediaMTXService.onConfigMutated)
 * this store loads the current configuration via the API (global config,
 * path defaults, all paths — paginated) and writes it atomically to
 * `config.mediamtxConfigPath`.
 *
 * The output is a valid mediamtx.yml:
 *   - global config  → flat top-level keys (incl. authInternalUsers)
 *   - pathDefaults   → nested under `pathDefaults:`
 *   - paths          → nested under `paths:` (name → config map)
 *
 * Redaction guard (known bug M3 from mediamtx-ui): if the loaded config
 * contains `<redacted>` values, the save is SKIPPED — otherwise
 * masking (e.g. passwords) would corrupt the plaintext configuration.
 */
class MediaMTXConfigStore {
    /**
     * @param {object} [params] - Service dependencies
     * @param {Config} [params.config] - config (mediamtxConfigPath/mediamtxApiVersion)
     * @param {Logger} [params.logger] - logger instance
     * @param {import('./MediaMTXService.js').MediaMTXService} [params.service] - API client
     *   (executes requests incl. error mapping; client rebuild on config
     *   change is handled by the service itself)
     */
    constructor({ config, logger, service } = {}) {
        this.config = config || null;
        this.label = '[MediaMTXConfigStore]';
        this.logger = logger || noopLogger();
        this.service = service || null;
    }

    /** True when saving is enabled (a path has been configured). */
    get enabled() {
        return Boolean(this.config?.mediamtxConfigPath);
    }

    /**
     * Loads the full config from MediaMTX and writes it atomically
     * to the configured path.
     * @returns {Promise<{ saved: boolean, path?: string, reason?: string }>}
     *   `reason`: `no_path` (no config path set) or `redacted`
     *   (loaded config contains `<redacted>` values → save skipped)
     */
    async save() {
        const path = this.config?.mediamtxConfigPath;
        if (!path) {
            this.logger.log(this.label, 'mediamtxConfigPath nicht gesetzt — Save übersprungen');
            return { saved: false, reason: 'no_path' };
        }
        if (!this.service) {
            throw new Error('MediaMTXConfigStore: kein service injiziert');
        }

        // Sequential (not parallel) to avoid connection-pool/keep-alive races.
        const globalConf = await this.get('/config/global/get');
        const pathDefaults = await this.get('/config/path-defaults/get');
        const paths = await this.getAllPaths();

        // Redaction guard: `<redacted>` values must never be written to the
        // file (would e.g. destroy passwords).
        if (this.#containsRedacted([globalConf, pathDefaults, paths])) {
            this.logger.warn(this.label, `Geladene Config enthält '${REDACTED_MARKER}'-Werte — Save übersprungen (Passwort-Schutz)`);
            return { saved: false, reason: 'redacted' };
        }

        const doc = {
            ...globalConf,
            pathDefaults,
            paths
        };

        let yamlText = YAML.stringify(doc, {
            lineWidth: 0,
            doubleQuotedAsJSON: true,
            trueStr: 'true',
            falseStr: 'false'
        });

        // eemeli/yaml follows YAML 1.2: "no"/"off" are not booleans there and
        // are therefore emitted unquoted. MediaMTX (Go yaml.v3, YAML 1.1)
        // parses them as false though → config load aborts. These string values
        // must be double-quoted.
        yamlText = yamlText
            .replaceAll('rtspEncryption: no', 'rtspEncryption: "no"')
            .replaceAll('rtmpEncryption: no', 'rtmpEncryption: "no"')
            .replaceAll('rpiCameraDenoise: off', 'rpiCameraDenoise: "off"');

        // Write atomically: first temp file, then rename (prevents
        // half-written files on a crash between write and sync).
        mkdirSync(dirname(path), { recursive: true });
        const tmpPath = `${path}.tmp`;
        writeFileSync(tmpPath, yamlText, 'utf8');
        renameSync(tmpPath, path);

        this.logger.log(this.label, `MediaMTX-Config gespeichert: ${path}`);
        return { saved: true, path };
    }

    /**
     * GETs a MediaMTX endpoint (relative to the API root, e.g.
     * `/config/global/get`). Retries transient network errors (up to
     * `retries`× with backoff), but not HTTP status errors (4xx/5xx —
     * deterministic).
     * @param {string} url
     * @param {number} [retries]
     * @returns {Promise<unknown>}
     */
    async get(url, retries = 2) {
        let lastErr;
        for (let attempt = 0; attempt <= retries; attempt++) {
            try {
                const res = await this.service.request('GET', url);
                if (res.status >= 400) {
                    throw new Error(`MediaMTX GET ${url} failed with status ${res.status}`);
                }
                return res.data;
            } catch (err) {
                lastErr = err;
                // Do not retry status errors (4xx/5xx) — deterministic.
                if (/failed with status \d{3}/.test(err.message)) break;
                if (attempt < retries) {
                    await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
                }
            }
        }
        throw lastErr;
    }

    /**
     * Loads ALL paths (paginated, itemsPerPage=100) and returns them as a
     * name→config map. The `name` field is removed from each entry
     * (the map key is the name).
     * @returns {Promise<Record<string, object>>}
     */
    async getAllPaths() {
        const paths = {};
        let page = 0;
        let pageCount = 1;
        while (page < pageCount) {
            const res = await this.get(`/config/paths/list?page=${page}&itemsPerPage=100`);
            pageCount = res?.pageCount ?? 1;
            for (const item of res?.items || []) {
                const { name, ...rest } = item;
                paths[name] = rest;
            }
            page += 1;
        }
        return paths;
    }

    /**
     * Redaction scan: true if any string value in the structure
     * contains `<redacted>` (nested in objects/arrays).
     * @param {unknown} value
     * @returns {boolean}
     */
    #containsRedacted(value) {
        if (typeof value === 'string') return value.includes(REDACTED_MARKER);
        if (Array.isArray(value)) return value.some((v) => this.#containsRedacted(v));
        if (value !== null && typeof value === 'object') {
            return Object.values(value).some((v) => this.#containsRedacted(v));
        }
        return false;
    }
}

export { MediaMTXConfigStore, REDACTED_MARKER };