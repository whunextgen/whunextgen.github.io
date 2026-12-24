// 列表页的一套写法（12-23 按苹果的原则重做）：一页一件事；分段居中；一行一项，点进去再办；一页只有工具栏上一个朱红主操作。
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { FormSheet, Segmented } from './controls';
import { ActDialog, type Field } from './kit';
import { Group, GroupRow } from './group';

export const ListPage = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[880px] pt-4 pb-8">{children}</div>;

export function PageSegs<V extends string>({ value, onChange, options, label }: { value: V; onChange: (v: V) => void; options: [V, string][]; label: string }) {
  if (options.length < 2) return null;
  return <div className="mb-2 flex justify-center"><Segmented value={value} onChange={onChange} options={options} label={label} className="md:min-w-[22rem]" /></div>;
}

// 工具栏末端的主操作
export const Primary = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <Button data-primary-action="" className="h-8 rounded-full px-4" onClick={onClick}>{children}</Button>;

// 一行：左边名称和一行说明，右边一个值；能点的带箭头，不能点的不带
export function NavRow({ title, sub, value, href, onClick, strong }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; href?: string; onClick?: () => void; strong?: boolean }) {
  const body = <>
    <span className="min-w-0 flex-1"><span className={cn('block text-body', strong && 'font-medium')}>{title}</span>{sub && <span className="block text-small text-muted-foreground">{sub}</span>}</span>
    {value != null && value !== '' && <span className="max-w-[45%] shrink-0 text-right text-sub text-muted-foreground tabular-nums">{value}</span>}
    {(href || onClick) && <ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--zz-label-3)]" />}
  </>;
  const cls = 'flex min-h-12 w-full items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 text-left last:border-b-0 hover:bg-[var(--zz-fill)]';
  if (href) return <a href={href} target={/^https?:/.test(href) ? '_blank' : undefined} rel="noreferrer" className={cls}>{body}</a>;
  if (onClick) return <button type="button" onClick={onClick} className={cls}>{body}</button>;
  return <GroupRow className="min-h-12">{body}</GroupRow>;
}

export interface SheetAct { label: string; onClick?: () => void; href?: string }
// 点一行打开的详情：上面几行事实，下面是能办的事，一行一件；没有能办的就只看
// children 放在事实和能办的事之间（如一轮投稿里的各位审稿人）
export function DetailSheet({ title, facts, acts, onClose, children }: { title: ReactNode; facts: [string, ReactNode][]; acts: SheetAct[]; onClose: () => void; children?: ReactNode }) {
  const shown = facts.filter(([, v]) => v != null && v !== false && v !== '');
  return (
    <FormSheet open onClose={onClose} title={title}>
      <div className="space-y-4 pt-1">
        {shown.length > 0 && <Group>{shown.map(([k, v]) => <GroupRow key={k}><span className="w-24 shrink-0 self-start text-muted-foreground">{k}</span><span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{v}</span></GroupRow>)}</Group>}
        {children}
        {acts.length > 0 && <Group>{acts.map((a) => <NavRow key={a.label} title={a.label} href={a.href} onClick={a.onClick ? () => { onClose(); a.onClick!(); } : undefined} />)}</Group>}
      </div>
    </FormSheet>
  );
}

// 办一件事的对话框：旧组件给的动作写 label，原生页写 submitLabel，两种都收；办成后 onDone 重读
export interface ListAct { title: string; hint?: ReactNode; label?: string; submitLabel?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown>; extra?: (v: Record<string, string>) => ReactNode }
export const ActHost = ({ act, onClose, onDone }: { act: ListAct | null; onClose: () => void; onDone: () => void }) => (act
  ? <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel ?? act.label} danger={act.danger} extra={act.extra} onSubmit={(v) => act.run(v).then(onDone)} onClose={onClose} /> : null);
