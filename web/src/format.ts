const weekdayFmt = new Map<string, Intl.DateTimeFormat>();

function weekday(d: string, locale: string): string {
  let f = weekdayFmt.get(locale);
  if (!f) weekdayFmt.set(locale, (f = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })));
  const [y, m, day] = d.split('-').map(Number);
  return f.format(new Date(Date.UTC(y, m - 1, day)));
}

/** `2026-11-09` → `09.11 Mon` (weekday in the UI language). */
export function fmtDate(d: string, locale: string): string {
  const [, m, day] = d.split('-');
  return `${day}.${m} ${weekday(d, locale)}`;
}

export function fmtDateShort(d: string): string {
  const [, m, day] = d.split('-');
  return `${day}.${m}`;
}

export const fmtInt = (n: number, locale: string) => n.toLocaleString(locale);
export const fmtNum = (x: number, locale: string, digits = 1) =>
  x.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits });
export const fmtPct = (x: number, locale: string, digits = 1) => `${fmtNum(x * 100, locale, digits)}%`;

export function fmtMoney(price: number | null, currency: string | null, locale: string) {
  if (price === null) return '—';
  return `${price.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency ?? ''}`.trim();
}
