---
type: bugs
scope: project
owner: project-slug
status: active
updated: 2026-11-28
depends_on: []
tags: []
---

# Solved Bugs

One `##` heading per bug. Record the cause, not only the symptom.
Keep the entry short; if the fix was large, the decision belongs in
`decisions.md`.

## Example: request fails after idle time
- Symptom: first request after 10 minutes returns 500.
- Cause: connection pool drops idle connections; client did not retry.
- Fix: retry once on connection reset.
- Verified: reproduced, then confirmed fixed on the same path.
- Updated: 2026-11-28
