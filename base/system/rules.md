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
Any canonical file above 200 lines triggers a split suggestion.
Daily notes are temporary and may grow; they are removed after distillation.

## 8. Language
Rules and structure are written in English. Content may be written in the
user's language. Do not translate existing content unless asked.
