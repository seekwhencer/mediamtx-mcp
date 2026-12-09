# mediamtx-mcp

An MCP server ([Model Context Protocol](https://modelcontextprotocol.io/)) for [MediaMTX](https://github.com/bluenviron/mediamtx): it exposes the administration capabilities of a MediaMTX video streaming server (configuration, status, metrics, playback/recordings, sessions, logs) as **MCP tools and prompts** for AI agents. On top of that it ships a lean **admin frontend** (React) with live logs and a **Docker** environment including a MediaMTX container.

[Deutsche Version / German version: README.de.md](README.de.md)

## Features

- **27 MCP tools** over the MediaMTX REST API (config management, runtime status, recordings, sessions, metrics, internal users) plus log access from the server-side ring buffer
- **1 MCP prompt** (`stream_status_report`) for status reports
- **Admin frontend** (React 19 + Vite): dashboard with live status, tool overview, settings (with live changes), live log stream (WebSocket), live request monitor (WebSocket), about — in German and English (i18next)
- **Streamable-HTTP MCP** at `/mcp` (stateless, a fresh server per request) with optional host allowlist
- **Settings API** (`/api/settings`) for runtime configuration; secrets are masked and never persisted
- **Live observability**: status aggregation (`/api/status`), dashboard stream (`/dashboard` WS), request monitor with ring buffer and per-client statistics (`/requests` WS), MCP client tracking
- **Docker setup**: app container + MediaMTX container (API only on the internal network), dev overlay with HMR/`--watch`
- MediaMTX config persistence: path changes are written back to `mediamtx/mediamtx.yml`

## Screenshots

| Screen | Light | Dark |
|---|---|---|
| Dashboard | ![Dashboard (light)](docs/screenshots/dashboard-light.png) | ![Dashboard (dark)](docs/screenshots/dashboard-dark.png) |
| Tools | ![Tools (light)](docs/screenshots/tools-light.png) | ![Tools (dark)](docs/screenshots/tools-dark.png) |
| Settings: MediaMTX | ![Settings MediaMTX (light)](docs/screenshots/settings-mediamtx-light.png) | ![Settings MediaMTX (dark)](docs/screenshots/settings-mediamtx-dark.png) |
| Settings: Server | ![Settings Server (light)](docs/screenshots/settings-server-light.png) | ![Settings Server (dark)](docs/screenshots/settings-server-dark.png) |
| Settings: MCP | ![Settings MCP (light)](docs/screenshots/settings-mcp-light.png) | ![Settings MCP (dark)](docs/screenshots/settings-mcp-dark.png) |
| Logs | ![Logs (light)](docs/screenshots/logs-light.png) | ![Logs (dark)](docs/screenshots/logs-dark.png) |
| Requests | ![Requests (light)](docs/screenshots/requests-light.png) | ![Requests (dark)](docs/screenshots/requests-dark.png) |
| About | ![About (light)](docs/screenshots/about-light.png) | ![About (dark)](docs/screenshots/about-dark.png) |

## Quickstart

```bash
cp .env.example .env   # adjust SERVER_PORT etc. if needed
docker compose -f compose.yml -f compose-mediamtx.yml up -d --build
```

Reachable at: Web UI <http://localhost:3000> · MCP <http://localhost:3000/mcp> · Health <http://localhost:3000/health>

The MediaMTX API (port 9997) is deliberately **not** mapped to the host and is only reachable via the internal Docker network.

Local dev start, dev overlay and further options: see [Getting Started](docs/getting-started.md).

## Documentation

Full documentation lives in [`docs/`](docs/README.md):

- [Getting Started](docs/getting-started.md) — Docker, local dev, dev overlay
- [Configuration](docs/configuration.md) — all environment variables
- [MCP Tools & Prompts](docs/mcp-tools.md) — the tool catalog and overrides
- [MCP Examples](docs/mcp-examples.md) — curl examples, client setup
- [Architecture](docs/architecture.md) — services and surfaces
- [Development](docs/development.md) — directory structure, commands, tests
- [Security](docs/security.md) — auth, secrets, exposure

## Security

The server has **no UI authentication of its own**: do not expose it publicly without a reverse proxy/auth. `MEDIAMTX_AUTH_TOKEN` only protects the MediaMTX API, is masked in responses and never persisted. Details: [docs/security.md](docs/security.md).

## License

Private project — no license specified.

## Acknowledgments

- [MediaMTX](https://github.com/bluenviron/mediamtx) — the video streaming server
- [Model Context Protocol](https://modelcontextprotocol.io/) — the protocol
- Functional reference for the MediaMTX integration: the local reference project `mediamtx-ui`