# MCP Examples

The endpoint speaks **Streamable HTTP** (JSON-RPC 2.0). A fresh MCP server is created per request (stateless, no sessions needed). Responses arrive as an SSE event (`event: message` + `data: {…}`).

## initialize

```bash
curl -s -X POST http://localhost:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{
    "jsonrpc": "2.0", "id": 1, "method": "initialize",
    "params": {
      "protocolVersion": "2025-06-18",
      "capabilities": {},
      "clientInfo": { "name": "curl", "version": "0" }
    }
  }'
```

## tools/list

```bash
curl -s -X POST http://localhost:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}'
```

## tools/call

```bash
curl -s -X POST http://localhost:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{
    "jsonrpc": "2.0", "id": 3, "method": "tools/call",
    "params": { "name": "mediamtx_info", "arguments": {} }
  }'
```

## Clients (Claude Desktop & co.)

Clients without native Streamable-HTTP support connect via [`mcp-remote`](https://www.npmjs.com/package/mcp-remote):

```json
{
  "mcpServers": {
    "mediamtx": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3000/mcp"]
    }
  }
}
```

Clients with Streamable-HTTP support (e.g. MCP Inspector: `npx @modelcontextprotocol/inspector`) point directly at `http://localhost:3000/mcp`.