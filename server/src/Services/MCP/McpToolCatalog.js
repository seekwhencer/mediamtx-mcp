import { MCP_TOOLS } from './mcpToolDefinitions.js';

const deepCopy = (value) => JSON.parse(JSON.stringify(value));

/**
 * Catalog of MCP tools: static definitions + override resolution.
 *
 * `resolveMeta()` reads the overrides from a record
 * `{ [toolName]: { enabled, description } }` (in this project:
 * `config.mcpToolOverrides`) and falls back to the default description.
 * All read methods return deep copies, so catalog data can never be
 * mutated from outside.
 */
class McpToolCatalog {
    constructor() {
        this.tools = MCP_TOOLS;
    }

    /**
     * Returns all tool definitions (as deep copy).
     * @returns {Array<object>}
     */
    getCatalog() {
        return deepCopy(this.tools);
    }

    /**
     * Returns a single tool definition (as deep copy).
     * @param {string} name
     * @returns {object|null}
     */
    get(name) {
        const tool = this.tools.find((t) => t.name === name);
        return tool ? deepCopy(tool) : null;
    }

    /**
     * Default description of a tool.
     * @param {string} name
     * @returns {string|null}
     */
    getDefaultDescription(name) {
        return this.get(name)?.defaultDescription || null;
    }

    /**
     * Checks whether a tool exists in the catalog.
     * @param {string} name
     * @returns {boolean}
     */
    has(name) {
        return this.tools.some((t) => t.name === name);
    }

    /**
     * All tool names in catalog order.
     * @returns {string[]}
     */
    names() {
        return this.tools.map((t) => t.name);
    }

    /**
     * Effective meta of a tool: override wins, empty override
     * → default. `enabled` missing in override → tool is active.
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

export { McpToolCatalog };