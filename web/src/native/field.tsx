// 输入：各种输入项（FieldInput）、可搜索的下拉（SearchPick）、下拉（SelectBox）、搜索框（SearchBox）、选项行（Option）、胶囊选项（Chip）。
// 高度：电脑 36、手机 44；字号正文（手机上 17px，iOS 不会放大页面）
import { useState, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import type { Field } from '../base';
import { t } from '../i18n';
import { ChooseIcon, CloseIcon, DoneIcon, DownIcon, SearchIcon } from './icons';

export { Checkbox, Input, Textarea };
export type { Field };

// ---------- 一项的外框：名称在上，说明和错误在下 ----------
export function Labeled({ label, id, optional, hint, error, children, className }: { label: ReactNode; id?: string; optional?: boolean; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 space-y-2', className)}>
      <label htmlFor={id} className="block text-sub font-medium">{label}{optional && !(typeof label === 'string' && /选填|optional/i.test(label)) && <span className="font-normal text-muted-foreground">{t('（选填）')}</span>}</label>
      {children}
      {hint && <FieldHint>{hint}</FieldHint>}
      {error && <FieldError>{error}</FieldError>}
    </div>
  );
}
export const FieldHint = ({ children, ...p }: HTMLAttributes<HTMLParagraphElement>) => <p {...p} className="text-small text-muted-foreground">{children}</p>;
export const FieldError = ({ children, ...p }: HTMLAttributes<HTMLParagraphElement>) => <p role="alert" {...p} className="text-small text-bad">{children}</p>;
// 勾选框加一句话，整行可点
export const CheckLine = ({ checked, onChange, children, id, disabled, className }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; id?: string; disabled?: boolean; className?: string }) => (
  <label className={cn('flex min-h-8 items-start gap-2 py-1 text-body max-md:min-h-11 max-md:py-3', disabled && 'opacity-50', className)}>
    <span className="flex h-[1lh] items-center"><Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(c) => onChange(c === true)} /></span><span className="min-w-0">{children}</span></label>
);
// 单选的一行，整行可点；同一组用同一个 name
export const RadioLine = ({ name, value, checked, onChange, children, className }: { name: string; value?: string; checked: boolean; onChange: () => void; children: ReactNode; className?: string }) => (
  <label className={cn('flex min-h-8 items-start gap-2 py-1 text-body max-md:min-h-11 max-md:py-3', className)}>
    <span className="flex h-[1lh] items-center"><input type="radio" className="size-4 accent-brand" name={name} value={value} checked={checked} onChange={onChange} /></span><span className="min-w-0">{children}</span></label>
);

// ---------- 下拉：选项不多的 ----------
// 用系统自己的下拉，手机上是滚轮。blank：可以不选时，空的那一项写什么；fill 是列表上方的筛选，灰底没有边框
export function SelectBox({ value, onChange, options, label, blank, placeholder, required, disabled, id, fill, className }: {
  value: string; onChange: (v: string) => void; options: (string | [string, string])[]; label?: string; blank?: string; placeholder?: string; required?: boolean; disabled?: boolean; id?: string; fill?: boolean; className?: string;
}) {
  const xs = options.map((o): [string, string] => (typeof o === 'string' ? [o, o] : o)).filter(([v]) => v !== '');
  return (
    <span className={cn('relative inline-block min-w-0 max-w-full', !fill && 'w-full', fill && 'max-md:flex-1', className)}>
      <select id={id} aria-label={label} value={value} required={required} disabled={disabled} onChange={(e) => onChange(e.target.value)}
        className={cn('h-9 w-full min-w-0 appearance-none truncate rounded-lg pr-8 pl-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 max-md:h-11', fill ? 'bg-fill text-sub' : 'border border-input bg-transparent', !value && !fill && 'text-muted-foreground')}>
        {(blank != null || !xs.some(([v]) => v === value)) && <option value="" disabled={blank == null}>{blank ?? placeholder ?? t('请选择')}</option>}
        {xs.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
      </select>
      <DownIcon aria-hidden className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}

// ---------- 可搜索的下拉：人员、申请这类很长的选项 ----------
export function SearchPick({ options, value, onChange, label, required, id }: { options: [string, string][]; value: string; onChange: (v: string) => void; label: string; required?: boolean; id?: string }) {
  const [open, setOpen] = useState(false);
  const cur = options.find(([v]) => v === value)?.[1];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button id={id} type="button" role="combobox" aria-expanded={open} aria-required={required} aria-label={label}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-input px-3 text-left text-body outline-none focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-11">
          <span className={cn('min-w-0 flex-1 truncate', !cur && 'text-muted-foreground')}>{cur ?? t('请选择')}</span>
          <ChooseIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command filter={(v, s) => (v.toLocaleLowerCase().includes(s.trim().toLocaleLowerCase()) ? 1 : 0)}>
          <CommandInput placeholder={t('输入姓名或关键词搜索…')} />
          <CommandList>
            <CommandEmpty>{t('没有匹配选项')}</CommandEmpty>
            {!required && <CommandItem value={t('（不选）')} onSelect={() => { onChange(''); setOpen(false); }}>{t('（不选）')}</CommandItem>}
            {options.map(([v, n]) => (
              <CommandItem key={v} value={`${n} ${v}`} onSelect={() => { onChange(v); setOpen(false); }}>
                <DoneIcon aria-hidden className={cn(value === v ? 'opacity-100' : 'opacity-0')} />{n}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ---------- 搜索框 ----------
export function SearchBox({ value, onChange, label, placeholder, className, ...p }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <div className={cn('flex h-9 min-w-0 items-center gap-2 rounded-lg bg-fill px-3 focus-within:ring-2 focus-within:ring-ring/50 max-md:h-11', className)}>
      <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <input type="search" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? label} className="h-full w-full min-w-0 bg-transparent text-body outline-none placeholder:text-muted-foreground" {...p} />
    </div>
  );
}

// ---------- 单子里的一个选项：点一下选中或办理 ----------
export function Option({ on, sub, className, children, ...p }: { on?: boolean; sub?: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" aria-pressed={on} {...p} className={cn('block w-full rounded-lg px-3 py-2 text-left text-sub outline-none hover:bg-fill focus-visible:bg-fill-2 disabled:pointer-events-none disabled:opacity-50 max-md:min-h-11 max-md:py-3 max-md:text-body', on && 'bg-fill-2 font-medium', className)}>{children}{sub && <span className="block text-small font-normal text-muted-foreground">{sub}</span>}</button>;
}
// 一串选项的外框：太长时自己滚动
export const OptionList = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div {...p} className={cn('-mx-1 max-h-72 overflow-y-auto max-md:max-h-none', className)} />;
// 几个并排的选项，可以多选；选中的朱红底白字。onRemove 的是已选好的条件，点一下去掉
export function Chip({ on, removable, className, children, ...p }: { on?: boolean; removable?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" aria-pressed={removable ? undefined : on} {...p} className={cn('inline-flex min-h-8 max-w-full items-center gap-1 rounded-full px-3 py-1 text-left text-sub outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 max-md:min-h-11 max-md:px-4', on ? 'bg-brand font-medium text-white' : 'bg-fill hover:bg-fill-2', className)}>
    <span className="min-w-0 break-words">{children}</span>{removable && <CloseIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}</button>;
}

// ---------- 按 Field 的写法画一项 ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
export function FieldInput({ f, value, set }: { f: Field; value: string; set: (v: string) => void }) {
  const id = `act-${f.name}`;
  const required = f.required ?? true;
  if (f.type === 'check') return <CheckLine id={id} checked={value === 'true'} onChange={(c) => set(String(c))}>{f.label}</CheckLine>;
  if (f.render) return <>{f.render(value, set)}</>;
  if (f.type === 'multi') return <MultiPick f={f} value={value} set={set} />;
  if (f.type === 'radio') {
    return (
      <fieldset role="radiogroup" data-radio={f.name}>
        <legend className="mb-1 text-sub font-medium">{f.label}</legend>
        {(f.options ?? []).map(([v, label]) => (
          <RadioLine key={v} name={id} value={v} checked={value === v} onChange={() => set(v)}>{label}</RadioLine>))}
      </fieldset>
    );
  }
  return (
    <Labeled label={f.label} id={id} optional={!required}>
      {f.options ? (
        f.options.some(([v]) => UUID.test(v))
          ? <SearchPick id={id} label={f.label} required={required} value={value} options={f.options} onChange={set} />
          : <SelectBox id={id} value={value} onChange={set} options={f.options} blank={required ? undefined : t('（不选）')} />
      ) : f.type === 'area' ? <Textarea id={id} rows={6} required={required} value={value} onChange={(e) => set(e.target.value)} />
        : <Input id={id} type={f.type ?? 'text'} step={f.type === 'number' ? '0.01' : undefined} required={required} value={value} onChange={(e) => set(e.target.value)} />}
    </Labeled>
  );
}
function MultiPick({ f, value, set }: { f: Field; value: string; set: (v: string) => void }) {
  const [q, setQ] = useState('');
  const on = value.split(',').filter(Boolean);
  const shown = (f.options ?? []).filter(([, label]) => label.toLowerCase().includes(q.toLowerCase()));
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-2 text-sub font-medium">{f.label}</legend>
      <SearchBox value={q} onChange={setQ} label={t('搜索{label}', { label: f.label })} placeholder={t('输入姓名或关键词搜索…')} />
      <div className="max-h-56 overflow-y-auto rounded-lg border px-3 py-1">
        {shown.map(([v, label]) => <CheckLine key={v} checked={on.includes(v)} onChange={(c) => set((c ? [...on, v] : on.filter((x) => x !== v)).join(','))}>{label}</CheckLine>)}
        {shown.length === 0 && <p className="py-2 text-sub text-muted-foreground">{t('没有匹配选项')}</p>}
      </div>
    </fieldset>
  );
}
