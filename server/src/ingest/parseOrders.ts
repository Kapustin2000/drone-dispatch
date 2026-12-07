import { addDays, isValidIsoDate } from '../domain/calendar.ts';
import { findPlace } from '../domain/geo.ts';
import type { DataIssue, IssueSeverity, Order } from '../domain/types.ts';

export const COLUMNS = [
  'external_order_id',
  'sku',
  'quantity',
  'unit_price',
  'currency',
  'ready_to_ship_date',
  'delivery_postcode',
] as const;
export type Column = (typeof COLUMNS)[number];
type Row = Record<Column, string>;

/** What a well-formed value of each column looks like. Used to re-align broken rows. */
const SHAPE: Record<Column, RegExp> = {
  external_order_id: /^[A-Z]+-\d+$/,
  sku: /^SKU-\d+$/,
  quantity: /^\d+$/,
  unit_price: /^\d+(\.\d+)?$/,
  currency: /^[A-Za-z]{3}$/,
  ready_to_ship_date: /^(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4})$/,
  delivery_postcode: /^\d{5}$/,
};

/** Columns we can live without: the order can still be shipped. */
const OPTIONAL: ReadonlySet<Column> = new Set(['unit_price', 'currency']);

export interface ParseOptions {
  maxQuantity: number;
}

export interface ParseResult {
  orders: Order[];
  issues: DataIssue[];
  totalLines: number;
}

/** Reasons a single field makes an order unplannable. */
export type ProblemCode = 'EMPTY_ID' | 'EMPTY_SKU' | 'BAD_QUANTITY' | 'OVER_CAPACITY' | 'BAD_DATE' | 'UNKNOWN_POSTCODE';

/** Ready dates further than this from the file's median are treated as typos (e.g. 2001 instead of 2026). */
export const MAX_DATE_DISTANCE_DAYS = 365;

function toRow(fields: string[]): Row {
  return Object.fromEntries(COLUMNS.map((c, i) => [c, fields[i] ?? ''])) as Row;
}

function matchesShape(row: Row, skip: ReadonlySet<Column> = new Set()): boolean {
  return COLUMNS.every((c) => skip.has(c) || SHAPE[c].test(row[c].trim()));
}

type Fix =
  | { row: Row; kind: 'EXTRA_FIELD'; value: string }
  | { row: Row; kind: 'DECIMAL_COMMA'; a: string; b: string }
  | { row: Row; kind: 'MISSING'; column: Column };

/** Candidate fixes for a row with the wrong number of fields. */
function alignmentCandidates(fields: string[]): Fix[] {
  const out: Fix[] = [];
  const n = COLUMNS.length;

  if (fields.length === n + 1) {
    // Trailing junk column, e.g. `…,50667,Berlin`
    out.push({ row: toRow(fields.slice(0, n)), kind: 'EXTRA_FIELD', value: fields[n] });
    // Decimal comma split the price: `171,15` → 171.15
    for (let i = 0; i < n; i++) {
      if (/^\d+$/.test(fields[i]) && /^\d+$/.test(fields[i + 1])) {
        const merged = [...fields.slice(0, i), `${fields[i]}.${fields[i + 1]}`, ...fields.slice(i + 2)];
        out.push({ row: toRow(merged), kind: 'DECIMAL_COMMA', a: fields[i], b: fields[i + 1] });
      }
    }
  }

  if (fields.length === n - 1) {
    // One column is missing: try every position.
    for (let k = 0; k < n; k++) {
      out.push({ row: toRow([...fields.slice(0, k), '', ...fields.slice(k)]), kind: 'MISSING', column: COLUMNS[k] });
    }
  }

  return out.filter((f) => matchesShape(f.row, f.kind === 'MISSING' ? new Set([f.column]) : undefined));
}

function normalizeKey(r: Row): string {
  return COLUMNS.map((c) => r[c].trim().toUpperCase()).join('|');
}

/** Identity of a row by meaning, not notation: `44.7` = `44.70`, `03.11.2026` = `2026-11-03`, `eur` = `EUR`. */
function canonicalKey(r: Row, readyDate: string): string {
  const num = (v: string) => (/^\d+(\.\d+)?$/.test(v) ? String(Number(v)) : v);
  return [r.external_order_id, r.sku.toUpperCase(), num(r.quantity), num(r.unit_price), r.currency.toUpperCase(), readyDate, r.delivery_postcode].join('|');
}

export function parseOrders(text: string, opts: ParseOptions): ParseResult {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const header = lines[0].split(',').map((h) => h.trim());
  if (header.join(',') !== COLUMNS.join(',')) {
    throw new Error(`Unexpected CSV header: ${lines[0]}`);
  }

  const issues: DataIssue[] = [];
  const candidates: { line: number; raw: string; key: string; order: Order }[] = [];
  /** Every version seen for an order id — including rows that were quarantined — to detect conflicts. */
  const allRowsById = new Map<string, Set<string>>();
  const register = (id: string | null, key: string) => {
    if (!id) return;
    const set = allRowsById.get(id) ?? new Set();
    set.add(key);
    allRowsById.set(id, set);
  };

  const issue = (line: number, raw: string, externalId: string | null, severity: IssueSeverity, code: string, params: DataIssue['params'], message: string) =>
    issues.push({ line, raw, externalId: externalId || null, severity, code, params, message });

  for (let i = 1; i < lines.length; i++) {
    const line = i + 1; // 1-based, header is line 1
    const raw = lines[i];
    if (raw.trim() === '') {
      if (i < lines.length - 1) issue(line, raw, null, 'skipped', 'EMPTY_LINE', {}, 'Empty line');
      continue;
    }

    const fields = raw.split(',').map((f) => f.trim());
    let row: Row;
    if (fields.length === COLUMNS.length) {
      row = toRow(fields);
    } else {
      const fixes = alignmentCandidates(fields);
      const guessId = fields.find((f) => SHAPE.external_order_id.test(f)) ?? null;
      const counts = { fields: fields.length, expected: COLUMNS.length };
      if (fixes.length !== 1) register(guessId, `unreadable line ${line}`);
      if (fixes.length === 0) {
        issue(line, raw, guessId, 'quarantined', 'MALFORMED_ROW', counts,
          `Wrong number of fields (${fields.length} instead of ${COLUMNS.length}); could not be repaired`);
        continue;
      }
      if (fixes.length > 1) {
        const columns = fixes.flatMap((f) => (f.kind === 'MISSING' ? [f.column] : []));
        issue(line, raw, guessId, 'quarantined', 'AMBIGUOUS_ROW', { ...counts, columns },
          `Wrong number of fields (${fields.length}); ambiguous which column is missing: ${columns.join(' / ')}`);
        continue;
      }
      const fix = fixes[0];
      const id = fix.row.external_order_id;
      if (fix.kind === 'MISSING' && !OPTIONAL.has(fix.column)) {
        register(id, normalizeKey(fix.row));
        issue(line, raw, id, 'quarantined', 'MISSING_FIELD', { column: fix.column }, `Missing field "${fix.column}"; the order cannot be planned`);
        continue;
      }
      if (fix.kind === 'MISSING') issue(line, raw, id, 'warning', 'MISSING_OPTIONAL_FIELD', { column: fix.column }, `Missing optional field "${fix.column}"`);
      if (fix.kind === 'EXTRA_FIELD') issue(line, raw, id, 'fixed', 'EXTRA_FIELD', { value: fix.value }, `Dropped extra field "${fix.value}"`);
      if (fix.kind === 'DECIMAL_COMMA') issue(line, raw, id, 'fixed', 'DECIMAL_COMMA', { a: fix.a, b: fix.b }, `Re-joined "${fix.a},${fix.b}" into ${fix.a}.${fix.b}`);
      row = fix.row;
    }

    const externalId = row.external_order_id;

    // ---- Field validation -------------------------------------------------
    const problems: { code: ProblemCode; value: string }[] = [];

    if (!externalId) problems.push({ code: 'EMPTY_ID', value: '' });
    if (!row.sku) problems.push({ code: 'EMPTY_SKU', value: '' });

    const qtyRaw = row.quantity;
    const quantity = /^\d+$/.test(qtyRaw) ? Number(qtyRaw) : NaN;
    if (!(quantity > 0)) problems.push({ code: 'BAD_QUANTITY', value: qtyRaw });
    else if (quantity > opts.maxQuantity) problems.push({ code: 'OVER_CAPACITY', value: String(quantity) });

    let readyDate = row.ready_to_ship_date;
    const dmy = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(readyDate);
    if (dmy) {
      const iso = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
      if (isValidIsoDate(iso)) {
        issue(line, raw, externalId, 'fixed', 'DATE_FORMAT', { from: readyDate, to: iso }, `Date "${readyDate}" converted to ${iso}`);
        readyDate = iso;
      }
    }
    if (!isValidIsoDate(readyDate)) problems.push({ code: 'BAD_DATE', value: row.ready_to_ship_date });

    const place = findPlace(row.delivery_postcode);
    if (!place) problems.push({ code: 'UNKNOWN_POSTCODE', value: row.delivery_postcode });

    if (problems.length) {
      register(externalId, normalizeKey(row));
      issue(line, raw, externalId, 'quarantined', 'INVALID_VALUE',
        { problems: problems.map((p) => `${p.code}:${p.value}`), maxQuantity: opts.maxQuantity },
        problems.map((p) => `${p.code}${p.value ? ` "${p.value}"` : ''}`).join('; '));
      continue;
    }

    let unitPrice: number | null = null;
    if (row.unit_price) {
      if (SHAPE.unit_price.test(row.unit_price)) unitPrice = Number(row.unit_price);
      else issue(line, raw, externalId, 'warning', 'INVALID_PRICE', { value: row.unit_price }, `Invalid price "${row.unit_price}"`);
    }

    let currency: string | null = row.currency.toUpperCase() || null;
    if (!currency) issue(line, raw, externalId, 'warning', 'MISSING_CURRENCY', {}, 'Currency is missing');
    else if (!/^[A-Z]{3}$/.test(currency)) {
      issue(line, raw, externalId, 'warning', 'INVALID_CURRENCY', { value: row.currency }, `Invalid currency "${row.currency}"`);
      currency = null;
    } else if (currency !== row.currency) {
      issue(line, raw, externalId, 'fixed', 'CURRENCY_CASE', { from: row.currency, to: currency }, `Currency "${row.currency}" → ${currency}`);
    }

    const key = canonicalKey(row, readyDate);
    register(externalId, key);
    candidates.push({
      line,
      raw,
      key,
      order: {
        id: line,
        externalId,
        sku: row.sku,
        quantity,
        unitPrice,
        currency,
        readyDate,
        postcode: row.delivery_postcode,
        city: place!.city,
      },
    });
  }

  // ---- Implausible dates ---------------------------------------------------
  // Judged against the file itself, not the clock: one typo like 2001-01-01 must not
  // stretch the planning horizon, and the check must give the same answer next year.
  const sortedDates = candidates.map((c) => c.order.readyDate).sort();
  const median = sortedDates[Math.floor(sortedDates.length / 2)];
  const lo = median ? addDays(median, -MAX_DATE_DISTANCE_DAYS) : '';
  const hi = median ? addDays(median, MAX_DATE_DISTANCE_DAYS) : '';
  const plausible = candidates.filter((c) => {
    if (c.order.readyDate >= lo && c.order.readyDate <= hi) return true;
    issue(c.line, c.raw, c.order.externalId, 'quarantined', 'DATE_OUT_OF_RANGE', { value: c.order.readyDate, from: lo, to: hi },
      `Ready date ${c.order.readyDate} is far outside the range of this file (${lo} … ${hi})`);
    return false;
  });

  // ---- Duplicate external ids ----------------------------------------------
  const orders: Order[] = [];
  const seenExact = new Map<string, number>();
  for (const c of plausible) {
    const versions = allRowsById.get(c.order.externalId)!;
    if (versions.size > 1) {
      issue(c.line, c.raw, c.order.externalId, 'quarantined', 'DUPLICATE_ID_CONFLICT', { id: c.order.externalId, variants: versions.size },
        `Order id ${c.order.externalId} appears in ${versions.size} different versions; unclear which one is right`);
      continue;
    }
    const key = c.key;
    const first = seenExact.get(key);
    if (first !== undefined) {
      issue(c.line, c.raw, c.order.externalId, 'skipped', 'DUPLICATE_EXACT', { of: first }, `Exact copy of line ${first}`);
      continue;
    }
    seenExact.set(key, c.line);
    orders.push(c.order);
  }

  issues.sort((a, b) => a.line - b.line);
  // Data lines only: header and a trailing newline do not count.
  const dataLines = lines.length - 1 - (lines[lines.length - 1].trim() === '' ? 1 : 0);
  return { orders, issues, totalLines: dataLines };
}
