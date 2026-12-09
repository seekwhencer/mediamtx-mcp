/**
 * Prompt definitions of the MCP catalog (analogous to MCP_TOOLS).
 *
 * Structure: `{ name, defaultDescription, params: [{ name, type, required, description }] }`
 *
 * The handler of `stream_status_report` builds the report from MediaMTX stream
 * and metric data (`buildStreamStatusReport` in McpService.js).
 */
export const MCP_PROMPTS = [
    {
        name: 'stream_status_report',
        defaultDescription: 'Create a status report for MediaMTX streams; optionally scoped to a single stream path.',
        params: [
            { name: 'path', type: 'string', required: false, description: 'Optional: MediaMTX stream path (e.g. "cam1")' }
        ]
    }
];