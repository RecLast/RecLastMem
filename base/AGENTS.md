# RecLastMem — Agent Guide

This folder is the user's persistent memory. Markdown only. No database.

## Session start
1. Read `system/INDEX.md` (short map).
2. Read `system/rules.md` once per session.
3. Open only the department and project files relevant to the current task.

## Priority
Project rule > department rule > global rule.

## Writing rules
- You may ONLY append to today's inbox: `inbox/YYYY-MM-DD.md` through `memory_log`.
- Never edit `system/`, `departments/` or `projects/` directly.
- If the user says "make it permanent", log the note tagged `permanent-candidate`. Do not write to canonical files.
- Persistent writes happen only during distillation.

## Log entry format
```
### HH:MM | agent | project-slug
- One short bullet per fact.
```

## Never store
Passwords, API keys, tokens, IBAN, card or ID numbers, home addresses.

## Citing
When you rely on a stored decision, cite it:
`[Source: projects/<slug>/decisions.md#anchor]`.
