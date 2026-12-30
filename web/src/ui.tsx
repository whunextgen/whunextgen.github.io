// 旧页面的组件（徽章、磁贴、旧操作框）。新页面不要引这里：组件用 native/kit，工具函数用 base.ts（scripts/check-ui.mjs 会拦）。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {SearchSelect} from './SearchSelect';
import type { ReqStatus } from './api';
import { t } from './i18n';
import { pct, type Field } from './base';
export * from './base';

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
