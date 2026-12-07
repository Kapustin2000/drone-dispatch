/**
 * Generates a synthetic order export with realistic volume and deliberately
 * broken rows, so the importer's repair/quarantine logic has something to do.
 *
 *   node scripts/generate-sample-orders.ts [rows=2000] [seed=42] > ../data/sample-orders.csv
 *
 * Deterministic for a given seed.
 */
import { addDays } from '../src/domain/calendar.ts';
import { allDestinations } from '../src/domain/geo.ts';

const rows = Number(process.argv[2] ?? 2000);
let seed = Number(process.argv[3] ?? 42) >>> 0;

// mulberry32
function rand(): number {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

const HEADER = 'external_order_id,sku,quantity,unit_price,currency,ready_to_ship_date,delivery_postcode';
const postcodes = allDestinations().map((p) => p.postcode);
const START = '2026-11-02';
const DAYS = 41;

type Fields = [string, string, string, string, string, string, string];

const clean: Fields[] = [];
for (let i = 1; i <= rows; i++) {
  clean.push([
    `ORD-${String(i).padStart(5, '0')}`,
    `SKU-${int(10400, 10480)}`,
    String(int(1, 48)),
    (int(1500, 25000) / 100).toFixed(2),
    rand() < 0.92 ? 'EUR' : 'CHF',
    addDays(START, int(0, DAYS - 1)),
    pick(postcodes),
  ]);
}

// ---- Inject the kinds of damage seen in real exports ------------------------
const lines: string[] = clean.map((f) => f.join(','));
const used = new Set<number>([0]);
const victim = () => {
  let i: number;
  do i = int(1, lines.length - 1);
  while (used.has(i));
  used.add(i);
  return i;
};
const mutate = (fn: (f: Fields) => string, times: number) => {
  for (let k = 0; k < times; k++) {
    const i = victim();
    lines[i] = fn(lines[i].split(',') as Fields);
  }
};

mutate((f) => [...f, 'Berlin'].join(','), 4); // trailing junk column
mutate((f) => { f[3] = f[3].replace('.', ','); return f.join(','); }, 6); // decimal comma splits the price
mutate((f) => f.filter((_, j) => j !== 1).join(','), 1); // missing SKU
mutate((f) => f.filter((_, j) => j !== 5).join(','), 1); // missing date
mutate((f) => { f[3] = String(Math.round(Number(f[3]))); return f.filter((_, j) => j !== 3).join(','); }, 1); // missing price → ambiguous
mutate((f) => { f[2] = pick(['ten', 'x', '1.5', '-5', '0', '-1', '12.7']); return f.join(','); }, 11); // bad quantity
mutate((f) => { f[5] = '2026-13-01'; return f.join(','); }, 9); // impossible date
mutate((f) => { const [y, m, d] = f[5].split('-'); f[5] = `${d}.${m}.${y}`; return f.join(','); }, 2); // DD.MM.YYYY
mutate((f) => { f[4] = 'eur'; return f.join(','); }, 6); // lowercase currency
mutate((f) => { f[4] = ''; return f.join(','); }, 2); // missing currency
mutate((f) => { f[0] = ''; return f.join(','); }, 4); // missing id

// Exact duplicates and conflicting duplicates of existing ids.
for (let k = 0; k < 3; k++) lines.push(lines[victim()]);
for (let k = 0; k < 3; k++) {
  const src = lines[victim()].split(',') as Fields;
  for (let c = 0; c < int(1, 3); c++) {
    lines.push([src[0], `SKU-${int(10400, 10480)}`, String(int(1, 48)), (int(1500, 25000) / 100).toFixed(2), 'EUR', addDays(START, int(0, DAYS - 1)), pick(postcodes)].join(','));
  }
}

// Empty lines in the middle of the file.
lines.splice(int(100, 900), 0, '');
lines.splice(int(1000, 1800), 0, '');

process.stdout.write('﻿' + [HEADER, ...lines].join('\r\n') + '\r\n');
