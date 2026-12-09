/**
 * Noop logger (default when no logger is injected).
 * @returns {{log: Function, debug: Function, info: Function, warn: Function, error: Function}}
 */
function noopLogger() {
    return {
        log: () => {},
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {}
    };
}

export { noopLogger };