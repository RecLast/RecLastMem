# Connecting agents to RecLastMem

RecLastMem serves MCP over Streamable HTTP at:

```
http://127.0.0.1:47831/mcp
```

The port comes from `%APPDATA%\RecLastMem\config.json`. The service must be running
(`npm start`) before a client connects.

| Client | Transport | Config location |
|--------|-----------|-----------------|
| Cursor | Streamable HTTP | `~/.cursor/mcp.json` or project `.cursor/mcp.json` |
| OpenCode | Streamable HTTP | `opencode.jsonc` (`mcp.servers`) or `opencode mcp add --url` |
| Codex CLI / IDE | Streamable HTTP | `~/.codex/config.toml` (`[mcp_servers.reclastmem]`) |
| Claude Code | Streamable HTTP | `claude mcp add`, or project `.mcp.json` |
| Antigravity | Streamable HTTP | `~/.gemini/config/mcp_config.json` or workspace `.agents/mcp_config.json` (see `antigravity.md`) |

If a client only supports stdio, wrap the local server instead:

```
node app/server/mcp-stdio.js
```

Environment for that process: `RECLASTMEM_CONFIG_DIR` is optional; by default the
machine config in `%APPDATA%\RecLastMem` is used.

## Tools exposed

| Tool | Purpose |
|------|---------|
| `memory_index` | Memory map and project list. Call first. |
| `memory_list` | List canonical files from the manifest. |
| `memory_read` | Read one canonical file. |
| `memory_search` | Text search, max 20 results. |
| `memory_log` | Append a note to today's inbox (only agent write path). |
| `memory_inbox_pending` | Daily notes, batches and proposals waiting. |
| `memory_read_batch` | Read one distillation batch. |
| `memory_propose` | Write distillation proposals (never writes canonical files). |
| `graph_summary` | Stored Graphify report for a project. |

## Notes

- Agents never write to `system/`, `departments/` or `projects/`. Only `memory_log`
  and `memory_propose` write, and only to `inbox/` and `proposals/`.
- The endpoint is stateless: every request gets its own server instance, so
  concurrent agents do not share a session and cannot block each other.
- `GET /mcp` returns 405 by design; there is no server-to-client stream.
