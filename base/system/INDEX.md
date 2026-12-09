---
type: index
scope: global
owner: system
status: active
updated: 2026-11-28
---

# Memory Map

Start here. Keep this file short (under 500 tokens).

## Read protocol
1. `system/rules.md` — global rules, once per session.
2. Pick ONE department (how we work) and ONE project (what we are doing).
3. Do not read `inbox/` or `proposals/` unless distilling.

## Departments — "how we work"
| Area | File |
|------|------|
| Software | `departments/software/_base.md` |
| Design | `departments/design/_base.md` |
| Research | `departments/research/_base.md` |
| Content & Social | `departments/content-social/_base.md` |
| Admin & Management | `departments/admin-management/_base.md` |

## Projects — "what we are doing"
Every project lives in `projects/<slug>/`:
- `index.md` — goal, status, linked departments
- `decisions.md` — current decisions
- `bugs.md` — solved problems and their cause
- `tasks.md` — open work

Current project list: `manifest.json`, or call `memory_list`.

## Personal — "who the user is"
- `personal/profile.md` — short identity and background
- `personal/preferences.md` — working style and preferences
- Personal facts never live under `projects/` or `departments/`. Keep both files
  short and free of exact birth dates, addresses, account numbers and IDs.

## Maintenance
- Daily notes: `inbox/YYYY-MM-DD.md` (temporary, not committed)
- Distillation: `system/distill-protocol.md`
- Conflicts: `system/conflict-policy.md`
- Schema: `system/schema.md`
- Link map: `system/map.json` (generated after each apply; do not edit by hand)
