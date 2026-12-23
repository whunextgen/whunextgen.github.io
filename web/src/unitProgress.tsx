import { useState } from 'react';
import { rpc } from './api';
import { day } from './ui';
import { t } from './i18n';

// 研究单元本期「有推进」（0621）：Aldine 提交、专题会讨论，2027-01-04 以前的期次还看双周表（0698，biweekly_on）；progress_dual_from 那一期起各项都满足才算，
// 已结束的一期不满足即停滞（stall_periods）。首页研究单元卡片和研究单元主页「本期」共用
export interface UnitProgress { project_id: string; period_start: string; dual_from: string; dual: boolean; bound: boolean;
  biweekly: boolean; biweekly_on: boolean; commits: number; authors: string[]; seminars: number; discussed: boolean; ok: boolean;
  prev_ok: boolean; stall: 'active' | 'stalled' | 'terminate'; at_risk: boolean; unclaimed: string[] }

const who = (xs: string[]) => xs.length <= 3 ? xs.join(t('、')) : t('{0} 等 {1} 人', { 0: xs.slice(0, 3).join(t('、')), 1: xs.length });

export function ProgressParts({ p, compact = false }: { p: UnitProgress; compact?: boolean }) {
  const sem = p.seminars === 0 ? t('专题会讨论 本期没有研讨会（不计）') : p.discussed ? t('专题会讨论 ✓') : t('专题会讨论 未讨论');
  return <div className={`up-box${compact ? ' compact' : ''}`}>
    {!p.bound && <p className="up-unbound">{t('未绑定 Aldine，本期无法算有推进')}</p>}
    <ul className="up-parts" aria-label={t('本期有推进要看的几项')}>
      {p.biweekly_on && <li className={p.biweekly ? 'ok' : ''}>{p.biweekly ? t('双周表 已交') : t('双周表 未交')}</li>}
      <li className={p.commits > 0 ? 'ok' : ''}>{p.commits > 0 ? t('Aldine 提交 {0} 次（{1}）', { 0: p.commits, 1: who(p.authors) }) : p.bound ? t('Aldine 提交 0 次') : t('Aldine 提交 —')}</li>
      <li className={p.seminars === 0 ? 'na' : p.discussed ? 'ok' : ''}>{sem}</li>
    </ul>
    <p className={`up-verdict${p.ok ? ' ok' : p.at_risk ? ' risk' : ''}`}>
      {!p.dual ? t('本期仍按原口径；{0} 那一期起各项都满足才算有推进', { 0: day(p.dual_from).slice(5) })
        : p.ok ? t('本期算有推进') : p.at_risk ? t('本期不满足即停滞') : t('本期还不算有推进')}
    </p>
  </div>;
}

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
