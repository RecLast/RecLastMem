# Antigravity

Antigravity reads MCP servers from its own settings screen. RecLastMem exposes a
standard Streamable HTTP endpoint, so the same values apply:

- Name: `reclastmem`
- Transport: Streamable HTTP
- URL: `http://127.0.0.1:47831/mcp`

If your Antigravity build only offers a command field (stdio), use:

- Command: `node`
- Arguments: `app/server/mcp-stdio.js`
- Working directory: the folder you cloned RecLastMem into

Verify the connection by asking the agent to call `memory_index`. It should return
the memory map. If it fails, check that the service is running and that the port
matches `%APPDATA%\RecLastMem\config.json`.
