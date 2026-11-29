# RecLastMem

A local-first memory system for AI coding agents. Notes are written to a daily inbox,
distilled into permanent markdown memory, and backed up to a private Git repository.

Built for Windows 10/11. No database, no cloud service, no telemetry.

```
OpenCode / Cursor / Antigravity / Codex / Claude Code
                    │  MCP (http://127.0.0.1:47831/mcp)
                    ▼
              RecLastMem service
     ┌──────────────┼───────────────┐
     │              │               │
 dashboard       scheduler      git backup
     │              │               │
     ▼              ▼               ▼
        ~/.reclastmem  (markdown, your machine)
        ├─ AGENTS.md, manifest.json
        ├─ system/        rules, schema, distillation protocol
        ├─ departments/   how we work
        ├─ projects/      what we are working on + Graphify snapshot
        ├─ inbox/         daily notes (never committed)
        └─ proposals/     distillation output (never committed)
```

## Why it exists

Agents forget everything between sessions, and reading a whole notes vault wastes
context. RecLastMem gives every agent one small entry point, a safe write path, and
a review step that keeps permanent memory consistent.

- **Two layers.** A daily inbox is temporary. Permanent memory is curated.
- **Agents cannot corrupt memory.** They append to `inbox/` and write proposals.
  Only distillation writes to `system/`, `departments/` and `projects/`.
- **Conflicts are questions, not overwrites.** When a new fact contradicts an
  existing decision, you choose: accept new, keep existing, or keep both.
- **Small reading cost.** Agents start from a short index and a manifest, not the
  whole vault.
- **Backup is opt-in and private.** Only distilled memory is committed. Daily notes
  never leave the machine.

## Requirements

| Requirement | Notes |
|-------------|-------|
| Windows 10/11 | DPAPI credential storage and the tray icon are Windows-specific in v1 |
| Node.js 20.11+ | `node --version` |
| Git | Needed for history and backup |
| GitHub CLI (`gh`) | Optional, but required for the private-repository check before push |
| Python 3.11+ and `uv` | Optional, only for Graphify code maps |

## Install from source

```powershell
git clone https://github.com/RecLast/RecLastMem.git
cd RecLastMem
npm install
npm run build
```

Or just run the launcher; it installs dependencies and builds the dashboard on first use:

```powershell
.\start-reclastmem.bat
```

For a windowless start (system tray only):

```powershell
wscript start-reclastmem-hidden.vbs
```

Enable start with Windows (no administrator rights needed):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```

Remove it with `scripts\remove-autostart.ps1`.

Stop a hidden instance:

```powershell
.\stop-reclastmem.bat
```

## First run

The service writes `%APPDATA%\RecLastMem\config.json` from `config.example.json` and
creates the memory folder from `base/` on first start. Default port is `47831`; the
dashboard opens at `http://127.0.0.1:47831`.

The settings page covers:

- **General** — language (English/Turkish), theme (dark/light), start with Windows, Obsidian shortcut
- **Memory location** — move the memory to another folder, or adopt an existing one
- **Departments and projects** — add, edit and archive. "Delete" moves an item to the archive; nothing is removed permanently
- **Security** — show or rotate the API token
- **Distillation** — `conflicts-only` (default) or `ask-all`
- **Routines** — daily and weekly mechanical jobs
- **Projects** — slug, code path, Graphify on/off
- **Credentials** — GitHub token or API keys, encrypted with Windows DPAPI
- **Reset** — system files only, or full reset with a backup

## First run walkthrough

1. Start the service. The dashboard opens at `http://127.0.0.1:47831`.
2. Open **Settings → Departments** and add the areas you work in (for example `video`).
   A department holds the rules for one kind of work.
3. Open **Settings → Projects** and add your first project: slug, name, goal, and the
   departments it uses. The code path is optional and stays on this machine.
4. Open **Connect**, copy the configuration for your editor, and restart that editor.
5. Ask the agent: `call memory_index`. It should return the memory map.
6. Ask the agent: `log this note: first test`. It lands in today's inbox.
7. Open **Distill**, press **Start distillation**, paste the prompt into the agent,
   review the proposal, then press **Apply**.
8. Optional: add your private memory repository in **Settings → GitHub** and press
   **Upload to GitHub**.

## Concepts

| Term | Meaning |
|------|---------|
| Inbox | Today's temporary notes. Written by agents, never committed. |
| Distillation | Turning inbox notes into permanent memory, with conflict review. |
| Department | How work is done in one area: standards and checklists. |
| Project | Deliverable work: goal, decisions, bugs, tasks, optional code map. |
| Archive | "Delete" without losing anything. Archived items are restorable. |
| Code map | Graphify snapshot of a project's code, stored with the project. |

## Connect your agents

The MCP endpoint is `http://127.0.0.1:47831/mcp` (Streamable HTTP, stateless).
Every request needs the API token: `Authorization: Bearer <token>`.
The dashboard's **Connect** tab generates copy-ready configuration for every client,
opens their config folders, and can run a live self-test.

Ready-made files also live in [`examples/mcp`](examples/mcp/README.md).

| Client | Where |
|--------|-------|
| Cursor | `~/.cursor/mcp.json` → `examples/mcp/cursor.json` |
| OpenCode | `opencode.jsonc` → `examples/mcp/opencode.jsonc` (set `"protocol": "legacy"`) |
| Codex | `~/.codex/config.toml` → `examples/mcp/codex-config.toml` |
| Claude Code | `.mcp.json` → `examples/mcp/claude-code.mcp.json` |
| Antigravity | IDE MCP settings → `examples/mcp/antigravity.md` |

If a client only supports stdio, run `npm run mcp` and point the client at that command.

Verify the connection by asking the agent to call `memory_index`.

## Tools exposed over MCP

| Tool | Purpose |
|------|---------|
| `memory_index` | Memory map and project list. Call first. |
| `memory_list` | List canonical files. |
| `memory_read` | Read one canonical file. |
| `memory_search` | Text search, max 20 results. |
| `memory_log` | Append a note to today's inbox. |
| `memory_inbox_pending` | Daily notes, batches and proposals waiting. |
| `memory_read_batch` | Read one distillation batch. |
| `memory_propose` | Write proposals; never touches canonical files. |
| `graph_summary` | Stored Graphify report for a project. |

## Distillation

1. Open **Distill** in the dashboard and press **Start distillation**.
   Daily notes move to `inbox/processing/` as a dated batch.
2. Copy the prompt into your coding agent. It reads the batch, reads the relevant
   memory files, and saves a proposal with `memory_propose`.
3. Review the changes. Conflicts appear as a card with three options: accept new,
   keep existing, or keep both.
4. Press **Apply**. Accepted changes are written, `manifest.json` is rebuilt, and the
   batch is deleted.

Daily notes are temporary. They are deleted after a successful apply and never
committed, so the repository grows with topics, not with days.

Scheduled distillation is optional. Set `llm.backend` to `claude`, `codex`, `gemini`
or `opencode` to let the scheduler call that CLI. It is `none` by default, so
distillation stays manual.

## Backup

Generate a backup by pressing **Upload to GitHub** (or let the weekly routine do it).

Before pushing, the service:

1. refuses to continue unless `gh` reports the repository as **private**,
2. scans staged files for secret patterns,
3. refuses to push when the remote has commits you do not have. Force push is never used.

`inbox/` and `proposals/` are listed in the memory repository's `.gitignore`.

## Security

- The service listens on `127.0.0.1` only.
- Mutating HTTP endpoints require a per-machine token; it is generated on first run
  and stored in `%APPDATA%\RecLastMem\config.json`.
- Secrets are encrypted with Windows DPAPI in `%APPDATA%\RecLastMem\secrets.json`.
  The repository only ships an empty `secrets.example.json`; the real file is created
  on first run and never leaves the machine. Values are never returned by the API and
  never written to the memory repository.
- Passwords, API keys, tokens, IBAN, card/ID numbers and home addresses are rejected
  on every write path.
- The public repository never contains memory content. Your memory is a separate,
  private repository.

## Reset

| Action | Effect |
|--------|--------|
| Reset system files | Restores `system/` and department `_base.md` from `base/`. Projects untouched. |
| Full reset | Rebuilds the memory folder from `base/`. Projects are removed after a backup. |

Both actions take a backup under `%APPDATA%\RecLastMem\backups\` first. If a remote
backup is configured, the service compares histories and warns when they differ.
Type `RESET` or `RESET ALL` to confirm.

## Background mode and the Windows build

Build a standalone Windows build (Node SEA, no Node install required on the target):

```powershell
npm run build           # dashboard bundle
npm run build:exe       # release/RecLastMem
```

`release/RecLastMem/` contains:

| File | Purpose |
|------|---------|
| `RecLastMem.exe` | The service with the server bundled |
| `Start-RecLastMem.vbs` | Windowless start (recommended) |
| `Stop-RecLastMem.bat` | Stops the service and clears the lock |
| `base/`, `app/client/dist/` | Memory template and dashboard assets |
| `app/server/tray.ps1` | Tray icon script |

The tray icon appears in the notification area. Double-click opens the dashboard;
the menu can open the memory folder or stop the service. The tray closes itself
when the service stops.

Enable start with Windows for the packaged app:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart-exe.ps1
```

Runtime data always stays in `%APPDATA%\RecLastMem` (config, logs, encrypted
token), independently of where the app folder lives.

## Development

```powershell
npm test        # unit and integration tests (node:test)
npm run lint    # ESLint
npm run build   # build the dashboard
npm run e2e     # start a real server against a temp memory root
npm run selftest
npm run manifest -- --root <path>
npm run health -- --root <path>
```

Layout:

```
app/server/     service: config, paths, secrets, atomic writes, MCP, distillation, git, scheduler
app/client/     React dashboard (Vite, Tailwind)
app/shared/     shared secret patterns
base/           memory template copied on first run and reset
scripts/        manifest, health check, self-test, end-to-end check, autostart
examples/       MCP client configs
```

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `port already in use` | Change `port` in `%APPDATA%\RecLastMem\config.json` and update the client URL |
| `another instance is running` | Close the other instance or delete `%APPDATA%\RecLastMem\instance.lock` |
| Agent cannot connect | Confirm the service is running and the URL matches the configured port |
| Push refused: visibility | The memory repository is not private, or `gh auth login` is missing |
| Push refused: diverged | Pull the remote changes first; force push is intentionally disabled |
| Graphify unavailable | Install Python 3.11+ and `uv tool install graphifyy`; the rest keeps working |

## License

GNU Affero General Public License v3.0. See [LICENSE](LICENSE).
