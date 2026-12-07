import Holidays from 'date-holidays';
import type { DateStr, Scenario } from './types.ts';

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Strict calendar-date validation: rejects 2026-13-01, 2026-02-30, ... */
export function isValidIsoDate(s: string): boolean {
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function toUtc(d: DateStr): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

function fromUtc(dt: Date): DateStr {
  return dt.toISOString().slice(0, 10);
}

export function addDays(d: DateStr, n: number): DateStr {
  const dt = toUtc(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fromUtc(dt);
}

/** 0 = Sunday … 6 = Saturday */
export function dayOfWeek(d: DateStr): number {
  return toUtc(d).getUTCDay();
}

export function isWeekend(d: DateStr): boolean {
  const w = dayOfWeek(d);
  return w === 0 || w === 6;
}

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export class WorkCalendar {
  readonly region: string;
  private readonly hd: Holidays;
  private readonly byYear = new Map<number, Map<DateStr, string>>();

  constructor(region: string) {
    this.region = region;
    this.hd = new Holidays('DE', region);
  }

  holidayName(d: DateStr): string | null {
    const year = Number(d.slice(0, 4));
    let map = this.byYear.get(year);
    if (!map) {
      map = new Map();
      for (const h of this.hd.getHolidays(year)) {
        if (h.type === 'public') map.set(h.date.slice(0, 10), h.name);
      }
      this.byYear.set(year, map);
    }
    return map.get(d) ?? null;
  }

  isWorkingDay(d: DateStr): boolean {
    return !isWeekend(d) && this.holidayName(d) === null;
  }

  /** First working day on or after `d`. */
  nextWorkingDay(d: DateStr): DateStr {
    let cur = d;
    while (!this.isWorkingDay(cur)) cur = addDays(cur, 1);
    return cur;
  }

  /** `d` + n working days (the start day itself is not counted). */
  addWorkingDays(d: DateStr, n: number): DateStr {
    let cur = d;
    let left = n;
    while (left > 0) {
      cur = addDays(cur, 1);
      if (this.isWorkingDay(cur)) left--;
    }
    return cur;
  }

  /** Working days in (from, to]; 0 when to <= from. */
  workingDaysBetween(from: DateStr, to: DateStr): number {
    let n = 0;
    for (let cur = addDays(from, 1); cur <= to; cur = addDays(cur, 1)) {
      if (this.isWorkingDay(cur)) n++;
    }
    return n;
  }

  /** Can drones fly on this day under the scenario's rules? */
  isFlightDay(d: DateStr, s: Pick<Scenario, 'flyOnWeekends' | 'flyOnHolidays'>): boolean {
    if (!s.flyOnWeekends && isWeekend(d)) return false;
    if (!s.flyOnHolidays && this.holidayName(d) !== null) return false;
    return true;
  }
}
