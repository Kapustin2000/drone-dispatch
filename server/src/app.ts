import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import Holidays from 'date-holidays';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Db } from './db.ts';
import { BASELINE_SCENARIO, type Order, type Plan, type Scenario, type Scheduler, type SchedulerId } from './domain/types.ts';
import { allDestinations, FACTORY } from './domain/geo.ts';
import { parseOrders } from './ingest/parseOrders.ts';
import { computeKpis } from './scheduling/kpis.ts';
import { optimizingScheduler } from './scheduling/optimizer.ts';
import { placeholderScheduler } from './scheduling/placeholder.ts';

export const SCHEDULERS: Record<SchedulerId, Scheduler> = {
  placeholder: placeholderScheduler,
  optimizer: optimizingScheduler,
};

export interface AppOptions {
  csvPath: string;
  db: Db;
  staticDir?: string;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Ingests the CSV and (re)builds the official plans. Plans are kept in memory and in SQLite. */
export class ShippingService {
  private readonly csvPath: string;
  private readonly db: Db;
  orders: Order[] = [];
  private plans = new Map<SchedulerId, Plan>();

  constructor(csvPath: string, db: Db) {
    this.csvPath = csvPath;
    this.db = db;
  }

  /**
   * Parse, plan, then persist everything in one transaction. In-memory state changes only
   * after the commit, so a failing planner can never pair new orders with old plans.
   */
  reload() {
    const text = readFileSync(this.csvPath, 'utf8');
    const res = parseOrders(text, { maxQuantity: BASELINE_SCENARIO.droneCapacity });
    const plans = Object.values(SCHEDULERS).map((s) => s.plan(res.orders, BASELINE_SCENARIO));
    this.db.replaceAll(basename(this.csvPath), res.totalLines, res.orders, res.issues, plans);
    this.orders = this.db.orders();
    const next = new Map<SchedulerId, Plan>();
    for (const p of plans) next.set(p.scheduler, this.db.loadPlan(p.scheduler, BASELINE_SCENARIO.id)!);
    this.plans = next;
  }

  plan(id: SchedulerId): Plan {
    const p = this.plans.get(id);
    if (!p) throw new HttpError(404, `No plan for scheduler ${id}`);
    return p;
  }
}

function schedulerParam(req: Request): SchedulerId {
  const v = (req.query.scheduler ?? req.body?.scheduler ?? 'optimizer') as string;
  if (typeof v !== 'string' || !Object.hasOwn(SCHEDULERS, v)) throw new HttpError(400, `Unknown scheduler "${v}"`);
  return v as SchedulerId;
}

const GERMAN_STATES = new Set(Object.keys(new Holidays().getStates('DE') ?? {}));

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export function validateScenario(input: unknown): Scenario {
  const s = { ...BASELINE_SCENARIO, id: 'what-if', name: 'What-if', ...(typeof input === 'object' && input ? input : {}) } as Scenario;
  const errors: string[] = [];
  const intIn = (k: keyof Scenario, min: number, max: number) => {
    const v = s[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) errors.push(`${k} must be a whole number in [${min}, ${max}]`);
  };
  intIn('drones', 1, 100);
  intIn('droneCapacity', 1, 10_000);
  intIn('speedKmh', 10, 1_000);
  intIn('unloadMin', 0, 240);
  intIn('reloadMin', 0, 240);
  intIn('promiseWorkingDays', 1, 60);
  if (!HHMM.test(s.flightStart) || !HHMM.test(s.flightEnd)) errors.push('flightStart/flightEnd must be HH:MM');
  else if (s.flightStart >= s.flightEnd) errors.push('flightStart must be before flightEnd');
  if (typeof s.flyOnWeekends !== 'boolean' || typeof s.flyOnHolidays !== 'boolean') errors.push('flyOnWeekends/flyOnHolidays must be boolean');
  if (typeof s.holidayRegion !== 'string' || !GERMAN_STATES.has(s.holidayRegion)) errors.push(`holidayRegion must be one of ${[...GERMAN_STATES].join(', ')}`);
  if (errors.length) throw new HttpError(400, errors.join('; '));
  return s;
}

export function createApp({ csvPath, db, staticDir }: AppOptions) {
  const service = new ShippingService(csvPath, db);
  service.reload();

  const app = express();
  app.use(express.json());

  app.get('/api/meta', (_req, res) => {
    const dates = service.orders.map((o) => o.readyDate).sort();
    const issues = db.issues();
    const bySeverity = issues.reduce<Record<string, number>>((acc, i) => ((acc[i.severity] = (acc[i.severity] ?? 0) + 1), acc), {});
    res.json({
      import: db.importInfo(),
      orderCount: service.orders.length,
      issueCounts: bySeverity,
      readyDateRange: { min: dates[0] ?? null, max: dates[dates.length - 1] ?? null },
      schedulers: Object.values(SCHEDULERS).map((s) => ({ id: s.id, label: s.label })),
      baseline: BASELINE_SCENARIO,
      factory: FACTORY,
      destinations: allDestinations(),
    });
  });

  app.get('/api/orders', (req, res) => {
    const plan = service.plan(schedulerParam(req));
    const byOrder = new Map(plan.orders.map((p) => [p.orderId, p]));
    res.json(service.orders.map((o) => ({ ...o, plan: byOrder.get(o.id) ?? null })));
  });

  app.get('/api/orders/:id', (req, res) => {
    const id = Number(req.params.id);
    const order = service.orders.find((o) => o.id === id);
    if (!order) throw new HttpError(404, `Order ${req.params.id} not found`);
    const plan = service.plan(schedulerParam(req));
    const orderPlan = plan.orders.find((p) => p.orderId === id) ?? null;
    const trip = orderPlan?.tripId ? (plan.trips.find((t) => t.id === orderPlan.tripId) ?? null) : null;
    const extById = new Map(service.orders.map((o) => [o.id, o.externalId]));
    res.json({
      order,
      plan: orderPlan,
      trip: trip && {
        ...trip,
        stops: trip.stops.map((s) => ({ ...s, externalIds: s.orderIds.map((i) => extById.get(i)) })),
      },
    });
  });

  app.get('/api/trips', (req, res) => {
    const plan = service.plan(schedulerParam(req));
    const date = req.query.date as string | undefined;
    res.json(date ? plan.trips.filter((t) => t.date === date) : plan.trips);
  });

  app.get('/api/issues', (_req, res) => {
    res.json(db.issues());
  });

  app.get('/api/kpis', (req, res) => {
    res.json(computeKpis(service.plan(schedulerParam(req)), service.orders));
  });

  app.post('/api/simulate', (req, res) => {
    const scheduler = SCHEDULERS[schedulerParam(req)];
    const scenario = validateScenario(req.body?.scenario);
    const started = performance.now();
    const plan = scheduler.plan(service.orders, scenario);
    res.json({
      scenario,
      scheduler: scheduler.id,
      kpis: computeKpis(plan, service.orders),
      computeMs: Math.round(performance.now() - started),
    });
  });

  app.post('/api/reload', (_req, res) => {
    service.reload();
    res.json({ ok: true, orderCount: service.orders.length });
  });

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  if (staticDir && existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile('index.html', { root: staticDir }));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // HttpError, or a 4xx from a middleware (e.g. malformed JSON body → 400).
    const fromMiddleware = (err as { status?: unknown })?.status;
    const status = err instanceof HttpError ? err.status : typeof fromMiddleware === 'number' && fromMiddleware >= 400 && fromMiddleware < 500 ? fromMiddleware : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  });

  return app;
}
