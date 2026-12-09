import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Config } from '../src/Config.js';
import { noopLogger } from '../src/Utils/logger.js';

let dir;
let configPath;

/** Creates a Config with an isolated CONFIG_PATH (temp directory). */
function makeConfig(env = {}) {
    return new Config({ CONFIG_PATH: configPath, ...env }, noopLogger());
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mediamtx-mcp-config-'));
    configPath = join(dir, 'config.json');
});

afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('Config — Precedence (env > config.json > Defaults)', () => {
    it('liefert Defaults ohne env und ohne Datei', () => {
        const config = makeConfig();
        expect(config.serverPort).toBe(3000);
        expect(config.verbose).toBe(false);
        expect(config.mediamtxBaseUrl).toBe('http://mediamtx:9997');
        expect(config.mediamtxMetricsUrl).toBe('http://mediamtx:9998');
        expect(config.mediamtxPlaybackUrl).toBe('http://localhost:9996');
        expect(config.mediamtxApiVersion).toBe('v3');
        expect(config.mediamtxBridgeTimeout).toBe(10000);
        expect(config.mediamtxConfigPath).toBe('');
        expect(config.mediamtxLogPath).toBe('');
        expect(config.mcpEnabled).toBe(true);
        expect(config.mcpPath).toBe('/mcp');
        expect(config.mcpAllowedHosts).toEqual([]);
        expect(config.mcpInstructions).toBe('');
    });

    it('bevorzugt config.json gegenüber Defaults', () => {
        writeFileSync(configPath, JSON.stringify({ serverPort: 4000, verbose: true, mediamtxBaseUrl: 'http://from-file:9997' }), 'utf8');
        const config = makeConfig();
        expect(config.serverPort).toBe(4000);
        expect(config.verbose).toBe(true);
        expect(config.mediamtxBaseUrl).toBe('http://from-file:9997');
    });

    it('bevorzugt env gegenüber config.json', () => {
        writeFileSync(configPath, JSON.stringify({ serverPort: 4000, mediamtxBaseUrl: 'http://from-file:9997' }), 'utf8');
        const config = makeConfig({ SERVER_PORT: '3100', MEDIAMTX_BASE_URL: 'http://from-env:9997' });
        expect(config.serverPort).toBe(3100);
        expect(config.mediamtxBaseUrl).toBe('http://from-env:9997');
    });
});

describe('Config — Env-Typ-Parsing', () => {
    it('parst boolean', () => {
        expect(makeConfig({ VERBOSE: 'true' }).verbose).toBe(true);
        expect(makeConfig({ VERBOSE: '1' }).verbose).toBe(true);
        expect(makeConfig({ MCP_ENABLED: 'false' }).mcpEnabled).toBe(false);
        expect(makeConfig({ MCP_ENABLED: '0' }).mcpEnabled).toBe(false);
    });

    it('parst integer und number', () => {
        expect(makeConfig({ SERVER_PORT: '8080' }).serverPort).toBe(8080);
        expect(makeConfig({ MEDIAMTX_BRIDGE_TIMEOUT: '5000' }).mediamtxBridgeTimeout).toBe(5000);
    });

    it('ignoriert ungültige integer-Werte (→ Datei/Default)', () => {
        writeFileSync(configPath, JSON.stringify({ serverPort: 4000 }), 'utf8');
        expect(makeConfig({ SERVER_PORT: 'abc' }).serverPort).toBe(4000);
        expect(makeConfig({ SERVER_PORT: '' }).serverPort).toBe(4000);
    });

    it('parst array als JSON oder kommagetrennt', () => {
        expect(makeConfig({ MCP_ALLOWED_HOSTS: '["a.example","b.example"]' }).mcpAllowedHosts).toEqual(['a.example', 'b.example']);
        expect(makeConfig({ MCP_ALLOWED_HOSTS: 'a.example, b.example' }).mcpAllowedHosts).toEqual(['a.example', 'b.example']);
    });

    it('parst string', () => {
        expect(makeConfig({ MCP_INSTRUCTIONS: 'Meine Anleitung' }).mcpInstructions).toBe('Meine Anleitung');
    });
});

describe('Config — envLocked / stripEnvLocked', () => {
    it('markiert env-gelockte Keys', () => {
        const config = makeConfig({ SERVER_PORT: '3100', MCP_PATH: '/mcp-x' });
        expect(config.envLocked.server.serverPort).toBe('SERVER_PORT');
        expect(config.envLocked.mcp.mcpPath).toBe('MCP_PATH');
        expect(config.envLocked.mediamtx).toEqual({});
    });

    it('stripEnvLocked entfernt gelockte Keys', () => {
        const config = makeConfig({ SERVER_PORT: '3100' });
        expect(config.stripEnvLocked({ serverPort: 4000, verbose: true })).toEqual({ verbose: true });
        expect(config.stripEnvLocked(null)).toEqual({});
    });

    it('updateSettings ignoriert env-gelockte Keys', () => {
        const config = makeConfig({ SERVER_PORT: '3100' });
        const result = config.updateSettings({ serverPort: 4000, verbose: true });
        expect(config.serverPort).toBe(3100);
        expect(result.applied).toEqual(['verbose']);
        expect(result.restartRequired).toEqual([]);
    });
});

describe('Config — Secret-Maskierung + Persist-Hygiene', () => {
    it('maskiert den Token in getSettings', () => {
        const config = makeConfig({ MEDIAMTX_AUTH_TOKEN: 'geheim123456' });
        expect(config.getSettings().mediamtxAuthToken).toBe('••••3456');
    });

    it('maskSecret handhabt kurze und leere Werte', () => {
        const config = makeConfig();
        expect(config.maskSecret('abc')).toBe('••••');
        expect(config.maskSecret('')).toBe('');
    });

    it('persistiert den Token nie in die Datei', () => {
        const config = makeConfig({ MEDIAMTX_AUTH_TOKEN: 'geheim123456' });
        config.updateSettings({ verbose: true });
        const file = JSON.parse(readFileSync(configPath, 'utf8'));
        expect(file.mediamtxAuthToken).toBe('');
        // Runtime state keeps the real token
        expect(config.mediamtxAuthToken).toBe('geheim123456');
    });

    it('saveDefaults schreibt leeren Token-Platzhalter', () => {
        const config = makeConfig({ MEDIAMTX_AUTH_TOKEN: 'geheim123456' });
        config.saveDefaults();
        const file = JSON.parse(readFileSync(configPath, 'utf8'));
        expect(file.mediamtxAuthToken).toBe('');
        expect(file.serverPort).toBe(3000);
    });

    it('Token-Regel: maskiert = unverändert, leer = löschen, sonst = neu', () => {
        // Without env token: a new value is applied …
        const config = makeConfig();
        config.updateSettings({ mediamtxAuthToken: 'neu654321' });
        expect(config.mediamtxAuthToken).toBe('neu654321');

        // … masked value = unchanged (UI sends the masked value back)
        config.updateSettings({ mediamtxAuthToken: '••••4321' });
        expect(config.mediamtxAuthToken).toBe('neu654321');

        // … empty value clears it
        config.updateSettings({ mediamtxAuthToken: '' });
        expect(config.mediamtxAuthToken).toBe('');

        // With env token: masked value = unchanged …
        const envConfig = makeConfig({ MEDIAMTX_AUTH_TOKEN: 'geheim123456' });
        envConfig.updateSettings({ mediamtxAuthToken: '••••3456' });
        expect(envConfig.mediamtxAuthToken).toBe('geheim123456');

        // … and the env-locked token stays unchanged despite the patch (env precedence)
        envConfig.updateSettings({ mediamtxAuthToken: 'neu654321' });
        expect(envConfig.mediamtxAuthToken).toBe('geheim123456');
    });
});

describe('Config — validateSettings', () => {
    function patchError(config, patch) {
        try {
            config.updateSettings(patch);
            return null;
        } catch (err) {
            return err;
        }
    }

    it('lehnt ungültige Ports ab', () => {
        const config = makeConfig();
        expect(patchError(config, { serverPort: 0 })?.code).toBe('invalid_settings');
        expect(patchError(config, { serverPort: 70000 })?.code).toBe('invalid_settings');
        expect(patchError(config, { serverPort: 1.5 })?.code).toBe('invalid_settings');
        expect(patchError(config, { serverPort: 8080 })).toBeNull();
    });

    it('lehnt ungültige Base-URLs ab', () => {
        const config = makeConfig();
        expect(patchError(config, { mediamtxBaseUrl: 'not-a-url' })?.code).toBe('invalid_settings');
        expect(patchError(config, { mediamtxBaseUrl: 'ftp://x:9997' })?.code).toBe('invalid_settings');
        expect(patchError(config, { mediamtxPlaybackUrl: '' })?.code).toBe('invalid_settings');
        expect(patchError(config, { mediamtxBaseUrl: 'http://mediamtx:9997' })).toBeNull();
    });

    it('lehnt Timeout < 1000 und apiVersion mit führendem / ab', () => {
        const config = makeConfig();
        expect(patchError(config, { mediamtxBridgeTimeout: 500 })?.code).toBe('invalid_settings');
        expect(patchError(config, { mediamtxApiVersion: '/v3' })?.code).toBe('invalid_settings');
        expect(patchError(config, { mediamtxApiVersion: '' })?.code).toBe('invalid_settings');
        expect(patchError(config, { mediamtxApiVersion: 'v3' })).toBeNull();
    });

    it('Fehler trägt status 400 und Fehlerliste', () => {
        const config = makeConfig();
        const err = patchError(config, { serverPort: 99999, mediamtxBridgeTimeout: 10 });
        expect(err.status).toBe(400);
        expect(err.code).toBe('invalid_settings');
        expect(err.message).toContain('serverPort');
        expect(err.message).toContain('mediamtxBridgeTimeout');
    });
});

describe('Config — updateSettings + change-Event', () => {
    it('feuert change-Event mit geänderten Keys und Settings', () => {
        const config = makeConfig();
        const events = [];
        config.on('change', (e) => events.push(e));
        config.updateSettings({ verbose: true });
        expect(events).toHaveLength(1);
        expect(events[0].changed).toEqual(['verbose']);
        expect(events[0].settings.verbose).toBe(true);
    });

    it('klassifiziert applied (runtime) und restartRequired', () => {
        const config = makeConfig();
        const result = config.updateSettings({ verbose: true, serverPort: 3101 });
        expect(result.applied).toEqual(['verbose']);
        expect(result.restartRequired).toEqual(['serverPort']);
        expect(config.serverPort).toBe(3101);
    });

    it('schneidet trailing slashes von URLs ab', () => {
        const config = makeConfig();
        config.updateSettings({ mediamtxBaseUrl: 'http://x:9997///' });
        expect(config.mediamtxBaseUrl).toBe('http://x:9997');
    });

    it('persists Änderungen in config.json', () => {
        const config = makeConfig();
        config.updateSettings({ mediamtxLogPath: '/var/log/mediamtx.log' });
        const file = JSON.parse(readFileSync(configPath, 'utf8'));
        expect(file.mediamtxLogPath).toBe('/var/log/mediamtx.log');
    });

    it('verwirft Read-only-Keys aus dem Patch', () => {
        const config = makeConfig();
        const result = config.updateSettings({ configPath: '/evil', runtimeKeys: ['x'], verbose: true });
        expect(config.configPath).toBe(configPath);
        expect(result.applied).toEqual(['verbose']);
    });
});

describe('Config — MCP-Overrides (mcpToolOverrides / mcpPromptOverrides)', () => {
    function patchError(config, patch) {
        try {
            config.updateSettings(patch);
            return null;
        } catch (err) {
            return err;
        }
    }

    it('liefert leere Objekte als Defaults', () => {
        const config = makeConfig();
        expect(config.mcpToolOverrides).toEqual({});
        expect(config.mcpPromptOverrides).toEqual({});
    });

    it('parst MCP_TOOL_OVERRIDES / MCP_PROMPT_OVERRIDES als JSON', () => {
        const config = makeConfig({
            MCP_TOOL_OVERRIDES: '{"ping":{"enabled":false,"description":"Aus"}}',
            MCP_PROMPT_OVERRIDES: '{"stream_status_report":{"enabled":true}}'
        });
        expect(config.mcpToolOverrides).toEqual({ ping: { enabled: false, description: 'Aus' } });
        expect(config.mcpPromptOverrides).toEqual({ stream_status_report: { enabled: true } });
        expect(config.envLocked.mcp.mcpToolOverrides).toBe('MCP_TOOL_OVERRIDES');
        expect(config.envLocked.mcp.mcpPromptOverrides).toBe('MCP_PROMPT_OVERRIDES');
    });

    it('ignoriert ungültiges JSON in den Override-Envs (→ Datei/Default)', () => {
        writeFileSync(configPath, JSON.stringify({ mcpToolOverrides: { ping: { enabled: true } } }), 'utf8');
        const config = makeConfig({ MCP_TOOL_OVERRIDES: '{kein json' });
        expect(config.mcpToolOverrides).toEqual({ ping: { enabled: true } });
        expect(config.envLocked.mcp.mcpToolOverrides).toBeUndefined();
    });

    it('bevorzugt config.json gegenüber Defaults', () => {
        writeFileSync(configPath, JSON.stringify({ mcpPromptOverrides: { stream_status_report: { enabled: false } } }), 'utf8');
        const config = makeConfig();
        expect(config.mcpPromptOverrides).toEqual({ stream_status_report: { enabled: false } });
    });

    it('teilt sich das Default-Objekt nicht zwischen Instanzen (kein Mutieren)', () => {
        const a = makeConfig();
        const b = makeConfig();
        a.mcpToolOverrides.ping = { enabled: false };
        expect(b.mcpToolOverrides).toEqual({});
        expect(a.mcpToolOverrides).toEqual({ ping: { enabled: false } });
    });

    it('wendet Overrides per updateSettings an und persistiert sie', () => {
        const config = makeConfig();
        const result = config.updateSettings({ mcpToolOverrides: { ping: { enabled: false } } });
        expect(result.applied).toContain('mcpToolOverrides');
        expect(config.mcpToolOverrides).toEqual({ ping: { enabled: false } });
        const file = JSON.parse(readFileSync(configPath, 'utf8'));
        expect(file.mcpToolOverrides).toEqual({ ping: { enabled: false } });
    });

    it('getSettings gibt die Overrides als Kopie zurück', () => {
        const config = makeConfig({ MCP_PROMPT_OVERRIDES: '{"stream_status_report":{"enabled":false}}' });
        const settings = config.getSettings();
        expect(settings.mcpPromptOverrides).toEqual({ stream_status_report: { enabled: false } });
        settings.mcpPromptOverrides.stream_status_report.enabled = true;
        expect(config.mcpPromptOverrides).toEqual({ stream_status_report: { enabled: false } });
    });

    it('lehnt unbekannte Tool-/Prompt-Namen ab', () => {
        const config = makeConfig();
        expect(patchError(config, { mcpToolOverrides: { gibtEsNicht: { enabled: true } } })?.code).toBe('invalid_settings');
        expect(patchError(config, { mcpPromptOverrides: { gibtEsNicht: { enabled: true } } })?.code).toBe('invalid_settings');
    });

    it('lehnt falsche Typen und Fremdfelder ab', () => {
        const config = makeConfig();
        expect(patchError(config, { mcpToolOverrides: [] })?.code).toBe('invalid_settings');
        expect(patchError(config, { mcpToolOverrides: { ping: 'x' } })?.code).toBe('invalid_settings');
        expect(patchError(config, { mcpToolOverrides: { ping: { enabled: 'ja' } } })?.code).toBe('invalid_settings');
        expect(patchError(config, { mcpToolOverrides: { ping: { description: 42 } } })?.code).toBe('invalid_settings');
        expect(patchError(config, { mcpToolOverrides: { ping: { unbekannt: 1 } } })?.code).toBe('invalid_settings');
        expect(patchError(config, { mcpPromptOverrides: { stream_status_report: { enabled: false } } })).toBeNull();
    });

    it('begrenzt Override-Beschreibungen auf 500 Zeichen', () => {
        const config = makeConfig();
        expect(patchError(config, { mcpToolOverrides: { ping: { description: 'x'.repeat(501) } } })?.code).toBe('invalid_settings');
        expect(patchError(config, { mcpToolOverrides: { ping: { description: 'x'.repeat(500) } } })).toBeNull();
    });
});