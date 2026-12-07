import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { Db } from './db.ts';

describe('HTTP API', () => {
  let base = '';
  let close = () => {};

  before(async () => {
    const app = createApp({ csvPath: resolve(import.meta.dirname, '../../data/sample-orders.csv'), db: new Db(':memory:') });
    const server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  after(() => close());

  const simulate = (body: string, query = '') =>
    fetch(`${base}/api/simulate${query}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });

  it('serves orders with plans for both schedulers', async () => {
    for (const s of ['placeholder', 'optimizer']) {
      const rows = (await (await fetch(`${base}/api/orders?scheduler=${s}`)).json()) as { plan: unknown }[];
      assert.ok(rows.length > 1900);
      assert.ok(rows.every((r) => r.plan !== null));
    }
  });

  it('rejects unknown or inherited scheduler names with 400', async () => {
    for (const name of ['nope', 'toString', '__proto__']) {
      const res = await simulate('{}', `?scheduler=${name}`);
      assert.equal(res.status, 400, name);
    }
  });

  it('rejects fractional numbers and unknown holiday regions', async () => {
    assert.equal((await simulate(JSON.stringify({ scenario: { drones: 2.5 } }))).status, 400);
    assert.equal((await simulate(JSON.stringify({ scenario: { reloadMin: 7.5 } }))).status, 400);
    assert.equal((await simulate(JSON.stringify({ scenario: { holidayRegion: 'XX' } }))).status, 400);
    assert.equal((await simulate(JSON.stringify({ scenario: { flightStart: '18:00', flightEnd: '08:00' } }))).status, 400);
  });

  it('answers malformed JSON with 400, not 500', async () => {
    assert.equal((await simulate('{ not json')).status, 400);
  });

  it('simulates a valid scenario', async () => {
    const res = await simulate(JSON.stringify({ scenario: { drones: 4, flightEnd: '22:00' } }));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { kpis: { onTimeRate: number } };
    assert.ok(body.kpis.onTimeRate > 0.99);
  });

  it('reload keeps orders and plans consistent', async () => {
    assert.equal((await fetch(`${base}/api/reload`, { method: 'POST' })).status, 200);
    const rows = (await (await fetch(`${base}/api/orders?scheduler=optimizer`)).json()) as { id: number; plan: { orderId: number } | null }[];
    assert.ok(rows.every((r) => r.plan?.orderId === r.id));
  });
});
