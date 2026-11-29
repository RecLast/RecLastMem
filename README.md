# 🧠 RecLastMem

> **Local-first memory for AI coding agents.**  
> Notes go to a daily inbox, distillation turns them into permanent markdown memory, and a private Git repository keeps a backup.

[![License](https://img.shields.io/badge/license-AGPL--3.0-3b82f6?style=flat-square)](LICENSE)
[![Node](https://img.shields.io/badge/Node-20%2B-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-10%20tools-6b7280?style=flat-square)](https://modelcontextprotocol.io/)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D4?style=flat-square&logo=windows&logoColor=white)](#requirements)
[![Version](https://img.shields.io/badge/version-1.0-111827?style=flat-square)](#)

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
| ⚖️ **Conflict review** | Contradictions become a three-option card: accept new, keep existing, keep both |
| 🗂️ **Departments & projects** | "How we work" vs "what we are building"; archive instead of delete |
| 🔎 **Small context** | `memory_index` + `manifest.json` instead of reading the whole vault |
| 🖥️ **Dashboard** | Tree, preview-first editor, distillation queue, settings, health, code maps |
| 🔌 **MCP everywhere** | OpenCode, Cursor, Antigravity, Codex, Claude Code; HTTP or stdio |
| 🔐 **Local only** | Listens on `127.0.0.1`, Host/Origin guard, per-machine API token |
| 🧾 **Private backup** | Commit and push distilled memory only; private-repo check before push |
| 🪟 **Desktop behaviour** | Windowless background start, tray icon, autostart, single-file EXE |
| ⬆️ **Update check** | Dashboard notices a newer GitHub Release and links to it; no silent replacement |
| 🌍 **EN / TR** | English default, Turkish available; rules stay in English for token efficiency |
| 🕸️ **Optional code maps** | Graphify snapshots per project, restored when a project moves |

---

## 3. 🔄 How it works

```
Agent (OpenCode / Cursor / Antigravity / Codex / Claude Code)
   │  MCP tools: memory_log, memory_propose, memory_index …
   ▼
RecLastMem service  ── dashboard ── scheduler ── git backup
   │
   ▼
~/.reclastmem  (private, local)
   ├─ inbox/      today's notes        → deleted after distillation
   ├─ proposals/  distilled changes    → applied or rejected
   ├─ system/     rules, schema, index
   ├─ departments software, design, …  ("how we work")
   └─ projects/   decisions, bugs, tasks, code map ("what we build")
```

1. **Log** — an agent appends a note to `inbox/YYYY-MM-DD.md`.
2. **Freeze** — distillation moves the day into a batch.
3. **Propose** — an agent reads the batch and writes proposals; canonical files are untouched.
4. **Review** — you approve changes; conflicts are explicit questions.
5. **Apply** — accepted changes are written, the manifest is rebuilt, the batch is deleted.
6. **Back up** — distilled memory is committed and pushed to your private repository.

---

## 4. 🧰 Tech stack

| Layer | Technology |
|-------|------------|
| Runtime | 🟢 **Node.js 20+** on Windows 10/11 |
| Server | ⚡ **Fastify 5** + Node built-ins |
| MCP | 🔌 `@modelcontextprotocol/sdk` — Streamable HTTP, stateless |
| Dashboard | ⚛️ **React 19**, 🛠️ **Vite 8**, 🎨 **Tailwind CSS 4** |
| Storage | 📄 **Markdown + Git** — no database |
| Secrets | 🔐 **Windows DPAPI** (`%APPDATA%\RecLastMem\secrets.json`) |
| Code maps | 🕸️ **Graphify** (optional, Python + uv) |
| Packaging | 📦 **Node SEA** single executable + PowerShell tray |

---

## 5. 🗂️ Memory model

```
~/.reclastmem/
├─ AGENTS.md  CLAUDE.md  manifest.json
├─ system/        settings.json, INDEX.md, rules.md, schema.md,
│                 distill-protocol.md, conflict-policy.md
├─ departments/   <id>/_base.md
├─ projects/      <slug>/index.md, decisions.md, bugs.md, tasks.md, graphify/
├─ inbox/         YYYY-MM-DD.md  (git-ignored, deleted after distillation)
├─ proposals/     <batch>.json   (git-ignored)
└─ _archived/     archived departments and projects
```

| Rule | Behaviour |
|------|-----------|
| Single owner | A fact lives in exactly one file; others link to it |
| Priority | Project rule > department rule > global rule |
| Identity | No IDs: file path + heading anchor, plus an `updated` date |
| Size | 200-line soft limit per canonical file |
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
| `memory_log` | Append a note to today's inbox. The only agent write path. |
| `memory_inbox_pending` | Daily notes, batches and proposals waiting. |
| `memory_read_batch` | Read one distillation batch. |
| `memory_propose` | Write distillation proposals; never touches canonical files. |
| `project_scan` | Register a workspace folder and build its first code map. |
| `graph_summary` | Stored Graphify report for a project. |

`project_scan` derives the slug, name, goal, stack (Node, TypeScript, PHP, Python,
Rust, Go, .NET, Java, Ruby) and file count from the folder, saves the code path in
machine config, and runs `graphify update` when Graphify is available.

---

## 9. 🚀 Getting started

### Requirements

| Requirement | Notes |
|-------------|-------|
| 🪟 Windows 10/11 | DPAPI, tray and packaging are Windows-specific in v1 |
| 🟢 Node.js 20.11+ | `node --version` |
| 🌿 Git | History and backup |
| 🐙 GitHub CLI | Optional; needed for the private-repo check before push |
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
5. Optional: add your private memory repository in **Settings → GitHub** and press **Upload to GitHub**.

---

## 10. 🪟 Background & EXE

Build a standalone Windows folder (no Node install required on the target):

```powershell
npm run build
npm run build:exe      # → release/RecLastMem
```

| File | Purpose |
|------|---------|
| `RecLastMem.exe` | Service with the server bundled (Node SEA) |
| `Start-RecLastMem.vbs` | Windowless start (recommended) |
| `Stop-RecLastMem.bat` | Stops the service and clears the lock |
| `base/`, `app/client/dist/` | Memory template and dashboard assets |

The tray icon shows the service is alive. Double-click opens the dashboard; the menu
opens the memory folder or stops the service. The tray exits when the service stops.

```powershell
# Start with Windows (packaged app)
powershell -ExecutionPolicy Bypass -File scripts\install-autostart-exe.ps1
```

### Releases & updates

| Command | Output |
|---------|--------|
| `npm run build:release` | `release/RecLastMem-v1.0.0-win-x64.zip` + `SHA256SUMS.txt` |
| `npm run build:installer` | `release/RecLastMem-Setup-1.0.0.exe` (needs [Inno Setup 6](https://jrsoftware.org/isdl.php)) |

The dashboard checks GitHub Releases every six hours and shows an **Update available**
card with a link to the release page. It never replaces files silently: downloading and
installing stays a user action (no code signing yet).

Publishing a release:

```powershell
git tag v1.0.0
git push origin v1.0.0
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
| `settings.json` | memory repo (`system/`) | ✅ | Language, theme, routines, limits, Git backup |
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
| Push refused: visibility | Memory repo is not private, or `gh auth login` is missing |
| Push refused: diverged | Pull first; force push is intentionally disabled |
| Graphify unavailable | `uv tool install graphifyy`; the rest keeps working |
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
  📅 Last update: November 2026 &nbsp;·&nbsp; 🚀 Version: 1.0.0
</p>

<p align="center">
  🟢 Node 20+ &nbsp;·&nbsp; ⚡ Fastify 5 &nbsp;·&nbsp; ⚛️ React 19 &nbsp;·&nbsp; 🔌 MCP 10 tools
</p>

<p align="center">
  Made with ❤️ by <a href="https://umiteski.com.tr">UmitEski Studio</a>
</p>
