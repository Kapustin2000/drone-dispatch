import { addDays, minutesOf, WorkCalendar } from '../domain/calendar.ts';
import type { DateStr, Order, Plan } from '../domain/types.ts';

export interface DailyPoint {
  date: DateStr;
  readyOrders: number;
  shippedOrders: number;
  deliveredOnTime: number;
  deliveredLate: number;
}

export interface Kpis {
  totalOrders: number;
  planned: number;
  unplanned: number;
  onTime: number;
  late: number;
  onTimeRate: number; // 0..1 over all orders (unplanned count as missed)
  avgDelayWorkingDays: number; // over late orders
  maxDelayWorkingDays: number;
  avgLeadWorkingDays: number; // ready → delivered, working days
  p95LeadWorkingDays: number;
  sameDayRate: number; // share of orders delivered 0 working days after they were ready
  trips: number;
  km: number;
  flightHours: number;
  availableHours: number;
  utilization: number; // flightHours / availableHours
  lastDelivery: DateStr | null;
  daily: DailyPoint[];
}

export function computeKpis(plan: Plan, orders: Order[]): Kpis {
  const s = plan.scenario;
  const cal = new WorkCalendar(s.holidayRegion);
  const late = plan.orders.filter((p) => !p.onTime);
  const onTime = plan.orders.length - late.length;

  const daily = new Map<DateStr, DailyPoint>();
  const point = (date: DateStr) => {
    let p = daily.get(date);
    if (!p) daily.set(date, (p = { date, readyOrders: 0, shippedOrders: 0, deliveredOnTime: 0, deliveredLate: 0 }));
    return p;
  };
  for (const o of orders) point(o.readyDate).readyOrders++;
  for (const p of plan.orders) {
    point(p.shipDate).shippedOrders++;
    if (p.onTime) point(p.deliveryDate).deliveredOnTime++;
    else point(p.deliveryDate).deliveredLate++;
  }

  // Fill gaps so charts get a continuous axis.
  const dates = [...daily.keys()].sort();
  const series: DailyPoint[] = [];
  if (dates.length) {
    for (let d = dates[0]; d <= dates[dates.length - 1]; d = addDays(d, 1)) series.push(point(d));
  }

  const flightMinutes = plan.trips.reduce((sum, t) => sum + (t.returnMin - t.departMin), 0);
  let flightDays = 0;
  if (plan.trips.length) {
    const first = plan.trips[0].date;
    const last = plan.trips[plan.trips.length - 1].date;
    for (let d = first; d <= last; d = addDays(d, 1)) if (cal.isFlightDay(d, s)) flightDays++;
  }
  const availableHours = (flightDays * s.drones * (minutesOf(s.flightEnd) - minutesOf(s.flightStart))) / 60;
  const flightHours = flightMinutes / 60;

  const readyById = new Map(orders.map((o) => [o.id, o.readyDate]));
  const leads = plan.orders.map((p) => cal.workingDaysBetween(readyById.get(p.orderId)!, p.deliveryDate)).sort((a, b) => a - b);
  const avgLead = leads.length ? leads.reduce((a, b) => a + b, 0) / leads.length : 0;
  const p95Lead = leads.length ? leads[Math.min(leads.length - 1, Math.floor(leads.length * 0.95))] : 0;

  return {
    avgLeadWorkingDays: Math.round(avgLead * 100) / 100,
    p95LeadWorkingDays: p95Lead,
    sameDayRate: leads.length ? leads.filter((l) => l === 0).length / orders.length : 0,
    totalOrders: orders.length,
    planned: plan.orders.length,
    unplanned: plan.unplanned.length,
    onTime,
    late: late.length,
    onTimeRate: orders.length ? onTime / orders.length : 0,
    avgDelayWorkingDays: late.length ? late.reduce((s2, p) => s2 + p.delayWorkingDays, 0) / late.length : 0,
    maxDelayWorkingDays: late.reduce((m, p) => Math.max(m, p.delayWorkingDays), 0),
    trips: plan.trips.length,
    km: plan.trips.reduce((sum, t) => sum + t.km, 0),
    flightHours: Math.round(flightHours * 10) / 10,
    availableHours: Math.round(availableHours),
    utilization: availableHours ? flightHours / availableHours : 0,
    lastDelivery: plan.orders.reduce<DateStr | null>((m, p) => (m === null || p.deliveryDate > m ? p.deliveryDate : m), null),
    daily: series,
  };
}
