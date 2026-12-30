import { useState } from 'react';
import { rpc } from './api';
import { day } from './base';
import { t } from './i18n';

// 研究单元本期的情况（0621、0783）：Aldine 提交次数、最近一次提交、最近一次研讨会汇报。只写事实，不评判。
// 首页、研究目录、课题页和研究单元页共用
export interface UnitProgress { project_id: string; period_start: string; bound: boolean; commits: number; authors: string[]; unclaimed: string[];
  last_commit_at: string | null; last_talk_on: string | null }

export const unitCommits = (p: UnitProgress) => p.bound ? t('本期 Aldine 提交 {n} 次', { n: p.commits }) : t('未绑定 Aldine');
export const unitLast = (p: UnitProgress) => [p.last_commit_at && t('最近提交 {0}', { 0: day(p.last_commit_at).slice(5) }), p.last_talk_on && t('最近汇报 {0}', { 0: day(p.last_talk_on).slice(5) })].filter(Boolean).join(' · ');
export const unitFacts = (p: UnitProgress) => [unitCommits(p), unitLast(p)].filter(Boolean).join(' · ');

// 对不上人的 Aldine 署名：名单里的人点「这是我」认领，记进本人用过的名字，并补上这个单元里这个署名的提交
export function ClaimNames({ unit, names, onDone }: { unit: string; names: string[]; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  if (!names.length) return null;
  const claim = async (a: string) => {
    if (!window.confirm(t('确认「{0}」是你在 Aldine 上的署名？认领后这个研究单元里署这个名字的提交都算你的。', { 0: a }))) return;
    setBusy(a); setMsg('');
    try { const n = await rpc('claim_aldine_name', { unit, author: a }); setMsg(t('已认领，补上了 {0} 次提交。', { 0: Number(n) || 0 })); onDone(); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(null);
  };
  return <div className="up-claim">
    <p className="hint">{t('把你的 Aldine 署名对到正则：这些署名的提交对不上人。是你的，点「这是我」。')}</p>
    <p>{names.map((a) => <button key={a} type="button" className="sm ghost" disabled={!!busy} onClick={() => claim(a)}>{a} · {t('这是我')}</button>)}</p>
    {msg && <p className="sub2">{msg}</p>}
  </div>;
}
