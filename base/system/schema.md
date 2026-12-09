---
type: schema
scope: global
owner: system
status: active
updated: 2026-11-28
---

# Memory Schema

## Frontmatter (required on every canonical file)

```yaml
---
type: index | rules | decisions | bugs | tasks | schema | protocol | summary
scope: global | department | project | personal
owner: <department or project slug>
status: active | draft | archived
updated: YYYY-MM-DD
depends_on: []
tags: []
---
```

- `updated` changes whenever the file content changes.
- `depends_on` holds relative paths, quoted: `"[[departments/research/_base]]"`.
- `status: archived` means "kept for reference, do not use for new work".
- `department` is the primary department slug for a project (for example `software`).
- `also` lists additional department slugs that relate to a project (`[design]`).
- `facet` names the topic inside a project (`index`, `software`, `design`, `decisions`).
- `links` lists related canonical paths (`"[[projects/foo/index]]"`). Link, never copy.

## Identity

No IDs. A fact is identified by its file path plus its heading anchor:

```
[Source: projects/<slug>/decisions.md#jwt-auth]
```

Heading anchors are the lowercased, hyphenated heading text. Keep headings
stable; renaming a heading breaks references.

## Sections

One decision per `##` heading. Under a heading, use short bullets (max 3 lines
each). Do not nest deeply.

```md
## Use JWT for API auth
- Reason: stateless clients.
- Rejected: server sessions (no shared store).
- Updated: 2026-11-28
```

## Daily notes (`inbox/YYYY-MM-DD.md`)

```md
### 14:32 | cursor | example-web-app
- Fact, one per bullet.
- permanent-candidate: auth decision.
```

`agent` is one of: `opencode`, `cursor`, `antigravity`, `codex`, `claude`, `other`.
`project-slug` is a folder name under `projects/`, or `none`.

## Distill proposal (`proposals/<batch>.json`)

```json
{
  "batch": "YYYY-MM-DD-NNN",
  "changes": [
    {
      "action": "append | replace_section | create | skip",
      "target": "projects/<slug>/decisions.md",
      "anchor": "## Heading",
      "content": "markdown to write",
      "reason": "why",
      "sources": ["inbox/2026-11-28.md#14:32"],
      "conflict": null
    }
  ]
}
```

`conflict` shape when present:

```json
{
  "existing": "current text",
  "incoming": "new text",
  "options": ["accept_new", "keep_existing", "both"]
}
```

## Limits

- Canonical file: 4000 lines maximum. Split longer content into linked part files.

## Memory levels

- `system/` — global rules, schema and agent guides.
- `departments/<slug>/` — shared how-we-work memory for a domain. Agents and bots
  are not memory owners; keep only the knowledge they reveal, in a department
  topic file (for example `departments/admin-management/backups.md`), never in
  bot-named files.
- `projects/<slug>/` — one actual product or code project.
- `personal/` — one short, approved personal profile (`personal/profile.md`).
  Never store an exact birth date, full address, account number, token or ID.
- Graphify snapshot: 50 MB soft limit (configurable).
- Manifest is generated; never edit it by hand.
