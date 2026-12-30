import { bjDate } from './bjdate';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {SearchSelect} from './SearchSelect';
import type { ReqStatus } from './api';
import { t, LOCALE } from './i18n';

export const num = (v: string | number | null | undefined) => Number(v ?? 0);
export const money = (v: string | number | null | undefined) =>
  num(v).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const day = (v: string | null | undefined) => (v ? bjDate(v) : '—');
export const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '—');
// 站内锚点（#/guide/glossary、#/iterate/submit 等）：页面渲染完后滚到那一节并短暂高亮。
// 首次打开时字体、内容还在加载，布局会变，也可能被路由切换时的「回到顶部」盖掉，所以渲染后、字体加载完、页面加载完和稍后几次都再对一下；
// 期间本人自己动了滚轮、手指或键盘的，不再拉回去
export function scrollToAnchor(id: string, highlight = true) {
  let stop = false;
  const off = () => { stop = true; };
  const evs = ['wheel', 'touchmove', 'keydown'] as const;
  evs.forEach((e) => addEventListener(e, off, { once: true, passive: true }));
  const go = () => {
    if (stop) return;
    const el = document.getElementById(id);
    if (!el) return;
    if (el instanceof HTMLDetailsElement) el.open = true;
    el.scrollIntoView({ block: 'start' });
  };
  requestAnimationFrame(go);
  setTimeout(go, 0); setTimeout(go, 250); setTimeout(go, 800);
  document.fonts?.ready.then(go).catch(() => null);
  if (document.readyState !== 'complete') addEventListener('load', go, { once: true });
  setTimeout(() => evs.forEach((e) => removeEventListener(e, off)), 2000);
  if (highlight) setTimeout(() => { const el = document.getElementById(id); if (!el) return; el.classList.remove('anchor-hit'); void el.offsetWidth; el.classList.add('anchor-hit'); setTimeout(() => el.classList.remove('anchor-hit'), 2200); }, 60);
}
export const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);   // 北京时间
// 预算年度与预算行的季度跟中心季度走（12-09 定，2027 年度起）：Y 年度从 (Y-1)-11-01 到 Y-10-31，
// 第1季度 11–1 月、第2季度 2–4 月、第3季度 5–7 月、第4季度 8–10 月（与数据库 budget_year_start / budget_year_end / budget_q 一致，0308）。
// 2026 年度及以前的年度照原来按自然年。
export const CENTER_FY_FROM = 2027;
export const budgetYearStart = (y: number) => (y >= CENTER_FY_FROM ? `${y - 1}-11-01` : `${y}-01-01`);
export const budgetYearEnd = (y: number) => (y >= CENTER_FY_FROM ? `${y}-10-31` : `${y}-12-31`);
// 各季度的月份，如「11–1月」
export const lineQM = (y: number) => (y >= CENTER_FY_FROM ? [t('11–1月'), t('2–4月'), t('5–7月'), t('8–10月')] : [t('1–3月'), t('4–6月'), t('7–9月'), t('10–12月')]);
// 预算行季度的名字，如「第1季度（11–1月）」
export const lineQN = (y: number) => lineQM(y).map((m, i) => t('第{0}季度（{1}）', { 0: i + 1, 1: m }));
// 某天在 y 年度的第几季度：还没到这一年度为 0，年度已过为 4
export function lineQNow(y: number, d: string): number {
  if (d < budgetYearStart(y)) return 0;
  if (d > budgetYearEnd(y)) return 4;
  const m = Number(d.slice(5, 7));
  return y >= CENTER_FY_FROM ? Math.floor(((m + 1) % 12) / 3) + 1 : Math.ceil(m / 3);
}

// 基础角色只有三种。负责人不是基础角色：通过立项的成员就是其课题的负责人。leader 是历史上的取值，一律按成员显示
export const ROLE: Record<string, string> = { finance: t('财务岗'), director: t('中心负责人'), leader: t('成员'), member: t('成员') };
export const ROLE_OPTIONS: [string, string][] = [['member', t('成员')], ['finance', t('财务岗')], ['director', t('中心负责人')]];
// 学校身份
export const PERSON: Record<string, string> = { teacher: t('教师'), postdoc: t('博士后'), phd: t('博士'), master: t('硕士'), ra: t('研究助理'), ri: t('研究实习生'), visitor: t('访问学生') };
// 页面上的按钮和入口跟着权限点走；真正的检查在数据库里
export const can = (me: { perms?: string[] }, ...codes: string[]) => codes.some((c) => me.perms?.includes(c));
// 今天能不能领公共设备由库里按参与方式算好（0738），这里只有说法：线下的人才能领
export const DEVICE_OFF: Record<string, string> = { blank: t('先填参与方式'), online: t('现在只在线上'), left: t('已离开') };
export const FUND_KIND: Record<string, string> = { vertical: t('纵向'), fiscal: t('财政'), horizontal: t('横向') };
// 一张经费卡当年可用的总数（下达数连同上年结转）。填了下达数的取所填的数，没填的取明细合计；后台视图已按此给出 cur
export const cardTotal = (c: { cur: string }) => Number(c.cur);
// 下达了但还没分到科目的部分
export const cardGap = (c: { cur: string; assigned?: string; pooled?: boolean }) => (c.pooled ? 0 : Math.max(Number(c.cur) - Number(c.assigned ?? c.cur), 0));
export const cardGranted = (c: { granted: string | null; carried_in: string; orig: string }) => (c.granted != null ? Number(c.granted) : Number(c.orig) - Number(c.carried_in));
export const FUND_SOURCE: Record<string, string> = { school: t('学校'), national: t('国家'), provincial: t('省部'), enterprise: t('企业'), other: t('其他') };
// 经费卡到期后结余的去向
// 经费卡到期处理：新建、修改只能选到期回收或结转（0047 起结余上缴按项目办）；return 只出现在早年的旧卡上，仅供显示
export const END_RULE: Record<string, string> = { recall: t('到期回收'), return: t('结余上缴（旧规则）'), carry: t('结转') };
export const END_RULE_CHOICES: [string, string][] = [['recall', t('到期回收')], ['carry', t('结转')]];
// 项目结束时结余的处理：结余上缴按项目办（如财政项目）
export const CLOSE_RULE: Record<string, string> = { none: t('无须上缴'), return: t('结余上缴') };
export const REQ: Record<ReqStatus, [string, string]> = {
  pending: [t('待确认'), 'warn'], committed: [t('待提交学校'), 'pri'], at_school: [t('学校审核中'), 'pri'], posted: [t('已入账'), 'ok'],
  returned: [t('已退回'), 'bad'], released: [t('已释放'), ''], rejected: [t('已驳回'), ''],
};
// 待批的申请停在哪一步
export const STEP: Record<string, [string, string]> = { confirm: [t('待研究单元负责人确认'), 'warn'], director: [t('待中心负责人审批'), 'warn'], check: [t('待财务岗核对'), 'warn'] };
export const reqBadge = (r: { status: ReqStatus; step?: string | null; over_amount?: string | null }): [string, string] =>
  r.status !== 'pending' || !r.step ? REQ[r.status] : r.step === 'director' && Number(r.over_amount ?? 0) > 0 ? [t('超预算，待中心负责人审批'), 'bad'] : STEP[r.step];
export const VERDICT: Record<string, [string, string]> = {
  yes: [t('可报销'), 'ok'], conditional: [t('有条件报销'), 'warn'], no: [t('不可报销'), 'bad'], disputed: [t('有争议'), 'warn'],
};
export const CHANGE: Record<string, [string, string]> = {
  pending: [t('待负责人确认'), 'warn'], filed: [t('已报发规办'), 'pri'], approved: [t('已批复'), 'ok'], rejected: [t('已驳回'), ''],
};

// 数字滚动到目标值；系统设置了减少动效时直接显示
export function useCount(target: number, ms = 1300) {
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [v, setV] = useState(still ? target : 0);
  useEffect(() => {
    if (still) { setV(target); return; }
    let raf = 0; const t0 = performance.now();
    const tick = (tv: number) => { const p = Math.min(1, (tv - t0) / ms); setV(target * (1 - (1 - p) ** 4)); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    const end = setTimeout(() => setV(target), ms + 300);   // 标签页在后台时动画帧不触发
    return () => { cancelAnimationFrame(raf); clearTimeout(end); };
  }, [target, ms, still]);
  return v;
}

export const Badge = ({ tone = '', children }: { tone?: string; children: ReactNode }) => <span className={`b ${tone}`}>{children}</span>;

// 预算执行条：决算数、承诺、可用
export function Bar({ cur, actual, commit }: { cur: number; actual: number; commit: number }) {
  const w = (x: number) => `${cur > 0 ? Math.min(100, Math.max(0, (x / cur) * 100)) : 0}%`;
  return (
    <div className="bar" role="img" aria-label={t('决算 {0}，承诺 {1}', { 0: pct(actual, cur), 1: pct(commit, cur) })}>
      <i className="a" style={{ width: w(actual) }} /><i className="c" style={{ width: w(commit) }} />
    </div>
  );
}

// 指标卡；给了 meter 就在数字下面画一条占比
export const Tile = ({ k, v, f, tone, color, meter }: { k: string; v: ReactNode; f?: ReactNode; tone?: string; color?: string; meter?: number }) => (
  <div className="tile"><div className="k">{color && <i style={{ background: color }} />}{k}</div><div className={`v ${tone ?? ''}`}>{v}</div>
    {meter != null && <div className="mt"><i style={{ width: `${Math.min(100, Math.max(0, meter * 100))}%`, background: color ?? 'var(--ink)' }} /></div>}
    {f && <div className="f">{f}</div>}</div>
);

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;
// 谷歌学术主页：本人填写的，随姓名显示
export const Scholar = ({ url }: { url?: string | null }) => (url ? <a className="sub2" href={url} target="_blank" rel="noreferrer">{t('学术主页')}</a> : null);

export function Loading({ error }: { error?: Error }) {
  return error ? <div className="msg bad" role="alert">{error.message}</div> : <p className="empty">{t('加载中…')}</p>;
}

// 一个带若干输入项的确认框，用于批准以外需要补充信息的操作
export interface Field { name: string; label: string; type?: 'text' | 'password' | 'date' | 'time' | 'number' | 'month' | 'check' | 'multi' | 'area' | 'radio'; value?: string; required?: boolean; options?: [string, string][];
  render?: (value: string, set: (v: string) => void) => ReactNode }   // render：自己画的一项（如附件）
// className：首页任务面板在窄屏上把它显示成从底部弹出的面板（sheet）
// extra：跟着填写内容变化的提示（如研究单元名字的命名规矩），放在输入项下面
export function ActionDialog({ title, hint, fields, submitLabel = t('确认'), danger, onSubmit, onClose, className, extra }: {
  title: string; hint?: ReactNode; fields: Field[]; submitLabel?: string; danger?: boolean; className?: string; extra?: (values: Record<string, string>) => ReactNode;
  onSubmit: (values: Record<string, string>) => Promise<unknown>; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])));
  const [filter,setFilter]=useState<Record<string,string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { ref.current?.showModal(); }, []);
  // 填了内容还没提交时，按 Esc 或「取消」先确认是否放弃（#122）
  const dirty = fields.some((f) => (values[f.name] ?? '') !== (f.value ?? ''));
  const keep = () => dirty && !busy && !window.confirm(t('填写的内容还没有提交，确定放弃吗？'));
  return (
    <dialog ref={ref} className={className} onClose={onClose} onCancel={(e) => { if (keep()) e.preventDefault(); }}>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        try { await onSubmit(values); onClose(); } catch (err) { setError((err as Error).message); setBusy(false); }
      }}>
        <h3>{title}</h3>
        {hint && <div className="hint">{hint}</div>}
        {fields.map((f) => f.render ? <div key={f.name}>{f.render(values[f.name] ?? '', (v) => setValues((o) => ({ ...o, [f.name]: v })))}</div> : f.type === 'check' ? (
          <label key={f.name} className="field check">
            <input type="checkbox" checked={values[f.name] === 'true'} onChange={(e) => setValues({ ...values, [f.name]: String(e.target.checked) })} /><span>{f.label}</span>
          </label>
        ) : f.type === 'radio' ? (
          <fieldset key={f.name} className="multi" role="radiogroup" data-radio={f.name}>
            <legend>{f.label}</legend>
            {(f.options ?? []).map(([v, label]) => (
              <label key={v} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '6px 0', fontWeight: 'normal' }}><input type="radio" style={{ width: 'auto', margin: '3px 0 0', flex: 'none' }} name={`act-${f.name}`} value={v} checked={values[f.name] === v}
                onChange={() => setValues({ ...values, [f.name]: v })} /><span>{label}</span></label>))}
          </fieldset>
        ) : f.type === 'multi' ? (
          <fieldset key={f.name} className="multi">
            <legend>{f.label}</legend>
            <input aria-label={t('搜索{label}', { label: f.label })} placeholder={t('输入姓名或关键词搜索…')} value={filter[f.name]||''} onChange={e=>setFilter({...filter,[f.name]:e.target.value})}/>{(f.options ?? []).filter(([,label])=>label.toLowerCase().includes((filter[f.name]||'').toLowerCase())).map(([v, label]) => { const on = values[f.name].split(',').filter(Boolean); return (
              <label key={v} className="field check"><input type="checkbox" checked={on.includes(v)}
                onChange={(e) => setValues({ ...values, [f.name]: (e.target.checked ? [...on, v] : on.filter((x) => x !== v)).join(',') })} /><span>{label}</span></label>); })}
          </fieldset>
        ) : (
          <label key={f.name} className="field">
            <span>{f.label}</span>
            {f.options ? (f.options.some(([v])=>/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(v)) ? <SearchSelect label={f.label} required={f.required ?? true} value={values[f.name]} options={f.options} onChange={v=>setValues({...values,[f.name]:v})}/> : <select required={f.required??true} value={values[f.name]} onChange={e=>setValues({...values,[f.name]:e.target.value})}><option value="">{t('请选择')}</option>{f.options.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>
            ) : f.type === 'area' ? (
              <textarea rows={8} required={f.required ?? true} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            ) : (
              <input type={f.type ?? 'text'} step={f.type === 'number' ? '0.01' : undefined} required={f.required ?? true}
                value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            )}
          </label>
        ))}
        {extra?.(values)}
        {error && <div className="msg bad" role="alert">{error}</div>}
        <div className="actions">
          <button type="button" className="ghost" onClick={() => { if (!keep()) onClose(); }}>{t('取消')}</button>
          <button type="submit" className={danger ? 'danger' : ''} disabled={busy}>{busy ? t('处理中…') : submitLabel}</button>
        </div>
      </form>
    </dialog>
  );
}

// 一笔申请走到哪一步：申请 → 确认 → 交学校 → 入账。已驳回、已释放的不画
export const FLOW = [t('申请'), t('确认'), t('提交学校'), t('入账')];
export function Flow({ status }: { status: ReqStatus }) {
  const at = ({ pending: 1, committed: 2, returned: 2, at_school: 3, posted: 4, released: -1, rejected: -1 } as Record<ReqStatus, number>)[status];
  if (at < 0) return null;
  return (
    <ol className="flow" aria-label={at >= FLOW.length ? t('四个环节均已完成') : t('已完成 {at} 个环节，当前等待{0}', { at, 0: FLOW[at] })}>
      {FLOW.map((s, i) => <li key={s} title={s} className={i < at ? 'done' : i === at ? (status === 'returned' ? 'now bad' : 'now') : ''} />)}
    </ol>
  );
}
