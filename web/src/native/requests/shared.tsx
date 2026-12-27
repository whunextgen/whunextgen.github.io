// 支出一组原生页面共用：筛选条、四格进度、支出申请列表（宽屏表格、窄屏卡片）、可办理的动作按钮。
// 动作（确认、核对、批准、提交学校、入账……）的规则沿用 pages/Requests.tsx 的 actionsFor，这里只换界面
import { useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { subjectsOf, type CardPick, type Me, type Req, type ReqStatus, type Subject } from '../../api';
import { actionsFor } from '../../pages/Requests';
import { FLOW, can, day, num, reqBadge } from '../../ui';
import { t } from '../../i18n';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ActDialog, Money, StatusBadge, type Field } from '../kit';

// 一排可切换的筛选（窄屏可横向滑动）
export function Chips<K extends string>({ items, value, onChange, label }: { items: [K, ReactNode][]; value: K; onChange: (k: K) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="-mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
      {items.map(([k, text]) => (
        <Button key={k} type="button" size="sm" variant={value === k ? 'default' : 'outline'} aria-pressed={value === k} className="shrink-0 rounded-full" onClick={() => onChange(k)}>{text}</Button>
      ))}
    </div>
  );
}

// 一笔申请走到哪一步：申请 → 确认 → 交学校 → 入账（与 ui.tsx 的 Flow 同一规则）；已驳回、已释放的不画
export function FlowDots({ status }: { status: ReqStatus }) {
  const at = ({ pending: 1, committed: 2, returned: 2, at_school: 3, posted: 4, released: -1, rejected: -1 } as Record<ReqStatus, number>)[status];
  if (at < 0) return null;
  return (
    <ol className="mt-1.5 flex gap-1" aria-label={at >= FLOW.length ? t('四个环节均已完成') : t('已完成 {at} 个环节，当前等待{0}', { at, 0: FLOW[at] })}>
      {FLOW.map((s, i) => <li key={s} title={s} className={cn('h-1.5 w-5 rounded-full bg-secondary', i < at && 'bg-ok/70', i === at && (status === 'returned' ? 'bg-bad' : 'bg-gold'))} />)}
    </ol>
  );
}

// 弹出的动作（与旧页面 ActionDialog 同参数）
export interface Act { label: string; title: string; hint?: ReactNode; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
export function ActHost({ act, onClose, onDone }: { act: Act | null; onClose: () => void; onDone: () => void }) {
  if (!act) return null;
  return <ActDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
    onSubmit={async (v) => { await act.run(v); onDone(); }} onClose={onClose} />;
}

const sub = 'text-xs text-muted-foreground';

// 支出申请列表：与 RequestTable 同样的列和动作
export function ReqList({ me, rows, subjectName, cardName, userName, cards, subjects, projectName, lines, tagged, onChange }: {
  tagged?: Set<string>; me: Me; rows: Req[]; projectName?: Map<string, string>; lines?: [string, string][]; cards?: CardPick[]; subjects?: Subject[];
  subjectName?: Map<string, string>; cardName?: Map<string, string>; userName?: Map<string, string>; onChange: () => void;
}) {
  const [act, setAct] = useState<Act | null>(null);
  const info = rows.map((r) => {
    const targets = r.status === 'returned' && can(me, 'request.process') ? (cards ?? []).filter((c) => c.status === 'active' && c.id !== r.card_id)
      .flatMap((c) => subjectsOf(subjects ?? [], c).map((s): [string, string] => [`${c.id}|${s.id}`, `${c.name} · ${s.name}`])) : [];
    const meta = [r.code, r.requester_name ?? userName?.get(r.requested_by ?? ''), r.requested_by === me.id ? t('本人提交') : '',
      r.path && `${r.path} ${r.stage}/${r.stages}`, r.split_group && t('分摊'), r.project_id && tagged?.has(r.project_id) && t('晨星'), r.emergency && t('紧急通道')].filter(Boolean).join(' · ');
    const card = cardName ? cardName.get(r.card_id ?? '') ?? (!r.card_id && r.fund_project_name ? t('还没有经费卡（{0}）', { 0: r.fund_project_name }) : '—') : null;
    const [badge, tone] = reqBadge(r);
    const who = r.step && (r.confirmed_by_name || r.checked_by_name) ? [r.confirmed_by_name && (r.self_confirmed ? t('负责人本人提交') : t('{confirmed_by_name} 已确认', { confirmed_by_name: r.confirmed_by_name })), r.checked_by_name && t('{checked_by_name} 已核对', { checked_by_name: r.checked_by_name })].filter(Boolean).join(' · ') : '';
    return { r, acts: actionsFor(me, r, targets, lines), meta, card, badge, tone, who };
  });
  const title = (r: Req) => <a href={`#/req/${r.id}`} className="font-medium hover:text-brand hover:underline">{r.title}</a>;
  const line = (r: Req) => <>{r.project_name ?? projectName?.get(r.project_id ?? '') ?? '—'}<div className={sub}>{r.line_purpose ?? subjectName?.get(r.subject_id) ?? ''}</div></>;
  const eta = (r: Req) => r.status === 'posted' ? <>{day(r.posted_on)}<div className={sub}>{t('已入账')}{r.voucher_no ? ` ${r.voucher_no}` : ''}</div></> : day(r.eta_date);
  const btns = (acts: ReturnType<typeof actionsFor>) => acts.map((a) => (
    <Button key={a.label} size="sm" variant="outline" className={cn(a.danger && 'text-bad hover:text-bad')} onClick={() => setAct(a)}>{a.label}</Button>
  ));
  return (
    <>
      <div className="hidden md:block">
        <Table>
          <TableHeader><TableRow>
            <TableHead>{t('事项')}</TableHead>{cardName && <TableHead>{t('经费卡')}</TableHead>}<TableHead>{t('研究单元 · 预算行')}</TableHead>
            <TableHead className="text-right">{t('金额')}</TableHead><TableHead>{t('预计入账')}</TableHead><TableHead>{t('状态')}</TableHead><TableHead />
          </TableRow></TableHeader>
          <TableBody>{info.map(({ r, acts, meta, card, badge, tone, who }) => (
            <TableRow key={r.id} className="align-top">
              <TableCell className="max-w-72 whitespace-normal">{title(r)}<div className={sub}>{meta}</div>
                {r.status === 'rejected' && r.return_note && <div className="text-xs text-bad">{t('原因：')}{r.return_note}</div>}</TableCell>
              {cardName && <TableCell className="max-w-48 whitespace-normal">{card}</TableCell>}
              <TableCell className="max-w-60 whitespace-normal">{line(r)}</TableCell>
              <TableCell className="text-right"><Money v={r.amount} />{num(r.over_amount) > 0 && <div className="text-xs text-bad">{t('超预算')} <Money v={r.over_amount} /></div>}</TableCell>
              <TableCell>{eta(r)}</TableCell>
              <TableCell className="whitespace-normal"><StatusBadge tone={tone}>{badge}</StatusBadge><FlowDots status={r.status} />{who && <div className={cn(sub, 'mt-1')}>{who}</div>}</TableCell>
              <TableCell className="w-1"><div className="flex w-max max-w-56 flex-wrap justify-end gap-1.5">{btns(acts)}</div></TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      </div>
      <ul className="space-y-2.5 md:hidden">
        {info.map(({ r, acts, meta, card, badge, tone, who }) => (
          <li key={r.id}>
            <Card size="sm" className="gap-2">
              <CardContent className="space-y-2">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">{title(r)}<div className={sub}>{meta}</div></div>
                  <div className="text-right font-semibold"><Money v={r.amount} /></div>
                </div>
                {r.status === 'rejected' && r.return_note && <div className="text-xs text-bad">{t('原因：')}{r.return_note}</div>}
                <div className="text-[13px]">{line(r)}</div>
                {card && <div className={sub}>{t('经费卡')}：{card}</div>}
                {num(r.over_amount) > 0 && <div className="text-xs text-bad">{t('超预算')} <Money v={r.over_amount} /></div>}
                <div className="flex items-end justify-between gap-2">
                  <div><StatusBadge tone={tone}>{badge}</StatusBadge><FlowDots status={r.status} />{who && <div className={cn(sub, 'mt-1')}>{who}</div>}</div>
                  <div className="text-right text-xs text-muted-foreground">{t('预计入账')}<div className="text-foreground">{eta(r)}</div></div>
                </div>
                {acts.length > 0 && <div className="flex flex-wrap gap-1.5 border-t pt-2">{btns(acts)}</div>}
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
      <ActHost act={act} onClose={() => setAct(null)} onDone={onChange} />
    </>
  );
}

// 卡片里的小标题与说明
export function Section({ title, sub: s, hint, children, action, className, id }: { title: ReactNode; sub?: ReactNode; hint?: ReactNode; children: ReactNode; action?: ReactNode; className?: string; id?: string }) {
  return (
    <Card className={cn('mb-4', className)} id={id}>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h2 className="text-[15px] font-semibold">{title}</h2>{s && <span className="text-xs text-muted-foreground">{s}</span>}
          {action && <div className="ml-auto">{action}</div>}
        </div>
        {hint && <p className="max-w-[96ch] text-[13px] text-muted-foreground">{hint}</p>}
        {children}
      </CardContent>
    </Card>
  );
}

// 环节：申请 › 确认 › …（对象页上方）
export function Steps({ items, at }: { items: { nm: string; ds: string; v: ReactNode; f?: ReactNode }[]; at: number }) {
  return (
    <ol className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
      {items.map((x, i) => {
        const done = i + 1 < at, now = i + 1 === at;
        return (
          <li key={x.nm} className={cn('rounded-xl border bg-card px-3.5 py-3', now && 'border-brand/40 bg-brand-soft/40', done && 'opacity-90')}>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className={cn('flex size-5 items-center justify-center rounded-full border text-[11px] tabular-nums', done && 'border-ok bg-ok text-white', now && 'border-brand bg-brand text-white')}>{done ? '✓' : i + 1}</span>
              <b className="font-semibold text-foreground">{x.nm}</b>
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">{x.ds}</div>
            <div className="mt-1.5 text-sm font-medium tabular-nums">{x.v}</div>
            {x.f && <div className="text-xs text-muted-foreground">{x.f}</div>}
          </li>
        );
      })}
    </ol>
  );
}

// 对象页的大数与要点（标题在 PageHeader 里）
export function ObjSummary({ label, value, chart, facts }: { label: string; value: number; chart?: ReactNode; facts: [ReactNode, ReactNode][] }) {
  return (
    <Card className="mb-4">
      <CardContent className="grid gap-5 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-2">
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="text-3xl font-semibold tracking-tight"><Money v={value} /><small className="ml-1 text-sm font-normal text-muted-foreground">{t('元')}</small></div>
          {chart}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 self-start text-sm">
          {facts.map(([k, v], i) => <div key={i} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
        </dl>
      </CardContent>
    </Card>
  );
}

// 下拉（shadcn Select 不收空值：空选项用占位）
const NONE = '__none';
export function Sel({ id, value, onChange, options, placeholder, required, disabled, blank }: { id?: string; value: string; onChange: (v: string) => void; options: [string, string][];
  placeholder?: string; required?: boolean; disabled?: boolean; blank?: string }) {
  return (
    <Select value={value || (blank ? NONE : '')} onValueChange={(v) => onChange(v === NONE ? '' : v)} required={required} disabled={disabled}>
      <SelectTrigger id={id} className="w-full max-md:data-[size=default]:h-11"><SelectValue placeholder={placeholder ?? t('请选择')} /></SelectTrigger>
      <SelectContent>
        {blank && <SelectItem value={NONE}>{blank}</SelectItem>}
        {options.map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// 横条：几段占比
export function SegBar({ cap, segs }: { cap: string; segs: { value: number; text: string; cls: string }[] }) {
  const total = segs.reduce((s, x) => s + x.value, 0) || 1;
  return (
    <div className="space-y-1.5">
      <div className="text-xs text-muted-foreground">{cap}</div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-secondary">{segs.map((s, i) => <i key={i} className={s.cls} style={{ width: `${(s.value / total) * 100}%` }} />)}</div>
      <div className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">{segs.map((s, i) => <span key={i}>{s.text}</span>)}</div>
    </div>
  );
}

// 提示条（旧页面的 .msg）
export function Note({ tone = '', children, role = 'status', className }: { tone?: '' | 'ok' | 'warn' | 'bad'; children: ReactNode; role?: 'status' | 'alert'; className?: string }) {
  return <div role={role} className={cn('rounded-lg border px-3.5 py-2.5 text-[13px] leading-relaxed',
    tone === 'ok' && 'border-ok/25 bg-ok/8', tone === 'warn' && 'border-warn/30 bg-warn/8', tone === 'bad' && 'border-bad/25 bg-bad/8 text-bad', !tone && 'bg-secondary/60', className)}>{children}</div>;
}
