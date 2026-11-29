# Antigravity

Antigravity reads MCP servers from `mcp_config.json`.

| Scope | Path |
|-------|------|
| Global | `C:\Users\<USERNAME>\.gemini\config\mcp_config.json` |
| Workspace | `<workspace>\.agents\mcp_config.json` |

Add this entry under `mcpServers` (merge with existing servers, do not replace the file):

```json
{
  "mcpServers": {
    "reclastmem": {
      "serverUrl": "http://127.0.0.1:47831/mcp",
      "headers": {
        "Authorization": "Bearer REPLACE_WITH_TOKEN_FROM_DASHBOARD"
      }
    }
  }
}
```

`serverUrl` is the Streamable HTTP transport. Antigravity also accepts `url` as an alias.

You can also add it from the UI: **Customizations → Installed → MCP Servers → Add MCP Server**,
then enter the URL and the Authorization header.

Verify the connection by asking the agent to call `memory_index`.

If it fails:

- 401: the token is missing or was rotated. Copy the card again from Dashboard → Connect.
- Connection refused: the service is not running, or the port differs from `config.json`.
- Nothing listed: restart Antigravity after saving the file.
