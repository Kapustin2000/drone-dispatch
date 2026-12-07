import { useEffect, useMemo, useState } from 'react';
import { api, type OrderDetail, type OrderRow, type Scenario, type SchedulerId } from '../api';
import { fmtDate, fmtInt, fmtMoney, fmtPct } from '../format';
import { useI18n } from '../i18n';
import { hhmm, STATUS_ICON, STATUS_ORDER, statusAt, type Status } from '../status';

const PAGE = 50;
type SortKey = 'externalId' | 'readyDate' | 'ship' | 'delivery' | 'city' | 'quantity';

function StatusBadge({ status }: { status: Status }) {
  const { t } = useI18n();
  return (
    <span className={`badge badge-${status}`}>
      <span aria-hidden>{STATUS_ICON[status]}</span> {t(`status.${status}`)}
    </span>
  );
}

function useWhen() {
  const { locale } = useI18n();
  return (date: string, min: number | null) => `${fmtDate(date, locale)}${min === null ? '' : ` ${hhmm(min)}`}`;
}

export function OrdersPage({ scheduler, asOf, rules }: { scheduler: SchedulerId; asOf: string; rules: Scenario }) {
  const { t, locale } = useI18n();
  const when = useWhen();
  const [rows, setRows] = useState<OrderRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Status | 'all'>('all');
  const [city, setCity] = useState('all');
  const [onlyLate, setOnlyLate] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'readyDate', dir: 1 });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    setRows(null);
    api.orders(scheduler).then(setRows, (e: Error) => setError(e.message));
  }, [scheduler]);

  const withStatus = useMemo(() => (rows ?? []).map((r) => ({ ...r, status: statusAt(r, asOf) })), [rows, asOf]);

  const counts = useMemo(() => {
    const c: Record<Status, number> = { pending: 0, ready: 0, in_transit: 0, delivered: 0, unplanned: 0 };
    for (const r of withStatus) c[r.status]++;
    return c;
  }, [withStatus]);

  const cities = useMemo(() => [...new Set((rows ?? []).map((r) => r.city))].sort(), [rows]);
  const late = withStatus.filter((r) => r.plan && !r.plan.onTime).length;

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const key = (r: (typeof withStatus)[number]): string | number => {
      switch (sort.key) {
        case 'ship': return r.plan ? `${r.plan.shipDate}${String(r.plan.shipMin ?? 0).padStart(4, '0')}` : '~';
        case 'delivery': return r.plan ? `${r.plan.deliveryDate}${String(r.plan.deliveryMin ?? 0).padStart(4, '0')}` : '~';
        default: return r[sort.key];
      }
    };
    return withStatus
      .filter((r) => status === 'all' || r.status === status)
      .filter((r) => city === 'all' || r.city === city)
      .filter((r) => !onlyLate || (r.plan && !r.plan.onTime))
      .filter((r) => !needle || r.externalId.toLowerCase().includes(needle) || r.sku.toLowerCase().includes(needle) || r.city.toLowerCase().includes(needle) || r.postcode.includes(needle))
      .sort((a, b) => {
        const ka = key(a), kb = key(b);
        return (ka < kb ? -1 : ka > kb ? 1 : a.id - b.id) * sort.dir;
      });
  }, [withStatus, q, status, city, onlyLate, sort]);

  useEffect(() => setPage(0), [q, status, city, onlyLate, sort]);

  if (error) return <div className="banner banner-error">{t('common.error')}: {error}</div>;
  if (!rows) return <div className="loading">{t('orders.loading')}</div>;

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const visible = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const th = (key: SortKey, label: string) => (
    <th aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button className="th-btn" onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : 1 }))}>
        {label} {sort.key === key ? (sort.dir === 1 ? '▲' : '▼') : ''}
      </button>
    </th>
  );

  return (
    <div className={`orders-layout ${selected !== null ? 'with-detail' : ''}`}>
      <section>
        <div className="tiles">
          <button className={`tile ${status === 'all' ? 'active' : ''}`} onClick={() => setStatus('all')}>
            <span className="tile-label">{t('orders.total')}</span>
            <span className="tile-value">{fmtInt(rows.length, locale)}</span>
          </button>
          {STATUS_ORDER.filter((s) => s !== 'unplanned' || counts.unplanned > 0).map((s) => (
            <button key={s} className={`tile ${status === s ? 'active' : ''}`} onClick={() => setStatus(status === s ? 'all' : s)}>
              <span className="tile-label"><StatusBadge status={s} /></span>
              <span className="tile-value">{fmtInt(counts[s], locale)}</span>
            </button>
          ))}
          <button className={`tile ${onlyLate ? 'active' : ''}`} onClick={() => setOnlyLate(!onlyLate)}>
            <span className="tile-label">{t('orders.promise', { n: rules.promiseWorkingDays })}</span>
            <span className="tile-value">{fmtPct(rows.length ? (rows.length - late - counts.unplanned) / rows.length : 0, locale)}</span>
            <span className="tile-sub">{late > 0 ? t('orders.lateCount', { n: fmtInt(late, locale) }) : t('orders.allOnTime')}</span>
          </button>
        </div>

        <div className="filters">
          <input type="search" placeholder={t('orders.search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('orders.search')} />
          <select value={status} onChange={(e) => setStatus(e.target.value as Status | 'all')} aria-label={t('col.status')}>
            <option value="all">{t('orders.allStatuses')}</option>
            {STATUS_ORDER.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
          </select>
          <select value={city} onChange={(e) => setCity(e.target.value)} aria-label={t('col.city')}>
            <option value="all">{t('orders.allCities')}</option>
            {cities.map((c) => <option key={c}>{c}</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={onlyLate} onChange={(e) => setOnlyLate(e.target.checked)} /> {t('orders.onlyLate')}</label>
          <span className="muted small grow-right">{t('orders.found', { n: fmtInt(filtered.length, locale) })}</span>
        </div>

        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                {th('externalId', t('col.order'))}
                <th>{t('col.sku')}</th>
                {th('quantity', t('col.qty'))}
                {th('city', t('col.city'))}
                {th('readyDate', t('col.ready'))}
                {th('ship', t('col.ship'))}
                {th('delivery', t('col.delivery'))}
                <th>{t('col.deadline')}</th>
                <th>{t('col.status')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className={selected === r.id ? 'selected' : ''} onClick={() => setSelected(r.id)} tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && setSelected(r.id)}>
                  <td className="mono">{r.externalId}</td>
                  <td className="mono muted">{r.sku}</td>
                  <td className="num">{r.quantity}</td>
                  <td>{r.city} <span className="muted small">{r.postcode}</span></td>
                  <td>{fmtDate(r.readyDate, locale)}</td>
                  <td>{r.plan ? when(r.plan.shipDate, r.plan.shipMin) : '—'}</td>
                  <td>{r.plan ? when(r.plan.deliveryDate, r.plan.deliveryMin) : '—'}</td>
                  <td>
                    {r.plan ? fmtDate(r.plan.deadline, locale) : '—'}{' '}
                    {r.plan && !r.plan.onTime && <span className="pill pill-critical">{t('orders.lateBadge', { n: r.plan.delayWorkingDays })}</span>}
                  </td>
                  <td><StatusBadge status={r.status} /></td>
                </tr>
              ))}
              {visible.length === 0 && <tr><td colSpan={9} className="empty">{t('orders.empty')}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <button className="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>{t('pager.prev')}</button>
          <span className="muted small">{t('pager.page', { p: page + 1, n: pages })}</span>
          <button className="ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>{t('pager.next')}</button>
        </div>
      </section>

      {selected !== null && <OrderDrawer id={selected} scheduler={scheduler} asOf={asOf} rules={rules} onClose={() => setSelected(null)} />}
    </div>
  );
}

function OrderDrawer({ id, scheduler, asOf, rules, onClose }: { id: number; scheduler: SchedulerId; asOf: string; rules: Scenario; onClose: () => void }) {
  const { t, locale } = useI18n();
  const when = useWhen();
  const [d, setD] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setD(null);
    api.order(id, scheduler).then(setD, (e: Error) => setError(e.message));
  }, [id, scheduler]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <aside className="drawer" aria-label={t('detail.aria')}>
      <button className="drawer-close ghost" onClick={onClose} aria-label={t('detail.close')}>✕</button>
      {error && <div className="banner banner-error">{error}</div>}
      {!d && !error && <div className="loading">{t('common.loading')}</div>}
      {d && (() => {
        const { order: o, plan: p, trip } = d;
        const status = statusAt({ ...o, plan: p }, asOf);
        const steps = [
          { label: t('tl.ready'), at: fmtDate(o.readyDate, locale), done: asOf >= `${o.readyDate}T00:00` },
          p && { label: t('tl.ship') + (p.droneId ? t('tl.drone', { n: p.droneId }) : ''), at: when(p.shipDate, p.shipMin), done: status === 'in_transit' || status === 'delivered' },
          p && { label: t('tl.delivery'), at: when(p.deliveryDate, p.deliveryMin), done: status === 'delivered' },
          p && { label: t('tl.deadline', { n: rules.promiseWorkingDays }), at: fmtDate(p.deadline, locale), done: false, deadline: true, ok: p.onTime },
        ].filter(Boolean) as { label: string; at: string; done: boolean; deadline?: boolean; ok?: boolean }[];

        return (
          <>
            <h2 className="mono">{o.externalId}</h2>
            <StatusBadge status={status} />
            {p && (p.onTime
              ? <p className="ok-text">{t('detail.onTime')}</p>
              : <p className="critical-text">{t('detail.late', { n: p.delayWorkingDays })}</p>)}

            <dl className="kv">
              <dt>SKU</dt><dd className="mono">{o.sku}</dd>
              <dt>{t('detail.qty')}</dt><dd>{o.quantity} ARC</dd>
              <dt>{t('detail.address')}</dt><dd>{o.postcode} {o.city}</dd>
              <dt>{t('detail.price')}</dt><dd>{t('detail.perUnit', { p: fmtMoney(o.unitPrice, o.currency, locale) })}</dd>
              <dt>{t('detail.csvLine')}</dt><dd>{o.id}</dd>
            </dl>

            <h3>{t('detail.timeline')}</h3>
            <ol className="timeline">
              {steps.map((s) => (
                <li key={s.label} className={s.deadline ? (s.ok ? 'deadline ok' : 'deadline late') : s.done ? 'done' : ''}>
                  <span className="tl-label">{s.label}</span>
                  <span className="tl-at">{s.at}</span>
                </li>
              ))}
            </ol>

            {trip ? (
              <>
                <h3>{t('trip.title', { id: trip.id.split('-').slice(-1)[0], d: trip.droneId })}</h3>
                <p className="muted small">{t('trip.meta', { u: trip.units, cap: rules.droneCapacity, km: trip.km, s: trip.stops.length })}</p>
                <ol className="route">
                  <li><span>{t('trip.depart')}</span><span className="mono">{t('trip.departAt', { t: hhmm(trip.departMin) })}</span></li>
                  {trip.stops.map((s) => (
                    <li key={s.postcode} className={s.postcode === o.postcode ? 'this' : ''}>
                      <span>{s.city} <span className="muted small">· {t('trip.stopMeta', { o: s.orderIds.length, u: s.units })}</span></span>
                      <span className="mono">{hhmm(s.arriveMin)}</span>
                    </li>
                  ))}
                  <li><span>{t('trip.return')}</span><span className="mono">{hhmm(trip.returnMin)}</span></li>
                </ol>
              </>
            ) : p && <p className="muted small">{t('trip.none')}</p>}
          </>
        );
      })()}
    </aside>
  );
}
