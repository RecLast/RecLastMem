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
There is no hard line limit for memory files. Any canonical file above 300 lines
triggers a split suggestion; the user decides whether to split.
Daily notes are temporary and may grow; they are removed after distillation.

## 8. Language
Rules and structure are written in English. Content may be written in the
user's language. Do not translate existing content unless asked.

## 9. Imported memory
A folder staged under `_import/` may be written once to a target that does not
exist yet, with `source: import` and `importedAt` in its frontmatter. If the
target exists, or the content looks similar to an existing file, the change is
a proposal and waits for user approval. Imported data (CSV, JSON, JSONL) stays
under `data/` and is changed only through the data approval flow.

## 10. Working list
Board cards and routines (their dates also appear in the calendar) and quick
notes are not canonical memory. Agents may create, update and complete them
during a conversation when the user asks. Missing date, repetition or project
is clarified with one short question. Facts worth keeping are still written to
the daily inbox and become permanent only through distillation.
