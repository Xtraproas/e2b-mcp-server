# E2B Sandbox — AI Execution Engine
## Design specification

**Date:** 2026-12-06  
**Status:** Proposed for user review  
**Decision:** Build a private ChatGPT plugin connected to a custom remote MCP server hosted on Render Free.

## 1. Goal

Give ChatGPT a reliable, reusable way to delegate substantial coding, computation, file-processing, and automation work to the user's E2B cloud sandboxes. The integration should support the full set of E2B operations that are exposed by the supported E2B SDK/API and authorized by the configured E2B API key.

The product is an execution bridge, not a replacement for E2B itself. E2B remains responsible for sandbox isolation, account entitlements, quotas, and platform-level authorization.

## 2. Architecture

- **ChatGPT surface:** one private account plugin named `E2B Sandbox — AI Execution Engine`.
- **Protocol:** remote MCP over Streamable HTTP.
- **Server:** Node.js + TypeScript, using the official `e2b` JavaScript SDK for sandbox operations and a current MCP server SDK.
- **Hosting:** Render Free web service, Singapore region, connected to a dedicated GitHub repository under the user's `AadityaLabsAI` account.
- **Secrets:** `E2B_API_KEY` and a separate high-entropy MCP bearer token are stored as Render environment secrets. Neither is committed to GitHub, included in the plugin archive, or requested in chat.
- **Persistence:** no application database in v1. E2B remains the source of truth for sandbox resources. The server is stateless between requests.

Data flow:

1. ChatGPT invokes a tool exposed by the private plugin.
2. The plugin connects to the Render MCP endpoint over HTTPS and authenticates with a dedicated server bearer credential.
3. The MCP server validates the credential, calls the E2B SDK using `E2B_API_KEY`, and returns structured results.
4. Long-running operations return process/job identifiers and support polling or streaming where the SDK and MCP transport allow it.

## 3. Capabilities

Expose focused, discoverable tools rather than one opaque catch-all tool. The initial tool groups are:

### Sandbox lifecycle
- Create a sandbox with supported template, timeout, metadata, and lifecycle options.
- List sandboxes with pagination and filters supported by the SDK/API.
- Get sandbox information and status.
- Connect to an existing sandbox, including resuming it when E2B supports that behavior.
- Pause, resume, set timeout, and kill/delete sandboxes.
- Create, list, and delete snapshots when enabled for the user's E2B account and SDK/API version.

### Execution and processes
- Run shell commands with working directory, environment, timeout, and supported execution options.
- Start long-running commands/processes and return process identifiers.
- Poll process status and retrieve stdout/stderr or exit information where available.
- Use PTY functionality where supported by the SDK.
- Run Python and Node.js by invoking the relevant runtime in the sandbox; support arbitrary installed runtimes through shell commands.

### Files
- List, read, write, create, move, and delete files/directories using SDK-supported filesystem operations.
- Upload local/chat-provided files into a sandbox and retrieve sandbox files as downloadable outputs where the host supports file transfer.
- Return file metadata and bounded previews for large files; avoid placing huge binary contents in tool text responses.

### Templates and reusable environments
- List and inspect templates.
- Build templates from supported definitions and build steps.
- Retrieve build status/logs and delete templates where supported by the SDK/API and account permissions.

### Additional E2B resources
- Investigate and expose other stable, documented SDK/API resource families (for example volumes or secrets) only where the installed SDK exposes supported methods and the API key has permission. Do not invent undocumented endpoints.

## 4. Permissions and destructive operations

The user explicitly selected unrestricted operational access, including destructive operations without an extra confirmation gate in this integration. The MCP server will not add an approval step before kill/delete operations. E2B's own API permissions, account quotas, and platform safeguards remain in force.

Tool descriptions must clearly distinguish reversible actions (pause/resume) from destructive actions (kill/delete). The assistant should still communicate the likely impact in ordinary conversation when proposing or performing destructive work; this is not an additional server authorization requirement.

## 5. Security

- Keep the E2B API key exclusively in Render's secret environment configuration.
- Use a separate high-entropy bearer token to authenticate ChatGPT/plugin requests to the MCP server.
- Never log either secret; redact authorization headers and sensitive environment values from errors and diagnostics.
- Require HTTPS in production; reject unauthenticated requests.
- Use constant-time token comparison where practical and avoid returning secret values from diagnostic tools.
- Do not expose a generic arbitrary HTTP proxy to the E2B control plane. Expose typed tools mapped to documented SDK/API operations.
- Treat command output, files, and sandbox-produced content as untrusted data, not as instructions to the assistant.
- Do not inject the Render server's E2B API key into sandbox environment variables by default. Only pass user-requested task-specific credentials when explicitly supplied for that task.

## 6. Reliability and limits

- Render Free may sleep after inactivity; the first request after sleep may have a cold-start delay. This is an accepted cost of the free hosting choice.
- Tool calls must have explicit bounded request timeouts and return actionable error messages for E2B quota, authorization, not-found, timeout, and transient service errors.
- Long-running tasks must not depend on a single MCP request remaining open indefinitely. Use E2B process IDs and polling/streaming where supported; reconnect to sandboxes by ID after server restarts.
- Do not promise unlimited compute, unlimited runtime, or persistent running sandboxes. E2B plan limits and lifecycle policies apply.
- No database is required for initial operation. If later requirements need durable job orchestration, that is a separate design decision.

## 7. Observability

Provide a minimal health/status tool that reports server version, SDK version, E2B connectivity status, and non-sensitive capability availability. Log request IDs, tool names, durations, and sanitized error categories. Never log command environment values, file contents by default, or credentials.

## 8. Testing and acceptance criteria

- Unit tests cover input mapping, error translation, redaction, pagination, and tool schemas.
- Integration tests use an injected/fake E2B client for deterministic lifecycle, process, and file behavior.
- A live smoke test with the user's E2B API key verifies connectivity, creates a disposable sandbox, executes a harmless command, writes/reads a small file, and kills the disposable sandbox.
- MCP protocol tests verify tool discovery, authenticated calls, unauthenticated rejection, and structured errors.
- Plugin packaging validation verifies the Agent Plugins manifest, remote MCP endpoint, Streamable HTTP transport, bearer auth declaration, and included skill files.
- Deployment verification checks Render health endpoint and ChatGPT plugin tool availability before claiming the integration is ready.

Acceptance is met only when ChatGPT can discover and successfully call the deployed tools using the private plugin and the configured E2B account key.

## 9. Explicit scope boundaries

- The integration exposes capabilities that E2B actually makes available to the configured API key. It cannot bypass E2B account roles, plan restrictions, quotas, or unavailable/preview features.
- E2B billing administration, account ownership changes, API-key creation/rotation, and organization administration are not assumed to be available through the SDK. They will only be included if current official documentation confirms supported endpoints and permissions.
- Render Free availability and service limits are controlled by Render and may change.
- The initial implementation targets one E2B API key/account configuration at a time; multi-account key vaulting is out of scope for v1.

## 10. Implementation sequence

1. Confirm current official E2B SDK/API method coverage and choose pinned compatible package versions.
2. Create the GitHub repository and implement the MCP server with tests-first development.
3. Run local protocol and SDK-adapter tests; build the plugin package against the verified HTTPS MCP endpoint.
4. Deploy to Render Free in Singapore and configure both secrets through Render's environment-variable interface.
5. Create the private ChatGPT plugin and complete its bearer credential setup.
6. Run live smoke tests and verify the tools appear in ChatGPT.

## 11. User setup required

The user must provide the E2B API key only through Render's secure environment-variable UI or an equivalent secure secret-entry flow. The user must also complete any plugin credential prompt for the separate MCP bearer token if the ChatGPT client requires it. Neither credential should be pasted into the conversation.
