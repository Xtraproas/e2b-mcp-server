import express from 'express';
import { E2B } from 'e2b';
import { McpServer } from '@modelcontextprotocol/server';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { registerE2BTools } from './e2b-tools.js';
import { isAuthorizedBearer, safeErrorMessage } from './security.js';

const app = express();
const port = Number(process.env.PORT ?? 3000);
const version = process.env.npm_package_version ?? '0.1.0';

app.disable('x-powered-by');
app.use(express.json({ limit: '20mb' }));

app.get('/', (_req, res) => {
  res.status(200).type('text/plain').send('E2B Sandbox MCP server is running.');
});

app.get('/healthz', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'e2b-sandbox-mcp',
    version,
    mcpAuthConfigured: Boolean(process.env.MCP_AUTH_TOKEN && process.env.MCP_AUTH_TOKEN.length >= 32),
    e2bConfigured: Boolean(process.env.E2B_API_KEY),
    timestamp: new Date().toISOString(),
  });
});

app.all('/mcp', async (req, res) => {
  const expectedToken = process.env.MCP_AUTH_TOKEN;
  if (!expectedToken || expectedToken.length < 32) {
    res.status(503).json({ error: 'MCP_AUTH_TOKEN is not configured. Add a high-entropy bearer token in Render environment variables.' });
    return;
  }
  if (!isAuthorizedBearer(req.header('authorization'), expectedToken)) {
    res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Unauthorized' });
    return;
  }

  const apiKey = process.env.E2B_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: 'E2B_API_KEY is not configured. Add it in Render environment variables.' });
    return;
  }

  const mcp = new McpServer(
    { name: 'e2b-sandbox-ai-execution-engine', version },
    { capabilities: { tools: {} } },
  );
  const transport = new NodeStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    registerE2BTools(mcp, new E2B({ apiKey }));
    await mcp.connect(transport);
    res.on('close', () => {
      void transport.close().catch(() => undefined);
      void mcp.close().catch(() => undefined);
    });
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    const message = safeErrorMessage(error);
    if (!res.headersSent) res.status(500).json({ error: message });
    else res.end();
    console.error(JSON.stringify({ level: 'error', message, path: req.path, method: req.method }));
    await transport.close().catch(() => undefined);
    await mcp.close().catch(() => undefined);
  }
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = safeErrorMessage(error);
  console.error(JSON.stringify({ level: 'error', message }));
  if (!res.headersSent) res.status(400).json({ error: message });
});

app.listen(port, '0.0.0.0', () => {
  console.log(JSON.stringify({ level: 'info', message: 'E2B MCP server listening', port, version }));
});
