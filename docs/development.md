# Development

## Directory structure

```
mediamtx-mcp/
├── server/            # Node.js API + MCP server (Express 5, ESM)
│   ├── index.js       # Entry point (App: services + server)
│   ├── src/
│   │   ├── Config.js Logger.js Server.js
│   │   ├── Router/    # Aggregator, health, settings, status, MCP, frontend
│   │   ├── Services/  # Mcp, MediaMTX, Metrics, ConfigStore, LogTail, Status,
│   │   │              # Dashboard, RequestMonitor, MCP/ (catalog + handlers)
│   │   ├── WebSocket/ # LogsWebSocket (/logs), DashboardWebSocket (/dashboard),
│   │   │              # RequestMonitorWebSocket (/requests)
│   │   └── Utils/
│   └── test/          # Vitest suites
├── frontend/          # React app (Vite, JSX, i18next)
├── mediamtx/          # mediamtx.yml for the MediaMTX container
├── data/              # Runtime data (logs, config.json) — gitignored
├── docs/              # Documentation (this folder, incl. plans/)
├── compose.yml        # App (prod)
├── compose-dev.yml    # App overlay (dev: --watch + Vite HMR)
├── compose-mediamtx.yml # MediaMTX container
└── docs/plans/        # Planning documents
```

## Commands

```bash
# Server
cd server
npm install        # Dependencies
npm run dev        # Dev start (node --watch)
npm start          # Prod start
npm test           # Vitest (full suite)

# Frontend
cd frontend
npm install        # Dependencies
npm run dev        # Vite dev server (its own port; in the server dev mode Vite
                   # is embedded as middleware — see Getting Started)
npm run build      # Production build into frontend/dist

# Docker
docker compose -f compose.yml -f compose-mediamtx.yml up -d --build
docker compose -f compose.yml -f compose-mediamtx.yml down
```

## Tests

The server suite (`server/test/`, Vitest) covers config, server/router, all services (MediaMTX, Metrics, ConfigStore, LogTail, Status, Dashboard, RequestMonitor), the MCP catalog/router and the tool handlers. Before every commit/PR: `cd server && npm test` must be green.

## Conventions

See [AGENTS.md](../AGENTS.md) for the project conventions (ESM, 4-space indent, single quotes, semicolons, JSDoc in English, Zod as `import * as z from 'zod/v4'`, etc.).