/**
 * Adversarial audit: inputs built to break the planner, the calendar and the importer.
 * Passing tests document verified behaviour; failing tests are findings for the owning agent.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, minutesOf, WorkCalendar } from './domain/calendar.ts';
import { allDestinations, findPlace } from './domain/geo.ts';
import { BASELINE_SCENARIO, type Order, type Plan, type Scenario, type Scheduler } from './domain/types.ts';
import { parseOrders } from './ingest/parseOrders.ts';
import { computeKpis } from './scheduling/kpis.ts';
import { optimizingScheduler } from './scheduling/optimizer.ts';
import { placeholderScheduler } from './scheduling/placeholder.ts';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let nextId = 1000;
function order(postcode: string, readyDate: string, quantity = 10): Order {
  const place = findPlace(postcode);
  assert.ok(place, `test bug: unknown postcode ${postcode}`);
  const id = nextId++;
  return { id, externalId: `ADV-${id}`, sku: 'SKU-1', quantity, unitPrice: 1, currency: 'EUR', readyDate, postcode, city: place.city };
}

const S = (over: Partial<Scenario>): Scenario => ({ ...BASELINE_SCENARIO, id: 'adv', ...over });

/** Every hard constraint from AGENTS.md rule 2, plus bookkeeping consistency. */
function assertPlanValid(plan: Plan, orders: Order[], s: Scenario) {
  const cal = new WorkCalendar(s.holidayRegion);
  const byId = new Map(orders.map((o) => [o.id, o]));
  const winStart = minutesOf(s.flightStart);
  const winEnd = minutesOf(s.flightEnd);

  // Each order planned exactly once or listed in `unplanned`, never both, never invented.
  const planned = plan.orders.map((p) => p.orderId);
  assert.equal(new Set(planned).size, planned.length, 'order planned twice');
  assert.equal(new Set(plan.unplanned).size, plan.unplanned.length, 'order listed twice in unplanned');
  for (const id of [...planned, ...plan.unplanned]) assert.ok(byId.has(id), `unknown order id ${id}`);
  for (const id of plan.unplanned) assert.ok(!planned.includes(id), `order ${id} both planned and unplanned`);
  assert.equal(planned.length + plan.unplanned.length, orders.length, 'order silently dropped');

  // Trips
  const tripOrders = new Map<number, string>();
  for (const t of plan.trips) {
    assert.ok(t.units <= s.droneCapacity, `capacity exceeded on ${t.id}: ${t.units}`);
    assert.ok(t.departMin >= winStart, `${t.id} departs ${t.departMin} before window ${winStart}`);
    assert.ok(t.returnMin <= winEnd, `${t.id} returns ${t.returnMin} after window ${winEnd}`);
    assert.ok(t.departMin <= t.returnMin, `${t.id} returns before it departs`);
    assert.ok(cal.isFlightDay(t.date, s), `${t.id} flies on non-flight day ${t.date}`);
    assert.ok(t.droneId >= 1 && t.droneId <= s.drones, `${t.id} uses drone ${t.droneId}`);
    let units = 0;
    for (const st of t.stops) {
      assert.ok(st.arriveMin >= t.departMin && st.arriveMin <= t.returnMin, `${t.id} stop outside trip time`);
      let stopUnits = 0;
      for (const id of st.orderIds) {
        const o = byId.get(id)!;
        assert.ok(o.readyDate <= t.date, `order ${id} (ready ${o.readyDate}) shipped on ${t.date}`);
        assert.equal(o.postcode, st.postcode, `order ${id} unloaded in wrong city`);
        assert.ok(!tripOrders.has(id), `order ${id} on two trips`);
        tripOrders.set(id, t.id);
        stopUnits += o.quantity;
      }
      assert.equal(st.units, stopUnits, `${t.id} stop units mismatch`);
      units += stopUnits;
    }
    assert.equal(t.units, units, `${t.id} trip units mismatch`);
  }

  // No drone flies two trips at once.
  const byDrone = new Map<string, typeof plan.trips>();
  for (const t of plan.trips) {
    const k = `${t.date}#${t.droneId}`;
    byDrone.set(k, [...(byDrone.get(k) ?? []), t]);
  }
  for (const trips of byDrone.values()) {
    trips.sort((a, b) => a.departMin - b.departMin);
    for (let i = 1; i < trips.length; i++) {
      assert.ok(trips[i].departMin >= trips[i - 1].returnMin, `drone overlap: ${trips[i - 1].id} / ${trips[i].id}`);
    }
  }

  // Per-order bookkeeping
  for (const p of plan.orders) {
    const o = byId.get(p.orderId)!;
    assert.ok(p.shipDate >= o.readyDate, `order ${o.id} shipped ${p.shipDate} before ready ${o.readyDate}`);
    assert.ok(p.deliveryDate >= p.shipDate, `order ${o.id} delivered before shipped`);
    assert.ok(cal.isFlightDay(p.shipDate, s), `order ${o.id} ships on non-flight day ${p.shipDate}`);
    assert.equal(p.deadline, cal.addWorkingDays(o.readyDate, s.promiseWorkingDays), `order ${o.id} wrong deadline`);
    assert.equal(p.onTime, p.deliveryDate <= p.deadline, `order ${o.id} onTime inconsistent`);
    // Definition (planner owner): lateness counts up to the next working day, so a late order is never +0.
    const expectedDelay = p.onTime ? 0 : Math.max(1, cal.workingDaysBetween(p.deadline, cal.nextWorkingDay(p.deliveryDate)));
    assert.equal(p.delayWorkingDays, expectedDelay, `order ${o.id} delay inconsistent`);
    if (p.tripId !== null) {
      assert.equal(tripOrders.get(o.id), p.tripId, `order ${o.id} tripId does not match the trip carrying it`);
      const trip = plan.trips.find((t) => t.id === p.tripId)!;
      assert.equal(trip.droneId, p.droneId);
      assert.equal(trip.date, p.shipDate);
    }
  }
  if (plan.trips.length) {
    // Every order on a trip has a plan entry.
    for (const id of tripOrders.keys()) assert.ok(planned.includes(id), `order ${id} on a trip but not in plan.orders`);
  }

  // KPIs must stay finite and consistent.
  const k = computeKpis(plan, orders);
  assert.equal(k.onTime + k.late, k.planned);
  assert.equal(k.planned + k.unplanned, k.totalOrders);
  for (const [key, v] of Object.entries(k)) if (typeof v === 'number') assert.ok(Number.isFinite(v), `kpi ${key} = ${v}`);
}

const SCHEDULERS: Scheduler[] = [optimizingScheduler, placeholderScheduler];
const MUENCHEN = '80331';
const KOELN = '50667';
const DORTMUND = '44135';
const BERLIN = '10115';

// ---------------------------------------------------------------------------
// Planner
// ---------------------------------------------------------------------------

describe('adversarial: optimizer edge scenarios', () => {
  it('window too short for the farthest city → those orders are unplanned, others planned', () => {
    const s = S({ flightEnd: '17:00' }); // 540 min; München round trip ≈ 597 min
    const orders = [order(MUENCHEN, '2026-12-07'), order(KOELN, '2026-12-07'), order(MUENCHEN, '2026-12-08', 1)];
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.deepEqual([...plan.unplanned].sort(), [orders[0].id, orders[2].id].sort());
    assert.deepEqual(plan.orders.map((p) => p.orderId), [orders[1].id]);
  });

  it('zero-length window → everything unplanned, no trips', () => {
    const s = S({ flightStart: '08:00', flightEnd: '08:00' });
    const orders = [order(DORTMUND, '2026-12-07')];
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.equal(plan.trips.length, 0);
    assert.deepEqual(plan.unplanned, [orders[0].id]);
  });

  it('capacity 1 and 1 drone: one unit per trip, bigger orders unplanned', () => {
    const s = S({ drones: 1, droneCapacity: 1 });
    const orders = [
      ...allDestinations().map((p) => order(p.postcode, '2026-12-07', 1)),
      order(KOELN, '2026-12-07', 2),
    ];
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.deepEqual(plan.unplanned, [orders[orders.length - 1].id]);
    for (const t of plan.trips) assert.equal(t.stops.length, 1);
  });

  it('holiday week 2026-12-23..2027-01-04: no flights on 25.12, 26.12, 01.01 or weekends', () => {
    const s = S({ drones: 1, droneCapacity: 20 });
    const orders: Order[] = [];
    for (let d = '2026-12-21'; d <= '2027-01-04'; d = addDays(d, 1)) {
      for (const pc of [KOELN, BERLIN, MUENCHEN]) orders.push(order(pc, d, 15));
    }
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    const days = new Set(plan.trips.map((t) => t.date));
    for (const bad of ['2026-12-25', '2026-12-26', '2026-12-27', '2027-01-01', '2027-01-02', '2027-01-03']) {
      assert.ok(!days.has(bad), `flight on ${bad}`);
    }
    assert.ok(days.has('2026-12-24') && days.has('2026-12-31'), '24.12 and 31.12 are working days in NRW');
  });

  it('all orders ready on a Saturday: first flight on Monday, deadline counts working days', () => {
    const s = BASELINE_SCENARIO;
    const orders = allDestinations().map((p) => order(p.postcode, '2026-12-12', 50));
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.equal(plan.unplanned.length, 0);
    assert.ok(plan.trips.every((t) => t.date >= '2026-12-14'));
    assert.ok(plan.orders.every((p) => p.deadline === '2026-12-18'));
  });

  it('flyOnWeekends=true: Saturday-ready orders fly on Saturday', () => {
    const s = S({ flyOnWeekends: true });
    const orders = [order(KOELN, '2026-12-12'), order(BERLIN, '2026-12-13')];
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.equal(plan.orders.find((p) => p.orderId === orders[0].id)!.shipDate, '2026-12-12');
    assert.equal(plan.orders.find((p) => p.orderId === orders[1].id)!.shipDate, '2026-12-13');
  });

  it('flyOnWeekends + flyOnHolidays: flies on Christmas Day', () => {
    const s = S({ flyOnWeekends: true, flyOnHolidays: true });
    const orders = [order(KOELN, '2026-12-25')];
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.equal(plan.orders[0].shipDate, '2026-12-25');
  });

  it('window ending at 24:00 (and 00:00–24:00)', () => {
    for (const s of [S({ flightEnd: '24:00' }), S({ flightStart: '00:00', flightEnd: '24:00', drones: 2 })]) {
      const orders = allDestinations().flatMap((p) => [order(p.postcode, '2026-12-07', 120), order(p.postcode, '2026-12-08', 90)]);
      const plan = optimizingScheduler.plan(orders, s);
      assertPlanValid(plan, orders, s);
      assert.equal(plan.unplanned.length, 0);
      assert.ok(plan.trips.some((t) => t.returnMin > minutesOf('18:00')), 'late window should be used');
    }
  });

  it('promiseWorkingDays=1 under overload: late orders carry consistent delay', () => {
    const s = S({ promiseWorkingDays: 1, drones: 2 });
    const orders = Array.from({ length: 60 }, (_, i) => order(allDestinations()[i % 12].postcode, '2026-12-07', 150));
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.ok(plan.orders.some((p) => !p.onTime), 'scenario should force late deliveries');
  });

  it('quantity == capacity is planned; capacity+1 is unplanned', () => {
    const s = BASELINE_SCENARIO;
    const orders = [order(KOELN, '2026-12-07', 200), order(KOELN, '2026-12-07', 201)];
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.deepEqual(plan.orders.map((p) => p.orderId), [orders[0].id]);
    assert.deepEqual(plan.unplanned, [orders[1].id]);
    assert.equal(plan.trips[0].units, 200);
  });

  it('empty order list: empty plan, KPIs finite', () => {
    for (const sch of SCHEDULERS) {
      const plan = sch.plan([], BASELINE_SCENARIO);
      assert.deepEqual([plan.orders, plan.trips, plan.unplanned], [[], [], []]);
      assertPlanValid(plan, [], BASELINE_SCENARIO);
    }
  });

  it('orders ready more than 400 days apart are both planned (no hidden horizon)', () => {
    const s = BASELINE_SCENARIO;
    const orders = [order(KOELN, '2026-01-05'), order(KOELN, '2027-03-01')];
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    assert.deepEqual(plan.unplanned, [], 'second order was reported unplanned although a drone is free on its ready day');
  });

  it('weekend flying: a late order never reports 0 working days of delay', () => {
    // München round trip ≈ 597 min → one trip per day. Deadline Fri 11.12; deliveries Sat/Sun are late.
    const s = S({ flyOnWeekends: true, drones: 1, droneCapacity: 1, promiseWorkingDays: 1 });
    const orders = Array.from({ length: 5 }, () => order(MUENCHEN, '2026-12-10', 1));
    const plan = optimizingScheduler.plan(orders, s);
    assertPlanValid(plan, orders, s);
    for (const p of plan.orders) {
      if (!p.onTime) assert.ok(p.delayWorkingDays >= 1, `order ${p.orderId} late (delivered ${p.deliveryDate}, deadline ${p.deadline}) with delay 0`);
    }
  });

  it('randomised scenarios keep every hard constraint (both schedulers)', () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
    const places = allDestinations();
    for (let run = 0; run < 25; run++) {
      const cap = pick([1, 5, 50, 200]);
      const s = S({
        id: `rand${run}`,
        drones: pick([1, 2, 10]),
        droneCapacity: cap,
        flightStart: pick(['00:00', '06:00', '08:00']),
        flightEnd: pick(['14:00', '18:00', '24:00']),
        flyOnWeekends: rnd() < 0.5,
        flyOnHolidays: rnd() < 0.3,
        promiseWorkingDays: pick([0, 1, 5]),
        speedKmh: pick([60, 100, 150]),
      });
      const orders = Array.from({ length: 40 }, () =>
        order(pick(places).postcode, addDays('2026-12-18', Math.floor(rnd() * 20)), 1 + Math.floor(rnd() * cap * 1.2)),
      );
      for (const sch of SCHEDULERS) {
        const plan = sch.plan(orders, s);
        if (sch.id === 'placeholder') {
          // Placeholder ignores drones by design (Task A): only check bookkeeping invariants.
          assert.equal(plan.orders.length + plan.unplanned.length, orders.length);
          for (const p of plan.orders) {
            const cal = new WorkCalendar(s.holidayRegion);
            assert.equal(p.onTime, p.deliveryDate <= p.deadline);
            assert.equal(p.delayWorkingDays, p.onTime ? 0 : Math.max(1, cal.workingDaysBetween(p.deadline, cal.nextWorkingDay(p.deliveryDate))));
          }
        } else {
          assertPlanValid(plan, orders, s);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

describe('adversarial: calendar around year end and holidays', () => {
  const cal = new WorkCalendar('NW');

  it('24.12 and 31.12 are working days; 25.12, 26.12, 01.01 are not', () => {
    assert.equal(cal.isWorkingDay('2026-12-24'), true);
    assert.equal(cal.isWorkingDay('2026-12-31'), true);
    assert.equal(cal.isWorkingDay('2026-12-25'), false);
    assert.equal(cal.isWorkingDay('2026-12-26'), false);
    assert.equal(cal.isWorkingDay('2027-01-01'), false);
  });

  it('addWorkingDays crosses the year boundary', () => {
    assert.equal(cal.addWorkingDays('2026-12-31', 1), '2027-01-04');
    assert.equal(cal.addWorkingDays('2026-12-24', 1), '2026-12-28');
    assert.equal(cal.addWorkingDays('2026-12-24', 5), '2027-01-04');
    assert.equal(cal.addWorkingDays('2026-12-25', 0), '2026-12-25');
    assert.equal(cal.nextWorkingDay('2026-12-25'), '2026-12-28');
    assert.equal(cal.nextWorkingDay('2026-12-31'), '2026-12-31');
  });

  it('workingDaysBetween across the year boundary', () => {
    assert.equal(cal.workingDaysBetween('2026-12-24', '2027-01-04'), 5);
    assert.equal(cal.workingDaysBetween('2026-12-31', '2027-01-03'), 0);
    assert.equal(cal.workingDaysBetween('2027-01-04', '2026-12-24'), 0);
  });

  it('Easter 2027 (Good Friday 26.03, Easter Monday 29.03)', () => {
    assert.equal(cal.addWorkingDays('2027-03-25', 1), '2027-03-30');
    assert.equal(cal.workingDaysBetween('2027-03-25', '2027-03-30'), 1);
  });

  it('workingDaysBetween(d, addWorkingDays(d, n)) === n for every day of Dec 2026–Jan 2027', () => {
    for (let d = '2026-12-01'; d <= '2027-01-31'; d = addDays(d, 1)) {
      for (let n = 0; n <= 10; n++) assert.equal(cal.workingDaysBetween(d, cal.addWorkingDays(d, n)), n, `${d} + ${n}`);
    }
  });
});

// ---------------------------------------------------------------------------
// Importer
// ---------------------------------------------------------------------------

const HEADER = 'external_order_id,sku,quantity,unit_price,currency,ready_to_ship_date,delivery_postcode';
const ROWS = ['ACME-1,SKU-1,5,1.00,EUR,2026-11-02,50667', 'ACME-2,SKU-2,7,2.50,eur,03.11.2026,01067'];
const opts = { maxQuantity: 200 };
const summary = (r: ReturnType<typeof parseOrders>) => ({
  orders: r.orders,
  issues: r.issues.map((i) => `${i.line}:${i.code}`),
});

/** Every non-empty data line ends up as an order or with at least one blocking issue. */
function assertAccounted(text: string, r: ReturnType<typeof parseOrders>) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    const line = i + 1;
    const ok = r.orders.some((o) => o.id === line) || r.issues.some((x) => x.line === line && (x.severity === 'quarantined' || x.severity === 'skipped'));
    assert.ok(ok, `line ${line} silently dropped: ${lines[i]}`);
  }
}

describe('adversarial: importer', () => {
  it('BOM + CRLF, BOM + LF and plain LF give the same result', () => {
    const lf = parseOrders([HEADER, ...ROWS].join('\n'), opts);
    const crlf = parseOrders('﻿' + [HEADER, ...ROWS].join('\r\n'), opts);
    const bomLf = parseOrders('﻿' + [HEADER, ...ROWS].join('\n'), opts);
    assert.deepEqual(summary(crlf), summary(lf));
    assert.deepEqual(summary(bomLf), summary(lf));
    assert.equal(lf.orders.length, 2);
    assert.equal(crlf.orders[1].postcode, '01067');
  });

  it('trailing empty line produces no issue and does not change orders', () => {
    const without = parseOrders([HEADER, ...ROWS].join('\r\n'), opts);
    const withNl = parseOrders([HEADER, ...ROWS].join('\r\n') + '\r\n', opts);
    assert.deepEqual(summary(withNl), summary(without));
  });

  it('totalLines does not depend on a trailing newline', () => {
    const without = parseOrders([HEADER, ...ROWS].join('\n'), opts);
    const withNl = parseOrders([HEADER, ...ROWS].join('\n') + '\n', opts);
    assert.equal(withNl.totalLines, without.totalLines, `with newline ${withNl.totalLines}, without ${without.totalLines}`);
  });

  it('header with extra spaces is accepted', () => {
    const h = ' external_order_id , sku ,quantity,  unit_price,currency ,ready_to_ship_date,   delivery_postcode  ';
    const r = parseOrders('﻿' + [h, ...ROWS].join('\r\n'), opts);
    assert.equal(r.orders.length, 2);
  });

  it('row with two missing fields is quarantined, not dropped or guessed', () => {
    const text = [HEADER, 'ACME-1,SKU-1,5,EUR,50667'].join('\n');
    const r = parseOrders(text, opts);
    assert.equal(r.orders.length, 0);
    assert.equal(r.issues[0].code, 'MALFORMED_ROW');
    assert.equal(r.issues[0].severity, 'quarantined');
    assertAccounted(text, r);
  });

  it('row with both an extra column and a decimal-comma price is not silently dropped', () => {
    const text = [HEADER, 'ACME-1,SKU-1,27,171,15,EUR,2026-12-07,01067,Berlin'].join('\n');
    const r = parseOrders(text, opts);
    assertAccounted(text, r);
    if (r.orders.length) {
      assert.equal(r.orders[0].unitPrice, 171.15);
      assert.equal(r.orders[0].postcode, '01067');
    } else {
      assert.equal(r.issues[0].severity, 'quarantined');
    }
  });

  it('duplicate id where one copy is invalid: both copies accounted for, nothing planned from a conflict', () => {
    const text = [HEADER, 'ACME-1,SKU-1,5,1.00,EUR,2026-11-02,50667', 'ACME-1,SKU-1,5,1.00,EUR,2026-11-02,99999'].join('\n');
    const r = parseOrders(text, opts);
    assertAccounted(text, r);
    assert.equal(r.orders.length, 0);
    assert.ok(r.issues.some((i) => i.line === 2 && i.code === 'DUPLICATE_ID_CONFLICT'));
    assert.ok(r.issues.some((i) => i.line === 3 && i.code === 'INVALID_VALUE'));
  });

  it('duplicate id where one copy is malformed: the conflict is not ignored', () => {
    // Line 3 is the same id with a different quantity, but has a field missing -> MALFORMED/AMBIGUOUS.
    const text = [HEADER, 'ACME-1,SKU-1,5,1.00,EUR,2026-11-02,50667', 'ACME-1,SKU-1,9,1.00,EUR,50667'].join('\n');
    const r = parseOrders(text, opts);
    assertAccounted(text, r);
    const line2 = r.issues.filter((i) => i.line === 2).map((i) => i.code);
    assert.ok(r.orders.length === 0 || line2.length > 0, `ACME-1 imported without any warning although line 3 has the same id; line-3 issue: ${r.issues.map((i) => i.code)}`);
  });

  it('copies that differ only in date format are exact duplicates, not a conflict', () => {
    const text = [HEADER, 'ACME-1,SKU-1,5,1.00,EUR,2026-11-03,50667', 'ACME-1,SKU-1,5,1.00,EUR,03.11.2026,50667'].join('\n');
    const r = parseOrders(text, opts);
    assert.equal(r.orders.length, 1, `issues: ${r.issues.map((i) => `${i.line}:${i.code}`)}`);
    assert.ok(r.issues.some((i) => i.code === 'DUPLICATE_EXACT'));
  });

  it('copies that differ only in price notation (44.7 vs 44.70) are exact duplicates', () => {
    const text = [HEADER, 'ACME-1,SKU-1,5,44.7,EUR,2026-11-03,50667', 'ACME-1,SKU-1,5,44.70,EUR,2026-11-03,50667'].join('\n');
    const r = parseOrders(text, opts);
    assert.equal(r.orders.length, 1, `issues: ${r.issues.map((i) => `${i.line}:${i.code}`)}`);
  });

  it('a messy file: every line is accounted for', () => {
    const text = '﻿' + [
      HEADER,
      'ACME-1,SKU-1,5,1.00,EUR,2026-11-02,50667',
      '',
      'ACME-2,SKU-1,5,EUR,2026-11-02,50667',
      'ACME-3,SKU-1,5,1.00,EUR,2026-11-02,50667,extra',
      'ACME-4,SKU-1,0,1.00,EUR,2026-11-02,50667',
      'ACME-5,SKU-1,5,1,5,EUR,2026-11-02,50667',
      'garbage',
      'ACME-1,SKU-1,5,1.00,EUR,2026-11-02,50667',
      '',
    ].join('\r\n');
    const r = parseOrders(text, opts);
    assertAccounted(text, r);
    assert.ok(r.issues.some((i) => i.line === 3 && i.code === 'EMPTY_LINE'));
  });
});
