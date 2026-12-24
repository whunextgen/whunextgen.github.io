// 财务一组（改版第三块，12-16）共用的小部件：栏放进工具栏、分栏、列表行、对象页的页头和按钮、朱红进度条、八步条、详情里的进度、要点、三格大数。
// 规矩：朱红只给主操作、选中、完成和进度；金色只给实际币（这一组页面里没有）；不用绿色，进度不用墨色，状态写灰字，例外加粗加图标。
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronRight, CircleCheck, CircleDot, CircleMinus, Clock, Search, TriangleAlert } from 'lucide-react';
import { useRoute } from '@/app/Shell';
import { FieldGroup } from '@/components/ui/field';
import { go } from '../../bridge';
import { cn } from 'cn';
import { t } from '../../i18n';
import { useToolbar } from '../../app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ActDialog, ConfirmDialog, FieldInput, Segmented, type Field } from '../kit';
import { Btn, MenuButton, PageScope, PaneHead, type Back, type PageInfo } from '../split';

// ---------- 页里的东西放进工具栏 ----------
// 并成一项的页（单据、库、项目、工资）：栏由外层放进工具栏的分组按钮，栏里的页再补上状态行、旁边的按钮组和主操作。
// 外层只调一次 useToolbar：栏里的页经 useFinBar 交上来，外层合起来放。
// 栏里的内容页（一张单据、一个项目）经 PaneHead 报上自己的标题和上一层：手机上换成大标题和左上角返回，栏收起
export interface FinBar { status?: ReactNode; actions?: ReactNode; primary?: ReactNode }
const BarCtx = createContext<((b: FinBar) => void) | null>(null);
export function useFinBar(b: FinBar, deps: unknown[]) {
  const set = useContext(BarCtx);
  useEffect(() => { if (set) set(b); }, deps);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => set?.({}), [set]);
}

// 栏：桌面在工具栏的分组按钮里（一段一段的胶囊），手机在大标题下面用分段控件；进到一项里面时手机上收起
export function FinTabs<K extends string>({ tabs, value, onChange, label, children, status }: {
  tabs: [K, string][]; value: K | null; onChange: (k: K) => void; label: string; children: ReactNode; status?: ReactNode;
}) {
  const mobile = useIsMobile();
  const [bar, setBar] = useState<FinBar>({});
  const [ver, setVer] = useState(0);
  const [page, setPage] = useState<PageInfo | null>(null);
  const set = useMemo(() => (b: FinBar) => { setBar(b); setVer((v) => v + 1); }, []);
  const inner = mobile && !!page?.back;
  const seg = tabs.length > 1 && value != null && !inner && (
    <Segmented value={value} onChange={onChange} options={tabs} label={label} size="sm" className={mobile ? 'w-full' : 'h-7 bg-transparent'} />
  );
  const actions = bar.actions;
  useToolbar({
    status: bar.status ?? status,
    group: !mobile && (seg || actions) ? <>{seg}{seg && actions && <i aria-hidden className="mx-0.5 h-4 w-px bg-[var(--zz-sep-2)]" />}{actions}</> : mobile && actions ? actions : undefined,
    primary: bar.primary,
    title: inner ? page!.title : undefined, back: inner ? page!.back : undefined,
  }, [ver, value, mobile, tabs.map(([k]) => k).join(), status, inner, page?.title, page?.back?.href]);
  return (
    <BarCtx.Provider value={set}><PageScope value={setPage}>
      <div className="pt-3">
        {mobile && seg && <div className="mb-3">{seg}</div>}
        {children}
      </div>
    </PageScope></BarCtx.Provider>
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
    className={cn('rounded-full', icon ? (mobile ? 'size-11 p-0' : 'size-8 p-0') : mobile ? 'h-11 px-4 text-[17px]' : 'h-8 px-4')}>{children}</Button>;
}

// 一项能办的事：写成按钮放在标题右边，常用的在前；放不下的归到一个写明名字的按钮里（不用「…」）
export interface ObjAct { label: string; onClick: () => void; disabled?: boolean; sub?: ReactNode }
export function Acts({ items, menu, max = 3 }: { items: (ObjAct | false | null | undefined)[]; menu?: string; max?: number }) {
  const xs = items.filter(Boolean) as ObjAct[];
  const top = xs.length > max && menu ? xs.slice(0, max - 1) : xs, rest = xs.slice(top.length);
  return <>{top.map((a) => <Btn key={a.label} onClick={a.onClick} disabled={a.disabled}>{a.label}</Btn>)}{rest.length > 0 && <MenuButton label={menu!} acts={rest} />}</>;
}

// ---------- 分栏 ----------
// 电脑：左边是可滚动的列表（约三分之一），选中的一行一直高亮，右边直接是内容；手机：先是列表，点一行进一页，左上角返回。
// 选中哪一项写在地址里，前进后退可用
// slim：左边只是几个名字（一页里的几节），窄一些，宽度留给右边的表
export function Split({ list, detail, open, slim }: { list: ReactNode; detail: ReactNode; open: boolean; slim?: boolean }) {
  const mobile = useIsMobile();
  if (mobile) return <div>{open ? detail : list}</div>;
  return (
    <div className={cn('mx-auto grid max-w-[1320px] items-start pt-1', slim ? 'grid-cols-[176px_minmax(0,1fr)] gap-5' : 'grid-cols-[minmax(250px,4fr)_minmax(0,9fr)] gap-6 xl:gap-8')}>
      <div data-list="" className="sticky top-16 -mx-1 max-h-[calc(100dvh-5rem)] min-w-0 overflow-y-auto px-1 pb-4">{list}</div>
      <div className="min-w-0">{detail}</div>
    </div>
  );
}

// 对象页的页头：名字就是标题，下面一行灰字，右边是能办的事；value 是这一项最要紧的一个数。
// 手机上名字进工具栏的大标题，左上角返回到 back
export function ObjTitle({ title, sub, value, actions, back, desk }: { title: string; sub?: ReactNode; value?: ReactNode; actions?: ReactNode; back: Back; desk?: boolean }) {
  const mobile = useIsMobile();
  useEffect(() => { if (mobile || desk) window.scrollTo(0, 0); }, [title]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <><PaneHead title={title} sub={sub} actions={actions} back={mobile || desk ? back : undefined} />
    {value != null && <div className="-mt-2 mb-4 text-[26px] leading-tight font-semibold tracking-tight tabular-nums">{value}</div>}</>;
}

// 列表上方的搜索框
export function SearchBox({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string }) {
  return (
    <div className="relative mb-3">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="search" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? label} className="h-9 rounded-xl border-0 bg-[var(--zz-fill)] pl-9 max-md:h-11" />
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

// 列表里的一行：名称、一行灰字；右边金额（或动作词）和日期。选中的一行保持高亮
export function ListRow({ title, sub, value, valueSub, selected, onClick, href, dim, children, bold }: {
  title: ReactNode; sub?: ReactNode; value?: ReactNode; valueSub?: ReactNode; selected?: boolean; onClick?: () => void; href?: string; dim?: boolean; children?: ReactNode; bold?: boolean;
}) {
  const mobile = useIsMobile();
  const Tag = (href ? 'a' : 'button') as 'button';
  const props = (href ? { href, onClick } : { type: 'button', onClick }) as object;
  return (
    <Tag {...props} aria-current={selected ? 'true' : undefined} data-row=""
      className={cn('flex w-full gap-3 px-2.5 py-2 text-left transition-colors', sub != null || valueSub != null || children ? 'items-start' : 'items-center',
        mobile ? 'min-h-14 border-b border-[var(--zz-sep)] bg-card px-3.5 py-2.5 last:border-b-0' : 'rounded-lg hover:bg-[var(--zz-fill)]',
        selected && !mobile && 'bg-[var(--zz-fill-2)] hover:bg-[var(--zz-fill-2)]', dim && 'text-muted-foreground')}>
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
      {mobile && (onClick || href) && <ChevronRight className={cn('size-4 shrink-0 text-[var(--zz-label-3)]', (sub != null || valueSub != null || children) && 'mt-1')} />}
    </Tag>
  );
}

// 手机列表里带一个办理按钮的一行（回写、标记已办这类一步办完的事）
export function RowBtn({ title, sub, value, label, onClick, href }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; label?: string; onClick?: () => void; href?: string }) {
  return (
    <div className="flex min-h-14 items-center gap-3 px-3.5 py-2.5">
      <span className="min-w-0 flex-1">{href ? <a href={href} className="block text-body">{title}</a> : <span className="block text-body">{title}</span>}{sub != null && <span className="mt-0.5 block text-small text-muted-foreground">{sub}</span>}</span>
      {value != null && <span className="shrink-0 text-sub tabular-nums">{value}</span>}
      {label && <Button variant="secondary" className="h-9 shrink-0" onClick={onClick}>{label}</Button>}
    </div>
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
          const cls = cn('flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-card px-3 text-sub ring-1 ring-[var(--zz-sep)]', (s.selected ?? s.state === 'now') && 'font-semibold text-brand ring-[1.5px] ring-brand', s.disabled && 'opacity-40');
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
        const cls = cn('min-w-0 px-3 py-2.5 text-left', i > 0 && 'border-l border-[var(--zz-sep)]', on && 'shadow-[inset_0_-2px_0_var(--brand)]', s.disabled ? 'cursor-default opacity-40' : (s.href || s.onClick) && 'hover:bg-[var(--zz-fill)]');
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
// 库里的时刻是 UTC，写成北京时间的「月-日 时:分」
export const bjT = (v: string | null | undefined) => { const x = v ? Date.parse(v) : NaN; return Number.isNaN(x) ? '—' : new Date(x + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' '); };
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

// ---------- 状态：形状加文字，不靠颜色分 ----------
// 等人办：圆心点；在走：钟；办完：勾；要留意（退回、超预算、到期）：三角；不再办（驳回、释放、停用）：横线。朱红只给「等人办」
export type Tone = 'wait' | 'doing' | 'done' | 'alert' | 'off';
export const toneOf = (k: string): Tone => (({ warn: 'wait', pri: 'doing', ok: 'done', bad: 'alert' }) as Record<string, Tone>)[k] ?? 'off';
const SHAPE = { wait: CircleDot, doing: Clock, done: CircleCheck, alert: TriangleAlert, off: CircleMinus };
export function State({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  const I = SHAPE[tone];
  return <span className={cn('inline-flex items-start gap-1.5', tone === 'off' ? 'text-muted-foreground' : 'text-foreground', tone === 'alert' && 'font-semibold', className)}>
    <I aria-hidden className={cn('mt-[0.2em] size-3.5 shrink-0', tone === 'wait' ? 'text-brand' : tone === 'alert' ? 'text-foreground' : 'text-[var(--zz-label-2)]')} /><span className="min-w-0">{children}</span></span>;
}

// ---------- 表的上方：范围、搜索、筛选；选中几行后换成批量操作 ----------
export function TableBar({ seg, search, children, picked = 0, batch, onClear }: { seg?: ReactNode; search?: { value: string; onChange: (v: string) => void; label: string }; children?: ReactNode; picked?: number; batch?: ReactNode; onClear?: () => void }) {
  if (picked > 0) return (
    <div role="toolbar" aria-label={t('批量操作')} className="mb-3 flex min-h-9 flex-wrap items-center gap-2 rounded-xl bg-[var(--zz-fill)] py-1 pr-1.5 pl-3.5 text-sub">
      <b className="font-semibold">{t('已选 {0} 项', { 0: picked })}</b><span className="ml-auto flex flex-wrap items-center gap-2">{batch}<Btn onClick={onClear}>{t('取消选择')}</Btn></span></div>
  );
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {seg}
      {search && <div className="min-w-52 flex-1 max-md:basis-full [&>div]:mb-0"><SearchBox {...search} /></div>}
      {children}
    </div>
  );
}
export const pickCls = 'h-9 min-w-0 rounded-xl bg-[var(--zz-fill)] px-3 text-sub outline-none max-md:h-11 max-md:flex-1';

// ---------- 项目多的表单开整页，不塞弹窗 ----------
// 要填的超过六项时，这一页换成表单：地址多一个 form=1，后退就回到原来那一页。用法：const page = useFormPage(act, setAct, reload, 上一层)；page 有值就只画它，没有的照旧用 RunAct
export function useFormPage(act: FinAct | null, setAct: (a: null) => void, onDone: () => void, back: Back): ReactNode | null {
  const route = useRoute(), on = new URLSearchParams(route.split('?')[1] ?? '').has('form'), big = !!act && act.fields.length > 6;
  const [was, setWas] = useState(false);
  useEffect(() => { if (big && !on && !was) go(`#${route}${route.includes('?') ? '&' : '?'}form=1`); if (!big && on && !was) go(`#${route.replace(/[?&]form=1/, '')}`, true); }, [big]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (on) setWas(true); else if (was) { setWas(false); setAct(null); } }, [on]);   // eslint-disable-line react-hooks/exhaustive-deps
  const leave = () => { if (new URLSearchParams(location.search).has('form')) history.back(); else setAct(null); };
  return big ? <FormPage act={act!} back={back} onDone={() => { onDone(); leave(); }} onCancel={leave} /> : null;
}
function FormPage({ act, back, onDone, onCancel }: { act: FinAct; back: Back; onDone: () => void; onCancel: () => void }) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(act.fields.map((f) => [f.name, f.value ?? ''])));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async () => {
    const miss = act.fields.find((f) => (f.required ?? true) && f.type !== 'check' && f.type !== 'multi' && f.options && !v[f.name]);
    if (miss) { setError(t('请选择{0}', { 0: miss.label })); return; }
    setBusy(true); setError('');
    try { await act.run(v); onDone(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <form className="mx-auto max-w-[880px] pb-8" onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <ObjTitle desk title={act.title} back={back} />
      {act.hint && <p className="-mt-2 mb-4 max-w-prose text-sub text-muted-foreground">{act.hint}</p>}
      <div className="rounded-xl bg-card p-4 ring-1 ring-[var(--zz-sep)] md:p-6">
        <FieldGroup className="grid gap-x-6 gap-y-5 md:grid-cols-2">
          {act.fields.map((f) => <div key={f.name} className={cn('min-w-0', (f.type === 'multi' || f.type === 'area' || f.type === 'check') && 'md:col-span-2')}><FieldInput f={f.required === false ? { ...f, label: f.label.replace(/（选填）$/, '') } : f} value={v[f.name] ?? ''} set={(x) => setV((o) => ({ ...o, [f.name]: x }))} /></div>)}
        </FieldGroup>
        {error && <p role="alert" className="mt-5 rounded-xl bg-[var(--zz-fill)] px-3.5 py-3 text-sub"><State tone="alert">{error}</State></p>}
        <div className="mt-6 flex justify-end gap-2"><Button type="button" variant="secondary" className="rounded-full px-4 max-md:h-11" onClick={onCancel} disabled={busy}>{t('取消')}</Button><Button type="submit" data-primary-action="" className="rounded-full px-5 max-md:h-11" disabled={busy}>{act.label}</Button></div>
      </div>
    </form>
  );
}

// 搜索词、筛选、页码：点进一条再后退时还在；换到别的页再来也还在，刷新页面后清空
const KEEP = new Map<string, unknown>();
export function useKeep<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => (KEEP.has(key) ? KEEP.get(key) as T : init));
  return [v, (x) => { KEEP.set(key, x); set(x); }];
}
