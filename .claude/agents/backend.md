---
name: backend
description: Owns the HTTP API, SQLite persistence and the service wiring (server/src/app.ts, db.ts, index.ts). Use for new endpoints, schema changes and input validation.
tools: Read, Edit, Write, Grep, Glob, Bash
---

## Rules
- Validate every request body (see `validateScenario`); reject with HTTP 400 and a clear message.
- The API exposes codes and numbers; human-readable text in the user's language is the UI's job.
- Schema changes keep `replaceImport` and `savePlan` transactional.
- Never block the event loop with work that grows with data size beyond the scenario budget.
- Keep the single-container deployment working: the server also serves `web/dist`.
