import { useState } from 'react';
import { rpc, useViews } from './api';
import { t } from './i18n';
import { day } from './ui';

// 网站回读的待核对（0686）：网站上手工改的人员、论文条目与人员档案、成果对不上。
// 网站上有、正则里没对应上的，确认是同一个就点「对上」。人事岗在人员档案页看人员条目，研究单元负责人和中心负责人在成果页看论文条目；核对完点「已核对」。
type Drift = { id: string; kind: string; slug: string | null; obj_kind: 'person' | 'achievement'; obj_id: string | null;
  diffs: Record<string, { 网站?: string; 正则?: string }>; title: string; found_at: string; state: string; done_at: string | null; note: string | null };
const FIELD: Record<string, string> = { name: t('英文名'), nameZh: t('中文名'), category: t('类别'), leftAt: t('离开年月'),
  title: t('题目'), venue: t('出处'), year: t('年份'), link: t('链接') };

export function SiteDrift({ scope }: { scope: 'person' | 'achievement' }) {
  const { data, reload } = useViews<{ drift: Drift[] }>({ drift: ['site_drift'] });
  const [err, setErr] = useState('');
  if (!data) return null;
  const run = (fn: 'site_drift_done' | 'site_drift_link', id: string) => { setErr(''); rpc(fn, { id }).then(reload).catch((e: Error) => setErr(e.message)); };
  const rows = data.drift.filter((d) => d.obj_kind === scope && d.state === 'open');
  if (!rows.length) return null;
  const diffText = (d: Drift) => Object.entries(d.diffs ?? {})
    .map(([k, v]) => `${FIELD[k] ?? k}：${t('网站')} ${v?.网站 ?? '—'}，${t('正则')} ${v?.正则 ?? '—'}`).join(t('；'));
  return (
    <section className="card">
      <h3>{scope === 'person' ? t('网站上手工改的人员条目') : t('网站上手工改的论文条目')}
        <span className="h3sub">{scope === 'person' ? t('正则读回网站 main 上的人员条目，与人员档案对照；改档案或改网站后自动消掉') : t('正则读回网站 main 上的论文条目，与成果对照；改成果或改网站后自动消掉')}</span></h3>
      {err && <p className="err">{err}</p>}
      <div className="scroll"><table>
        <thead><tr><th>{t('对不上的条目')}</th><th>{t('发现')}</th><th /></tr></thead>
        <tbody>{rows.map((d) => (
          <tr key={d.id}><td className="wrap">{d.title}{diffText(d) && <div className="sub2" style={{ marginLeft: 0 }}>{diffText(d)}</div>}</td>
            <td>{day(d.found_at)}</td>
            <td className="r">{d.kind.endsWith('_unlinked') && <button className="sm" onClick={() => run('site_drift_link', d.id)}>{t('对上')}</button>}{' '}<button className="sm ghost" onClick={() => run('site_drift_done', d.id)}>{t('已核对')}</button></td></tr>))}</tbody>
      </table></div>
    </section>
  );
}
