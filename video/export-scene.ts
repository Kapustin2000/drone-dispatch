/**
 * Exports everything the video needs from the real planner into video/scene.json,
 * so the film always shows what the code actually computes.
 *
 *   node video/export-scene.ts [orders.csv]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { allDestinations, FACTORY } from '../server/src/domain/geo.ts';
import { BASELINE_SCENARIO, type Scenario } from '../server/src/domain/types.ts';
import { parseOrders } from '../server/src/ingest/parseOrders.ts';
import { computeKpis } from '../server/src/scheduling/kpis.ts';
import { optimizingScheduler } from '../server/src/scheduling/optimizer.ts';

const root = resolve(import.meta.dirname, '..');
const csv = resolve(process.argv[2] ?? resolve(root, 'data/sample-orders.csv'));
const parsed = parseOrders(readFileSync(csv, 'utf8'), { maxQuantity: BASELINE_SCENARIO.droneCapacity });
const orders = parsed.orders;

const bySeverity = parsed.issues.reduce<Record<string, number>>((a, i) => ((a[i.severity] = (a[i.severity] ?? 0) + 1), a), {});

const plan = optimizingScheduler.plan(orders, BASELINE_SCENARIO);

// The busiest flight day makes the best time-lapse.
const tripsPerDay = new Map<string, number>();
for (const t of plan.trips) tripsPerDay.set(t.date, (tripsPerDay.get(t.date) ?? 0) + 1);
const day = [...tripsPerDay.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
const dayTrips = plan.trips.filter((t) => t.date === day);

// Showcase trip: most stops, then most units.
const showcase = [...dayTrips].sort((a, b) => b.stops.length - a.stops.length || b.units - a.units)[0];

const scenarios: { label: string; patch: Partial<Scenario> }[] = [
  { label: '10 drones · 08:00–18:00', patch: {} },
  { label: '4 drones · 08:00–18:00', patch: { drones: 4 } },
  { label: '4 drones · flying until 22:00', patch: { drones: 4, flightEnd: '22:00' } },
];
const scenarioKpis = scenarios.map(({ label, patch }) => {
  const k = computeKpis(optimizingScheduler.plan(orders, { ...BASELINE_SCENARIO, ...patch, id: 'video' }), orders);
  return { label, onTimeRate: k.onTimeRate, late: k.late, avgLeadWorkingDays: k.avgLeadWorkingDays, utilization: k.utilization };
});

const scene = {
  source: { csv: csv.replace(root + '/', ''), generatedAt: new Date().toISOString() },
  ingest: {
    rows: parsed.totalLines,
    orders: orders.length,
    repaired: bySeverity.fixed ?? 0,
    quarantined: bySeverity.quarantined ?? 0,
    skipped: bySeverity.skipped ?? 0,
  },
  fleet: { drones: BASELINE_SCENARIO.drones, capacity: BASELINE_SCENARIO.droneCapacity, speedKmh: BASELINE_SCENARIO.speedKmh },
  window: { start: BASELINE_SCENARIO.flightStart, end: BASELINE_SCENARIO.flightEnd },
  factory: FACTORY,
  places: allDestinations(),
  day,
  dayTrips,
  dayOrders: dayTrips.reduce((n, t) => n + t.stops.reduce((m, s) => m + s.orderIds.length, 0), 0),
  showcase,
  scenarios: scenarioKpis,
  totals: computeKpis(plan, orders),
};
// Keep the file small: the daily series is not needed.
(scene.totals as { daily?: unknown }).daily = undefined;

writeFileSync(resolve(root, 'video/scene.json'), JSON.stringify(scene, null, 1));
console.log(`day ${day}: ${dayTrips.length} trips, showcase ${showcase.id} (${showcase.stops.map((s) => s.city).join(' → ')})`);
console.log(scenarioKpis.map((s) => `${s.label}: ${(s.onTimeRate * 100).toFixed(1)}%`).join('\n'));
