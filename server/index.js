import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Config } from './src/Config.js';
import { Logger } from './src/Logger.js';
import { Server } from './src/Server.js';
import { McpService } from './src/Services/McpService.js';
import { MediaMTXService } from './src/Services/MediaMTXService.js';
import { MetricsService } from './src/Services/MetricsService.js';
import { MediaMTXConfigStore } from './src/Services/MediaMTXConfigStore.js';
import { LogTailService } from './src/Services/LogTailService.js';
import { LogsWebSocket } from './src/WebSocket/LogsWebSocket.js';

/** Keys whose change causes the MediaMTX API client to be rebuilt. */
const CLIENT_REBUILD_KEYS = new Set(['mediamtxBaseUrl', 'mediamtxAuthToken', 'mediamtxBridgeTimeout']);

/**
 * Application entry point: builds Config, Logger, Services and Server and starts them.
 */
class App {
    /**
     * @param {Config} [config]
     */
    constructor(config = new Config()) {
        this.config = config;
        this.label = '[App]';
        this.logger = new Logger({ verbose: config.verbose });

        // MediaMTX integration (Phase 4): API client, metrics, config persistence,
        // log tail + WebSocket stream.
        this.mediaMTXService = new MediaMTXService({ config: this.config, logger: this.logger });
        this.metricsService = new MetricsService({ config: this.config, logger: this.logger });
        this.configStore = new MediaMTXConfigStore({ config: this.config, logger: this.logger, service: this.mediaMTXService });
        this.logTailService = new LogTailService({ config: this.config, logger: this.logger });
        this.logsWebSocket = new LogsWebSocket({ tailService: this.logTailService, logger: this.logger });

        // Persist the MediaMTX config after a successful config mutation.
        this.mediaMTXService.onConfigMutated = () => this.configStore.save();

        // Config change (Settings API) → log; update the verbose binding
        // immediately; rebuild the MediaMTX client (runtimeKeys); restart the
        // log tail on a LogPath change.
        this._onConfigChange = ({ changed }) => {
            this.logger.info(this.label, `Config geändert: ${changed.join(', ') || '(keine)'}`);
            if (changed.includes('verbose')) {
                this.logger.setVerbose(this.config.verbose);
            }
            if (changed.some((key) => CLIENT_REBUILD_KEYS.has(key))) {
                this.mediaMTXService.rebuildClient();
                this.logger.info(this.label, 'MediaMTX-API-Client neu aufgebaut');
            }
            if (changed.includes('mediamtxLogPath')) {
                this.logTailService.restart();
            }
        };
        this.config.on('change', this._onConfigChange);

        // MCP service: catalog + tools/prompts; baked into a fresh McpServer per
        // request (stateless, see McpRouter).
        // The MediaMTX/metrics/log services are available to the tool handlers.
        this.mcpService = new McpService({
            config: this.config,
            logger: this.logger,
            mediaMTXService: this.mediaMTXService,
            metricsService: this.metricsService,
            logTailService: this.logTailService
        });
        this.mcpService.init();

        this.integrations = {
            mediaMTXService: this.mediaMTXService,
            metricsService: this.metricsService,
            configStore: this.configStore,
            logTailService: this.logTailService,
            logsWebSocket: this.logsWebSocket
        };

        this.server = new Server(this.config, this.logger, this.mcpService, this.integrations);
    }

    /**
     * Ensures the log directory and starts the log tail and the server.
     * @returns {Promise<void>}
     */
    async run() {
        this.#ensureLogDir();
        this.logTailService.start();
        return this.server.start();
    }

    /**
     * Recursively creates the log directory (the parent directory of the log
     * file) if it is missing. Necessary because the mediamtx container does not
     * create parent directories and would otherwise enter a crash loop when
     * `./data/mediamtx/` does not exist on the host. The same host path is
     * bind-mounted into both containers (`./` → `/app` and
     * `./data` → `/data`), so a single mkdir here suffices for both.
     */
    #ensureLogDir() {
        const logPath = this.logTailService.resolveLogPath();
        if (!logPath) return;
        const logDir = dirname(logPath);
        try {
            mkdirSync(logDir, { recursive: true });
        } catch (err) {
            this.logger.error(this.label, `Log-Verzeichnis ${logDir} fehlgeschlagen`, { error: err.message });
        }
    }
}

// Setup step: write the default configuration explicitly to config.json.
if (process.argv.includes('--init-config')) {
    const config = new Config();
    config.saveDefaults();
    const logger = new Logger({ verbose: process.env.VERBOSE === 'true' });
    logger.info('[App]', 'Defaults written to config.json.');
    process.exit(0);
}

const app = new App();

// Do not swallow errors: log unhandled rejections.
process.on('unhandledRejection', (reason) => {
    app.logger.error(app.label, 'Unhandled Rejection', { reason: reason?.message ?? String(reason) });
});

app.run();

export { App };