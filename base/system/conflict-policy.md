---
type: protocol
scope: global
owner: system
status: active
updated: 2026-11-28
---

# Conflict Policy

## When a conflict is raised
Only when the incoming fact contradicts or replaces an existing decision.
Everything else is applied silently (new facts) or skipped (duplicates).

## Question format
Every conflict is shown as one card with exactly three options:

```
Conflict: projects/<slug>/decisions.md#auth
Current:  "JWT is used for auth."
Incoming: "Session auth was chosen."
  1. accept_new      — replace the current section
  2. keep_existing   — discard the incoming fact
  3. both            — keep both with a stated condition
```

## Option semantics
- **accept_new** — the existing section is rewritten. The old text remains in
  git history. The `updated` date changes.
- **keep_existing** — nothing is written. The incoming note is dropped, not
  stored as a "rejected" item.
- **both** — both are kept under one heading with an explicit condition, e.g.
  "Web: session. Public API: JWT." Only choose this when the condition is clear.

## Hard rules
- No option is chosen automatically, ever, regardless of `autoApply`.
- A conflict can be deferred. The batch stays open and the file is not touched.
- If two incoming entries in the same batch conflict with each other, resolve
  them in order: apply the first, re-evaluate the second against the result.
- Deleting a whole file is never a conflict resolution. It requires the reset
  flow in the dashboard.

## Reporting
The conflict card always shows the source daily note timestamp so the user can
judge context. After resolution, the summary lists which option was chosen.
