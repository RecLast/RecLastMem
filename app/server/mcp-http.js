import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer } from './mcp.js';

function describe(body) {
  if (!body || typeof body !== 'object') {
    return null;
  }
  if (body.method === 'initialize') {
    const info = body.params?.clientInfo ?? {};
    // Only named clients are recorded; probes without clientInfo are noise.
    if (!info.name || info.name === 'reclastmem-self-test') {
      return null;
    }
    return { name: info.name, version: info.version };
  }
  if (body.method === 'tools/call') {
    return { tool: body.params?.name };
  }
  return null;
}

/**
 * Mounts the MCP endpoint at POST /mcp using the Streamable HTTP transport.
 *
 * Stateless: one server + transport per request, JSON responses. This keeps
 * concurrent agents independent and needs no session store. GET and DELETE are
 * rejected because stateless mode has no session stream to resume.
 */
export function registerMcpRoute(
  app,
  {
    service,
    version,
    logger,
    clients,
    scanProject,
    relocateProject,
    projectInfo,
    dataService,
    ingestService,
    boardService,
    quickService,
  },
) {
  app.post('/mcp', async (request, reply) => {
    const server = createMcpServer({
      service,
      version,
      scanProject,
      relocateProject,
      projectInfo,
      dataService,
      ingestService,
      boardService,
      quickService,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    const activity = describe(request.body);
    if (activity && clients) {
      // Recording must never block the protocol call.
      clients.record(activity).catch((error) => logger?.warn(`client registry: ${error.message}`));
    }

    reply.hijack();

    try {
      await server.connect(transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } catch (error) {
      logger?.error(`mcp request failed: ${error.message}`);
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { 'content-type': 'application/json' });
        reply.raw.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32603, message: 'internal error' },
            id: null,
          }),
        );
      } else {
        reply.raw.end();
      }
    } finally {
      await server.close().catch(() => {});
    }
  });

  const methodNotAllowed = async (request, reply) =>
    reply.code(405).send({
      error: 'method-not-allowed',
      message: 'stateless MCP endpoint: use POST with a JSON-RPC body',
    });

  app.get('/mcp', methodNotAllowed);
  app.delete('/mcp', methodNotAllowed);
}
