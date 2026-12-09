# Security

- **No UI authentication of its own** (like mediamtx-ui): the server is reachable without authentication. Do not expose it publicly without a reverse proxy/auth; `MEDIAMTX_AUTH_TOKEN` only protects the MediaMTX API, not the UI or the MCP endpoint.
- **`MEDIAMTX_AUTH_TOKEN`** is a secret: returned masked in API responses (`••••` + last 4 characters), never returned in plain text and never persisted in `config.json` (env only).
- **`MCP_ALLOWED_HOSTS`**: comma-separated allowlist for the Host header of the MCP endpoint; empty = all hosts allowed (set it for DNS-rebinding protection in public deployments).
- The **MediaMTX API (9997)** is not mapped to the host in the Docker setup and is only reachable via the internal network.
- `server/config.json` and `.env` are gitignored; no secrets in `.env.example` (token only as an empty placeholder).