import express from 'express';
import { noopLogger } from '../Utils/logger.js';

/**
 * Health router that provides the service health endpoint.
 */
class HealthRouter {
    /**
     * @param {Logger} [logger] - Logger instance
     */
    constructor(logger) {
        this.label = '[HealthRouter]';
        this.logger = logger || noopLogger();

        this.router = express.Router();

        this.define();
    }

    /**
     * Defines the /health route.
     */
    define() {
        this.router.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));
    }
}

export { HealthRouter };