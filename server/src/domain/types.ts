/** Calendar date in local (Europe/Berlin) time, `YYYY-MM-DD`. */
export type DateStr = string;
/** Minutes since local midnight of a given date. */
export type Minutes = number;

export interface Order {
  id: number; // internal id = CSV line number (external ids are not unique in the source)
  externalId: string;
  sku: string;
  quantity: number;
  unitPrice: number | null;
  currency: string | null;
  readyDate: DateStr;
  postcode: string;
  city: string;
}

export type IssueSeverity = 'fixed' | 'warning' | 'quarantined' | 'skipped';

/** Machine-readable reason; the UI renders it in the user's language from `code` + `params`. */
export interface DataIssue {
  line: number;
  externalId: string | null;
  severity: IssueSeverity;
  code: string;
  params: Record<string, string | number | string[]>;
  message: string; // English fallback
  raw: string;
}

/** Company rules the planner works with. Everything a CEO might want to play with. */
export interface Scenario {
  id: string;
  name: string;
  flightStart: string; // 'HH:MM'
  flightEnd: string; // 'HH:MM'
  flyOnWeekends: boolean;
  flyOnHolidays: boolean;
  drones: number;
  droneCapacity: number;
  speedKmh: number;
  unloadMin: number;
  reloadMin: number;
  promiseWorkingDays: number;
  holidayRegion: string; // e.g. 'NW' (German state code)
}

export const BASELINE_SCENARIO: Scenario = {
  id: 'baseline',
  name: 'Baseline (08–18, weekdays)',
  flightStart: '08:00',
  flightEnd: '18:00',
  flyOnWeekends: false,
  flyOnHolidays: false,
  drones: 10,
  droneCapacity: 200,
  speedKmh: 100,
  unloadMin: 10,
  reloadMin: 30,
  promiseWorkingDays: 5,
  holidayRegion: 'NW',
};

export interface TripStop {
  postcode: string;
  city: string;
  arriveDate: DateStr;
  arriveMin: Minutes;
  orderIds: number[];
  units: number;
}

export interface Trip {
  id: string;
  droneId: number;
  date: DateStr;
  departMin: Minutes;
  returnMin: Minutes;
  km: number;
  units: number;
  stops: TripStop[];
}

export interface OrderPlan {
  orderId: number;
  shipDate: DateStr;
  shipMin: Minutes | null; // null = planner works at day granularity
  deliveryDate: DateStr;
  deliveryMin: Minutes | null;
  deadline: DateStr; // last day to meet the promise
  onTime: boolean;
  delayWorkingDays: number; // 0 when on time
  tripId: string | null;
  droneId: number | null;
}

export interface Plan {
  scheduler: SchedulerId;
  scenario: Scenario;
  orders: OrderPlan[];
  trips: Trip[];
  unplanned: number[]; // order ids the planner could not place
}

export type SchedulerId = 'placeholder' | 'optimizer';

export interface Scheduler {
  id: SchedulerId;
  label: string;
  plan(orders: Order[], scenario: Scenario): Plan;
}
