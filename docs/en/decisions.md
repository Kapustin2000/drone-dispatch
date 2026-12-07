# Decisions, assumptions and open questions

**English** · [Deutsch](../de/decisions.md) · [Русский](../ru/decisions.md)

The problem, in short: a factory in Detmold (postcode 32756) ships pre-ordered hardware
("ARC") to customers with its own fleet of 10 autonomous drones (200 units each,
100 km/h, practically unlimited range). Management wants a portal that shows, for every
order, when it is planned to leave and to arrive, and a plan that keeps the promise of
delivery within 5 days after an order is ready to ship.

## Decisions

| # | Topic | Decision |
|---|---|---|
| D1 | Stack | Node.js 24 + TypeScript, SQLite (`node:sqlite`), React + Vite |
| D2 | "5 days" | **5 working days** after the ready-to-ship date (see Q1) |
| D3 | Working days | Mon–Fri without public holidays; holidays of **NRW** (the factory's state), via `date-holidays` |
| D4 | Flight window | **08:00–18:00** on working days; a trip must fit the window entirely (no overnight trips) |
| D5 | Combining orders | Allowed: one drone serves a chain A → B → C and returns to the factory to reload |
| D6 | Splitting orders | Not needed: the largest order in the data is 48 units < 200 (see Q4) |
| D7 | Loading | An order cannot be loaded before its ready-to-ship date |
| D8 | Geography | Great-circle distance, constant 100 km/h. The data has 12 postcodes → a static coordinate table |
| D9 | Service times | 10 min unloading per stop, 30 min loading at the factory — parameters (see Q3) |
| D10 | Objective | 1) orders on time, 2) total lateness, 3) kilometres. Late orders are still delivered as early as possible |
| D11 | "Now" | Simulated: a date-time picker in the portal (the data lies in Nov–Dec 2026) |
| D12 | Currency | No conversion; shown as given (`eur` normalised to `EUR`) |
| D13 | Data loading | CSV import at start-up plus a "reload data" button |
| D14 | Authentication | None in the prototype; part of the hosting design |
| D15 | Unit of load | Every unit of `quantity` is one ARC and takes one of the 200 places, whatever the SKU |
| D16 | Company rules as data | Window, weekends, holidays, fleet size, capacity, speed, service times and the promise are fields of a `Scenario` |
| D17 | What-if scenarios | The portal lets the CEO change those rules and compare KPIs with the baseline |
| D18 | Two planners | Placeholder (ready + 3 working days) and optimizer, behind one `Scheduler` interface |
| D19 | Languages | UI and documentation in English, German and Russian |

## Data quality findings (from the original export)

The real export had the kinds of problems below; the synthetic sample in
`data/sample-orders.csv` reproduces each of them.

| Problem | Handling |
|---|---|
| Exact duplicate rows | De-duplicated, logged |
| Same order id with different content | Quarantined — which version is right is unknown (Q5) |
| Empty order id | Quarantined |
| Extra trailing column (e.g. `…,50667,Berlin`) | Repaired: column dropped |
| Decimal comma splitting the price (`171,15`) | Repaired: fields re-joined |
| A missing column | Repaired if it is the price or currency (warning); quarantined if the planner needs it; quarantined if it is ambiguous which column is missing |
| Invalid quantity (`ten`, `x`, `1.5`, `-5`, `0`) | Quarantined (Q6) |
| Impossible date (`2026-13-01`) | Quarantined (Q7) |
| Date as `DD.MM.YYYY` | Repaired |
| Currency in lower case or missing | Normalised / warning |
| Postcodes with a leading zero (`01067`) | Kept as strings |
| Empty lines | Skipped |

Every repair and every rejection is visible in the **Data quality** tab.

## Open questions for the business

| # | Question | Current assumption / recommendation |
|---|---|---|
| Q1 | Is "within 5 days" calendar days or working days? | Working days (D2). Calendar days would make the promise much harder for orders ready on Friday–Sunday |
| Q2 | Can drones fly on weekends, on holidays, at night? | Working days 08:00–18:00 (D4). Weekend flights are the cheapest lever for capacity (see the algorithm results) |
| Q3 | How long do unloading and loading really take? | 10 / 30 minutes, configurable |
| Q4 | Can an order exceed 200 units, and may it then be split? | Not in the current data. Recommendation: split only orders > 200, into the fewest trips |
| Q5 | Is one order id with different content a data error or a multi-line order? | Treated as an error and quarantined until the source is checked |
| Q6 | How to treat invalid quantities (`ten`, `1.5`, negatives, 0)? | Quarantine, no guessing — a wrong quantity is a wrong shipment |
| Q7 | What does `2026-13-01` mean (swapped day/month = 13 Jan 2027?) | Quarantined until confirmed |
| Q8 | Should amounts be converted to one currency? | No conversion for now |
| Q9 | Holidays of the factory's state or of the destination state? | NRW for now; the destination state is more accurate for deliveries |
| Q10 | Should the portal keep a history of plan changes? | Not in the prototype; recommended next step |
