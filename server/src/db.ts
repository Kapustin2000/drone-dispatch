import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DataIssue, Order, OrderPlan, Plan, Scenario, SchedulerId, Trip } from './domain/types.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  total_lines INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  external_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price REAL,
  currency TEXT,
  ready_date TEXT NOT NULL,
  postcode TEXT NOT NULL,
  city TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_external_id ON orders(external_id);
CREATE TABLE IF NOT EXISTS data_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  line INTEGER NOT NULL,
  external_id TEXT,
  severity TEXT NOT NULL,
  code TEXT NOT NULL,
  params_json TEXT NOT NULL,
  message TEXT NOT NULL,
  raw TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plans (
  scheduler TEXT NOT NULL,
  scenario_id TEXT NOT NULL,
  scenario_json TEXT NOT NULL,
  planned_at TEXT NOT NULL,
  unplanned_json TEXT NOT NULL,
  PRIMARY KEY (scheduler, scenario_id)
);
CREATE TABLE IF NOT EXISTS order_plans (
  scheduler TEXT NOT NULL,
  scenario_id TEXT NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  ship_date TEXT NOT NULL,
  ship_min INTEGER,
  delivery_date TEXT NOT NULL,
  delivery_min INTEGER,
  deadline TEXT NOT NULL,
  on_time INTEGER NOT NULL,
  delay_working_days INTEGER NOT NULL,
  trip_id TEXT,
  drone_id INTEGER,
  PRIMARY KEY (scheduler, scenario_id, order_id)
);
CREATE TABLE IF NOT EXISTS trips (
  scheduler TEXT NOT NULL,
  scenario_id TEXT NOT NULL,
  id TEXT NOT NULL,
  drone_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  depart_min INTEGER NOT NULL,
  return_min INTEGER NOT NULL,
  km INTEGER NOT NULL,
  units INTEGER NOT NULL,
  stops_json TEXT NOT NULL,
  PRIMARY KEY (scheduler, scenario_id, id)
);
`;

export class Db {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
  }

  private tx(fn: () => void) {
    this.db.exec('BEGIN');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Replace the import and its plans atomically. */
  replaceAll(source: string, totalLines: number, orders: Order[], issues: DataIssue[], plans: Plan[]) {
    this.tx(() => {
      this.writeImport(source, totalLines, orders, issues);
      for (const p of plans) this.writePlan(p);
    });
  }

  private writeImport(source: string, totalLines: number, orders: Order[], issues: DataIssue[]) {
    {
      this.db.exec('DELETE FROM trips; DELETE FROM order_plans; DELETE FROM plans; DELETE FROM data_issues; DELETE FROM orders; DELETE FROM imports;');
      this.db.prepare('INSERT INTO imports (source, imported_at, total_lines) VALUES (?, ?, ?)').run(source, new Date().toISOString(), totalLines);
      const ins = this.db.prepare(
        'INSERT INTO orders (id, external_id, sku, quantity, unit_price, currency, ready_date, postcode, city) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const o of orders) ins.run(o.id, o.externalId, o.sku, o.quantity, o.unitPrice, o.currency, o.readyDate, o.postcode, o.city);
      const insIssue = this.db.prepare('INSERT INTO data_issues (line, external_id, severity, code, params_json, message, raw) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const i of issues) insIssue.run(i.line, i.externalId, i.severity, i.code, JSON.stringify(i.params), i.message, i.raw);
    }
  }

  private writePlan(plan: Plan) {
    const key = [plan.scheduler, plan.scenario.id] as const;
    {
      for (const t of ['plans', 'order_plans', 'trips']) {
        this.db.prepare(`DELETE FROM ${t} WHERE scheduler = ? AND scenario_id = ?`).run(...key);
      }
      this.db
        .prepare('INSERT INTO plans (scheduler, scenario_id, scenario_json, planned_at, unplanned_json) VALUES (?, ?, ?, ?, ?)')
        .run(...key, JSON.stringify(plan.scenario), new Date().toISOString(), JSON.stringify(plan.unplanned));
      const insOp = this.db.prepare(
        `INSERT INTO order_plans (scheduler, scenario_id, order_id, ship_date, ship_min, delivery_date, delivery_min, deadline, on_time, delay_working_days, trip_id, drone_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const p of plan.orders) {
        insOp.run(...key, p.orderId, p.shipDate, p.shipMin, p.deliveryDate, p.deliveryMin, p.deadline, p.onTime ? 1 : 0, p.delayWorkingDays, p.tripId, p.droneId);
      }
      const insTrip = this.db.prepare(
        'INSERT INTO trips (scheduler, scenario_id, id, drone_id, date, depart_min, return_min, km, units, stops_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const t of plan.trips) insTrip.run(...key, t.id, t.droneId, t.date, t.departMin, t.returnMin, t.km, t.units, JSON.stringify(t.stops));
    }
  }

  importInfo(): { source: string; importedAt: string; totalLines: number } | null {
    const r = this.db.prepare('SELECT source, imported_at, total_lines FROM imports LIMIT 1').get() as Record<string, unknown> | undefined;
    return r ? { source: String(r.source), importedAt: String(r.imported_at), totalLines: Number(r.total_lines) } : null;
  }

  orders(): Order[] {
    return (this.db.prepare('SELECT * FROM orders ORDER BY id').all() as Record<string, unknown>[]).map(rowToOrder);
  }

  issues(): DataIssue[] {
    return (this.db.prepare('SELECT * FROM data_issues ORDER BY line, id').all() as Record<string, unknown>[]).map((r) => ({
      line: Number(r.line),
      externalId: (r.external_id as string | null) ?? null,
      severity: r.severity as DataIssue['severity'],
      code: String(r.code),
      params: JSON.parse(String(r.params_json)),
      message: String(r.message),
      raw: String(r.raw),
    }));
  }

  loadPlan(scheduler: SchedulerId, scenarioId: string): Plan | null {
    const head = this.db.prepare('SELECT * FROM plans WHERE scheduler = ? AND scenario_id = ?').get(scheduler, scenarioId) as
      | Record<string, unknown>
      | undefined;
    if (!head) return null;
    const orders = (
      this.db.prepare('SELECT * FROM order_plans WHERE scheduler = ? AND scenario_id = ? ORDER BY order_id').all(scheduler, scenarioId) as Record<string, unknown>[]
    ).map(
      (r): OrderPlan => ({
        orderId: Number(r.order_id),
        shipDate: String(r.ship_date),
        shipMin: r.ship_min === null ? null : Number(r.ship_min),
        deliveryDate: String(r.delivery_date),
        deliveryMin: r.delivery_min === null ? null : Number(r.delivery_min),
        deadline: String(r.deadline),
        onTime: r.on_time === 1,
        delayWorkingDays: Number(r.delay_working_days),
        tripId: (r.trip_id as string | null) ?? null,
        droneId: r.drone_id === null ? null : Number(r.drone_id),
      }),
    );
    const trips = (
      this.db.prepare('SELECT * FROM trips WHERE scheduler = ? AND scenario_id = ? ORDER BY date, depart_min, drone_id').all(scheduler, scenarioId) as Record<string, unknown>[]
    ).map(
      (r): Trip => ({
        id: String(r.id),
        droneId: Number(r.drone_id),
        date: String(r.date),
        departMin: Number(r.depart_min),
        returnMin: Number(r.return_min),
        km: Number(r.km),
        units: Number(r.units),
        stops: JSON.parse(String(r.stops_json)),
      }),
    );
    return {
      scheduler,
      scenario: JSON.parse(String(head.scenario_json)) as Scenario,
      orders,
      trips,
      unplanned: JSON.parse(String(head.unplanned_json)),
    };
  }
}

function rowToOrder(r: Record<string, unknown>): Order {
  return {
    id: Number(r.id),
    externalId: String(r.external_id),
    sku: String(r.sku),
    quantity: Number(r.quantity),
    unitPrice: r.unit_price === null ? null : Number(r.unit_price),
    currency: (r.currency as string | null) ?? null,
    readyDate: String(r.ready_date),
    postcode: String(r.postcode),
    city: String(r.city),
  };
}
