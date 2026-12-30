// 组件库的唯一入口：页面只从这里取部件（native/kit）。每一样用在哪里见 docs/components.md，样子见开发时的 /ui-gallery。
//   button.tsx 按钮；group.tsx 分组、行、小标题、空状态、说明条、要点、大数、状态、标签、头像；field.tsx 输入；controls.tsx 分段、表单、确认框、左滑、进度环、勾选圈；
//   table.tsx 表；split.tsx 分栏、标题、按钮菜单；progress.tsx 步骤；icons.ts 图标；本文件：页面外框、页头、加载与出错、金额、提示、办理框、右侧面板
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { money as fmtMoney, type Field } from '../base';
import { t } from '../i18n';
import { ConfirmDialog, FormSheet } from './controls';
import { FieldInput } from './field';
import { Facts, Group, ListRow, Note, type Fact } from './group';
import type { ObjAct } from './split';

export { Button, buttonClass, type ButtonKind } from '@/components/ui/button';
export { CheckCircle, ConfirmDialog, FormSheet, PageSegs, ProgressRing, Segmented, SEGMENTS_MAX_PHONE, SwipeRow, type Detent, type SwipeAction } from './controls';
export * from './field';
export * from './chart';
export * from './group';
export * from './progress';
export * from './split';
export * from './table';
export { PAGE, useCut } from './more';

// ---------- 页面的外框 ----------
// 一栏的页居中，880 宽；wide 是有表格的页，1320；inner 是套在分段、分栏里的，上边距由外层留
export const Page = ({ children, wide, inner, className }: { children: ReactNode; wide?: boolean; inner?: boolean; className?: string }) => <div className={cn('mx-auto pb-8', !inner && 'pt-4 max-md:pt-2', wide ? 'max-w-[1320px]' : 'max-w-[880px]', className)}>{children}</div>;

// ---------- 页头 ----------
export function PageHeader({ title, description, actions, crumb, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; crumb?: ReactNode; className?: string }) {
  return (
    <div data-page-head={crumb ? undefined : (description || actions ? '' : 'bare')} className={cn('flex flex-wrap items-end gap-3 pt-4 pb-4', className)}>
      <div className="min-w-0 flex-1">
        {crumb && <div className="mb-1 text-small text-muted-foreground">{crumb}</div>}
        {/* 没有 crumb 的是页名，新外壳的工具栏已经显示，在外壳里隐藏（index.css）；有 crumb 的是对象名（课题、单据、任务），照常显示 */}
        <h1 data-page-title={crumb ? undefined : ''} className="text-large font-bold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-[72ch] text-sub text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ---------- 加载、出错 ----------
export function PageSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-4 py-4" aria-busy="true" aria-label={t('加载中…')}>
      <Skeleton className="h-8 w-48" />
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
    </div>
  );
}
export const ErrorState = ({ error }: { error: Error }) => <Note tone="bad" title={t('加载失败')} className="my-4">{error.message}</Note>;
// 有错显示错误，否则骨架屏
export const Loading = ({ error, rows }: { error?: Error | null; rows?: number }) => (error ? <ErrorState error={error} /> : <PageSkeleton rows={rows} />);

// 金额：等宽数字，负数标红
export function Money({ v, className, unit }: { v: string | number | null | undefined; className?: string; unit?: boolean }) {
  const n = Number(v ?? 0);
  return <span className={cn('tabular-nums', n < 0 && 'text-bad', className)}>{fmtMoney(v)}{unit && <small className="ml-1 text-muted-foreground">{t('元')}</small>}</span>;
}

// 办完的提示（几秒后消失）
export const notify = {
  ok: (text: ReactNode) => toast.success(text),
  err: (e: unknown) => toast.error(e instanceof Error ? e.message : String(e)),
};

// ---------- 办一件事 ----------
// label 是按钮上的字。做不回去的（danger）且最多只有一个说明原因的输入项：用确认框，标题写成问句；其余用操作框。办成后 onDone 重读
export interface Act { title: string; hint?: ReactNode; label?: string; submitLabel?: string; question?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown>; extra?: (v: Record<string, string>) => ReactNode }
export type DoAct = Act & { label: string };   // 按钮上的字一定有（排成一排按钮的）
export function ActHost({ act, onClose, onDone }: { act: Act | null; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState('');
  useEffect(() => setError(''), [act]);
  if (!act) return null;
  const f = act.fields[0], label = act.submitLabel ?? act.label;
  if (act.danger && !act.extra && (!f || (act.fields.length === 1 && !f.options && !f.render && !f.value && (!f.type || f.type === 'area')))) {
    return <ConfirmDialog open title={act.question ?? (/[？?]$/.test(act.title) ? act.title : t('{0}？', { 0: act.title }))} body={act.hint} action={label ?? t('确认')} error={error}
      input={f ? { label: f.label, required: f.required ?? true } : undefined}
      onConfirm={async (v) => { try { await act.run(f ? { [f.name]: v } : {}); onClose(); onDone(); } catch (e) { setError((e as Error).message); } }} onClose={onClose} />;
  }
  return <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={label} danger={act.danger} extra={act.extra} onSubmit={(v) => act.run(v).then(onDone)} onClose={onClose} />;
}

// ---------- 带输入项的操作框：参数与旧的 ActionDialog 相同 ----------
// 改版（12-16）：用 FormSheet（手机上带抓手、半屏、下滑关闭；宽屏居中，右下取消、完成）。
// danger 不再显示成红色按钮（红色不表示危险）；没有输入项的（如「撤回」）就是一次确认，用 ConfirmDialog，默认按钮是取消。
// 填了内容还没提交时关掉，先问「放弃填写的内容？」（#122）
// extra：跟着填写内容变化的提示（如研究单元名字的命名规矩），放在输入项下面
// 表单比窗口长时，出错的一条滚进来，不藏在下面
const intoView = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' });
export function ActDialog({ title, hint, fields, submitLabel = t('确认'), danger, onSubmit, onClose, wide, extra }: {
  title: string; hint?: ReactNode; fields: Field[]; submitLabel?: string; danger?: boolean; wide?: boolean; extra?: (values: Record<string, string>) => ReactNode;
  onSubmit: (values: Record<string, string>) => Promise<unknown>; onClose: () => void;
}) {
  void danger;   // 调用方的接口不变；危险操作靠确认，不靠颜色
  const init = useMemo(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])), []);   // eslint-disable-line react-hooks/exhaustive-deps
  const [values, setValues] = useState<Record<string, string>>(init);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const dirty = fields.some((f) => (values[f.name] ?? '') !== (f.value ?? ''));
  const close = () => { if (busy) return; if (dirty) { setLeaving(true); return; } onClose(); };
  const run = async () => {
    const miss = fields.find((f) => (f.required ?? true) && f.type !== 'check' && f.type !== 'multi' && f.options && !values[f.name]);
    if (miss) { setError(t('请选择{0}', { 0: miss.label })); return; }
    setBusy(true); setError('');
    try { await onSubmit(values); onClose(); } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  if (fields.length === 0) {
    return <ConfirmDialog open title={title} body={hint} action={submitLabel} onConfirm={run} onClose={onClose} busy={busy} error={error} />;
  }
  return (
    <>
      <FormSheet open onClose={close} title={title} description={hint} form="act-form" doneLabel={submitLabel} busy={busy} wide={wide}>
        <form id="act-form" onSubmit={(e) => { e.preventDefault(); run(); }} className="space-y-4">
          {fields.map((f) => <FieldInput key={f.name} f={f} value={values[f.name] ?? ''} set={(v) => setValues((o) => ({ ...o, [f.name]: v }))} />)}
          {extra?.(values)}
          {error && <div ref={intoView}><Note tone="bad">{error}</Note></div>}
        </form>
      </FormSheet>
      <ConfirmDialog open={leaving} title={t('放弃填写的内容？')} body={t('还没有提交，关掉后这次填写的内容不保留。')} action={t('放弃填写')}
        onConfirm={() => { setLeaving(false); onClose(); }} onClose={() => setLeaving(false)} />
    </>
  );
}

// 较长的表单或说明（只读的外框：只有关闭键，表单自己的提交在内容里）。
// 手机上用 FormSheet（带抓手、半屏，可拖到全屏、下滑关闭）；宽屏从右侧滑出
export function Panel({ title, description, open, onClose, children, side }: { title: ReactNode; description?: ReactNode; open: boolean; onClose: () => void; children: ReactNode; side?: 'right' | 'bottom' }) {
  const mobile = useIsMobile();
  if (mobile || side === 'bottom') return <FormSheet open={open} onClose={onClose} title={title} description={description}>{children}</FormSheet>;
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-xl">
        <SheetHeader><SheetTitle>{title}</SheetTitle><SheetDescription className={description ? undefined : 'sr-only'}>{description ?? title}</SheetDescription></SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))]">{children}</div>
      </SheetContent>
    </Sheet>
  );
}


// 点一行打开的详情：几行事实，下面是能办的事，一行一件；没有能办的就只看。children 放在事实和能办的事之间
export function DetailPanel({ title, facts, acts = [], onClose, children }: { title: ReactNode; facts: Fact[]; acts?: ObjAct[]; onClose: () => void; children?: ReactNode }) {
  return <Panel open onClose={onClose} title={title}><div className="space-y-4">
    <Facts rows={facts} />{children}
    {acts.length > 0 && <Group>{acts.map((a) => <ListRow key={a.label} title={a.label} href={a.href} onClick={a.onClick ? () => { onClose(); a.onClick!(); } : undefined} />)}</Group>}</div></Panel>;
}
