// 新页面（shadcn/ui）共用的小部件：页头、加载与出错、空状态、状态徽标、金额、带输入项的操作框（ActDialog，与旧的 ActionDialog 同一套参数）。
// 窄屏（< 768px）上操作框从底部弹出（Sheet），宽屏是居中的对话框（Dialog）。
import { useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronsUpDown, AlertCircle } from 'lucide-react';
import { cn } from 'cn';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge as UiBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Field as UiField, FieldGroup, FieldLabel, FieldSet, FieldLegend } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { useIsMobile } from '@/hooks/use-mobile';
import type { Field } from '../ui';
import { money as fmtMoney } from '../ui';
import { t } from '../i18n';

export type { Field };

// ---------- 页头 ----------
export function PageHeader({ title, description, actions, crumb, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; crumb?: ReactNode; className?: string }) {
  return (
    <div data-page-head={crumb ? undefined : (description || actions ? '' : 'bare')} className={cn('flex flex-wrap items-end gap-x-3 gap-y-2 pt-5 pb-4', className)}>
      <div className="min-w-0 flex-1">
        {crumb && <div className="mb-1 text-xs text-muted-foreground">{crumb}</div>}
        {/* 没有 crumb 的是页名，新外壳的工具栏已经显示，在外壳里隐藏（index.css）；有 crumb 的是对象名（课题、单据、任务），照常显示 */}
        <h1 data-page-title={crumb ? undefined : ''} className="text-xl font-semibold leading-tight tracking-tight md:text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-[72ch] text-[13px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ---------- 加载、出错、空 ----------
export function PageSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-4 py-5" aria-busy="true" aria-label={t('加载中…')}>
      <Skeleton className="h-7 w-48" />
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
    </div>
  );
}
export function ErrorState({ error }: { error: Error }) {
  return (
    <Alert variant="destructive" className="my-5">
      <AlertCircle />
      <AlertTitle>{t('加载失败')}</AlertTitle>
      <AlertDescription>{error.message}</AlertDescription>
    </Alert>
  );
}
// 与旧的 Loading 同用法：有错显示错误，否则骨架屏
export const Loading = ({ error, rows }: { error?: Error | null; rows?: number }) => (error ? <ErrorState error={error} /> : <PageSkeleton rows={rows} />);
export const Empty = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('py-1 text-sm text-muted-foreground', className)}>{children}</p>;

// ---------- 状态徽标：旧页面的 tone（ok / warn / bad / pri / 空）对到颜色 ----------
const TONE: Record<string, string> = {
  ok: 'bg-ok/10 text-ok border-ok/20',
  warn: 'bg-warn/10 text-warn border-warn/25',
  bad: 'bg-bad/10 text-bad border-bad/20',
  pri: 'bg-brand-soft text-brand border-brand/20',
  '': 'bg-secondary text-muted-foreground',
};
export function StatusBadge({ tone = '', children, className }: { tone?: string; children: ReactNode; className?: string }) {
  return <UiBadge variant="outline" className={cn('font-normal', TONE[tone] ?? TONE[''], className)}>{children}</UiBadge>;
}

// 金额：等宽数字，负数标红
export function Money({ v, className, unit }: { v: string | number | null | undefined; className?: string; unit?: boolean }) {
  const n = Number(v ?? 0);
  return <span className={cn('tabular-nums', n < 0 && 'text-bad', className)}>{fmtMoney(v)}{unit && <small className="ml-0.5 text-muted-foreground">{t('元')}</small>}</span>;
}

// 一行「标签：值」
export function Stat({ k, v, f, tone, className }: { k: ReactNode; v: ReactNode; f?: ReactNode; tone?: string; className?: string }) {
  return (
    <div className={cn('min-w-0 rounded-xl border bg-card px-4 py-3', className)}>
      <div className="text-xs text-muted-foreground">{k}</div>
      <div className={cn('mt-0.5 truncate text-xl font-semibold tabular-nums tracking-tight', tone === 'bad' && 'text-bad', tone === 'ok' && 'text-ok')}>{v}</div>
      {f && <div className="text-xs text-muted-foreground">{f}</div>}
    </div>
  );
}

// 办完的提示（右下角，几秒后消失）
export const notify = {
  ok: (text: ReactNode) => toast.success(text),
  err: (e: unknown) => toast.error(e instanceof Error ? e.message : String(e)),
};

// ---------- 可搜索的下拉（人员、申请这类很长的选项） ----------
export function SearchPick({ options, value, onChange, label, required, id }: { options: [string, string][]; value: string; onChange: (v: string) => void; label: string; required?: boolean; id?: string }) {
  const [open, setOpen] = useState(false);
  const cur = options.find(([v]) => v === value)?.[1];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-required={required} aria-label={label} className="h-9 w-full justify-between font-normal">
          <span className={cn('truncate', !cur && 'text-muted-foreground')}>{cur ?? t('请选择')}</span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command filter={(v, s) => (v.toLocaleLowerCase().includes(s.trim().toLocaleLowerCase()) ? 1 : 0)}>
          <CommandInput placeholder={t('输入姓名或关键词搜索…')} />
          <CommandList>
            <CommandEmpty>{t('没有匹配选项')}</CommandEmpty>
            {!required && <CommandItem value={t('（不选）')} onSelect={() => { onChange(''); setOpen(false); }}>{t('（不选）')}</CommandItem>}
            {options.map(([v, n]) => (
              <CommandItem key={v} value={`${n} ${v}`} onSelect={() => { onChange(v); setOpen(false); }}>
                <Check className={cn(value === v ? 'opacity-100' : 'opacity-0')} />{n}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const NONE = '__none__';   // Radix 的 Select 不收空字符串，空选项用这个占位

function FieldInput({ f, value, set }: { f: Field; value: string; set: (v: string) => void }) {
  const id = `act-${f.name}`;
  const required = f.required ?? true;
  if (f.type === 'check') {
    return (
      <UiField orientation="horizontal">
        <Checkbox id={id} checked={value === 'true'} onCheckedChange={(c) => set(String(c === true))} />
        <FieldLabel htmlFor={id} className="font-normal">{f.label}</FieldLabel>
      </UiField>
    );
  }
  if (f.type === 'multi') return <MultiPick f={f} value={value} set={set} />;
  return (
    <UiField>
      <FieldLabel htmlFor={id}>{f.label}{!required && <span className="font-normal text-muted-foreground">{t('（选填）')}</span>}</FieldLabel>
      {f.options ? (
        f.options.some(([v]) => UUID.test(v))
          ? <SearchPick id={id} label={f.label} required={required} value={value} options={f.options} onChange={set} />
          : <Select value={value || (required ? undefined : NONE)} onValueChange={(v) => set(v === NONE ? '' : v)} required={required}>
              <SelectTrigger id={id} className="h-9 w-full"><SelectValue placeholder={t('请选择')} /></SelectTrigger>
              <SelectContent>
                {!required && <SelectItem value={NONE}>{t('（不选）')}</SelectItem>}
                {f.options.filter(([v]) => v !== '').map(([v, n]) => <SelectItem key={v} value={v}>{n}</SelectItem>)}
              </SelectContent>
            </Select>
      ) : f.type === 'area' ? (
        <Textarea id={id} rows={6} required={required} value={value} onChange={(e) => set(e.target.value)} />
      ) : (
        <Input id={id} className="h-9" type={f.type ?? 'text'} step={f.type === 'number' ? '0.01' : undefined} required={required} value={value} onChange={(e) => set(e.target.value)} />
      )}
    </UiField>
  );
}

function MultiPick({ f, value, set }: { f: Field; value: string; set: (v: string) => void }) {
  const [q, setQ] = useState('');
  const on = value.split(',').filter(Boolean);
  const shown = (f.options ?? []).filter(([, label]) => label.toLowerCase().includes(q.toLowerCase()));
  return (
    <FieldSet>
      <FieldLegend variant="label">{f.label}</FieldLegend>
      <Input className="h-9" aria-label={t('搜索{label}', { label: f.label })} placeholder={t('输入姓名或关键词搜索…')} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border p-2">
        {shown.map(([v, label]) => (
          <Label key={v} className="flex items-center gap-2 font-normal">
            <Checkbox checked={on.includes(v)} onCheckedChange={(c) => set((c === true ? [...on, v] : on.filter((x) => x !== v)).join(','))} />{label}
          </Label>
        ))}
        {shown.length === 0 && <Empty>{t('没有匹配选项')}</Empty>}
      </div>
    </FieldSet>
  );
}

// ---------- 带输入项的操作框：参数与旧的 ActionDialog 相同 ----------
export function ActDialog({ title, hint, fields, submitLabel = t('确认'), danger, onSubmit, onClose, wide }: {
  title: string; hint?: ReactNode; fields: Field[]; submitLabel?: string; danger?: boolean; wide?: boolean;
  onSubmit: (values: Record<string, string>) => Promise<unknown>; onClose: () => void;
}) {
  const mobile = useIsMobile();
  const init = useMemo(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])), []);   // eslint-disable-line react-hooks/exhaustive-deps
  const [values, setValues] = useState<Record<string, string>>(init);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 填了内容还没提交时，关掉前先确认是否放弃（#122）
  const dirty = fields.some((f) => (values[f.name] ?? '') !== (f.value ?? ''));
  const close = (open: boolean) => { if (open) return; if (dirty && !busy && !window.confirm(t('填写的内容还没有提交，确定放弃吗？'))) return; onClose(); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const miss = fields.find((f) => (f.required ?? true) && f.type !== 'check' && f.type !== 'multi' && f.options && !values[f.name]);
    if (miss) { setError(t('请选择{0}', { 0: miss.label })); return; }
    setBusy(true); setError('');
    try { await onSubmit(values); onClose(); } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  const body = (
    <form id="act-form" onSubmit={submit} className="min-h-0 flex-1 overflow-y-auto px-4 md:px-0">
      <FieldGroup className="gap-4">
        {fields.map((f) => <FieldInput key={f.name} f={f} value={values[f.name] ?? ''} set={(v) => setValues((o) => ({ ...o, [f.name]: v }))} />)}
      </FieldGroup>
      {error && <Alert variant="destructive" className="mt-4" role="alert"><AlertCircle /><AlertDescription>{error}</AlertDescription></Alert>}
    </form>
  );
  const buttons = <>
    <Button type="button" variant="outline" onClick={() => close(false)}>{t('取消')}</Button>
    <Button type="submit" form="act-form" variant={danger ? 'destructive' : 'default'} disabled={busy}>{busy ? t('处理中…') : submitLabel}</Button>
  </>;
  if (mobile) {
    return (
      <Sheet open onOpenChange={close}>
        <SheetContent side="bottom" className="max-h-[88dvh] rounded-t-2xl">
          <SheetHeader><SheetTitle>{title}</SheetTitle>{hint ? <SheetDescription asChild><div>{hint}</div></SheetDescription> : <SheetDescription className="sr-only">{title}</SheetDescription>}</SheetHeader>
          {body}
          <SheetFooter className="flex-row justify-end gap-2 pb-[max(1rem,env(safe-area-inset-bottom))]">{buttons}</SheetFooter>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className={cn('flex max-h-[85dvh] flex-col', wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}>
        <DialogHeader><DialogTitle>{title}</DialogTitle>{hint ? <DialogDescription asChild><div>{hint}</div></DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}</DialogHeader>
        {body}
        <DialogFooter>{buttons}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// 底部弹出（窄屏）/ 右侧滑出（宽屏）的面板，放较长的表单或说明
export function Panel({ title, description, open, onClose, children, side }: { title: ReactNode; description?: ReactNode; open: boolean; onClose: () => void; children: ReactNode; side?: 'right' | 'bottom' }) {
  const mobile = useIsMobile();
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side={side ?? (mobile ? 'bottom' : 'right')} className={cn(mobile ? 'max-h-[90dvh] rounded-t-2xl' : 'w-full sm:max-w-xl')}>
        <SheetHeader><SheetTitle>{title}</SheetTitle><SheetDescription className={description ? undefined : 'sr-only'}>{description ?? title}</SheetDescription></SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

// 区块标题（卡片外）
export const SectionTitle = ({ children, more, className }: { children: ReactNode; more?: ReactNode; className?: string }) => (
  <div className={cn('mb-2 mt-6 flex items-baseline gap-2', className)}><h2 className="text-[15px] font-semibold">{children}</h2>{more && <div className="ml-auto text-xs text-muted-foreground">{more}</div>}</div>
);
