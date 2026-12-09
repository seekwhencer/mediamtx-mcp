# MCP Tools & Prompts

The server exposes MediaMTX as MCP tools and prompts over the MediaMTX REST API.

## Tools

| Tool | Description |
|---|---|
| `ping` | Connectivity check of the MCP server (`pong`) |
| `mediamtx_info` | MediaMTX server info (version, protocols/servers) |
| `list_config_paths` | All paths of the MediaMTX configuration (paginated) |
| `get_config_path` | Configuration of a single path |
| `add_config_path` | Add a new path to the configuration |
| `patch_config_path` | Partially update an existing path |
| `delete_config_path` | Delete a path from the configuration |
| `list_runtime_paths` | All known runtime paths with state (paginated) |
| `get_runtime_path` | Runtime state of a path (state, readers, bytes, tracks, …) |
| `get_path_forward_dests` | Forward destinations of a runtime path |
| `set_path_record` | Enable/disable recording for a path |
| `list_recordings` | All recordings, grouped by path (paginated) |
| `get_path_recordings` | Recordings of a single path |
| `delete_recording_segment` | Delete a recording segment from a timestamp |
| `list_protocol_sessions` | Conns/sessions of a protocol (hls, rtsp, rtmp, srt, webrtc, moq) |
| `kick_session` | Kick a session/connection of a protocol by id |
| `get_metrics` | Metrics snapshot (paths, protocols, throughput, forwards) |
| `get_global_config` | Global MediaMTX configuration |
| `patch_global_config` | Partially update the global configuration |
| `get_path_defaults` | Default path configuration |
| `patch_path_defaults` | Partially update the default path configuration |
| `list_internal_users` | All internal users (paginated) |
| `get_internal_user` | Single internal user (passwords are never exposed) |
| `add_internal_user` | Create a new internal user |
| `patch_internal_user` | Partially update an internal user |
| `delete_internal_user` | Delete an internal user |
| `get_recent_logs` | Recent MediaMTX log lines from the server-side ring buffer (optional level filter) |

## Prompts

| Prompt | Description |
|---|---|
| `stream_status_report` | Status report for MediaMTX streams, optionally restricted to a single path |

## Overrides

Tools and prompts can be individually disabled or given a custom description via `MCP_TOOL_OVERRIDES` / `MCP_PROMPT_OVERRIDES` (JSON):

```json
{ "list_internal_users": { "enabled": false }, "ping": { "description": "Custom text" } }
```

See [Configuration](configuration.md#mcp) for the environment variables.