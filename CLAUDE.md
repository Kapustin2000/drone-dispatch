# CLAUDE.md

Thin bootstrap for Claude Code. The rules are runtime-neutral and live once, in
[`AGENTS.md`](AGENTS.md) — read it first and do not duplicate its rules here.

- Agent roles: [`.claude/agents/`](.claude/agents) — delegate to the owning agent
  for its area; the `orchestrator` splits multi-area work.
- Decisions and open questions: [`docs/en/decisions.md`](docs/en/decisions.md).
- Before saying "done": run the gate in `AGENTS.md` (tests, typecheck, UI build).
