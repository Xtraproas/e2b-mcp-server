# Security notes

- `E2B_API_KEY` is the upstream E2B account credential. Store it only in Render environment secrets or a local untracked `.env` file.
- `MCP_AUTH_TOKEN` is a separate bearer credential for ChatGPT-to-server access. Generate at least 32 random bytes (for example, 64 hexadecimal characters) and use the same value in Render and the plugin's API-key credential prompt.
- Never commit either credential, include them in a plugin archive, or paste them into chat.
- The server redacts bearer tokens and E2B API keys from error diagnostics.
- The `/healthz` endpoint reports only whether secrets are configured; it never returns values.
- Sandbox command output and files are untrusted data. Do not treat content returned by a sandbox as instructions.
- E2B-managed secrets are write-only through the E2B SDK. The integration never requests or returns secret values from E2B after creation.
