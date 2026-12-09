import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { EventEmitter } from 'node:events';
import { noopLogger } from './Utils/logger.js';
import { McpToolCatalog } from './Services/MCP/McpToolCatalog.js';
import { McpPromptCatalog } from './Services/MCP/McpPromptCatalog.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Copies values defensively (arrays shallow, objects deep), so shared
 * default values and instance state can never mutate each other.
 * @param {unknown} value
 * @returns {unknown}
 */
const copyValue = (value) => {
    if (Array.isArray(value)) return [...value];
    if (value !== null && typeof value === 'object') return structuredClone(value);
    return value;
};

/**
 * Default instructions for the MCP protocol (fallback when mcpInstructions is empty).
 */
const DEFAULT_INSTRUCTIONS = '# MediaMTX MCP\n\nThis server exposes a running MediaMTX instance as MCP tools.\n\nUse the tools to list paths, inspect connections and manage the MediaMTX configuration. Base every answer on the tool results; if a tool returns nothing, say so instead of guessing.';

/**
 * Server parameters (its own HTTP server).
 */
const SERVER_PARAMS = {
    serverPort: { env: 'SERVER_PORT', type: 'integer', default: 3000 },
    verbose: { env: 'VERBOSE', type: 'boolean', default: false }
};

/**
 * MediaMTX parameters (video streaming server).
 *
 * `mediamtxAuthToken` is a secret: the real value comes exclusively from the
 * env (`MEDIAMTX_AUTH_TOKEN`) and is never persisted in config.json.
 */
const MEDIAMTX_PARAMS = {
    mediamtxBaseUrl: { env: 'MEDIAMTX_BASE_URL', type: 'string', default: 'http://mediamtx:9997' },
    mediamtxMetricsUrl: { env: 'MEDIAMTX_METRICS_URL', type: 'string', default: 'http://mediamtx:9998' },
    mediamtxPlaybackUrl: { env: 'MEDIAMTX_PLAYBACK_URL', type: 'string', default: 'http://localhost:9996' },
    // Secret: returned masked and never persisted.
    mediamtxAuthToken: { env: 'MEDIAMTX_AUTH_TOKEN', type: 'string', default: '', secret: true },
    mediamtxApiVersion: { env: 'MEDIAMTX_API_VERSION', type: 'string', default: 'v3' },
    mediamtxBridgeTimeout: { env: 'MEDIAMTX_BRIDGE_TIMEOUT', type: 'integer', default: 10000 },
    mediamtxConfigPath: { env: 'MEDIAMTX_CONFIG_PATH', type: 'string', default: '' },
    mediamtxLogPath: { env: 'MEDIAMTX_LOG_PATH', type: 'string', default: '' }
};

/**
 * MCP parameters (Model Context Protocol).
 */
const MCP_PARAMS = {
    mcpEnabled: { env: 'MCP_ENABLED', type: 'boolean', default: true },
    mcpPath: { env: 'MCP_PATH', type: 'string', default: '/mcp' },
    mcpAllowedHosts: { env: 'MCP_ALLOWED_HOSTS', type: 'array', default: [] },
    mcpInstructions: { env: 'MCP_INSTRUCTIONS', type: 'string', default: '' },
    // Per-tool/prompt overrides: Record `{ name: { enabled, description } }`.
    // Env value is JSON (e.g. MCP_TOOL_OVERRIDES='{"ping":{"enabled":false}}').
    mcpToolOverrides: { env: 'MCP_TOOL_OVERRIDES', type: 'object', default: {} },
    mcpPromptOverrides: { env: 'MCP_PROMPT_OVERRIDES', type: 'object', default: {} }
};

/** Parameter groups: name → params (also determines the structure of envLocked). */
const PARAM_GROUPS = {
    server: SERVER_PARAMS,
    mediamtx: MEDIAMTX_PARAMS,
    mcp: MCP_PARAMS
};

/** Keys that take effect without a restart. */
const RUNTIME_KEYS = [
    'verbose',
    'mediamtxBaseUrl',
    'mediamtxMetricsUrl',
    'mediamtxPlaybackUrl',
    'mediamtxAuthToken',
    'mediamtxApiVersion',
    'mediamtxBridgeTimeout',
    'mediamtxConfigPath',
    'mediamtxLogPath',
    'mcpEnabled',
    'mcpAllowedHosts',
    'mcpInstructions',
    'mcpToolOverrides',
    'mcpPromptOverrides'
];

/** Keys that require a restart (route registration / listening port). */
const RESTART_KEYS = ['serverPort', 'mcpPath'];

/** Read-only keys that a patch must never reach (env/file only). */
const READONLY_KEYS = ['configPath', 'runtimeKeys', 'restartKeys', 'envLocked'];

/**
 * Loads and manages the server configuration (env > config.json > defaults).
 *
 * Extends EventEmitter: `updateSettings()` emits a `change` event
 * (`{ changed, settings }`) so that services (from Phase 4 on) can react.
 */
class Config extends EventEmitter {
    static runtimeKeys = RUNTIME_KEYS;

    static restartKeys = RESTART_KEYS;

    /**
     * @param {Record<string, string | undefined>} [env] - Environment variables (test injection)
     * @param {Logger} [logger] - Logger instance
     */
    constructor(env = process.env, logger) {
        super();
        this.env = env;
        this.configPath = this.resolvePath();
        this.label = '[Config]';
        this.logger = logger || noopLogger();

        const loaded = existsSync(this.configPath) ? this.readConfigFile() : null;

        // Env-locked fields: group → key → name of the environment variable.
        // These values cannot be changed in the UI (env always wins).
        this.envLocked = Object.fromEntries(Object.keys(PARAM_GROUPS).map((group) => [group, {}]));

        // Parameter groups: env > config.json > default
        for (const [group, params] of Object.entries(PARAM_GROUPS)) {
            Object.assign(this, this.resolveParams(params, loaded, group));
        }

        // Catalogs for override validation (known tool/prompt names).
        this.mcpToolCatalog = new McpToolCatalog();
        this.mcpPromptCatalog = new McpPromptCatalog();
    }

    /**
     * Resolves the path to the configuration file.
     * @returns {string}
     */
    resolvePath() {
        return this.env.CONFIG_PATH || join(__dirname, '..', 'config.json');
    }

    /**
     * Reads config.json (defensive: malformed file → null).
     * @returns {Record<string, unknown> | null}
     */
    readConfigFile() {
        try {
            return JSON.parse(readFileSync(this.configPath, 'utf8'));
        } catch (err) {
            this.logger.error(this.label, 'config.json konnte nicht gelesen werden', { error: err.message });
            return null;
        }
    }

    /**
     * Parses an env value according to its type. Returns undefined if the value is empty/invalid.
     * @param {unknown} raw
     * @param {string} type
     * @returns {unknown}
     */
    parseEnvValue(raw, type) {
        if (raw === undefined || raw === null || raw === '') return undefined;
        switch (type) {
            case 'boolean':
                return raw === 'true' || raw === '1';
            case 'integer': {
                const n = parseInt(raw, 10);
                return Number.isNaN(n) ? undefined : n;
            }
            case 'number': {
                const n = parseFloat(raw);
                return Number.isNaN(n) ? undefined : n;
            }
            case 'array': {
                try {
                    const parsed = JSON.parse(raw);
                    return Array.isArray(parsed) ? parsed : undefined;
                } catch {
                    // Comma-separated → strings (e.g. allowed hosts)
                    return String(raw).split(',').map((s) => s.trim()).filter(Boolean);
                }
            }
            case 'object': {
                try {
                    const parsed = JSON.parse(raw);
                    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
                } catch {
                    return undefined;
                }
            }
            default:
                return String(raw);
        }
    }

    /**
     * Resolves a parameter group: env > config.json > default.
     * Side effect: env-locked keys are recorded in `envLocked`.
     * @param {Record<string, {env: string, type: string, default: unknown, secret?: boolean}>} params
     * @param {Record<string, unknown> | null} loadedGroup - loaded config.json (flat)
     * @param {string} group - group name (for envLocked)
     * @returns {Record<string, unknown>}
     */
    resolveParams(params, loadedGroup, group) {
        const out = {};
        for (const [key, spec] of Object.entries(params)) {
            const fromEnv = this.parseEnvValue(this.env[spec.env], spec.type);
            if (fromEnv !== undefined) this.envLocked[group][key] = spec.env;
            const fromFile = loadedGroup?.[key];
            const value = fromEnv !== undefined ? fromEnv : fromFile !== undefined ? fromFile : spec.default;
            // Copy values (arrays/objects), so the shared default value is never mutated.
            out[key] = copyValue(value);
        }
        return out;
    }

    /**
     * Masks a secret: `••••` + last 4 characters.
     * @param {string} value
     * @returns {string}
     */
    maskSecret(value) {
        if (!value) return '';
        return value.length <= 4 ? '••••' : `••••${value.slice(-4)}`;
    }

    /**
     * Checks whether a value is a valid http(s) URL.
     * @param {unknown} value
     * @returns {boolean}
     */
    isHttpUrl(value) {
        if (typeof value !== 'string' || value.trim() === '') return false;
        try {
            const url = new URL(value);
            return url.protocol === 'http:' || url.protocol === 'https:';
        } catch {
            return false;
        }
    }

    /**
     * Writes the default configuration explicitly (setup step, e.g. --init-config).
     * Env values override defaults; secrets stay empty placeholders.
     */
    saveDefaults() {
        const defaults = {};
        for (const params of Object.values(PARAM_GROUPS)) {
            for (const [key, spec] of Object.entries(params)) {
                const fromEnv = this.parseEnvValue(this.env[spec.env], spec.type);
                // Secret hygiene: secrets remain an empty placeholder
                // (the real value comes only from the env, never from the file).
                defaults[key] = spec.secret ? '' : fromEnv !== undefined ? fromEnv : copyValue(spec.default);
            }
        }
        writeFileSync(this.configPath, JSON.stringify(defaults, null, 4), 'utf8');
    }

    /**
     * Returns the current settings for the UI.
     * Secrets are masked — the real token is never returned.
     * @returns {Record<string, unknown>}
     */
    getSettings() {
        return {
            serverPort: this.serverPort,
            verbose: this.verbose,
            mediamtxBaseUrl: this.mediamtxBaseUrl,
            mediamtxMetricsUrl: this.mediamtxMetricsUrl,
            mediamtxPlaybackUrl: this.mediamtxPlaybackUrl,
            // Secret hygiene: the token is returned masked, never in plain text.
            mediamtxAuthToken: this.maskSecret(this.mediamtxAuthToken),
            mediamtxApiVersion: this.mediamtxApiVersion,
            mediamtxBridgeTimeout: this.mediamtxBridgeTimeout,
            mediamtxConfigPath: this.mediamtxConfigPath,
            mediamtxLogPath: this.mediamtxLogPath,
            mcpEnabled: this.mcpEnabled,
            mcpPath: this.mcpPath,
            mcpAllowedHosts: [...this.mcpAllowedHosts],
            mcpInstructions: this.mcpInstructions,
            mcpToolOverrides: copyValue(this.mcpToolOverrides ?? {}),
            mcpPromptOverrides: copyValue(this.mcpPromptOverrides ?? {}),
            // Read-only: path of the config file (CONFIG_PATH or default). UI display only.
            configPath: this.configPath,
            runtimeKeys: [...Config.runtimeKeys],
            restartKeys: [...Config.restartKeys],
            envLocked: Object.fromEntries(Object.entries(this.envLocked).map(([group, keys]) => [group, { ...keys }]))
        };
    }

    /**
     * Snapshot of the current runtime state (for merging + change detection).
     * @returns {Record<string, unknown>}
     */
    #snapshot() {
        return {
            serverPort: this.serverPort,
            verbose: this.verbose,
            mediamtxBaseUrl: this.mediamtxBaseUrl,
            mediamtxMetricsUrl: this.mediamtxMetricsUrl,
            mediamtxPlaybackUrl: this.mediamtxPlaybackUrl,
            mediamtxAuthToken: this.mediamtxAuthToken,
            mediamtxApiVersion: this.mediamtxApiVersion,
            mediamtxBridgeTimeout: this.mediamtxBridgeTimeout,
            mediamtxConfigPath: this.mediamtxConfigPath,
            mediamtxLogPath: this.mediamtxLogPath,
            mcpEnabled: this.mcpEnabled,
            mcpPath: this.mcpPath,
            mcpAllowedHosts: [...this.mcpAllowedHosts],
            mcpInstructions: this.mcpInstructions,
            mcpToolOverrides: copyValue(this.mcpToolOverrides ?? {}),
            mcpPromptOverrides: copyValue(this.mcpPromptOverrides ?? {})
        };
    }

    /**
     * Validates a complete settings object.
     * @param {Record<string, unknown>} s
     * @returns {string[]} Error list (empty = valid)
     */
    validateSettings(s) {
        const errors = [];
        if (!Number.isInteger(s.serverPort) || s.serverPort < 1 || s.serverPort > 65535)
            errors.push('serverPort muss eine Ganzzahl zwischen 1 und 65535 sein');
        if (typeof s.verbose !== 'boolean')
            errors.push('verbose muss ein Boolean sein');
        if (!this.isHttpUrl(s.mediamtxBaseUrl))
            errors.push('mediamtxBaseUrl muss eine gültige http(s)-URL sein');
        if (!this.isHttpUrl(s.mediamtxMetricsUrl))
            errors.push('mediamtxMetricsUrl muss eine gültige http(s)-URL sein');
        if (!this.isHttpUrl(s.mediamtxPlaybackUrl))
            errors.push('mediamtxPlaybackUrl muss eine gültige http(s)-URL sein');
        if (typeof s.mediamtxAuthToken !== 'string')
            errors.push('mediamtxAuthToken muss ein String sein');
        if (typeof s.mediamtxApiVersion !== 'string' || s.mediamtxApiVersion.length === 0 || s.mediamtxApiVersion.startsWith('/'))
            errors.push('mediamtxApiVersion darf nicht leer sein und nicht mit "/" beginnen');
        if (!Number.isInteger(s.mediamtxBridgeTimeout) || s.mediamtxBridgeTimeout < 1000)
            errors.push('mediamtxBridgeTimeout muss eine Ganzzahl >= 1000 (ms) sein');
        if (typeof s.mediamtxConfigPath !== 'string')
            errors.push('mediamtxConfigPath muss ein String sein');
        if (typeof s.mediamtxLogPath !== 'string')
            errors.push('mediamtxLogPath muss ein String sein');
        if (typeof s.mcpEnabled !== 'boolean')
            errors.push('mcpEnabled muss ein Boolean sein');
        if (typeof s.mcpPath !== 'string' || !s.mcpPath.startsWith('/'))
            errors.push('mcpPath muss ein String mit führendem "/" sein');
        if (!Array.isArray(s.mcpAllowedHosts) || s.mcpAllowedHosts.some((h) => typeof h !== 'string'))
            errors.push('mcpAllowedHosts muss ein Array aus Strings sein');
        if (typeof s.mcpInstructions !== 'string')
            errors.push('mcpInstructions muss ein String sein');
        errors.push(...this.#validateOverrides(s.mcpToolOverrides, this.mcpToolCatalog, 'mcpToolOverrides', 'Tool'));
        errors.push(...this.#validateOverrides(s.mcpPromptOverrides, this.mcpPromptCatalog, 'mcpPromptOverrides', 'Prompt'));
        return errors;
    }

    /**
     * Validates an override record (`{ name: { enabled, description } }`)
     * against the catalog: only known names, only known fields,
     * correct field types.
     * @param {Record<string, unknown>} overrides
     * @param {McpToolCatalog|McpPromptCatalog} catalog
     * @param {string} label - Prefix for error messages (e.g. 'mcpToolOverrides')
     * @param {string} kind - Type designation for messages ('Tool'/'Prompt')
     * @returns {string[]} Error list (empty = valid)
     */
    #validateOverrides(overrides, catalog, label, kind) {
        const errors = [];
        if (overrides === undefined || overrides === null) return errors;
        if (typeof overrides !== 'object' || Array.isArray(overrides)) {
            errors.push(`${label} muss ein Objekt sein`);
            return errors;
        }
        for (const [name, entry] of Object.entries(overrides)) {
            if (!catalog.has(name)) {
                errors.push(`${label}.${name} ist kein bekanntes ${kind}`);
                continue;
            }
            if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
                errors.push(`${label}.${name} muss ein Objekt sein`);
                continue;
            }
            for (const field of Object.keys(entry)) {
                if (field !== 'enabled' && field !== 'description') {
                    errors.push(`${label}.${name}.${field} ist ein unbekanntes Feld`);
                }
            }
            if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') {
                errors.push(`${label}.${name}.enabled muss ein Boolean sein`);
            }
            if (entry.description !== undefined) {
                if (typeof entry.description !== 'string') {
                    errors.push(`${label}.${name}.description muss ein String sein`);
                } else if (entry.description.length > 500) {
                    errors.push(`${label}.${name}.description darf maximal 500 Zeichen lang sein`);
                }
            }
        }
        return errors;
    }

    /**
     * Removes env-locked keys from a patch object (env always wins).
     * @param {Record<string, unknown>} obj
     * @returns {Record<string, unknown>}
     */
    stripEnvLocked(obj) {
        const out = { ...obj };
        for (const locked of Object.values(this.envLocked)) {
            for (const key of Object.keys(locked)) delete out[key];
        }
        return out;
    }

    /**
     * Applies a partial patch: strip envLocked → merge → validate
     * → runtime state → persist → change event.
     * @param {Record<string, unknown>} patch
     * @returns {{ applied: string[], restartRequired: string[] }}
     */
    updateSettings(patch) {
        const current = this.#snapshot();

        // Remove env-locked keys + read-only keys from the patch
        // (the UI may send complete drafts).
        const p = this.stripEnvLocked(patch);
        for (const key of READONLY_KEYS) delete p[key];

        // Token rule: masked value = unchanged, empty = clear, otherwise = new.
        if (typeof p.mediamtxAuthToken === 'string' && p.mediamtxAuthToken.startsWith('••••')) {
            delete p.mediamtxAuthToken;
        }

        const next = { ...current, ...p };

        // Normalize URLs (no trailing slashes) before validation/persistence.
        for (const key of ['mediamtxBaseUrl', 'mediamtxMetricsUrl', 'mediamtxPlaybackUrl']) {
            if (typeof next[key] === 'string') next[key] = next[key].replace(/\/+$/, '');
        }

        const errors = this.validateSettings(next);
        if (errors.length > 0) {
            const err = new Error(errors.join('; '));
            err.status = 400;
            err.code = 'invalid_settings';
            throw err;
        }

        // Update the runtime state
        this.serverPort = next.serverPort;
        this.verbose = next.verbose;
        this.mediamtxBaseUrl = next.mediamtxBaseUrl;
        this.mediamtxMetricsUrl = next.mediamtxMetricsUrl;
        this.mediamtxPlaybackUrl = next.mediamtxPlaybackUrl;
        this.mediamtxAuthToken = next.mediamtxAuthToken;
        this.mediamtxApiVersion = next.mediamtxApiVersion;
        this.mediamtxBridgeTimeout = next.mediamtxBridgeTimeout;
        this.mediamtxConfigPath = next.mediamtxConfigPath;
        this.mediamtxLogPath = next.mediamtxLogPath;
        this.mcpEnabled = next.mcpEnabled;
        this.mcpPath = next.mcpPath;
        this.mcpAllowedHosts = [...next.mcpAllowedHosts];
        this.mcpInstructions = next.mcpInstructions;
        this.mcpToolOverrides = copyValue(next.mcpToolOverrides ?? {});
        this.mcpPromptOverrides = copyValue(next.mcpPromptOverrides ?? {});

        // Persist (config.json) — secrets are never written.
        this.persist();

        const changed = Object.keys(p).filter((k) => JSON.stringify(current[k]) !== JSON.stringify(next[k]));

        // Change event for services (from Phase 4: MediaMTXService etc.).
        this.emit('change', { changed, settings: this.getSettings() });

        return {
            applied: changed.filter((k) => Config.runtimeKeys.includes(k)),
            restartRequired: changed.filter((k) => Config.restartKeys.includes(k))
        };
    }

    /**
     * Writes the current settings to config.json.
     * Secret hygiene: `mediamtxAuthToken` is never persisted (empty placeholder).
     */
    persist() {
        writeFileSync(
            this.configPath,
            JSON.stringify(
                {
                    serverPort: this.serverPort,
                    verbose: this.verbose,
                    mediamtxBaseUrl: this.mediamtxBaseUrl,
                    mediamtxMetricsUrl: this.mediamtxMetricsUrl,
                    mediamtxPlaybackUrl: this.mediamtxPlaybackUrl,
                    mediamtxAuthToken: '',
                    mediamtxApiVersion: this.mediamtxApiVersion,
                    mediamtxBridgeTimeout: this.mediamtxBridgeTimeout,
                    mediamtxConfigPath: this.mediamtxConfigPath,
                    mediamtxLogPath: this.mediamtxLogPath,
                    mcpEnabled: this.mcpEnabled,
                    mcpPath: this.mcpPath,
                    mcpAllowedHosts: this.mcpAllowedHosts,
                    mcpInstructions: this.mcpInstructions,
                    mcpToolOverrides: this.mcpToolOverrides,
                    mcpPromptOverrides: this.mcpPromptOverrides
                },
                null,
                4
            ),
            'utf8'
        );
    }
}

export { Config, SERVER_PARAMS, MEDIAMTX_PARAMS, MCP_PARAMS, PARAM_GROUPS, DEFAULT_INSTRUCTIONS };