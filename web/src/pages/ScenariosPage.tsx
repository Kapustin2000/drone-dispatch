import { useEffect, useRef, useState } from 'react';
import { api, type Kpis, type Scenario } from '../api';
import { DailyChart } from '../components/DailyChart';
import { fmtDate, fmtInt, fmtNum, fmtPct } from '../format';
import { useI18n } from '../i18n';

const PRESETS: { key: string; patch: Partial<Scenario> }[] = [
  { key: 'preset.base', patch: {} },
  { key: 'preset.late', patch: { flightEnd: '22:00' } },
  { key: 'preset.wide', patch: { flightStart: '06:00', flightEnd: '22:00' } },
  { key: 'preset.weekends', patch: { flyOnWeekends: true } },
  { key: 'preset.d6', patch: { drones: 6 } },
  { key: 'preset.d4', patch: { drones: 4 } },
  { key: 'preset.d4late', patch: { drones: 4, flightEnd: '22:00' } },
];

const HOURS = Array.from({ length: 25 }, (_, h) => `${String(h).padStart(2, '0')}:00`); // 00:00 … 24:00

type Better = 'up' | 'down' | 'none';

function Delta({ value, base, better, format }: { value: number; base: number; better: Better; format: (x: number) => string }) {
  const { t } = useI18n();
  const d = value - base;
  if (Math.abs(d) < 1e-9) return <span className="delta neutral">{t('delta.same')}</span>;
  const good = better === 'none' ? null : (d > 0) === (better === 'up');
  const cls = good === null ? 'neutral' : good ? 'good' : 'bad';
  return (
    <span className={`delta ${cls}`}>
      <span aria-hidden>{d > 0 ? '▲' : '▼'}</span> {d > 0 ? '+' : '−'}{format(Math.abs(d))} <span className="muted">{t('delta.vsBase')}</span>
    </span>
  );
}

function Tile(props: { label: string; value: string; sub?: string; delta?: React.ReactNode; hero?: boolean }) {
  return (
    <div className={`tile static ${props.hero ? 'hero' : ''}`}>
      <span className="tile-label">{props.label}</span>
      <span className="tile-value">{props.value}</span>
      {props.sub && <span className="tile-sub">{props.sub}</span>}
      {props.delta}
    </div>
  );
}

export function ScenariosPage({ baseline }: { baseline: Scenario }) {
  const { t, locale } = useI18n();
  const pp = (x: number) => `${fmtNum(x, locale)} ${t('unit.pp')}`;
  const [scenario, setScenario] = useState<Scenario>({ ...baseline });
  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [baseKpis, setBaseKpis] = useState<Kpis | null>(null);
  const [computeMs, setComputeMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    api.simulate('optimizer', baseline).then((r) => setBaseKpis(r.kpis), (e: Error) => setError(e.message));
  }, [baseline]);

  useEffect(() => {
    const t = setTimeout(() => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      setBusy(true);
      api
        .simulate('optimizer', scenario, ctrl.signal)
        .then((r) => {
          setKpis(r.kpis);
          setComputeMs(r.computeMs);
          setError(null);
        })
        .catch((e: Error) => e.name !== 'AbortError' && setError(e.message))
        .finally(() => !ctrl.signal.aborted && setBusy(false));
    }, 200);
    return () => clearTimeout(t);
  }, [scenario]);

  const set = <K extends keyof Scenario>(k: K, v: Scenario[K]) => setScenario((s) => ({ ...s, [k]: v }));
  const applyPreset = (patch: Partial<Scenario>) => setScenario({ ...baseline, ...patch });
  const isPreset = (patch: Partial<Scenario>) =>
    (Object.keys(baseline) as (keyof Scenario)[]).every((k) => k === 'id' || k === 'name' || ({ ...baseline, ...patch })[k] === scenario[k]);

  return (
    <div className="scenarios">
      <aside className="panel">
        <h2>{t('sc.rules')}</h2>
        <p className="muted small">{t('sc.rulesHint')}</p>

        <div className="presets">
          {PRESETS.map((p) => (
            <button key={p.key} className={`chip ${isPreset(p.patch) ? 'active' : ''}`} onClick={() => applyPreset(p.patch)}>{t(p.key)}</button>
          ))}
        </div>

        <fieldset>
          <legend>{t('sc.window')}</legend>
          <div className="row">
            <label className="field"><span>{t('sc.from')}</span>
              <select value={scenario.flightStart} onChange={(e) => set('flightStart', e.target.value)}>
                {HOURS.slice(0, 24).map((h) => <option key={h}>{h}</option>)}
              </select>
            </label>
            <label className="field"><span>{t('sc.to')}</span>
              <select value={scenario.flightEnd} onChange={(e) => set('flightEnd', e.target.value)}>
                {HOURS.slice(1).map((h) => <option key={h}>{h}</option>)}
              </select>
            </label>
          </div>
          {scenario.flightStart >= scenario.flightEnd && <p className="critical-text small">{t('sc.windowError')}</p>}
          <label className="check"><input type="checkbox" checked={scenario.flyOnWeekends} onChange={(e) => set('flyOnWeekends', e.target.checked)} /> {t('sc.weekends')}</label>
          <label className="check"><input type="checkbox" checked={scenario.flyOnHolidays} onChange={(e) => set('flyOnHolidays', e.target.checked)} /> {t('sc.holidays')}</label>
        </fieldset>

        <fieldset>
          <legend>{t('sc.fleet')}</legend>
          <label className="field range">
            <span>{t('sc.drones', { n: scenario.drones })}</span>
            <input type="range" min={1} max={20} value={scenario.drones} onChange={(e) => set('drones', Number(e.target.value))} />
          </label>
        </fieldset>

        <fieldset>
          <legend>{t('sc.promise')}</legend>
          <label className="field range">
            <span>{t('sc.promiseValue', { n: scenario.promiseWorkingDays })}</span>
            <input type="range" min={1} max={10} value={scenario.promiseWorkingDays} onChange={(e) => set('promiseWorkingDays', Number(e.target.value))} />
          </label>
        </fieldset>

        <button className="link" onClick={() => setAdvanced(!advanced)}>{advanced ? '▾' : '▸'} {t('sc.advanced')}</button>
        {advanced && (
          <fieldset>
            {([
              ['droneCapacity', 'sc.capacity', 1, 1000],
              ['speedKmh', 'sc.speed', 10, 300],
              ['unloadMin', 'sc.unload', 0, 120],
              ['reloadMin', 'sc.reload', 0, 120],
            ] as const).map(([k, label, min, max]) => (
              <label key={k} className="field">
                <span>{t(label)}</span>
                <input type="number" min={min} max={max} value={scenario[k]} onChange={(e) => e.target.value !== '' && set(k, Number(e.target.value))} />
              </label>
            ))}
          </fieldset>
        )}
      </aside>

      <section className="results" aria-busy={busy}>
        {error && <div className="banner banner-error" role="alert">{error}</div>}
        {kpis && baseKpis && (
          <>
            <div className="results-head">
              <h2>{t('sc.result')}</h2>
              <span className="muted small">{busy ? t('sc.recomputing') : computeMs !== null ? t('sc.computedIn', { ms: computeMs }) : ''}</span>
            </div>
            <div className="tiles">
              <Tile hero label={t('kpi.onTime')} value={fmtPct(kpis.onTimeRate, locale)}
                sub={t('kpi.onTimeSub', { a: fmtInt(kpis.onTime, locale), b: fmtInt(kpis.totalOrders, locale) })}
                delta={<Delta value={kpis.onTimeRate * 100} base={baseKpis.onTimeRate * 100} better="up" format={pp} />} />
              <Tile label={t('kpi.late')} value={fmtInt(kpis.late, locale)}
                sub={kpis.late ? t('kpi.lateSub', { avg: fmtNum(kpis.avgDelayWorkingDays, locale), max: kpis.maxDelayWorkingDays }) : t('kpi.none')}
                delta={<Delta value={kpis.late} base={baseKpis.late} better="down" format={(x) => fmtInt(x, locale)} />} />
              {kpis.unplanned > 0 && (
                <Tile label={t('kpi.unplanned')} value={fmtInt(kpis.unplanned, locale)} sub={t('kpi.unplannedSub')} />
              )}
              <Tile label={t('kpi.lead')} value={t('kpi.leadValue', { n: fmtNum(kpis.avgLeadWorkingDays, locale, 2) })}
                sub={t('kpi.leadSub', { n: kpis.p95LeadWorkingDays })}
                delta={<Delta value={kpis.avgLeadWorkingDays} base={baseKpis.avgLeadWorkingDays} better="down" format={(x) => `${fmtNum(x, locale, 2)} ${t('unit.wd')}`} />} />
              <Tile label={t('kpi.util')} value={fmtPct(kpis.utilization, locale, 0)}
                sub={t('kpi.utilSub', { a: fmtInt(Math.round(kpis.flightHours), locale), b: fmtInt(kpis.availableHours, locale) })}
                delta={<Delta value={kpis.utilization * 100} base={baseKpis.utilization * 100} better="none" format={(x) => `${fmtNum(x, locale, 0)} ${t('unit.pp')}`} />} />
              <Tile label={t('kpi.trips')} value={t('kpi.tripsValue', { t: fmtInt(kpis.trips, locale), km: fmtInt(kpis.km, locale) })}
                sub={kpis.lastDelivery ? t('kpi.lastDelivery', { d: fmtDate(kpis.lastDelivery, locale) }) : undefined}
                delta={<Delta value={kpis.km} base={baseKpis.km} better="down" format={(x) => `${fmtInt(Math.round(x), locale)} ${t('unit.km')}`} />} />
            </div>
            <DailyChart daily={kpis.daily} />
          </>
        )}
        {(!kpis || !baseKpis) && !error && <div className="loading">{t('sc.computing')}</div>}
      </section>
    </div>
  );
}
