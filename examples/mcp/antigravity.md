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
      "serverUrl": "http://127.0.0.1:47831/mcp"
    }
  }
}
```

`serverUrl` is the Streamable HTTP transport. Antigravity also accepts `url` as an alias.

You can also add it from the UI: **Customizations → Installed → MCP Servers → Add MCP Server**,
then enter the URL above.

Verify the connection by asking the agent to call `memory_index`. If it fails:

- confirm the RecLastMem service is running (tray icon),
- confirm the port matches `%APPDATA%\RecLastMem\config.json` (default `47831`),
- check the MCP section of Antigravity's output/log panel.
