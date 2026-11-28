---
type: decisions
scope: project
owner: example-web-app
status: active
updated: 2026-11-28
depends_on: []
tags: [example]
---

# Decisions

## Use sessions for web auth
- Decision: server sessions for the web app.
- Reason: revocation is immediate.
- Rejected: JWT for the browser client.
- Updated: 2026-11-28

## Keep the API stateless
- Decision: JWT for public API clients.
- Reason: no shared session store.
- Updated: 2026-11-28
