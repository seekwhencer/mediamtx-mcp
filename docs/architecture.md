# Architecture

One Node process (Express 5) with three surfaces:

```
                    ┌──────────────────────────────────────────────┐
  MCP clients ────► │ /mcp    MCP Streamable HTTP (stateless)      │
  Browser/UI  ────► │ /api/*  Settings, status, tool preview       │
                     │ /       SPA (Vite middleware in dev,         │
                     │         static + fallback in prod)           │
                     │ WS /logs      live log stream                │
                     │ WS /dashboard live dashboard status          │
                     │ WS /requests  live request monitor           │
                     └───────────────┬──────────────────────────────┘
                                     │ REST :9997 · Metrics :9998
                                     ▼
                     ┌──────────────────────────────────────────────┐
                     │ MediaMTX container (API only on the Docker   │
                     │ network)                                     │
                     │ Logfile → ./data/mediamtx/mediamtx.log       │
                     └──────────────────────────────────────────────┘
```

## Services

Classes with constructor injection (`this.label = '[Klasse]'; this.logger = logger || noopLogger();`):

| Service | Task |
|---|---|
| `MediaMTXService` | MediaMTX API bridge |
| `MetricsService` | Prometheus snapshot |
| `MediaMTXConfigStore` | `mediamtx.yml` persistence |
| `LogTailService` | `tail -f` with ring buffer and auto-wait for the log file |
| `McpService` | tool/prompt catalog |
| `StatusService` | shared status aggregation |
| `DashboardService` | live dashboard status |
| `RequestMonitorService` | request ring buffer + client statistics |
| `McpSessionsService` | MCP client tracking |
| `Config` | env > config.json > defaults |
| `Logger` | logging |

WebSocket servers: `LogsWebSocket` (`/logs`), `DashboardWebSocket` (`/dashboard`), `RequestMonitorWebSocket` (`/requests`).