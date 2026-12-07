import { useEffect, useMemo, useState } from 'react';
import { api, type DataIssue, type Meta } from '../api';
import { fmtInt } from '../format';
import { useI18n, type T } from '../i18n';

const ICON: Record<DataIssue['severity'], string> = { quarantined: '⛔', warning: '⚠', fixed: '✓', skipped: '–' };
const ORDER: DataIssue['severity'][] = ['quarantined', 'warning', 'fixed', 'skipped'];

/** Renders an import issue in the UI language from its code and params (server text is the fallback). */
export function issueText(i: DataIssue, t: T): string {
  const p = i.params ?? {};
  if (i.code === 'INVALID_VALUE' && Array.isArray(p.problems)) {
    const text = p.problems
      .map((entry) => {
        const [code, ...rest] = entry.split(':');
        return t(`problem.${code}`, { value: rest.join(':'), max: Number(p.maxQuantity ?? 200) });
      })
      .join('; ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  const key = `issue.${i.code}`;
  const params: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(p)) {
    if (k === 'column') params[k] = t(`column.${v}`);
    else if (k === 'columns' && Array.isArray(v)) params[k] = v.map((c) => t(`column.${c}`)).join(' / ');
    else params[k] = Array.isArray(v) ? v.join(', ') : v;
  }
  const text = t(key, params);
  return text === key ? i.message : text;
}

export function IssuesPage({ meta }: { meta: Meta }) {
  const { t, locale } = useI18n();
  const [issues, setIssues] = useState<DataIssue[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [severity, setSeverity] = useState<DataIssue['severity'] | 'all'>('quarantined');

  useEffect(() => {
    api.issues().then(setIssues, (e: Error) => setError(e.message));
  }, []);

  const shown = useMemo(() => (issues ?? []).filter((i) => severity === 'all' || i.severity === severity), [issues, severity]);

  if (error) return <div className="banner banner-error">{t('common.error')}: {error}</div>;
  if (!issues) return <div className="loading">{t('common.loading')}</div>;

  return (
    <section>
      <p className="lead">
        {t('issues.lead', {
          file: meta.import?.source ?? '—',
          rows: fmtInt(meta.import?.totalLines ?? 0, locale),
          orders: fmtInt(meta.orderCount, locale),
        })}
      </p>
      <div className="tiles">
        {ORDER.map((s) => (
          <button key={s} className={`tile ${severity === s ? 'active' : ''}`} onClick={() => setSeverity(severity === s ? 'all' : s)} title={t(`sev.${s}.hint`)}>
            <span className="tile-label"><span className={`sev sev-${s}`} aria-hidden>{ICON[s]}</span> {t(`sev.${s}`)}</span>
            <span className="tile-value">{fmtInt(meta.issueCounts[s] ?? 0, locale)}</span>
            <span className="tile-sub">{t(`sev.${s}.hint`)}</span>
          </button>
        ))}
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr><th>{t('issues.col.line')}</th><th>{t('col.order')}</th><th>{t('issues.col.type')}</th><th>{t('issues.col.what')}</th><th>{t('issues.col.raw')}</th></tr>
          </thead>
          <tbody>
            {shown.map((i, k) => (
              <tr key={`${i.line}-${k}`}>
                <td className="num">{i.line}</td>
                <td className="mono">{i.externalId ?? '—'}</td>
                <td><span className={`sev sev-${i.severity}`} aria-hidden>{ICON[i.severity]}</span> {t(`sev.${i.severity}`)}</td>
                <td>{issueText(i, t)}</td>
                <td className="mono small raw">{i.raw || <span className="muted">{t('issues.emptyRaw')}</span>}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={5} className="empty">{t('issues.none')}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
