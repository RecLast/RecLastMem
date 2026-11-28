---
type: rules
scope: department
owner: software
status: active
updated: 2026-11-28
depends_on: []
tags: [software]
---

# Software — Working Rules

Applies to all coding work unless a project file overrides it.

## Principles
- Smallest solution that solves the stated problem.
- No new dependency without a written reason.
- Split files and functions before they become hard to review (soft limit: 200 lines).
- Handle errors explicitly. No silent fallbacks that hide failure.
- Every change needs a way to verify it. State how it was verified.

## Workflow
1. Read the project `index.md` and `decisions.md` before changing code.
2. Check `bugs.md` before debugging a familiar symptom.
3. Record a decision only when it changes future work.
4. Keep commit messages factual: what changed and why.

## Review checklist
- [ ] No secrets in code, config or logs
- [ ] Input validated at the boundary
- [ ] Failure path returns a clear message
- [ ] No dead code left behind
- [ ] Change is covered by a test or a manual verification note
