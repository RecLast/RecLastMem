---
type: rules
scope: department
owner: design
status: active
updated: 2026-11-28
depends_on: []
tags: [design]
---

# Design — Working Rules

## Principles
- Consistency beats novelty. Reuse existing patterns before inventing one.
- Every screen has one primary action.
- Spacing, type scale and color come from a defined system, not from guesses.
- Accessibility is a requirement, not a polish step: contrast, focus states,
  keyboard use, readable text sizes.

## Workflow
1. Confirm the goal and the audience in one sentence.
2. Check existing components and tokens before creating new ones.
3. Deliver states, not just the happy path: empty, loading, error, success.
4. Record design decisions that future screens must follow.

## Review checklist
- [ ] Contrast meets WCAG AA
- [ ] Focus is visible and logical
- [ ] Empty and error states exist
- [ ] Text does not depend on color alone
- [ ] Layout holds at narrow and wide widths
