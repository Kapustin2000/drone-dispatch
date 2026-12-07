import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { isValidIsoDate, minutesOf, WorkCalendar } from './domain/calendar.ts';
import { BASELINE_SCENARIO, type Scenario } from './domain/types.ts';
import { parseOrders } from './ingest/parseOrders.ts';
import { computeKpis } from './scheduling/kpis.ts';
import { optimizingScheduler } from './scheduling/optimizer.ts';
import { placeholderScheduler } from './scheduling/placeholder.ts';

const HEADER = 'external_order_id,sku,quantity,unit_price,currency,ready_to_ship_date,delivery_postcode';
const parse = (...rows: string[]) => parseOrders([HEADER, ...rows].join('\r\n'), { maxQuantity: 200 });

describe('calendar', () => {
  const cal = new WorkCalendar('NW');

  it('rejects impossible dates', () => {
    assert.equal(isValidIsoDate('2026-13-01'), false);
    assert.equal(isValidIsoDate('2026-02-30'), false);
    assert.equal(isValidIsoDate('2026-11-30'), true);
  });

  it('skips weekends and NRW public holidays', () => {
    assert.equal(cal.addWorkingDays('2026-11-06', 3), '2026-11-11'); // Fri → Wed
    assert.equal(cal.addWorkingDays('2026-11-07', 3), '2026-11-11'); // Sat → Wed
    assert.equal(cal.isWorkingDay('2026-12-25'), false); // Christmas
    // Wed 23.12 → Thu 24.12 (not a public holiday) → [25.12 holiday, weekend] → Mon 28 → Tue 29
    assert.equal(cal.addWorkingDays('2026-12-23', 3), '2026-12-29');
  });
});

describe('parseOrders', () => {
  it('drops a trailing junk column', () => {
    const r = parse('ACME-1,SKU-1,15,44.70,EUR,2026-11-02,50667,Berlin');
    assert.equal(r.orders.length, 1);
    assert.equal(r.orders[0].postcode, '50667');
    assert.equal(r.issues[0].severity, 'fixed');
  });

  it('re-joins a price split by a decimal comma', () => {
    const r = parse('ACME-1,SKU-1,27,171,15,EUR,2026-12-07,01067');
    assert.equal(r.orders[0].unitPrice, 171.15);
    assert.equal(r.orders[0].postcode, '01067'); // leading zero kept
  });

  it('quarantines rows missing a field the planner needs', () => {
    const r = parse('ACME-1,SKU-1,23,104.55,EUR,60311');
    assert.equal(r.orders.length, 0);
    assert.equal(r.issues[0].code, 'MISSING_FIELD');
    assert.equal(r.issues[0].params.column, 'ready_to_ship_date');
  });

  it('quarantines ambiguous rows instead of guessing', () => {
    const r = parse('ACME-1,SKU-1,1,EUR,2026-12-12,50667'); // is "1" the quantity or the price?
    assert.equal(r.orders.length, 0);
    assert.equal(r.issues[0].code, 'AMBIGUOUS_ROW');
    assert.deepEqual(r.issues[0].params.columns, ['quantity', 'unit_price']);
  });

  it('quarantines invalid quantities and dates, fixes DD.MM.YYYY and currency case', () => {
    const r = parse(
      'ACME-1,SKU-1,ten,1.00,EUR,2026-11-02,50667',
      'ACME-2,SKU-1,-5,1.00,EUR,2026-11-02,50667',
      'ACME-3,SKU-1,5,1.00,EUR,2026-13-01,50667',
      'ACME-4,SKU-1,5,1.00,eur,03.11.2026,50667',
    );
    assert.deepEqual(r.orders.map((o) => o.externalId), ['ACME-4']);
    assert.equal(r.orders[0].readyDate, '2026-11-03');
    assert.equal(r.orders[0].currency, 'EUR');
  });

  it('dedupes exact copies and quarantines conflicting duplicates', () => {
    const r = parse(
      'ACME-1,SKU-1,5,1.00,EUR,2026-11-02,50667',
      'ACME-1,SKU-1,5,1.00,EUR,2026-11-02,50667',
      'ACME-2,SKU-1,5,1.00,EUR,2026-11-02,50667',
      'ACME-2,SKU-2,9,1.00,EUR,2026-11-05,80331',
    );
    assert.deepEqual(r.orders.map((o) => o.externalId), ['ACME-1']);
    assert.ok(r.issues.some((i) => i.code === 'DUPLICATE_EXACT'));
    assert.equal(r.issues.filter((i) => i.code === 'DUPLICATE_ID_CONFLICT').length, 2);
  });
});

describe('schedulers on the sample data', () => {
  const csv = readFileSync(resolve(import.meta.dirname, '../../data/sample-orders.csv'), 'utf8');
  const { orders } = parseOrders(csv, { maxQuantity: 200 });

  it('placeholder delivers 3 working days after ready', () => {
    const cal = new WorkCalendar('NW');
    const plan = placeholderScheduler.plan(orders, BASELINE_SCENARIO);
    assert.equal(plan.orders.length, orders.length);
    for (const p of plan.orders) {
      const o = orders.find((x) => x.id === p.orderId)!;
      assert.equal(p.deliveryDate, cal.addWorkingDays(o.readyDate, 3));
    }
  });

  const scenarios: Scenario[] = [
    BASELINE_SCENARIO,
    { ...BASELINE_SCENARIO, id: 'tight', drones: 4 },
    { ...BASELINE_SCENARIO, id: 'late', flightEnd: '22:00', flyOnWeekends: true },
  ];
  for (const s of scenarios) {
    it(`optimizer respects physical constraints (${s.id})`, () => {
      const cal = new WorkCalendar(s.holidayRegion);
      const plan = optimizingScheduler.plan(orders, s);
      const byId = new Map(orders.map((o) => [o.id, o]));

      // Every order is either planned exactly once or reported as unplanned.
      assert.equal(plan.orders.length + plan.unplanned.length, orders.length);
      assert.equal(new Set(plan.orders.map((p) => p.orderId)).size, plan.orders.length);

      for (const t of plan.trips) {
        assert.ok(t.units <= s.droneCapacity, `capacity exceeded on ${t.id}`);
        assert.ok(t.departMin >= minutesOf(s.flightStart) && t.returnMin <= minutesOf(s.flightEnd), `window violated on ${t.id}`);
        assert.ok(cal.isFlightDay(t.date, s), `${t.id} flies on a non-flight day`);
        assert.ok(t.droneId >= 1 && t.droneId <= s.drones);
        for (const st of t.stops) for (const id of st.orderIds) assert.ok(byId.get(id)!.readyDate <= t.date, `order ${id} shipped before ready`);
      }

      // A drone never flies two trips at once.
      const byDrone = new Map<string, typeof plan.trips>();
      for (const t of plan.trips) {
        const k = `${t.date}#${t.droneId}`;
        byDrone.set(k, [...(byDrone.get(k) ?? []), t]);
      }
      for (const trips of byDrone.values()) {
        trips.sort((a, b) => a.departMin - b.departMin);
        for (let i = 1; i < trips.length; i++) assert.ok(trips[i].departMin >= trips[i - 1].returnMin);
      }

      const k = computeKpis(plan, orders);
      assert.equal(k.onTime + k.late, k.planned);
    });
  }

  it('baseline fleet keeps the 5-working-day promise for every order', () => {
    const k = computeKpis(optimizingScheduler.plan(orders, BASELINE_SCENARIO), orders);
    assert.equal(k.onTimeRate, 1);
  });
});
