/** Formats logger arguments: strings stay as-is, objects/errors become readable. */
function formatArgs(args) {
    return args
        .map((a) => {
            if (typeof a === 'string') return a;
            if (a instanceof Error) return a.stack || a.message;
            try {
                return JSON.stringify(a);
            } catch {
                return String(a);
            }
        })
        .join(' ');
}

/**
 * Structured logger with levels (debug/info/warn/error), timestamp and label.
 *
 * `debug` is only emitted when verbose is active (bound to Config.verbose);
 * info/warn/error are always emitted. A log sink (live stream) can be
 * attached via `setSink()`.
 */
class Logger {
    /**
     * @param {{verbose?: boolean}} [options]
     */
    constructor({ verbose } = {}) {
        this.verbose = verbose ?? process.env.VERBOSE === 'true';
        this.sink = null; // Log sink (live stream), set by the server
    }

    /** Toggles verbose output (debug) at runtime (e.g. on a config change). */
    setVerbose(verbose) {
        this.verbose = Boolean(verbose);
    }

    /** Sets the log sink for the live stream. */
    setSink(sink) {
        this.sink = sink;
    }

    /** Debug level: only when verbose is active. */
    debug(label, ...args) {
        if (!this.verbose) return;
        this.#write('DBG', label, args, (line) => console.log(line));
    }

    /** Info level: always. */
    info(label, ...args) {
        this.#write('INF', label, args, (line) => console.log(line));
    }

    /** Warn level: always. */
    warn(label, ...args) {
        this.#write('WRN', label, args, (line) => console.warn(line));
    }

    /** Error level: always (to stderr). */
    error(label, ...args) {
        this.#write('ERR', label, args, (line) => console.error(line));
    }

    /** Compatibility alias: log() behaves like info(). */
    log(label, ...args) {
        this.info(label, ...args);
    }

    /** Compose the line (timestamp + label), emit it and pass it on to the sink. */
    #write(level, label, args, write) {
        const message = `${label} ${formatArgs(args)}`;
        const ts = new Date().toISOString();
        write(`${ts} ${message}`);
        this.emit(level, message, ts);
    }

    /** Pass the line on to the log sink (live stream). */
    emit(level, message, ts) {
        if (this.sink) {
            this.sink.push({ ts, level, message, raw: message });
        }
    }
}

export { Logger };