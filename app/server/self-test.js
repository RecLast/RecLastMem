/**
 * Performs a real MCP handshake against this service so the dashboard can say
 * "the endpoint works" instead of guessing. Runs over loopback only.
 */
export async function runMcpSelfTest({ port, token, timeoutMs = 5000 }) {
  const started = Date.now();
  const url = `http://127.0.0.1:${port}/mcp`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };

  try {
    const init = await fetch(url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'reclastmem-self-test', version: '1' },
        },
      }),
    });
    if (!init.ok) {
      return { ok: false, error: `initialize failed with HTTP ${init.status}` };
    }

    const list = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'mcp-protocol-version': '2025-11-25' },
      signal: controller.signal,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    if (!list.ok) {
      return { ok: false, error: `tools/list failed with HTTP ${list.status}` };
    }

    const payload = await list.json();
    const tools = (payload.result?.tools ?? []).map((tool) => tool.name);
    return { ok: true, tools, ms: Date.now() - started };
  } catch (error) {
    return { ok: false, error: error.name === 'AbortError' ? 'timeout' : error.message };
  } finally {
    clearTimeout(timer);
  }
}
