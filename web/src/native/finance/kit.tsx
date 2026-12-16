// 财务一组（改版第三块，12-16）共用的小部件：栏放进工具栏、列表加详情、列表行、朱红进度条、八步条、详情里的进度、要点、「…」菜单、三格大数。
// 规矩：朱红只给主操作、选中、完成和进度；金色只给实际币（这一组页面里没有）；不用绿色，进度不用墨色，状态写灰字，例外加粗加图标。
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import { cn } from 'cn';
import { t } from '../../i18n';
import { useToolbar } from '../../app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ActDialog, ConfirmDialog, Segmented, type Field } from '../kit';

// ---------- 页里的东西放进工具栏 ----------
// 并成一项的页（单据、库、项目、工资）：栏由外层放进工具栏的分组按钮，栏里的页再补上状态行、旁边的按钮组和主操作。
// 外层只调一次 useToolbar：栏里的页经 useFinBar 交上来，外层合起来放。
export interface FinBar { status?: ReactNode; actions?: ReactNode; primary?: ReactNode }
const BarCtx = createContext<((b: FinBar) => void) | null>(null);
export function useFinBar(b: FinBar, deps: unknown[]) {
  const set = useContext(BarCtx);
  useEffect(() => { if (set) set(b); }, deps);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => set?.({}), [set]);
}

// 栏：桌面在工具栏的分组按钮里（一段一段的胶囊），手机在大标题下面用分段控件
export function FinTabs<K extends string>({ tabs, value, onChange, label, children, status }: {
  tabs: [K, string][]; value: K | null; onChange: (k: K) => void; label: string; children: ReactNode; status?: ReactNode;
}) {
  const mobile = useIsMobile();
  const [bar, setBar] = useState<FinBar>({});
  const [ver, setVer] = useState(0);
  const set = useMemo(() => (b: FinBar) => { setBar(b); setVer((v) => v + 1); }, []);
  const seg = tabs.length > 1 && value != null && (
    <Segmented value={value} onChange={onChange} options={tabs} label={label} size="sm" className={mobile ? 'w-full' : 'h-7 bg-transparent'} />
  );
  const actions = bar.actions;
  useToolbar({
    status: bar.status ?? status,
    group: !mobile && (seg || actions) ? <>{seg}{seg && actions && <i aria-hidden className="mx-0.5 h-4 w-px bg-[var(--zz-sep-2)]" />}{actions}</> : mobile && actions ? actions : undefined,
    primary: bar.primary,
  }, [ver, value, mobile, tabs.map(([k]) => k).join(), status]);
  return (
    <BarCtx.Provider value={set}>
      <div className="pt-3">
        {mobile && seg && <div className="mb-3">{seg}</div>}
        {children}
      </div>
    </BarCtx.Provider>
  );
}

// 工具栏分组里的一个文字按钮（退回、开经费卡）
export function BarBtn({ children, onClick, disabled, title }: { children: ReactNode; onClick: () => void; disabled?: boolean; title?: string }) {
  return <Button variant="ghost" size="sm" className="h-7 rounded-full px-2.5 text-sub" onClick={onClick} disabled={disabled} title={title}>{children}</Button>;
}
// 工具栏末端的主操作（每屏一个，朱红）
export function PrimaryBtn({ children, onClick, disabled, title, icon }: { children: ReactNode; onClick: () => void; disabled?: boolean; title?: string; icon?: boolean }) {
  const mobile = useIsMobile();
  return <Button data-primary-action="" onClick={onClick} disabled={disabled} title={title} aria-label={icon && typeof title === 'string' ? title : undefined}
    className={cn('rounded-full', icon ? (mobile ? 'size-11 p-0' : 'size-8 p-0') : mobile ? 'h-11 px-4 text-body' : 'h-8 px-4')}>{children}</Button>;
}

// 「…」菜单：放不常用的、破坏性的操作；点了以表单打开
export interface MoreItem { label: string; onClick: () => void; icon?: ReactNode; disabled?: boolean; group?: string }
export function MoreMenu({ items, label = t('更多') }: { items: MoreItem[]; label?: string }) {
  if (items.length === 0) return null;
  const groups: [string, MoreItem[]][] = [];
  for (const it of items) { const g = groups.find(([k]) => k === (it.group ?? '')); if (g) g[1].push(it); else groups.push([it.group ?? '', [it]]); }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 rounded-full px-2" aria-label={label}><MoreHorizontal className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {groups.map(([g, xs], i) => (
          <div key={g || i}>
            {i > 0 && <DropdownMenuSeparator />}
            {g && <DropdownMenuLabel className="text-small font-normal text-muted-foreground">{g}</DropdownMenuLabel>}
            {xs.map((x) => <DropdownMenuItem key={x.label} disabled={x.disabled} onSelect={() => x.onClick()}>{x.icon}{x.label}</DropdownMenuItem>)}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------- 列表加详情 ----------
// 桌面：左边列表（约 340 宽），右边选中的那一项；手机：列表全屏，点进去是详情，左上角返回
export function Split({ list, detail, open, onBack, backLabel }: { list: ReactNode; detail: ReactNode; open: boolean; onBack: () => void; backLabel: string }) {
  const mobile = useIsMobile();
  if (mobile) {
    return open ? (
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-2 text-brand" onClick={onBack}><ChevronLeft className="size-4" />{backLabel}</Button>
        {detail}
      </div>
    ) : <div>{list}</div>;
  }
  return (
    <div className="grid grid-cols-[minmax(280px,340px)_minmax(0,1fr)] gap-0 pt-1">
      <div className="min-w-0 border-r border-[var(--zz-sep)] pr-3">{list}</div>
      <div className="min-w-0 pl-6 lg:pl-8">{detail}</div>
    </div>
  );
}

// 列表里的一组：上方一行小标题（等你 2、在途），组内一行一项
export function ListGroup({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  const mobile = useIsMobile();
  return (
    <section className={cn('mb-3', className)}>
      {title != null && <div className="mb-1 flex items-baseline gap-2 px-2.5 pt-1"><h2 className="text-small font-semibold text-muted-foreground">{title}</h2>{right != null && <span className="ml-auto text-small text-muted-foreground">{right}</span>}</div>}
      <div className={cn(mobile && 'overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]')}>{children}</div>
    </section>
  );
}

// 列表里的一行：名称、一行灰字；右边金额（或动作词）和日期。选中的朱红浅底
export function ListRow({ title, sub, value, valueSub, selected, onClick, dim, children, bold }: {
  title: ReactNode; sub?: ReactNode; value?: ReactNode; valueSub?: ReactNode; selected?: boolean; onClick?: () => void; dim?: boolean; children?: ReactNode; bold?: boolean;
}) {
  const mobile = useIsMobile();
  return (
    <button type="button" onClick={onClick} aria-current={selected ? 'true' : undefined} data-row=""
      className={cn('flex w-full items-start gap-3 px-2.5 py-2 text-left transition-colors',
        mobile ? 'min-h-14 border-b border-[var(--zz-sep)] bg-card px-3.5 py-2.5 last:border-b-0' : 'rounded-lg hover:bg-[var(--zz-fill)]',
        selected && !mobile && 'bg-[var(--zz-sel)] hover:bg-[var(--zz-sel)]', dim && 'text-muted-foreground')}>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate', mobile ? 'text-body' : 'text-sub', bold && 'font-semibold')}>{title}</span>
        {sub != null && <span className="mt-0.5 block truncate text-small text-muted-foreground">{sub}</span>}
        {children}
      </span>
      {(value != null || valueSub != null) && (
        <span className="shrink-0 text-right">
          {value != null && <span className={cn('block tabular-nums', mobile ? 'text-body' : 'text-sub', dim && 'text-muted-foreground')}>{value}</span>}
          {valueSub != null && <span className="mt-0.5 block text-small text-muted-foreground tabular-nums">{valueSub}</span>}
        </span>
      )}
      {mobile && onClick && <ChevronRight className="mt-1 size-4 shrink-0 text-[var(--zz-label-3)]" />}
    </button>
  );
}

// ---------- 朱红进度条 ----------
export function Bar({ value, max, className, label }: { value: number; max: number; className?: string; label?: string }) {
  const p = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)} className={cn('block h-1 overflow-hidden rounded-full bg-[var(--zz-fill-2)]', className)}>
      <span className="block h-full rounded-full bg-brand" style={{ width: `${p * 100}%` }} />
    </span>
  );
}

// ---------- 三格大数 ----------
export function Metric({ label, value, sub, bar, onClick, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; bar?: [number, number]; onClick?: () => void; className?: string }) {
  const body = (
    <>
      <div className="text-small text-muted-foreground">{label}</div>
      <div className="mt-1 text-[26px] font-semibold leading-tight tracking-tight tabular-nums">{value}</div>
      {bar && <Bar value={bar[0]} max={bar[1]} className="mt-2" />}
      {sub != null && <div className="mt-1.5 text-small text-muted-foreground tabular-nums">{sub}</div>}
    </>
  );
  const cls = cn('block w-full min-w-0 rounded-xl bg-card px-4 py-3.5 text-left ring-1 ring-[var(--zz-sep)]', onClick && 'hover:bg-[var(--zz-fill)]', className);
  return onClick ? <button type="button" className={cls} onClick={onClick}>{body}</button> : <div className={cls}>{body}</div>;
}

// 大数：整数部分大字，分以下小一号（¥2,075,927.50）
export function Big({ v }: { v: string }) {
  const [i, d] = v.split('.');
  return <>{i}{d != null && <small className="text-[0.6em] font-normal text-muted-foreground">.{d}</small>}</>;
}

// ---------- 一条有几步的路（预算八步、工资表三步） ----------
// 做完的朱红勾，当前一步朱红圈、浅朱红底，没到的空圈。点得开的给 href 或 onClick；中心助理只开第 03 步，其余灰显
export interface Step { no?: string; name: string; sub?: ReactNode; state: 'done' | 'now' | 'todo'; href?: string; onClick?: () => void; disabled?: boolean; selected?: boolean }
export function StepMark({ state }: { state: Step['state'] }) {
  if (state === 'done') return <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full bg-brand text-white"><Check className="size-2.5" strokeWidth={3.5} /></span>;
  if (state === 'now') return <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] border-brand"><span className="size-1.5 rounded-full bg-brand" /></span>;
  return <span aria-hidden className="size-4 shrink-0 rounded-full border-[1.5px] border-[var(--zz-label-3)]" />;
}
const STATE_TEXT = { done: t('已完成'), now: t('当前'), todo: t('未开始') };
export function StepStrip({ steps, label, className }: { steps: Step[]; label: string; className?: string }) {
  const mobile = useIsMobile();
  if (mobile) {
    // 手机：横向滚动的胶囊，默认滚到选中（或当前）的一步
    return (
      <nav aria-label={label} className={cn('-mx-4 flex gap-2 overflow-x-auto px-4 pb-1', className)}
        ref={(el) => { const on = el?.querySelector<HTMLElement>('[aria-current]'); if (el && on) el.scrollLeft = on.offsetLeft - 16; }}>
        {steps.map((s) => {
          const inner = <><StepMark state={s.state} /><span className="whitespace-nowrap">{s.no ? `${s.no} ` : ''}{s.name}</span></>;
          const cls = cn('flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-card px-3 text-sub ring-1 ring-[var(--zz-sep)]', (s.selected ?? s.state === 'now') && 'bg-[var(--zz-sel)] font-medium text-brand ring-transparent', s.disabled && 'opacity-40');
          return s.href && !s.disabled ? <a key={s.name} href={s.href} onClick={s.onClick} aria-current={s.selected ? 'step' : undefined} className={cls}>{inner}</a>
            : <span key={s.name} aria-current={s.selected ? 'step' : undefined} aria-disabled={s.disabled} className={cls}>{inner}</span>;
        })}
      </nav>
    );
  }
  return (
    <nav aria-label={label} className={cn('grid overflow-hidden rounded-xl bg-card ring-1 ring-[var(--zz-sep)]', className)} style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((s, i) => {
        const on = s.selected ?? s.state === 'now';
        const inner = (
          <>
            <span className="flex items-center gap-1.5"><StepMark state={s.state} />
              {s.no && <span className="text-small text-muted-foreground tabular-nums">{s.no}</span>}
              <b className={cn('truncate text-sub font-semibold', on && 'text-brand')}>{s.name}</b></span>
            {s.sub != null && <span className={cn('mt-0.5 block truncate text-small', on ? 'text-brand' : 'text-muted-foreground')}>{s.sub}</span>}
            <span className="sr-only">{STATE_TEXT[s.state]}</span>
          </>
        );
        const cls = cn('min-w-0 px-3 py-2.5 text-left', i > 0 && 'border-l border-[var(--zz-sep)]', on && 'bg-[var(--zz-sel)]', s.disabled ? 'cursor-default opacity-40' : (s.href || s.onClick) && 'hover:bg-[var(--zz-fill)]');
        if (s.disabled) return <span key={s.name} className={cls} aria-disabled>{inner}</span>;
        if (s.href) return <a key={s.name} href={s.href} onClick={s.onClick} className={cls} aria-current={on ? 'step' : undefined}>{inner}</a>;
        if (s.onClick) return <button key={s.name} type="button" onClick={s.onClick} className={cls} aria-current={on ? 'step' : undefined}>{inner}</button>;
        return <span key={s.name} className={cls} aria-current={on ? 'step' : undefined}>{inner}</span>;
      })}
    </nav>
  );
}

// ---------- 详情里的进度（提交 → 确认 → 核对 → …）：做完的灰点，当前朱红点加粗，没到的空心灰点 ----------
export function Timeline({ items, className }: { items: { label: ReactNode; at?: ReactNode; state: 'done' | 'now' | 'todo' }[]; className?: string }) {
  return (
    <ol className={cn('space-y-2.5', className)}>
      {items.map((x, i) => (
        <li key={i} className="flex items-center gap-3 text-sub">
          <span aria-hidden className={cn('size-2 shrink-0 rounded-full', x.state === 'done' && 'bg-[var(--zz-label-2)]', x.state === 'now' && 'bg-brand', x.state === 'todo' && 'border border-[var(--zz-label-3)]')} />
          <span className={cn('min-w-0 flex-1', x.state === 'now' && 'font-semibold text-brand', x.state === 'todo' && 'text-[var(--zz-label-3)]')}>{x.label}</span>
          {x.at != null && <span className="shrink-0 text-small text-muted-foreground tabular-nums">{x.at}</span>}
        </li>
      ))}
    </ol>
  );
}

// ---------- 要点：左边灰字标签右对齐，右边值 ----------
export function Facts({ rows, className }: { rows: [ReactNode, ReactNode, ReactNode?][]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sub', className)}>
      {rows.map(([k, v, f], i) => (
        <div key={i} className="contents">
          <dt className="min-w-16 text-right text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words">{v}{f != null && <span className="block text-small text-muted-foreground">{f}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

// 详情的页头：小字类别、大标题、金额
export function DetailHead({ kind, title, amount, sub }: { kind?: ReactNode; title: ReactNode; amount?: ReactNode; sub?: ReactNode }) {
  return (
    <header className="mb-4">
      {kind != null && <div className="text-small text-muted-foreground">{kind}</div>}
      <h2 className="mt-0.5 text-[22px] font-bold leading-tight tracking-tight">{title}</h2>
      {amount != null && <div className="mt-1 text-[22px] font-medium tabular-nums">{amount}</div>}
      {sub != null && <div className="mt-1 text-sub text-muted-foreground">{sub}</div>}
    </header>
  );
}

// 区块小标题（等财务办 5 件、去预算 ›）
export function Head({ children, right, className }: { children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={cn('mt-6 mb-2 flex items-baseline gap-2 px-1', className)}>
      <h2 className="text-sub font-semibold text-muted-foreground">{children}</h2>
      {right != null && <span className="ml-auto text-small text-muted-foreground">{right}</span>}
    </div>
  );
}

// 表格（桌面）：白底圆角，表头灰字，数字右对齐、等宽
export function Table({ head, rows, foot, className, align }: { head: ReactNode[]; rows: ReactNode[][]; foot?: ReactNode[]; className?: string; align?: ('l' | 'r')[] }) {
  const a = (i: number) => (align?.[i] === 'r' ? 'text-right tabular-nums' : 'text-left');
  return (
    <div className={cn('overflow-x-auto rounded-xl bg-card ring-1 ring-[var(--zz-sep)]', className)}>
      <table className="w-full text-sub">
        <thead><tr className="border-b border-[var(--zz-sep)] text-small text-muted-foreground">{head.map((h, i) => <th key={i} scope="col" className={cn('px-3.5 py-2 font-normal whitespace-nowrap', a(i))}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, j) => <tr key={j} className="border-b border-[var(--zz-sep)] last:border-b-0 even:bg-[var(--zz-fill)]/40">{r.map((c, i) => <td key={i} className={cn('px-3.5 py-2 align-middle', a(i))}>{c}</td>)}</tr>)}</tbody>
        {foot && <tfoot><tr className="border-t border-[var(--zz-sep-2)] font-semibold">{foot.map((c, i) => <td key={i} className={cn('px-3.5 py-2', a(i))}>{c}</td>)}</tr></tfoot>}
      </table>
    </div>
  );
}

// 一行灰字说明（表下面）
export const Foot = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('mt-1.5 px-1 text-small text-muted-foreground', className)}>{children}</p>;

// 万元（中心负责人看的大数旁边）
export const ymd = (v: string | null | undefined) => (v ? v.slice(0, 10) : '—');
export const md = (v: string | null | undefined) => (v ? v.slice(5, 10) : '—');

// ---------- 办理：带输入项的用表单，破坏性的（退回、驳回）先确认 ----------
// 确认框标题是问句、正文写后果、默认按钮是取消；只有一个说明原因的输入项的退回、驳回也用确认框（原因写在框里）
export interface FinAct { label: string; title: string; hint?: ReactNode; fields: Field[]; danger?: boolean; question?: string; run: (v: Record<string, string>) => Promise<unknown> }
export function RunAct({ act, onClose, onDone }: { act: FinAct | null; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState('');
  useEffect(() => setError(''), [act]);
  if (!act) return null;
  const f = act.fields[0];
  const simple = act.danger && (act.fields.length === 0 || (act.fields.length === 1 && !f.options && (!f.type || f.type === 'area')));
  if (simple) {
    return <ConfirmDialog open title={act.question ?? t('{0}？', { 0: act.title })} body={act.hint} action={act.label} error={error}
      input={f ? { label: f.label, required: f.required ?? true } : undefined}
      onConfirm={async (v) => { try { await act.run(f ? { [f.name]: v } : {}); onClose(); onDone(); } catch (e) { setError((e as Error).message); } }} onClose={onClose} />;
  }
  return <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger}
    onSubmit={async (v) => { await act.run(v); onDone(); }} onClose={onClose} />;
}
