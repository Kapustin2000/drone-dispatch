import type { OrderRow } from './api';

export type Status = 'pending' | 'ready' | 'in_transit' | 'delivered' | 'unplanned';

export const STATUS_ORDER: Status[] = ['pending', 'ready', 'in_transit', 'delivered', 'unplanned'];
export const STATUS_ICON: Record<Status, string> = { pending: '○', ready: '◔', in_transit: '➜', delivered: '✓', unplanned: '!' };

const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(Math.round(min % 60))}`;

/** Planner works with day granularity when minutes are null: ship at the start, deliver by the end of the day. */
export const shipMoment = (p: NonNullable<OrderRow['plan']>) => `${p.shipDate}T${p.shipMin === null ? '08:00' : hhmm(p.shipMin)}`;
export const deliveryMoment = (p: NonNullable<OrderRow['plan']>) =>
  `${p.deliveryDate}T${p.deliveryMin === null ? '18:00' : hhmm(p.deliveryMin)}`;

/** `asOf` is a local `YYYY-MM-DDTHH:MM` — the simulated "now". */
export function statusAt(o: OrderRow, asOf: string): Status {
  if (!o.plan) return 'unplanned';
  if (asOf < `${o.readyDate}T00:00`) return 'pending';
  if (asOf < shipMoment(o.plan)) return 'ready';
  if (asOf < deliveryMoment(o.plan)) return 'in_transit';
  return 'delivered';
}
