import { useLayoutEffect, useRef, useState } from 'react';
import type { DailyPoint } from '../api';
import { fmtDate, fmtDateShort, fmtInt } from '../format';
import { useI18n } from '../i18n';

const H = 260;
const M = { top: 16, right: 12, bottom: 28, left: 44 };

function niceStep(max: number) {
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
}

/** Column whose top corners are rounded (data end), bottom square (baseline). */
function topRounded(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function DailyChart({ daily }: { daily: DailyPoint[] }) {
  const { t, locale } = useI18n();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  useLayoutEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, e.contentRect.width)));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [asTable]);

  const data = daily;
  const max = Math.max(1, ...data.map((d) => d.deliveredOnTime + d.deliveredLate));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const innerW = width - M.left - M.right;
  const innerH = H - M.top - M.bottom;
  const band = innerW / Math.max(1, data.length);
  const barW = Math.max(2, Math.min(24, band - 2));
  const y = (v: number) => M.top + innerH - (v / top) * innerH;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const labelEvery = Math.ceil(56 / band);
  const anyLate = data.some((d) => d.deliveredLate > 0);
  const h = hover !== null ? data[hover] : null;

  return (
    <figure className="chart viz-root">
      <figcaption>
        <div>
          <strong>{t('chart.title')}</strong>
          <span className="muted small"> · {t('chart.sub')}</span>
        </div>
        <div className="legend">
          <span className="key"><span className="swatch" style={{ background: 'var(--series-1)' }} /> {t('chart.onTime')}</span>
          {anyLate && <span className="key"><span className="swatch" style={{ background: 'var(--status-critical)' }} /> <span aria-hidden>⚠</span> {t('chart.late')}</span>}
          <button className="link small" onClick={() => setAsTable(!asTable)}>{asTable ? t('chart.showChart') : t('chart.showTable')}</button>
        </div>
      </figcaption>

      {asTable ? (
        <div className="table-wrap chart-table">
          <table className="data">
            <thead><tr><th>{t('chart.date')}</th><th className="num">{t('chart.ready')}</th><th className="num">{t('chart.shipped')}</th><th className="num">{t('chart.deliveredOnTime')}</th><th className="num">{t('chart.late')}</th></tr></thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.date}><td>{fmtDate(d.date, locale)}</td><td className="num">{d.readyOrders}</td><td className="num">{d.shippedOrders}</td><td className="num">{d.deliveredOnTime}</td><td className="num">{d.deliveredLate}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrap} className="chart-plot" onMouseLeave={() => setHover(null)}>
          <svg width={width} height={H} role="img" aria-label={t('chart.aria')}>
            {ticks.map((tk) => (
              <g key={tk}>
                <line x1={M.left} x2={width - M.right} y1={y(tk)} y2={y(tk)} className={tk === 0 ? 'axis' : 'grid'} />
                <text x={M.left - 8} y={y(tk)} dy="0.32em" textAnchor="end" className="tick">{fmtInt(tk, locale)}</text>
              </g>
            ))}
            {data.map((d, i) => {
              const x = M.left + i * band + (band - barW) / 2;
              const okH = (d.deliveredOnTime / top) * innerH;
              const lateH = (d.deliveredLate / top) * innerH;
              const gap = okH > 0 && lateH > 0 ? 2 : 0;
              const base = M.top + innerH;
              return (
                <g key={d.date} opacity={hover === null || hover === i ? 1 : 0.45}>
                  {okH > 0 && (lateH > 0
                    ? <rect x={x} y={base - okH} width={barW} height={okH} fill="var(--series-1)" />
                    : <path d={topRounded(x, base - okH, barW, okH, 4)} fill="var(--series-1)" />)}
                  {lateH > 0 && <path d={topRounded(x, base - okH - gap - lateH, barW, lateH, 4)} fill="var(--status-critical)" />}
                  {i % labelEvery === 0 && <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="tick">{fmtDateShort(d.date)}</text>}
                  <rect x={M.left + i * band} y={M.top} width={band} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              );
            })}
          </svg>
          {h && hover !== null && (
            <div className="tooltip" style={{ left: Math.min(width - 190, Math.max(0, M.left + hover * band + band / 2 - 90)), top: 4 }}>
              <div className="tt-title">{fmtDate(h.date, locale)}</div>
              <div className="tt-row"><span className="swatch" style={{ background: 'var(--series-1)' }} /> {t('chart.onTime')} <strong>{h.deliveredOnTime}</strong></div>
              <div className="tt-row"><span className="swatch" style={{ background: 'var(--status-critical)' }} /> {t('chart.late')} <strong>{h.deliveredLate}</strong></div>
              <div className="tt-row muted">{t('chart.readyTip', { n: h.readyOrders })}</div>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
