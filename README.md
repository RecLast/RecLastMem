# 🧠 RecLastMem

> **Local-first memory for AI coding agents.**  
> Notes go to a daily inbox, distillation turns them into permanent markdown memory, and a private Git repository keeps a backup.

[![License](https://img.shields.io/badge/license-AGPL--3.0-3b82f6?style=flat-square)](LICENSE)
[![Node](https://img.shields.io/badge/Node-20%2B-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-28%20tools-6b7280?style=flat-square)](https://modelcontextprotocol.io/)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D4?style=flat-square&logo=windows&logoColor=white)](#requirements)
[![Version](https://img.shields.io/badge/version-1.1.1-111827?style=flat-square)](#)

🧠 **Markdown memory** · 🔌 **MCP server** · 🧪 **Conflict review** · 🗂️ **Departments & projects** · 🖥️ **Local dashboard** · 🔐 **Token auth** · 🪟 **Tray + EXE**

![RecLastMem dashboard](assets/dashboard.png)

---

## 📑 Table of contents

| # | Section | # | Section |
|---|---------|---|---------|
| 1 | [💡 Why it exists](#1--why-it-exists) | 8 | [🧩 MCP tools](#8--mcp-tools) |
| 2 | [✨ Features](#2--features) | 9 | [🚀 Getting started](#9--getting-started) |
| 3 | [🔄 How it works](#3--how-it-works) | 10 | [🪟 Background & EXE](#10--background--exe) |
| 4 | [🧰 Tech stack](#4--tech-stack) | 11 | [⚙️ Configuration](#11--️-configuration) |
| 5 | [🗂️ Memory model](#5--️-memory-model) | 12 | [🔐 Security](#12--security) |
| 6 | [📁 Project layout](#6--project-layout) | 13 | [⌨️ Commands](#13--️-commands) |
| 7 | [🔌 Connect an agent](#7--connect-an-agent) | 14 | [🩺 Troubleshooting](#14--️-troubleshooting) |
| 15 | [👨‍💻 Developer & credits](#15--developer--credits) | | |

---

## 1. 💡 Why it exists

Agents forget everything between sessions, and reading a whole notes vault wastes context.
RecLastMem gives every agent one small entry point, a safe write path, and a review step
that keeps permanent memory consistent.

| Problem | RecLastMem |
|---------|------------|
| Agents start from zero every session | One short index + a manifest of the memory |
| Agents rewrite or corrupt notes | Agents can only append to the inbox and write proposals |
| Duplicate and contradictory facts pile up | Distillation deduplicates and asks about conflicts |
| Notes grow without limit | Daily notes are deleted after distillation; git keeps history |
| Backups leak private data | Only distilled memory is committed, to a **private** repo |

---

## 2. ✨ Features

| Area | What you get |
|------|----------------|
| 🧠 **Two layers** | A temporary daily inbox and curated permanent memory |
| ✍️ **Safe writes** | Agents write only to `inbox/`; canonical files change only through distillation |
| ⚖️ **Conflict review** | Every change offers **Add on top** (default), **Replace** and **Keep current**; contradictions never disappear silently |
| 🗂️ **Departments & projects** | "How we work" vs "what we are building"; archive instead of delete |
| 📊 **Data tables** | CSV, JSON and JSONL stay as files; the dashboard reads and edits them in place |
| 🗓️ **Tasks & routines** | Dated kanban cards, a calendar, one-time and repeating routines, reminders at 24h / 12h / 30m |
| ⚡ **Quick notes** | Tickable pages with their own canvas: text, images, containers and connectors; convert a note into a card or routine after a confirmation |
| 🧩 **Today** | Up to three panels — compact Kanban columns, a real calendar month grid or the routine list — in the order you want |
| 🤖 **Agent manager** | Detects Claude Code, Codex, Antigravity, OpenCode and Cursor, orders them, opens each vendor's own sign-in and shows the MCP status |
| 🔒 **Routine safety** | Daily distillation unlocks with an agent; weekly distillation and backup also need GitHub. Both start off and stay disabled until enabled |
| 🧾 **Backups** | Local distillation commits with their patches, plus the GitHub branch state (ahead, behind, uncommitted files) |
| 🗺️ **Map** | Memory wikilinks and Graphify snapshots in one graph, with pan, zoom, fit and clickable labels |
| 📥 **Import** | Stage another agent's folder, quarantine secrets, and let your agent propose where it belongs |
| 💾 **Backup & transfer** | Export or restore the whole memory as a zip, with a safety backup and conflict quarantine |
| 🔔 **Notifications** | Routine and due-task reminders in the dashboard and the Windows tray, with quiet hours |
| 🔎 **Small context** | `memory_index` + `manifest.json` instead of reading the whole vault |
| 🖥️ **Dashboard** | Today, tree, preview editor, distillation queue, data, board, calendar, quick notes, import, map, agents, backups, settings, health, code maps |
| 🔌 **MCP everywhere** | OpenCode, Cursor, Antigravity, Codex, Claude Code; HTTP or stdio |
| 🔐 **Local only** | Listens on `127.0.0.1`, Host/Origin guard, per-machine API token |
| 🧾 **Private backup** | Fine-grained GitHub token, private-only memory repository, first backup and weekly push. Project repositories are never cloned, pulled or pushed by the app |
| 🪟 **Desktop behaviour** | Windowless background start, tray icon, autostart, packaged Windows build |
| ⬆️ **Updates** | Checks GitHub Releases, downloads the installer on request, verifies its SHA-256 and opens the setup wizard; nothing installs silently |
| 🌍 **EN / TR** | English default, Turkish available; rules stay in English for token efficiency |
| 🕸️ **Optional code maps** | Graphify snapshots per project, restored when a project moves |

---

## 3. 🔄 How it works

```
Agent (OpenCode / Cursor / Antigravity / Codex / Claude Code)
   │  MCP tools: memory_log, data_query, import_read_manifest …
   ▼
RecLastMem service  ── dashboard ── scheduler ── notifications ── git backup
   │
   ▼
~/.reclastmem  (private, local)
   ├─ inbox/      today's notes        → deleted after distillation
   ├─ proposals/  distilled changes    → applied or rejected
   ├─ system/     rules, schema, index, routines
   ├─ departments software, design, …  ("how we work")
   ├─ projects/   decisions, bugs, tasks, code map ("what we build")
   ├─ data/       CSV, JSON and JSONL datasets, kept as files
   ├─ tasks/      kanban board and quick notes (tasks/quick/)
   └─ _import/    staging from another agent (git-ignored)
```

1. **Log** — an agent appends a note to `inbox/YYYY-MM-DD.md`, or opens a dated card.
2. **Freeze** — distillation moves the day into a batch.
3. **Propose** — an agent reads the batch and writes proposals; canonical files are untouched.
4. **Review** — you approve changes; conflicts are explicit questions.
5. **Apply** — accepted changes are written, the manifest is rebuilt, the batch is deleted.
6. **Import** — another agent's folder is copied to `_import/`, scanned for secrets, then distilled the same way.
7. **Back up** — distilled memory is committed and pushed to your private repository.

---

## 4. 🧰 Tech stack

| Layer | Technology |
|-------|------------|
| Runtime | 🟢 **Node.js 20+** on Windows 10/11 |
| Server | ⚡ **Fastify 5** + Node built-ins |
| MCP | 🔌 `@modelcontextprotocol/sdk` — Streamable HTTP, stateless |
| Dashboard | ⚛️ **React 19**, 🛠️ **Vite 8**, 🎨 **Tailwind CSS 4** |
| Storage | 📄 **Markdown + Git + CSV/JSON files** — no database |
| Secrets | 🔐 **Windows DPAPI** (`%APPDATA%\RecLastMem\secrets.json`) |
| Code maps | 🕸️ **Graphify** (optional, Python + uv) |
| Packaging | 📦 **Node SEA** service + windowless C# launcher and branded C# tray |

---

## 5. 🗂️ Memory model

```
~/.reclastmem/
├─ README.md  AGENTS.md  CLAUDE.md  manifest.json
├─ system/        settings.json, INDEX.md, rules.md, schema.md,
│                 distill-protocol.md, conflict-policy.md, map.json
├─ departments/   <id>/_base.md + topic files
├─ projects/      <slug>/index.md, decisions.md, software.md, design.md, graphify/
├─ personal/      profile.md, preferences.md
├─ data/          <id>/dataset.json + data.csv | data.json | data.jsonl
│                 assets/ imported images
├─ tasks/         board.json, quick/notes.json, quick/attachments/ (git-ignored images)
├─ inbox/         YYYY-MM-DD.md  (git-ignored, deleted after distillation)
├─ proposals/     <batch>.json, data/  (git-ignored)
├─ _import/       staged imports from another agent (git-ignored)
└─ _archived/     archived departments, projects and imports
```

| Rule | Behaviour |
|------|-----------|
| Single owner | A fact lives in exactly one file; others link to it |
| Priority | Project rule > department rule > global rule |
| Identity | No IDs: file path + heading anchor, plus an `updated` date |
| Size | Canonical files and daily notes stay at or below 4000 lines; longer content is split into linked part files |
| Archive | "Delete" moves to `_archived/`, never removes content |
| Distillation | Never writes into archived files |

---

## 6. 📁 Project layout

```
RecLastMem/
├─ app/
│  ├─ server/      Fastify, MCP, distillation, git, scheduler, security
│  └─ client/      React dashboard (Vite + Tailwind)
├─ base/           Memory template copied on first run and reset
├─ examples/       MCP client configs + sample memory
├─ scripts/        manifest, health, e2e, bench, EXE build, autostart
├─ assets/         README images
└─ config.example.json  secrets.example.json
```

---

## 7. 🔌 Connect an agent

The endpoint is `http://127.0.0.1:47831/mcp` and **every request needs the API token**:

```
Authorization: Bearer <token>
```

Open the dashboard → **Connect**. It shows the endpoint and token, generates
copy-ready configuration per client, can open each config folder, and runs a live
self-test of the endpoint.

| Client | Config |
|--------|--------|
| OpenCode | `opencode.jsonc` → `mcp.servers.reclastmem` (`protocol: "legacy"`) |
| Cursor | `~/.cursor/mcp.json` |
| Antigravity | `~/.gemini/config/mcp_config.json` |
| Codex | `~/.codex/config.toml` |
| Claude Code | `claude mcp add --transport http …` |

Ready-made files: [`examples/mcp`](examples/mcp/README.md).

Verify with the agent: **“call memory_index”** — it should return the memory map.

---

## 8. 🧩 MCP tools

| Tool | Purpose |
|------|---------|
| `memory_index` | Memory map and project list. Call first. |
| `memory_list` | List canonical files from the manifest. |
| `memory_read` | Read one canonical file. |
| `memory_search` | Text search, up to 20 results. |
| `memory_log` | Append a note to today's inbox; `kind=task`/`done` also updates the board. The only agent write path. |
| `memory_inbox_pending` | Daily notes, batches and proposals waiting. |
| `memory_read_batch` | Read one distillation batch. |
| `memory_propose` | Write distillation proposals; never touches canonical files. |
| `import_list` | List folders staged from another agent under `_import/`. |
| `import_read_manifest` | Read the file list of one staged import. |
| `data_list` | List CSV/JSON/JSONL datasets under `data/`. |
| `data_schema` | Columns, row count and sample rows for one dataset. |
| `data_query` | Read rows with simple AND filters (limit 200). |
| `data_propose` | Write a pending dataset change; applied only after approval. |
| `project_scan` | Register a workspace folder and build its first code map. |
| `project_info` | Project list with repository and whether the folder exists; never clones or modifies it. |
| `graph_summary` | Stored Graphify report for a project. |
| `board_add` | Add a card with an optional start date, due date, time, priority and project. |
| `board_list` | List cards, filtered by status, project or department. |
| `board_today` | Due and overdue cards plus today's routines; the dashboard Today view. |
| `board_update` | Update or complete a card by id or unique title match. |
| `routine_add` | Add a daily, weekly, monthly or one-time routine. |
| `routine_list` | List active routines. |
| `routine_update` | Update a routine's title, note, schedule or notification settings. |
| `calendar_list` | Card and routine occurrences between two dates. |
| `quick_note_add` | Capture a dated-free note, optionally with a base64 screenshot. |
| `quick_note_list` | List recent quick notes. |
| `project_relocate` | Point an existing project at a new local folder after it moved. |

Twenty-eight tools in total. Board, routine, calendar and quick-note tools edit
the working list, not canonical memory. Data and import tools stay read-only
for canonical memory: the agent proposes, you approve in the dashboard.

`project_scan` derives the slug, name, goal, stack (Node, TypeScript, PHP, Python,
Rust, Go, .NET, Java, Ruby) and file count from the folder, saves the code path in
machine config, and runs `graphify update` when Graphify is available.

### What's new in 1.1.1

- **Graphify installs with the system Python.** If the uv-managed Python is a
  Windows reparse point (os error 448), the installer now falls back to the
  user's Python instead of failing before the first code map.
- **README reaches existing memories.** `base/README.md` is copied into an
  existing memory root on startup when it is missing, not only on a full reset.
- **Code map details.** Nodes are coloured by community; the side panel shows
  the source file/line, type and clickable connections.
- **Weekly option restored.** Daily and weekly distillation sit side by side in
  Routines again; weekly stays locked until GitHub and a memory repository are
  selected.

### What's new in 1.1.0

- **Memory architecture v2.** A dedicated `personal/` layer, project facets,
  one primary `department:` plus `also:` departments, `links:` frontmatter and a
  generated `system/map.json`. A project may belong to several departments while
  its design/software facets stay inside the project.
- **Faster, safer imports.** The import runner sends compact bullet plans in
  batches of six, reuses one agent session per lane, runs two planning lanes in
  parallel, repairs malformed JSON, splits truncated groups and resumes from
  progress. CSV/JSON become datasets and images are copied to `data/assets/`.
- **Distill decisions that do not lose text.** Every change offers **Add on top**
  (default), **Replace** and **Keep current**. Missing sections are created,
  exact duplicates are skipped and stale targets no longer block a batch.
- **Background distillation.** “Distill with agent” is a real job with live
  output and a Stop button; it survives tab changes and closes batches that
  produced no proposal.
- **GitHub backup redesigned.** The token lists only private repositories; the
  local folder is always the memory vault. Selecting a repo unlocks weekly
  backup and the first backup button. The repository is verified through the
  token, so the GitHub CLI is not required for pushes.
- **Code maps.** Graphify snapshots are stored per project and shown in the Map
  tab with community colours, file/line details and clickable connections.
- **Data and assets.** Dataset chips keep their row counts, nested JSON cells
  expand cleanly, and imported images have a thumbnail viewer under
  **Data → Assets**.
- **Hardening.** Path traversal in department/project/distill routes, command
  injection in URL opening, and token exposure in the tray command line are
  fixed. `npm audit` reports zero vulnerabilities.
- **Tests and build.** 337 unit/integration tests, lint, e2e and a packaged
  Windows build pass.

Older release notes are kept below for history.

### What's new in 1.0.6

- **Self-healing Graphify.** A stale `uv` tool shim that points at a missing
  Python no longer blocks updates: the app pins Python 3.13 +
  `graphifyy==0.9.124`, reinstalls the tool once and retries automatically.
- **Project scans bootstrap code maps.** The first scan installs Graphify
  through `uv` when needed instead of silently skipping the map.
- **Pinned versions.** Python and Graphify are installed together, so the
  interpreter path stays stable.

### What's new in 1.0.5

- **Code-map repair.** The Map reads Graphify's `links` array instead of the
  old `edges` name, and keeps the 300 most connected nodes, so edges are
  visible again instead of an empty-looking graph.
- **Graphify install/repair.** Code map has a **Install / repair** action that
  runs `uv tool install --force graphifyy`; the app also finds `graphify` and
  `uv` under `~/.local/bin` when the process PATH is incomplete.
- **Complete project scan.** MCP project scans now rebuild the manifest, name
  the project index heading, fill the goal, and stamp the project file owners.
- **Generated maps stay local.** `graphify-out/` is ignored by the app repo.

### What's new in 1.0.4

- **Complete system reset.** RESET now refreshes `AGENTS.md` and `CLAUDE.md`
  too, backing up the old copies first.
- **No manual close during update.** The installer no longer shows Inno's
  close-applications page; its install step stops the service and tray with
  `RecLastMem.exe --stop`. Cancelling keeps the app running, and the dashboard
  tab can stay open.

### What's new in 1.0.3

- **Today over MCP.** The new `board_today` tool returns due and overdue cards
  plus today's routines, matching the dashboard Today panel.
- **One base standard.** The 300-line split suggestion is used everywhere; an
  older stored 200 value is migrated on startup.
- **Clearer write rules.** Working-list tools are explicitly separate from
  canonical memory; the `kind` list and calendar wording are clarified.
- **Dead config removed.** Unused routine task arrays are gone from the template
  and are cleaned from existing settings.

### What's new in 1.0.2

- **One-click updates.** Settings → Updates checks GitHub Releases, downloads
  the installer on request, verifies the SHA-256 digest GitHub publishes for
  the asset, and opens the setup wizard. The installer stops the service,
  replaces files in the current folder and restarts; nothing is downloaded or
  installed silently.
- **Permanent delete.** Cards, routines and quick notes have a confirmed
  Delete next to Save; deleting a quick note also clears its canvas images and
  links.
- **Clear reset levels.** RESET restores system files only. RESET ALL returns a
  first-install memory, keeping language, theme, API token, GitHub and local
  backups.
- **Source runs stay safe.** The one-click installer is enabled only in the
  packaged Windows build; from source the release page is used instead.

### What's new in 1.0.1

**Memory and distillation**

- **Scheduled distillation runs an agent.** The daily routine freezes the inbox,
  asks the ordered agent for proposals (three attempts, ten minutes), then
  applies only sourced appends and creates. Rewrites, conflicts and unsourced
  changes wait for approval.
- **Weekly distillation and backup.** The weekly routine settles the same way and
  then uploads the result to your private memory repository.
- **Write once.** `memory_log` and distillation skip facts that already exist;
  new details are appended to the existing section instead of opening a duplicate.
- **Working-list traces.** Cards, routines and quick notes leave a one-line trace
  in the inbox (`[board]`, `[routine]`, `[note]`); distillation skips them.
- **No hard line limit.** Canonical memory files may grow; distillation suggests
  a split around 300 lines.
- **Clean removal.** Cards, routines and quick notes can be permanently deleted
  from their editor after a confirmation. `RESET` restores system files only;
  `RESET ALL` returns a first-install memory while keeping language, theme,
  token, GitHub and local backups.

**Today, board and calendar**

- **Today panels.** Choose up to three of Kanban, Calendar and Todo; the same
  component drives Dashboard → Today and Board → Today, so they cannot drift.
- **Kanban columns.** Todo, Doing and Done with ticks, due dates and project or
  department chips.
- **Calendar month grid.** Weekly, monthly and one-time routines appear on their
  days, ranges are drawn as continuous bars, and a day opens as a popout.
- **Converting asks first.** Turning a quick note into a card or routine shows a
  confirmation dialog; save stays the primary action.

**Quick notes and canvas**

- **Tickable pages.** A quick note is a page with its own canvas; tick it when
  done and archive it when finished.
- **Canvas.** Dot grid, pan and zoom, text, images, rectangles and ellipses.
- **Containers.** Moving a container moves its children; drop an item inside or
  outside to attach or detach it; add text and images from the container itself.
- **In-place editing.** Double-click a text to edit it on the canvas.
- **Connectors.** Pick the arrow tool, click the first item — the line follows the
  pointer and snaps to the nearest edge — then click the second item. Select a
  connector and press Delete (or the toolbar button) to remove it.

**Map and projects**

- **Map.** Memory wikilinks and project Graphify snapshots in one graph with pan,
  zoom and fit; labels are clickable and dragging never selects text.
- **Project memory.** Projects remember their repository and setup requirements;
  code paths stay in machine config. `project_relocate` fixes a moved folder.

**Agents and GitHub**

- **Agent manager.** Five clients are detected, ordered and listed with their
  vendor sign-in; scheduled distillation moves to the next signed-in agent.
- **Routine locks.** Daily distillation requires a signed-in agent; weekly
  distillation and backup also require GitHub. Both are off by default, stay
  locked until the prerequisite is met, and the backend enforces the same rule.
- **GitHub.** Fine-grained token, private-only memory repository, a clone that
  never overwrites local work, and a Backups tab with local commits, patches and
  branch state.

**Interface and quality**

- **English and Turkish** for every screen; code, folders and files stay English.
- **One-click updates.** Settings → Updates checks GitHub, downloads the installer,
  verifies its SHA-256 and opens the setup wizard; the dashboard shows the same prompt
  when a newer release exists.
- **Responsive layout** down to 600 px, visible 16 px icons, explicit button
  styles and consistent empty states.
- **28 MCP tools**, 337 unit and integration tests, an end-to-end walkthrough,
  lint and a standalone Windows build.

---

## 9. 🚀 Getting started

### Requirements

| Requirement | Notes |
|-------------|-------|
| 🪟 Windows 10/11 | DPAPI, tray and packaging are Windows-specific in v1 |
| 🟢 Node.js 20.11+ | `node --version` |
| 🌿 Git | History and backup |
| 🐙 GitHub CLI | Optional; the GitHub token verifies the memory repository, so `gh` is not required for backup |
| 🐍 Python 3.11+ and `uv` | Optional; only for Graphify code maps |

### Run from source

```powershell
git clone https://github.com/RecLast/RecLastMem.git
cd RecLastMem
npm install
npm run build
.\start-reclastmem.bat
```

Dashboard: `http://127.0.0.1:47831`

### First run in five minutes

1. **Settings → Departments** — add the areas you work in.
2. **Settings → Projects** — add a project, or use **Scan an existing project** and point at a folder.
3. **Connect** — copy your client configuration and restart that client.
4. Ask the agent to `memory_log` a note, then open **Distill**, start it, review and apply.
5. Optional: upload a CSV/JSON file in **Data**; add a task or routine in **Board**; use **Calendar** for a date view.
6. Optional: capture a screenshot or idea in **Board → Quick notes** and convert it to a card or routine.
7. Optional: bring in another agent's folder from **Import**; review the staged files and paste the agent prompt.
8. Optional: add your private memory repository in **Settings → GitHub** and press **Upload to GitHub**.
9. Optional: **Settings → Backup and transfer** exports or restores the whole memory as a zip, and **Today** on the dashboard can show Kanban, Calendar or Todo panels.

---

## 10. 🪟 Background & EXE

Build a standalone Windows folder (no Node install required on the target):

```powershell
npm run build
npm run build:exe      # → release/RecLastMem
```

| File | Purpose |
|------|---------|
| `RecLastMem.exe` | Windowless launcher; starts the service and opens the dashboard |
| `RecLastMem.Service.exe` | Service with the server bundled (Node SEA); run directly for logs |
| `RecLastMem.Tray.exe` | Branded tray icon and menu |
| `base/`, `app/client/dist/` | Memory template and dashboard assets |

Double-click `RecLastMem.exe` for the normal windowless start. The tray icon shows the
service is alive; a left click opens the dashboard, the menu opens the memory folder,
turns notifications on or off, or stops the service. Routine and due-task balloons use
the RecLastMem name. The tray exits when the service stops. To stop it from a script or
an uninstaller, run `RecLastMem.exe --stop`.

```powershell
# Start with Windows (packaged app)
powershell -ExecutionPolicy Bypass -File scripts\install-autostart-exe.ps1
```

### Releases & updates

| Command | Output |
|---------|--------|
| `npm run build:release` | `release/RecLastMem-v1.1.1-win-x64.zip` + `SHA256SUMS.txt` |
| `npm run build:installer` | `release/RecLastMem-Setup-1.1.1.exe` (needs [Inno Setup 6](https://jrsoftware.org/isdl.php)) |

The dashboard checks GitHub Releases every six hours (cached) and **Settings → Updates**
has **Check now**. When a newer release exists, **Download and install** fetches the
installer from GitHub, verifies its SHA-256 digest, and opens the Inno Setup wizard. The
wizard stops the running service before replacing files and keeps the current install or
portable folder. Nothing is downloaded or installed without that click; builds are not
code-signed yet, so SmartScreen may warn.

Publishing a release:

```powershell
git tag v1.1.1
git push origin v1.1.1
```

The tag starts the `release` workflow, which builds the executable on Windows, zips it,
and attaches the zip plus checksums to the GitHub Release.

---

## 11. ⚙️ Configuration

| File | Location | Committed | Contents |
|------|----------|-----------|----------|
| `config.example.json` | repository | ✅ | Template, no secrets |
| `config.json` | `%APPDATA%\RecLastMem\` | ❌ | Port, memory path, autostart, project paths |
| `settings.example.json` | memory repo (`system/`) | ✅ | Template for memory behaviour |
| `settings.json` | memory repo (`system/`) | ✅ | Language, theme, alert style, routines, dashboard panels, limits, Git backup, notifications |
| `secrets.example.json` | repository | ✅ | Empty template |
| `secrets.json` | `%APPDATA%\RecLastMem\` | ❌ | DPAPI-encrypted secrets (API token, GitHub, LLM keys) |

Language and theme have a single source: `system/settings.json`. Daily notes and
proposals are git-ignored and never uploaded.

---

## 12. 🔐 Security

| Control | Detail |
|---------|--------|
| Network | Listens on `127.0.0.1` only |
| DNS rebinding | `Host` allowlist (`127.0.0.1:<port>`, `localhost:<port>`) → `421` |
| CSRF | `Origin` allowlist when the header is present → `403` |
| API auth | `x-reclastmem-token` on every `/api` route except `/api/health` |
| MCP auth | `Authorization: Bearer <token>` on every MCP request |
| Token storage | DPAPI-encrypted secret store; never in `config.json` or the repo |
| Token rotation | Settings → Security; old token stops working immediately |
| Secrets | Rejected on every write path (passwords, API keys, IBAN, card/ID, addresses) |
| Path safety | All paths normalised inside the memory root |
| Backup | Private-repo check, secret scan and divergence check before push; no force push |
| Updates | Installer only from the configured GitHub release, SHA-256 checked against the asset digest, launched only after confirmation; no silent replacement |
| Zip import | Manifest and SHA-256 checks, zip-slip guard, size limits, automatic pre-import backup |
| Staged imports | Copied to `_import/`, scanned for secrets, quarantined files hidden from agents; git-ignored |
| Data edits | Every write keeps the last five `.bak` copies; a locked Excel file is reported, never overwritten |

The dashboard token is injected into `index.html` as a meta tag; `/api/session` never returns it.

---

## 13. ⌨️ Commands

| Command | Purpose |
|---------|---------|
| `npm start` | Start the service |
| `npm run dev` | Start with file watching |
| `npm run build` | Build the dashboard |
| `npm run build:exe` | Build `release/RecLastMem` |
| `npm test` | Unit and integration tests (`node:test`) |
| `npm run lint` | ESLint |
| `npm run e2e` | Full walkthrough against a temp memory root |
| `npm run selftest` | Template, manifest and health check |
| `npm run bench` | 300-file scale check |
| `npm run mcp` | stdio MCP server for clients without HTTP |
| `npm run manifest` | Rebuild `manifest.json` |
| `npm run health` | Run the memory health check |

---

## 14. 🩺 Troubleshooting

| Symptom | Fix |
|---------|-----|
| `port already in use` | Change `port` in `%APPDATA%\RecLastMem\config.json`, update client URLs |
| `another instance is running` | Close it, or delete `%APPDATA%\RecLastMem\instance.lock` |
| Agent cannot connect | Service running? URL matches the port? Token copied? |
| `401` from the agent | Token rotated; copy the card again from Connect |
| Push refused: visibility | Select a private repository in Settings → GitHub; the token check replaces the GitHub CLI check |
| Push refused: diverged | Pull first; force push is intentionally disabled |
| Graphify unavailable | `uv tool install graphifyy`; the rest keeps working |
| Data file cannot be saved | Close Excel or the editor holding the file; the dashboard reports the lock |
| Reminders do not fire | Check Settings → Notifications: master switch, the 24h/12h/30m types, and the routine's own Notify switch |
| Quick-note image is rejected | Only PNG, JPEG, WEBP and GIF up to 5 MB; SVG is refused for safety |
| Automatic backup warning | Turn on a GitHub repository in Settings before enabling automatic upload |
| Update check fails | GitHub may rate-limit anonymous checks; wait a few minutes or open the release page directly |
| SmartScreen warns about the installer | Builds are not code-signed yet; verify with `SHA256SUMS.txt` or use the portable zip |
| No notifications | Check Settings → Notifications, the master switch and quiet hours; the tray menu can also turn them off |
| Imported file is missing | It may be quarantined; open Import and review the secret warning before using it |
| Obsidian button does nothing | Obsidian is not installed; Windows asks which app to use |

---

## 15. 👨‍💻 Developer & credits

<p align="center">
  <strong>👨‍💻 Developer — UmitEski Studio</strong>
</p>

<p align="center">
  <a href="https://umiteski.com.tr"><img src="https://img.shields.io/badge/Website-umiteski.com.tr-111827?style=for-the-badge&labelColor=ff5a1f&color=111827" alt="Website" /></a>
  <a href="mailto:info@umiteski.com.tr"><img src="https://img.shields.io/badge/Email-info%40umiteski.com.tr-111827?style=for-the-badge&labelColor=ff5a1f&color=111827" alt="Email" /></a>
  <a href="https://github.com/RecLast"><img src="https://img.shields.io/badge/GitHub-RecLast-111827?style=for-the-badge&labelColor=ff5a1f&color=111827&logo=github" alt="GitHub" /></a>
</p>

### 🙏 Acknowledgements

Thanks to the open-source projects this system is built on:

- ⚡ [Fastify](https://fastify.dev/)
- ⚛️ [React](https://react.dev/)
- ⚡ [Vite](https://vite.dev/)
- 🎨 [Tailwind CSS](https://tailwindcss.com/)
- 🔌 [Model Context Protocol SDK](https://modelcontextprotocol.io/)
- 🕸️ [Graphify](https://github.com/Graphify-Labs/graphify)
- 🟢 [Node.js](https://nodejs.org/)

---

## 📄 License

GNU Affero General Public License v3.0 — see [LICENSE](LICENSE).

---

<p align="center">
  📅 Last update: December 2026 &nbsp;·&nbsp; 🚀 Version: 1.1.1
</p>

<p align="center">
  🟢 Node 20+ &nbsp;·&nbsp; ⚡ Fastify 5 &nbsp;·&nbsp; ⚛️ React 19 &nbsp;·&nbsp; 🔌 MCP 28 tools
</p>

<p align="center">
  Made with ❤️ by <a href="https://umiteski.com.tr">UmitEski Studio</a>
</p>
