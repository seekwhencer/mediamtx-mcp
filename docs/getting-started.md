# Getting Started

Full quickstart for the mediamtx-mcp app (see the [root README](../README.md) for an overview and the [documentation index](README.md) for all docs).

## With Docker (recommended)

```bash
cp .env.example .env   # adjust SERVER_PORT etc. if needed
docker compose -f compose.yml -f compose-mediamtx.yml up -d --build
```

Then reachable at:

- Web UI: <http://localhost:3000>
- MCP: <http://localhost:3000/mcp>
- Health: <http://localhost:3000/health>

The MediaMTX API (port 9997) is deliberately **not** mapped to the host and is only reachable via the internal Docker network. HLS runs on <http://localhost:8888> (ports configurable via `.env`).

App only, without its own MediaMTX (e.g. against an already running server):

```bash
docker compose -f compose.yml up -d --build
```

## Local dev start (without Docker)

```bash
# 1) Dependencies
cd server && npm install
cd ../frontend && npm install
cd ..

# 2) Server in dev mode (node --watch; Vite middleware serves the frontend with HMR)
cd server
NODE_ENV=development SERVER_PORT=3100 npm run dev
```

Notes:

- Port 3000 is occupied on many hosts — set `SERVER_PORT` for local tests (e.g. `3100`).
- For MediaMTX access in dev mode, point to a running MediaMTX server (`MEDIAMTX_BASE_URL`, e.g. `http://localhost:9997`, plus mapping the API ports in `mediamtx/mediamtx.yml` or your own container).
- Set `MEDIAMTX_LOG_PATH` to a real log file to enable log tailing + the live log stream.

## Dev overlay with Docker

HMR + `--watch`, sources mounted from the host:

```bash
docker compose -f compose.yml -f compose-dev.yml -f compose-mediamtx.yml up -d --build
```

## Teardown

```bash
docker compose -f compose.yml -f compose-mediamtx.yml down
```