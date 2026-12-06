# E2B Sandbox — AI Execution Engine

A private Model Context Protocol (MCP) server that gives ChatGPT access to the E2B resources and operations exposed by the official E2B JavaScript SDK.

## Included capability groups

- Sandboxes: create, list, connect/resume, pause, kill, fork, timeout, retention, network policy and metrics.
- Execution: synchronous shell commands, background processes, process listing, waiting, stdin, process termination and interactive PTY controls.
- Files: list, read, write, stat, exists, mkdir, rename and remove; text and base64 transfers.
- Snapshots: create, list and delete.
- Templates: build from Python/Node/base images, list, inspect build status, list builds, manage tags, exists and delete.
- Volumes: create, list, inspect, delete and file operations.
- Managed secrets: create, update, list, inspect, exists and delete. E2B secret values are write-only and never returned.

The server deliberately exposes typed SDK operations rather than an arbitrary HTTP proxy. E2B account permissions, quotas, plan limits and feature availability still apply.

## Local setup

Requirements: Node.js 22+, npm, an E2B API key and a high-entropy MCP bearer token (at least 32 characters).

```bash
npm install
cp .env.example .env
# Fill E2B_API_KEY and MCP_AUTH_TOKEN in .env for local testing.
npm test
npm run typecheck
npm run build
npm start
```

MCP endpoint: `http://localhost:3000/mcp`
Health endpoint: `http://localhost:3000/healthz`

## Render deployment

Deploy as a Node web service in Singapore. Build: `npm install && npm run build`; start: `npm start`; health check: `/healthz`.

Set these environment variables in Render's dashboard:

- `E2B_API_KEY`: from the E2B dashboard's API keys page.
- `MCP_AUTH_TOKEN`: a separate random bearer token generated and retained by the user; use the same value in the ChatGPT plugin's API-key connection prompt.

Do not paste either secret into chat or commit them to Git.

## Transport and authentication

- Streamable HTTP MCP, stateless per-request transport.
- `Authorization: Bearer <MCP_AUTH_TOKEN>` is required for `/mcp`.
- `/healthz` exposes only non-sensitive configuration booleans and version information.
- Authorization headers, E2B keys and bearer credentials are redacted from diagnostics.

## Limits

Render Free may sleep during inactivity, causing a cold start. Long-running work should be started in the background and reconnected by process ID. E2B's own maximum sandbox lifetime and usage quotas remain authoritative.
