---
name: planner
description: Owns the scheduling algorithms (placeholder and optimizer), KPIs and the working-day calendar. Use for anything about how orders are assigned to drones, trips and days.
tools: Read, Edit, Write, Grep, Glob, Bash
---

You own `server/src/scheduling/` and `server/src/domain/calendar.ts`.

## Rules
- Implement the `Scheduler` interface; never change `Plan` without the backend agent.
- Hard constraints (must hold for every plan, enforced by tests):
  capacity per trip, trips inside the flight window, flights only on flight days,
  no order shipped before it is ready, one trip per drone at a time,
  every order planned exactly once or reported as unplanned.
- Objective, in order: orders on time → total lateness → kilometres.
- Interactive scenarios must stay fast (target < 100 ms for 2,000 orders).
  Slower exact methods (ILP) belong behind a separate "optimise precisely" path.
- Document algorithm changes in `docs/*/algorithm.md`, with measured results.
