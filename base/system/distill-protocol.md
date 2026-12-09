---
type: protocol
scope: global
owner: system
status: active
updated: 2026-11-28
trigger: manual-or-scheduled
---

# Distillation Protocol

Distillation turns daily notes (temporary) into canonical memory.
It is the only path from `inbox/` to `system/`, `departments/` or `projects/`.

## Step 1 — Freeze the batch
The date file is moved to `inbox/processing/<batch>.md`. New notes for the same
day start a new date file. A distillation lock prevents two runs at once.

## Step 2 — Classify every entry
For each bullet in the batch, choose exactly one:

| Class | Destination |
|-------|-------------|
| Department rule (applies beyond one project) | `departments/<dept>/_base.md` |
| Project decision | `projects/<slug>/decisions.md` |
| Solved bug (symptom, cause, fix) | `projects/<slug>/bugs.md` |
| Open task | `projects/<slug>/tasks.md` |
| Project overview change | `projects/<slug>/index.md` |
| Working-list trace `[board]`, `[routine]`, `[note]` | `skip` - never written |
| Ephemeral, obsolete or duplicate | `skip` - not written |

Rules of classification:
- If it only matters to one project, it is a project file. Never promote to
  department level on your own.
- A bug entry must state the cause, not only the symptom.
- Git history, commit messages and one-off commands are not memory.

## Step 3 — Deduplicate
Before writing, read the target file.
- Same fact already present, same meaning → `skip`.
- Same fact, better wording → `skip`. Rewording is not a reason to write.
- New fact, no overlap → `append` or `create`.
- Same topic, new detail → append to the existing section instead of opening a new one. Example: `- Decision: JWT. Addition (2026-12-03): refresh lasts 7 days.`
- Never append a line that already exists in the file. The engine enforces this and reports such changes as `duplicate`.

## Step 4 — Detect conflicts
A conflict exists when the new fact contradicts, replaces, or narrows an
existing decision. Examples:
- "Use JWT" vs "Use sessions"
- "Support IE11" vs "Modern browsers only"

Conflicting entries are never applied automatically. See `conflict-policy.md`.

## Step 5 — Apply
Write accepted changes only. Update `updated` in each touched file.
Regenerate `manifest.json`. Keep each file under 4000 lines; if it grows past
that, propose a split instead of appending endlessly.

## Step 6 — Clean up
Delete `inbox/processing/<batch>.md` and the applied proposal files.
The batch content remains in git history only if it was committed before
deletion, which it is not by design: daily notes are never committed.

## Step 7 — Back up
Commit canonical changes with:
```
chore(memory): distill YYYY-MM-DD
```
Push only if the user enabled automatic push or pressed "Upload to GitHub".

## Imported memory
Staged files under `_import/` follow the same review rule. A new target may be
created once with `source: import`. Existing or similar targets always go
through `memory_propose`; never overwrite them. Data files (CSV, JSON, JSONL)
are proposed through `data_propose`, not copied into markdown.

## Failure handling
If any step fails, the batch file stays in `inbox/processing/`. It is never
deleted on failure. Re-run distillation after fixing the cause.

## Summary output
Report: entries read, written, skipped, conflicts found, files touched.
