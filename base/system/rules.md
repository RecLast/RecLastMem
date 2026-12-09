---
type: rules
scope: global
owner: system
status: active
updated: 2026-11-28
tags: [rules]
---

# Global Rules

## 1. Priority
`Project rule > Department rule > Global rule`.

When two rules conflict, do not silently choose. Report the conflict with both
sources and let the user decide. Record the outcome in the project file.

## 2. Single owner
Every fact lives in exactly one file. Other files link to it, never copy it.
If a fact appears twice, keep the more specific copy and remove the duplicate
during distillation.

## 3. Write permissions
- Agents write only to `inbox/` (daily notes) and `proposals/` (distill output).
  Working-list tools (`board_*`, `routine_*`, `quick_note_*`) are a separate
  surface; they never touch canonical files.
- Canonical files (`system/`, `departments/`, `projects/`) change only through
  distillation, and never lose existing content without an explicit decision.
- This rule is fixed. It is not configurable.

## 4. Citation
When a decision or rule is used in an answer, name the source file and heading:
`[Source: projects/<slug>/decisions.md#anchor]`.

## 5. Privacy
Never store: passwords, API keys, tokens, connection strings with credentials,
IBAN or account numbers, card numbers, national ID numbers, home addresses,
or private personal data about third parties.

## 6. Scope promotion
A project rule becomes a department rule only when:
- it has proven valid in at least two projects, or
- the user asks for it.

Promotion is a distillation decision, not an automatic one.

## 7. Size limits
- Canonical files must stay at or below 4000 lines.
- If a file would grow beyond 4000 lines, split it into linked part files
  (`name-part2.md`, `name-part3.md`, ...) and keep every part under the limit.
- Daily notes are temporary and are removed after distillation, but they also
  stay at or below 4000 lines.

## 7b. Write while working
Write each lasting fact as soon as it is known. Do not wait for the end of the
session. Before the client compacts or summarizes the conversation, write any
pending decision; a summary can lose detail.

## 8. Language
- Default memory language is English, including canonical content, daily notes,
  routine titles and notes. Do not translate existing content unless asked.
- If the user explicitly asks for memory in another language, use that language
  for new memory content while keeping the conversation in the user's language.

## 9. Imported memory
- A staged import is processed in line-budgeted batches. Each file becomes a
  proposal; nothing is written to canonical files without user approval.
- Imported content, routine text and notes are written in English.
- Equivalent routines from different bots are merged into one global routine,
  with short source names in the note.
- If a target would exceed 4000 lines, split it into linked part files
  (`name-part2.md`, ...). Imported data (CSV, JSON, JSONL) stays under `data/`
  and is changed only through the data approval flow.

## 10. Working list
Board cards, routines and quick notes are not canonical memory. Agents may
create, update and complete them during a conversation when the user asks.
Missing date, repetition or project is clarified with one short question.
Routines are global, never one routine per bot. The calendar shows only dated
board cards, plus routines due today; it does not project routines onto future
days. Facts worth keeping are still written to the daily inbox and become
permanent only through distillation.

## 11. Agents, departments and projects
- CEO, GünlükBot, MailBot, İçerikBot, VideoBot and similar bots are not memory
  owners and are not projects. Do not create agent files or bot-named targets.
  Keep only the lasting knowledge, in the department topic it belongs to.
- Departments describe how a domain works. Projects describe one actual product
  or codebase. Personal facts belong in `personal/profile.md` only.
- Do not create a project or a file for every bot or assistant.
