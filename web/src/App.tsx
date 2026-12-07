import { useEffect, useState } from 'react';
import { api, type Meta, type SchedulerId } from './api';
import { LANGS, useI18n } from './i18n';
import { IssuesPage } from './pages/IssuesPage';
import { OrdersPage } from './pages/OrdersPage';
import { ScenariosPage } from './pages/ScenariosPage';

type Tab = 'orders' | 'scenarios' | 'issues';

/** "Now" in factory time: plan times are Europe/Berlin, whatever the viewer's time zone. */
function nowLocal(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

export default function App() {
  const { t, lang, setLang } = useI18n();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTabState] = useState<Tab>(() => {
    const h = location.hash.slice(1);
    return h === 'scenarios' || h === 'issues' ? h : 'orders';
  });
  const setTab = (next: Tab) => {
    history.replaceState(null, '', `${location.pathname}${location.search}#${next}`);
    setTabState(next);
  };
  const [scheduler, setScheduler] = useState<SchedulerId>('optimizer');
  const [asOf, setAsOf] = useState(nowLocal);
  const [dataVersion, setDataVersion] = useState(0);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    api.meta().then(setMeta, (e: Error) => setError(e.message));
  }, [dataVersion]);

  const reload = async () => {
    setReloading(true);
    try {
      await api.reload();
      setDataVersion((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReloading(false);
    }
  };

  const issueTotal = meta ? (meta.issueCounts.quarantined ?? 0) + (meta.issueCounts.warning ?? 0) : 0;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden>◆</span>
          <div>
            <h1>{t('app.title')}</h1>
            <p className="muted small">{t('app.subtitle')}</p>
          </div>
        </div>
        <nav className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'orders'} onClick={() => setTab('orders')}>{t('tab.orders')}</button>
          <button role="tab" aria-selected={tab === 'scenarios'} onClick={() => setTab('scenarios')}>{t('tab.scenarios')}</button>
          <button role="tab" aria-selected={tab === 'issues'} onClick={() => setTab('issues')}>
            {t('tab.issues')} {issueTotal > 0 && <span className="pill pill-warn">{issueTotal}</span>}
          </button>
        </nav>
        <div className="controls">
          {tab === 'orders' && (
            <>
              <label className="field">
                <span>{t('ctl.scheduler')}</span>
                <select value={scheduler} onChange={(e) => setScheduler(e.target.value as SchedulerId)}>
                  {meta?.schedulers.map((s) => <option key={s.id} value={s.id}>{t(`sched.${s.id}`)}</option>)}
                </select>
              </label>
              <label className="field">
                <span>{t('ctl.asOf')}</span>
                <input type="datetime-local" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} />
              </label>
              <button className="ghost" onClick={() => setAsOf(nowLocal())}>{t('ctl.now')}</button>
            </>
          )}
          <button className="ghost" onClick={reload} disabled={reloading} title={t('ctl.reloadHint')}>
            {reloading ? t('ctl.reloading') : t('ctl.reload')}
          </button>
          <div className="lang-switch" role="group" aria-label={t('ctl.lang')}>
            {LANGS.map((l) => (
              <button key={l.id} aria-pressed={lang === l.id} onClick={() => setLang(l.id)}>{l.label}</button>
            ))}
          </div>
        </div>
      </header>

      {error && <div className="banner banner-error" role="alert">{t('common.error')}: {error}</div>}

      <main>
        {tab === 'orders' && meta && <OrdersPage key={dataVersion} scheduler={scheduler} asOf={asOf} rules={meta.baseline} />}
        {tab === 'scenarios' && meta && <ScenariosPage key={dataVersion} baseline={meta.baseline} />}
        {tab === 'issues' && meta && <IssuesPage key={dataVersion} meta={meta} />}
      </main>
    </div>
  );
}
