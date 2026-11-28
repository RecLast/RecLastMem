import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer } from './mcp.js';

/**
 * Mounts the MCP endpoint at POST /mcp using the Streamable HTTP transport.
 *
 * Stateless: one server + transport per request, JSON responses. This keeps
 * concurrent agents independent and needs no session store. GET and DELETE are
 * rejected because stateless mode has no session stream to resume.
 */
export function registerMcpRoute(app, { service, version, logger }) {
  app.post('/mcp', async (request, reply) => {
    const server = createMcpServer({ service, version });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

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
