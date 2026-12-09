# Configuration

All values optional; priority: **env > `server/config.json` > defaults**. `server/config.json` is gitignored (runtime file, created with defaults on start; `node index.js --init-config` writes it explicitly).

For Docker Compose settings see also the [environment variables in compose files](#docker-compose) below.

## Server

| Variable | Default | Meaning |
|---|---|---|
| `SERVER_PORT` | `3000` | HTTP port of the server (restart required) |
| `VERBOSE` | `false` | Enable debug output |
| `CONFIG_PATH` | `server/config.json` | Path to the settings file (only for special cases, e.g. the Docker dev overlay) |

## MediaMTX

| Variable | Default | Meaning |
|---|---|---|
| `MEDIAMTX_BASE_URL` | `http://mediamtx:9997` | REST API of the MediaMTX server |
| `MEDIAMTX_METRICS_URL` | `http://mediamtx:9998` | Prometheus metrics endpoint |
| `MEDIAMTX_PLAYBACK_URL` | `http://localhost:9996` | Playback API (reachable from the host) |
| `MEDIAMTX_AUTH_TOKEN` | *(empty)* | Optional Bearer token for the API — **secret**: returned masked and never persisted in `config.json` |
| `MEDIAMTX_API_VERSION` | `v3` | MediaMTX API version (`v1` or `v3`) |
| `MEDIAMTX_BRIDGE_TIMEOUT` | `10000` | Timeout (ms) for API calls |
| `MEDIAMTX_CONFIG_PATH` | *(empty)* | Optional: path to `mediamtx.yml`; only set if the file is writable (config persistence) |
| `MEDIAMTX_LOG_PATH` | *(empty)* | Optional: log file to tail (live logs, `get_recent_logs`); if missing at start, the service waits for it to appear |

## MCP

| Variable | Default | Meaning |
|---|---|---|
| `MCP_ENABLED` | `true` | Enable the MCP endpoint |
| `MCP_PATH` | `/mcp` | Path of the MCP endpoint (restart required) |
| `MCP_ALLOWED_HOSTS` | *(empty)* | Comma-separated host allowlist (Host header); empty = all hosts allowed |
| `MCP_INSTRUCTIONS` | *(empty)* | Custom instructions in the `initialize` result (otherwise default text) |
| `MCP_TOOL_OVERRIDES` | *(empty)* | Per-tool JSON overrides: `{"<toolName>": {"enabled": false, "description": "…"}}` |
| `MCP_PROMPT_OVERRIDES` | *(empty)* | Per-prompt JSON overrides (same structure) |

## Docker Compose

| Variable | Default | Meaning |
|---|---|---|
| `MEDIAMTX_VERSION` | `latest` | Image version of `bluenviron/mediamtx` |
| `HLS_PORT` | `8888` | Host port for HLS |
| `RTSP_PORT` | `8554` | Host port for RTSP |
| `RTMP_PORT` | `1935` | Host port for RTMP |
| `WEBRTC_PORT` | `8889` | Host port for WebRTC (TCP) |
| `WEBRTC_UDP_PORT` | `8189` | Host port for WebRTC (UDP) |
| `METRICS_PORT` | `9998` | Host port for Prometheus metrics |
| `PLAYBACK_PORT` | `9996` | Host port for the playback API |

All of these go into `.env` (copy from `.env.example`, see [Getting Started](getting-started.md)).