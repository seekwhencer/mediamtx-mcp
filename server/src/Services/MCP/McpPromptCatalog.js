import { MCP_PROMPTS } from './mcpPromptDefinitions.js';

const deepCopy = (value) => JSON.parse(JSON.stringify(value));

/**
 * Catalog of MCP prompts: static definitions + override resolution.
 *
 * Analogous to `McpToolCatalog`: `resolveMeta()` reads the overrides from a
 * record `{ [promptName]: { enabled, description } }` (in this project:
 * `config.mcpPromptOverrides`). All read methods return deep copies.
 */
class McpPromptCatalog {
    constructor() {
        this.prompts = MCP_PROMPTS;
    }

    /**
     * Returns all prompt definitions (as deep copy).
     * @returns {Array<object>}
     */
    getCatalog() {
        return deepCopy(this.prompts);
    }

    /**
     * Returns a single prompt definition (as deep copy).
     * @param {string} name
     * @returns {object|null}
     */
    get(name) {
        const prompt = this.prompts.find((p) => p.name === name);
        return prompt ? deepCopy(prompt) : null;
    }

    /**
     * Default description of a prompt.
     * @param {string} name
     * @returns {string|null}
     */
    getDefaultDescription(name) {
        return this.get(name)?.defaultDescription || null;
    }

    /**
     * Checks whether a prompt exists in the catalog.
     * @param {string} name
     * @returns {boolean}
     */
    has(name) {
        return this.prompts.some((p) => p.name === name);
    }

    /**
     * All prompt names in catalog order.
     * @returns {string[]}
     */
    names() {
        return this.prompts.map((p) => p.name);
    }

    /**
     * Effective meta of a prompt: override wins, empty override
     * → default. `enabled` missing in override → prompt is active.
     * @param {string} name
     * @param {Record<string, { enabled?: boolean, description?: string }>} [overrides]
     * @returns {{ enabled: boolean, description: string }|null}
     */
    resolveMeta(name, overrides) {
        const catalog = this.get(name);
        if (!catalog) return null;
        const cfg = overrides?.[name] || {};
        return {
            enabled: cfg.enabled !== false,
            description: (cfg.description || '').trim() || catalog.defaultDescription
        };
    }
}

export { McpPromptCatalog };