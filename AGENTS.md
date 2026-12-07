# AGENTS.md — how work is done in drone-dispatch

This repository is built and maintained by a small team of AI agents with one
human owner. The rules below apply to every agent and every runtime (Claude
Code, Codex, …). Role definitions live in [`.claude/agents/`](.claude/agents).

## Team

```mermaid
flowchart TD
  H[Human owner] --> O[orchestrator]
  O --> DQ[data-quality]
  O --> PL[planner]
  O --> BE[backend]
  O --> FE[frontend]
  O --> RV[reviewer]
  O --> AA[adversarial-auditor]
  RV -. reviews .-> DQ & PL & BE & FE
  AA -. tries to break .-> PL & DQ
```

| Agent | Owns | Never touches |
|---|---|---|
| `orchestrator` | task split, `docs/*/decisions.md`, final integration | — |
| `data-quality` | `server/src/ingest/`, `server/scripts/generate-sample-orders.ts` | planner internals |
| `planner` | `server/src/scheduling/`, `server/src/domain/calendar.ts` | HTTP layer, UI |
| `backend` | `server/src/app.ts`, `server/src/db.ts`, API contracts | planning logic |
| `frontend` | `web/` | server code |
| `reviewer` | review notes only | production code (proposes, does not edit) |
| `adversarial-auditor` | tests that break things, audit notes | production code |

## Gate for every significant change

**BUILD → VERIFY → ADVERSARIAL REVIEW → FIX → RE-VERIFY.**

1. **Build** — the owning agent makes the change in its own area.
2. **Verify** — `npm test` and `npm run typecheck` in `server/`, `npm run build` in `web/`.
3. **Adversarial review** — `adversarial-auditor` assumes the change is wrong and looks for
   inputs that break it; `reviewer` checks it against the rules below.
4. **Fix** — the owner fixes what was found, with a test that would have caught it.
5. **Re-verify** — the full suite again. Only then is the change done.

## Rules

1. **Never drop data silently.** Every rejected or modified CSV row produces a `DataIssue`
   with a machine-readable `code` and `params`. Ambiguous rows are quarantined, not guessed.
2. **Physical constraints are tests, not comments.** Capacity, flight window, flight days,
   ready dates and "one trip per drone at a time" are asserted on generated plans.
3. **The planner is swappable.** Everything outside `scheduling/` depends only on the
   `Scheduler` interface and the `Plan` type.
4. **Company rules are data.** Anything a manager may want to change is a `Scenario` field,
   not a constant.
5. **Three languages.** Every user-facing string exists in English, German and Russian
   (`web/src/i18n.tsx`; docs in `docs/en|de|ru`). No hard-coded UI text.
6. **Charts follow the house rules:** one axis, colour by role, legend + table view, no colour-only meaning.
7. **No real customer data in the repo.** Use `data/sample-orders.csv` (synthetic, generated).
8. **Say what was not verified.** A summary lists skipped checks explicitly.

## Commands

```bash
npm run setup        # install server + web
npm run dev          # API on :3001, UI on :5173
npm test             # server tests (node:test)
npm run build        # production build of the UI
npm run sample       # regenerate data/sample-orders.csv
npm run video        # render the presentation film (Blender + ffmpeg)
```
