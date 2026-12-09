import * as z from 'zod/v4';

/**
 * Tool definitions of the MCP catalog (specification: docs/plans/PLAN_05_mcp_tools.md).
 *
 * Structure: `{ name, defaultDescription, requires[], params: [{ name, type, required, description, enum? }] }`
 *
 * The actual Zod schema/handler implementation lives in
 * `Services/McpService.js` (buildToolRegistrations()) plus the
 * domain modules under `Services/MCP/handlers/`; these definitions carry
 * the meta data for catalog + overrides and the param descriptions,
 * from which `buildInputSchema()` builds the Zod schemas.
 */

/** MediaMTX API endpoints per protocol (openapi.yml): conns vs. sessions. */
const PROTOCOL_ENUM = ['hls', 'rtsp', 'rtmp', 'srt', 'webrtc', 'moq'];

/** Log level filter for get_recent_logs ('alle' = no filter). */
const LOG_LEVEL_ENUM = ['dbg', 'inf', 'war', 'err', 'alle'];

export const MCP_TOOLS = [
    {
        name: 'ping',
        defaultDescription: 'Ping the MCP server to verify connectivity; returns "pong".',
        requires: [],
        params: []
    },
    {
        name: 'mediamtx_info',
        defaultDescription: 'Get MediaMTX server information (version, available protocols and servers).',
        requires: ['mediamtx'],
        params: []
    },
    {
        name: 'list_config_paths',
        defaultDescription: 'List all paths from the MediaMTX configuration (paginated).',
        requires: ['mediamtx'],
        params: [
            { name: 'page', type: 'integer', required: false, description: 'Page number (0-based).' },
            { name: 'itemsPerPage', type: 'integer', required: false, description: 'Maximum number of items per page.' }
        ]
    },
    {
        name: 'get_config_path',
        defaultDescription: 'Get the configuration of a single path by name.',
        requires: ['mediamtx'],
        params: [
            { name: 'name', type: 'string', required: true, description: 'Name of the configured path.' }
        ]
    },
    {
        name: 'add_config_path',
        defaultDescription: 'Add a new path to the MediaMTX configuration.',
        requires: ['mediamtx'],
        params: [
            { name: 'name', type: 'string', required: true, description: 'Name of the new path.' },
            { name: 'body', type: 'object', required: true, description: 'PathConf object describing the new path (e.g. { "source": "rtsp://..." }).' }
        ]
    },
    {
        name: 'patch_config_path',
        defaultDescription: 'Patch (partially update) the configuration of an existing path.',
        requires: ['mediamtx'],
        params: [
            { name: 'name', type: 'string', required: true, description: 'Name of the path to patch.' },
            { name: 'patch', type: 'object', required: true, description: 'Partial PathConf object with the fields to change.' }
        ]
    },
    {
        name: 'delete_config_path',
        defaultDescription: 'Delete a path from the MediaMTX configuration.',
        requires: ['mediamtx'],
        params: [
            { name: 'name', type: 'string', required: true, description: 'Name of the path to delete.' }
        ]
    },
    {
        name: 'list_runtime_paths',
        defaultDescription: 'List all currently known runtime paths with their state (paginated).',
        requires: ['mediamtx'],
        params: [
            { name: 'page', type: 'integer', required: false, description: 'Page number (0-based).' },
            { name: 'itemsPerPage', type: 'integer', required: false, description: 'Maximum number of items per page.' }
        ]
    },
    {
        name: 'get_runtime_path',
        defaultDescription: 'Get the runtime state of a single path (state, readers, bytes, tracks, ...).',
        requires: ['mediamtx'],
        params: [
            { name: 'name', type: 'string', required: true, description: 'Name of the runtime path.' }
        ]
    },
    {
        name: 'get_path_forward_dests',
        defaultDescription: 'List all forward destinations configured for a runtime path.',
        requires: ['mediamtx'],
        params: [
            { name: 'path', type: 'string', required: true, description: 'Name of the runtime path.' },
            { name: 'page', type: 'integer', required: false, description: 'Page number (0-based).' }
        ]
    },
    {
        name: 'set_path_record',
        defaultDescription: 'Enable or disable recording for a path (patches the path configuration).',
        requires: ['mediamtx'],
        params: [
            { name: 'name', type: 'string', required: true, description: 'Name of the path.' },
            { name: 'record', type: 'boolean', required: true, description: 'true = record, false = do not record.' }
        ]
    },
    {
        name: 'list_recordings',
        defaultDescription: 'List all recordings, grouped by path (paginated).',
        requires: ['mediamtx'],
        params: [
            { name: 'page', type: 'integer', required: false, description: 'Page number (0-based).' },
            { name: 'itemsPerPage', type: 'integer', required: false, description: 'Maximum number of items per page.' }
        ]
    },
    {
        name: 'get_path_recordings',
        defaultDescription: 'Get the recordings of a single path.',
        requires: ['mediamtx'],
        params: [
            { name: 'name', type: 'string', required: true, description: 'Name of the path.' }
        ]
    },
    {
        name: 'delete_recording_segment',
        defaultDescription: 'Delete a recording segment of a path starting at a given timestamp.',
        requires: ['mediamtx'],
        params: [
            { name: 'path', type: 'string', required: true, description: 'Name of the path.' },
            { name: 'start', type: 'string', required: true, description: 'Start date of the segment (ISO-8601, e.g. "2025-01-01T00:00:00Z").' }
        ]
    },
    {
        name: 'list_protocol_sessions',
        defaultDescription: 'List connections and/or sessions of a protocol (hls, rtsp, rtmp, srt, webrtc, moq).',
        requires: ['mediamtx'],
        params: [
            { name: 'protocol', type: 'string', enum: PROTOCOL_ENUM, required: true, description: 'Protocol to inspect.' },
            { name: 'includeConns', type: 'boolean', required: false, description: 'Also fetch connections (default: if the protocol supports them).' },
            { name: 'includeSessions', type: 'boolean', required: false, description: 'Also fetch sessions (default: if the protocol supports them).' },
            { name: 'page', type: 'integer', required: false, description: 'Page number (0-based).' }
        ]
    },
    {
        name: 'kick_session',
        defaultDescription: 'Kick a session or connection of a protocol by its id.',
        requires: ['mediamtx'],
        params: [
            { name: 'protocol', type: 'string', enum: PROTOCOL_ENUM, required: true, description: 'Protocol the session/connection belongs to.' },
            { name: 'id', type: 'string', required: true, description: 'Id of the session or connection.' }
        ]
    },
    {
        name: 'get_metrics',
        defaultDescription: 'Get the current MediaMTX metrics snapshot (paths, protocols, throughput, forward destinations).',
        requires: ['mediamtx'],
        params: []
    },
    {
        name: 'get_global_config',
        defaultDescription: 'Get the global MediaMTX configuration.',
        requires: ['mediamtx'],
        params: []
    },
    {
        name: 'patch_global_config',
        defaultDescription: 'Patch (partially update) the global MediaMTX configuration.',
        requires: ['mediamtx'],
        params: [
            { name: 'patch', type: 'object', required: true, description: 'Partial global config object with the fields to change.' }
        ]
    },
    {
        name: 'get_path_defaults',
        defaultDescription: 'Get the default path configuration.',
        requires: ['mediamtx'],
        params: []
    },
    {
        name: 'patch_path_defaults',
        defaultDescription: 'Patch (partially update) the default path configuration.',
        requires: ['mediamtx'],
        params: [
            { name: 'patch', type: 'object', required: true, description: 'Partial path-defaults object with the fields to change.' }
        ]
    },
    {
        name: 'list_internal_users',
        defaultDescription: 'List all internal users (paginated).',
        requires: ['mediamtx'],
        params: [
            { name: 'page', type: 'integer', required: false, description: 'Page number (0-based).' },
            { name: 'itemsPerPage', type: 'integer', required: false, description: 'Maximum number of items per page.' }
        ]
    },
    {
        name: 'get_internal_user',
        defaultDescription: 'Get a single internal user by id (passwords are never exposed).',
        requires: ['mediamtx'],
        params: [
            { name: 'id', type: 'string', required: true, description: 'Id of the internal user.' }
        ]
    },
    {
        name: 'add_internal_user',
        defaultDescription: 'Add a new internal user.',
        requires: ['mediamtx'],
        params: [
            { name: 'body', type: 'object', required: true, description: 'AuthInternalUser object (e.g. { "user": "viewer", "pass": "secret", "permissions": ["publish", "read"] }).' }
        ]
    },
    {
        name: 'patch_internal_user',
        defaultDescription: 'Patch (partially update) an internal user by id.',
        requires: ['mediamtx'],
        params: [
            { name: 'id', type: 'string', required: true, description: 'Id of the internal user.' },
            { name: 'patch', type: 'object', required: true, description: 'Partial user object with the fields to change.' }
        ]
    },
    {
        name: 'delete_internal_user',
        defaultDescription: 'Delete an internal user by id.',
        requires: ['mediamtx'],
        params: [
            { name: 'id', type: 'string', required: true, description: 'Id of the internal user.' }
        ]
    },
    {
        name: 'get_recent_logs',
        defaultDescription: 'Get the most recent MediaMTX log lines from the server-side ring buffer.',
        requires: ['logtail'],
        params: [
            { name: 'level', type: 'string', enum: LOG_LEVEL_ENUM, required: false, description: 'Only return lines of this level ("alle" = all levels).' },
            { name: 'count', type: 'integer', required: false, description: 'Maximum number of lines (default 50).' }
        ]
    }
];

/** Zod base type per param type (enum overrides the type). */
const PARAM_TYPES = {
    string: () => z.string(),
    boolean: () => z.boolean(),
    integer: () => z.int(),
    object: () => z.record(z.string(), z.unknown())
};

/**
 * Builds the Zod input schema of a tool from its param definitions.
 * Single source of truth: catalog definition → schema (registration + preview).
 * @param {Array<{ name: string, type?: string, enum?: string[], required?: boolean, description?: string }>} [params]
 * @returns {import('zod/v4').ZodObject}
 */
export function buildInputSchema(params = []) {
    const shape = {};
    for (const param of params) {
        const base = param.enum
            ? z.enum(param.enum)
            : (PARAM_TYPES[param.type] ?? (() => z.unknown()))();
        const described = param.description ? base.describe(param.description) : base;
        shape[param.name] = param.required ? described : described.optional();
    }
    return z.object(shape);
}