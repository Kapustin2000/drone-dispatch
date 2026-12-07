import { addDays, minutesOf, WorkCalendar } from '../domain/calendar.ts';
import { distanceKm, FACTORY, findPlace, type Place } from '../domain/geo.ts';
import type { DateStr, Order, OrderPlan, Plan, Scenario, Scheduler, Trip, TripStop } from '../domain/types.ts';

/**
 * Drone-aware planner (Task B, fast variant used for interactive what-if scenarios).
 *
 * For every flight day, in order:
 *  1. Pool = undelivered orders that are ready by that day, most urgent first
 *     (earliest promise deadline, then earliest ready date).
 *  2. The drone that is free first takes the most urgent order it can still
 *     deliver and return from within today's flight window.
 *  3. The trip is filled with more orders for the same city, then grown into a
 *     chain A → B → C by inserting the city that adds the most (urgency-weighted)
 *     units per extra minute of flying, as long as the trip still fits the window
 *     and the 200-unit capacity. Stop order is re-optimised by brute force (≤ 4 stops).
 *  4. The drone returns to the factory, reloads and repeats until the window closes.
 *
 * Shipping as early as possible never hurts: drone time is perishable, so the
 * only real decision each day is which orders get the scarce drone-hours.
 */

const MAX_STOPS = 4;
/** Give up after this many consecutive days on which ready orders exist but none can be shipped. */
const MAX_STALLED_DAYS = 60;

interface PendingOrder {
  order: Order;
  place: Place;
  deadline: DateStr;
}

interface RouteEval {
  stops: Place[];
  km: number;
  minutes: number; // reload + flight + unloads, factory to factory
}

/**
 * Working days of delay for a delivery after its deadline. A late delivery on a
 * weekend or holiday flight day counts up to the next working day, so it is never 0.
 */
export function lateness(cal: WorkCalendar, deadline: DateStr, delivered: DateStr): number {
  return delivered <= deadline ? 0 : Math.max(1, cal.workingDaysBetween(deadline, cal.nextWorkingDay(delivered)));
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}

export function makeRouteEvaluator(s: Scenario) {
  const cache = new Map<string, RouteEval>();
  const flightMin = (km: number) => (km / s.speedKmh) * 60;

  return (places: Place[]): RouteEval => {
    const key = places.map((p) => p.postcode).sort().join(',');
    const hit = cache.get(key);
    if (hit) return hit;
    let best: RouteEval | null = null;
    for (const perm of permutations(places)) {
      let km = 0;
      let prev = FACTORY;
      for (const p of perm) {
        km += distanceKm(prev, p);
        prev = p;
      }
      km += distanceKm(prev, FACTORY);
      if (!best || km < best.km) {
        best = { stops: perm, km, minutes: s.reloadMin + flightMin(km) + s.unloadMin * perm.length };
      }
    }
    cache.set(key, best!);
    return best!;
  };
}

export const optimizingScheduler: Scheduler = {
  id: 'optimizer',
  label: 'Optimizer: drones + routes',
  plan(orders: Order[], s: Scenario): Plan {
    const cal = new WorkCalendar(s.holidayRegion);
    const evalRoute = makeRouteEvaluator(s);
    const winStart = minutesOf(s.flightStart);
    const winEnd = minutesOf(s.flightEnd);
    const windowLen = winEnd - winStart;

    const pending: PendingOrder[] = [];
    const unplanned: number[] = [];
    for (const o of orders) {
      const place = findPlace(o.postcode)!;
      // A city whose round trip never fits the window can never be served.
      if (o.quantity > s.droneCapacity || evalRoute([place]).minutes > windowLen) unplanned.push(o.id);
      else pending.push({ order: o, place, deadline: cal.addWorkingDays(o.readyDate, s.promiseWorkingDays) });
    }
    pending.sort(
      (a, b) =>
        a.deadline.localeCompare(b.deadline) ||
        a.order.readyDate.localeCompare(b.order.readyDate) ||
        a.order.id - b.order.id,
    );

    const result = new Map<number, OrderPlan>();
    const trips: Trip[] = [];
    let open = pending; // still to deliver, in priority order

    if (open.length > 0) {
      const earliestReady = () => open.reduce((m, p) => (p.order.readyDate < m ? p.order.readyDate : m), open[0].order.readyDate);
      let day = earliestReady();
      let stalled = 0;
      while (open.length > 0 && stalled < MAX_STALLED_DAYS) {
        const today = day;
        day = addDays(day, 1);
        let pool = open.filter((p) => p.order.readyDate <= today);
        if (pool.length === 0) {
          // Nothing is ready yet: jump to the next ready date, so gaps in the data cost nothing.
          day = earliestReady();
          continue;
        }
        const openBefore = open.length;
        stalled++;
        if (!cal.isFlightDay(today, s)) continue;

        const droneFree = Array.from({ length: s.drones }, () => winStart);
        const doneDrones = new Set<number>();
        let tripSeq = 0;

        while (pool.length > 0 && doneDrones.size < s.drones) {
          // Drone that becomes free first.
          let d = -1;
          for (let i = 0; i < s.drones; i++) {
            if (!doneDrones.has(i) && (d === -1 || droneFree[i] < droneFree[d])) d = i;
          }
          const budget = winEnd - droneFree[d];

          // Seed: most urgent order whose single-stop trip still fits.
          const seed = pool.find((p) => evalRoute([p.place]).minutes <= budget);
          if (!seed) {
            doneDrones.add(d);
            continue;
          }

          const load: PendingOrder[] = [];
          let units = 0;
          const cities: Place[] = [seed.place];

          const fillCity = (place: Place) => {
            for (const p of pool) {
              if (p.place === place && !load.includes(p) && units + p.order.quantity <= s.droneCapacity) {
                load.push(p);
                units += p.order.quantity;
              }
            }
          };
          fillCity(seed.place);

          // Grow the chain while there is spare capacity and time.
          while (units < s.droneCapacity && cities.length < MAX_STOPS) {
            const base = evalRoute(cities);
            let best: { place: Place; score: number } | null = null;
            const candidates = new Map<string, { place: Place; units: number; urgent: number }>();
            for (const p of pool) {
              if (cities.includes(p.place) || load.includes(p)) continue;
              const c = candidates.get(p.place.postcode) ?? { place: p.place, units: 0, urgent: 0 };
              const room = s.droneCapacity - units - c.units;
              if (p.order.quantity <= room) {
                c.units += p.order.quantity;
                if (p.deadline <= cal.addWorkingDays(today, 1)) c.urgent += p.order.quantity;
              }
              candidates.set(p.place.postcode, c);
            }
            for (const c of candidates.values()) {
              if (c.units === 0) continue;
              const route = evalRoute([...cities, c.place]);
              if (route.minutes > budget) continue;
              const extra = Math.max(1, route.minutes - base.minutes);
              const score = (c.units + 2 * c.urgent) / extra;
              if (!best || score > best.score) best = { place: c.place, score };
            }
            if (!best) break;
            cities.push(best.place);
            fillCity(best.place);
          }

          // Materialise the trip.
          const route = evalRoute(cities);
          const tripId = `${s.id}-${today}-${String(++tripSeq).padStart(3, '0')}`;
          const depart = droneFree[d] + s.reloadMin;
          let t = depart;
          let prev = FACTORY;
          const stops: TripStop[] = [];
          for (const place of route.stops) {
            t += (distanceKm(prev, place) / s.speedKmh) * 60;
            const arrive = Math.round(t);
            const here = load.filter((p) => p.place === place);
            stops.push({
              postcode: place.postcode,
              city: place.city,
              arriveDate: today,
              arriveMin: arrive,
              orderIds: here.map((p) => p.order.id),
              units: here.reduce((sum, p) => sum + p.order.quantity, 0),
            });
            for (const p of here) {
              const onTime = today <= p.deadline;
              result.set(p.order.id, {
                orderId: p.order.id,
                shipDate: today,
                shipMin: depart,
                deliveryDate: today,
                deliveryMin: arrive,
                deadline: p.deadline,
                onTime,
                delayWorkingDays: onTime ? 0 : lateness(cal, p.deadline, today),
                tripId,
                droneId: d + 1,
              });
            }
            t += s.unloadMin;
            prev = place;
          }
          const returnMin = Math.round(droneFree[d] + route.minutes);
          trips.push({ id: tripId, droneId: d + 1, date: today, departMin: depart, returnMin, km: Math.round(route.km), units, stops });
          droneFree[d] = returnMin;

          const shipped = new Set(load);
          pool = pool.filter((p) => !shipped.has(p));
          open = open.filter((p) => !shipped.has(p));
        }
        if (open.length < openBefore) stalled = 0;
      }
      for (const p of open) unplanned.push(p.order.id);
    }

    return {
      scheduler: 'optimizer',
      scenario: s,
      orders: orders.map((o) => result.get(o.id)).filter((p): p is OrderPlan => p !== undefined),
      trips,
      unplanned,
    };
  },
};
