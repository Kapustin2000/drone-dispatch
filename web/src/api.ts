// Mirrors server/src/domain/types.ts — kept as a copy to keep the prototype simple.
export type SchedulerId = 'placeholder' | 'optimizer';

export interface Order {
  id: number;
  externalId: string;
  sku: string;
  quantity: number;
  unitPrice: number | null;
  currency: string | null;
  readyDate: string;
  postcode: string;
  city: string;
}

export interface OrderPlan {
  orderId: number;
  shipDate: string;
  shipMin: number | null;
  deliveryDate: string;
  deliveryMin: number | null;
  deadline: string;
  onTime: boolean;
  delayWorkingDays: number;
  tripId: string | null;
  droneId: number | null;
}

export type OrderRow = Order & { plan: OrderPlan | null };

export interface TripStop {
  postcode: string;
  city: string;
  arriveDate: string;
  arriveMin: number;
  orderIds: number[];
  externalIds?: string[];
  units: number;
}

export interface Trip {
  id: string;
  droneId: number;
  date: string;
  departMin: number;
  returnMin: number;
  km: number;
  units: number;
  stops: TripStop[];
}

export interface OrderDetail {
  order: Order;
  plan: OrderPlan | null;
  trip: Trip | null;
}

export interface DataIssue {
  line: number;
  externalId: string | null;
  severity: 'fixed' | 'warning' | 'quarantined' | 'skipped';
  code: string;
  params: Record<string, string | number | string[]>;
  message: string;
  raw: string;
}

export interface Scenario {
  id: string;
  name: string;
  flightStart: string;
  flightEnd: string;
  flyOnWeekends: boolean;
  flyOnHolidays: boolean;
  drones: number;
  droneCapacity: number;
  speedKmh: number;
  unloadMin: number;
  reloadMin: number;
  promiseWorkingDays: number;
  holidayRegion: string;
}

export interface DailyPoint {
  date: string;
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
  onTimeRate: number;
  avgDelayWorkingDays: number;
  maxDelayWorkingDays: number;
  avgLeadWorkingDays: number;
  p95LeadWorkingDays: number;
  sameDayRate: number;
  trips: number;
  km: number;
  flightHours: number;
  availableHours: number;
  utilization: number;
  lastDelivery: string | null;
  daily: DailyPoint[];
}

export interface Meta {
  import: { source: string; importedAt: string; totalLines: number } | null;
  orderCount: number;
  issueCounts: Partial<Record<DataIssue['severity'], number>>;
  readyDateRange: { min: string | null; max: string | null };
  schedulers: { id: SchedulerId; label: string }[];
  baseline: Scenario;
}

export interface SimulationResult {
  scenario: Scenario;
  scheduler: SchedulerId;
  kpis: Kpis;
  computeMs: number;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `${res.status} ${res.statusText}`);
  return body as T;
}

export const api = {
  meta: () => request<Meta>('/api/meta'),
  orders: (s: SchedulerId) => request<OrderRow[]>(`/api/orders?scheduler=${s}`),
  order: (id: number, s: SchedulerId) => request<OrderDetail>(`/api/orders/${id}?scheduler=${s}`),
  issues: () => request<DataIssue[]>('/api/issues'),
  kpis: (s: SchedulerId) => request<Kpis>(`/api/kpis?scheduler=${s}`),
  simulate: (scheduler: SchedulerId, scenario: Partial<Scenario>, signal?: AbortSignal) =>
    request<SimulationResult>('/api/simulate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scheduler, scenario }),
      signal,
    }),
  reload: () => request<{ ok: true; orderCount: number }>('/api/reload', { method: 'POST' }),
};
