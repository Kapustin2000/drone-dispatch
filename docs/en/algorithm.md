# Planning algorithm

**English** · [Deutsch](../de/algorithm.md) · [Русский](../ru/algorithm.md)

Goal: **maximise the number of orders delivered within 5 working days after they are
ready to ship**, using 10 drones (200 units each, 100 km/h) that start and end every
trip at the factory in Detmold.

## 1. Model

| Element | Model |
|---|---|
| Order | quantity, ready date, destination (12 German cities in the data) |
| Deadline | ready date + 5 working days (weekends and NRW public holidays excluded) |
| Drone | capacity 200 units, speed 100 km/h, straight-line (great-circle) flight |
| Trip | factory → one or more cities → factory, inside one flight window |
| Flight window | 08:00–18:00 on working days (a scenario parameter) |
| Service times | 30 min loading at the factory, 10 min unloading per stop |
| Objective | 1) orders on time, 2) total lateness, 3) kilometres |

Hard constraints: trip load ≤ capacity; trip fits the window; flights only on flight days;
no order ships before it is ready; a drone flies one trip at a time; every order is
planned exactly once or reported as *unplanned* (e.g. a city whose round trip never fits
the window). All of them are asserted by tests on every generated plan.

## 2. What is implemented (`server/src/scheduling/optimizer.ts`)

A **greedy, urgency-first constructive heuristic**, day by day:

1. **Priority.** Sort open orders by deadline, then ready date (earliest-deadline-first).
2. **For each flight day**, the pool is every open order that is ready by that day.
3. **Pick a drone** — the one that becomes free first.
4. **Seed a trip** with the most urgent order whose single-stop round trip still fits the
   remaining window of that drone.
5. **Fill** the trip with more orders for the same city (by priority) up to 200 units.
6. **Grow a chain A → B → C.** While capacity is left and the trip has < 4 stops, insert
   the city with the best score `(units + 2·urgent units) / extra minutes`, where
   *urgent* means due within one working day and *extra minutes* is the added round-trip
   time. A city is only inserted if the whole trip still fits the window.
7. **Stop order** inside a trip is optimal: all permutations of ≤ 4 stops are evaluated
   (≤ 24) and the shortest is kept (cached per set of cities).
8. The drone returns, reloads and repeats until nothing fits the window; then the next day.

Why greedy is reasonable here: drone time is perishable — an idle drone today cannot be
used tomorrow — so shipping a ready order as early as possible never hurts the objective;
the only real decision each day is *which* orders get the scarce drone-hours, and
earliest-deadline-first is the classic answer for that. With 12 destinations the chain
evaluation is tiny, so a scenario with ~2,000 orders is planned in **~30–40 ms**, which
makes the interactive what-if panel possible.

**Complexity:** O(D · T · P) for D flight days, T trips per day and P orders in the pool,
plus a constant factor for ≤ 24 permutations per chain candidate.

## 3. Results on the synthetic data set (1,970 valid orders)

| Scenario | On time | Late | Unplanned | Avg. lead time (wd) | p95 (wd) | Fleet utilisation |
|---|---|---|---|---|---|---|
| Placeholder (+3 working days) | 100% | 0 | 0 | 3.00 | 3 | — |
| **Optimizer, baseline** (10 drones, 08–18) | **100%** | 0 | 0 | **0.39** | 1 | 66% |
| Fly until 22:00 | 100% | 0 | 0 | 0.33 | 1 | 49% |
| + weekends | 100% | 0 | 0 | 0.00 | 0 | 59% |
| 6 drones | 100% | 0 | 0 | 1.07 | 2 | 80% |
| 5 drones | 98.7% | 26 | 0 | 2.31 | 5 | 82% |
| **4 drones** | **51.5%** | 956 | 0 | 5.43 | 11 | 82% |
| 4 drones + until 22:00 | 100% | 0 | 0 | 1.33 | 3 | 83% |
| 4 drones + weekends | 100% | 0 | 0 | 1.43 | 4 | 84% |
| Window 10:00–16:00 | 59.8% | 0 | 791 | 0.34 | 1 | 46% |

*wd = working days. Reproduce with the What-if tab or `node video/export-scene.ts`.*

Reading: the baseline fleet keeps the promise for every order with a large margin; the
bottleneck appears below 6 drones. A longer flight window or weekend flights buy back
the same capacity as extra drones. A 10:00–16:00 window makes Munich and Dresden
physically unreachable (their round trip is longer than 6 hours).

## 4. Limitations (known, deliberate for the prototype)

- **Greedy, no look-ahead.** It does not deliberately hold an order back to combine it
  with tomorrow's orders, and it does not move an early, non-urgent order out of a trip
  to make room for a later urgent one. With the current data this costs nothing (100%
  on time); under tight capacity (4–5 drones) a better plan likely exists.
- **No local search yet.** Trips are not improved after construction.
- **Straight-line flight**, constant speed, no weather, no battery or no-fly zones.
- **Orders are not split** across trips (all orders in the data fit one drone).

## 5. Next steps

1. **Local search** on the constructed plan (minutes per run are fine for the official
   plan): move / swap orders between trips, relocate a city between chains, 2-opt is
   already covered by the exact stop ordering. Objective: late orders, then lateness, then km.
2. **Exact model (ILP)** for the official plan, solved with HiGHS (WASM, runs in Node):
   pre-generate all feasible chains (subsets of ≤ 4 cities that fit the window — a few
   hundred), variables *x[o, r, d]* (order o on route r on day d) and *y[r, d]* (number of
   trips of route r on day d), constraints on capacity per trip, drone-hours per day and
   one assignment per order; lexicographic objective. The greedy plan is the warm start.
   The interactive what-if panel keeps the fast greedy planner.
3. **Rolling horizon.** Re-plan when new orders arrive or a trip is delayed; trips that
   have already departed are frozen.
4. **Real-world inputs:** a postcode geocoder instead of the static city table,
   holidays of the destination state, weather and battery constraints.
