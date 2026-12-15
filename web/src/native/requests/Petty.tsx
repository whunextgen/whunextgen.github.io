// 备用金（原生 shadcn 版）：列表在「支出」的备用金栏（/requests/petty），单笔在 /petty/<id>。
// 视图、rpc（save_petty_cash、decide_petty_cash、settle_petty_cash）与文字同 pages/Petty.tsx
import { useState, type ReactNode } from 'react';
import { rpc, useViews, type LinePick, type Me, type PettyCash, type Project, type ProjectTag, type Req } from '../../api';
import { can, day, money, num, today } from '../../ui';
import { t, tn } from '../../i18n';
import { topicHref } from '../../nav';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, Loading, Money, PageHeader, Stat, StatusBadge } from '../kit';
import { ActHost, Chips, ObjSummary, Section, SegBar, Steps, type Act } from './shared';

const PETTY: Record<PettyCash['status'], [string, string]> = {
  pending: [t('待审批'), 'warn'], approved: [t('已领用，待核销'), 'pri'], settled: [t('已核销'), 'ok'], rejected: [t('已驳回'), ''], withdrawn: [t('已撤回'), ''],
};
const days = (from: string) => Math.max(0, Math.floor((Date.parse(today()) - Date.parse(day(from))) / 864e5));
const sub = 'text-xs text-muted-foreground';

export function NativePetty({ me, only }: { me: Me; only?: string }) {
  const { data, error, reload } = useViews<{ rows: PettyCash[]; reqs: Req[]; lines: LinePick[]; projects: Project[]; tags: ProjectTag[] }>({ rows: ['petty_cash'], reqs: ['request'], lines: ['line_pick'], projects: ['project'], tags: ['project_tag'] });
  const [act, setAct] = useState<Act | null>(null);
  const [all, setAll] = useState(false);
  const crumb = <><a className="hover:text-foreground" href="#/s-finance">{t('财务')}</a> › <a className="hover:text-foreground" href="#/requests">{t('支出')}</a> › <a className="hover:text-foreground" href="#/requests/petty">{t('备用金')}</a></>;
  if (!data) return <>{only && <PageHeader crumb={crumb} title={t('备用金')} />}<Loading error={error} /></>;

  const rows = [...data.rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const open = rows.filter((r) => r.status === 'pending' || r.status === 'approved');
  const out = rows.filter((r) => r.status === 'approved');
  const year = today().slice(0, 4);
  const settled = rows.filter((r) => r.status === 'settled' && day(r.settled_on).startsWith(year));
  const sum = (list: PettyCash[], k: 'amount' | 'spent' = 'amount') => list.reduce((s, r) => s + num(r[k]), 0);
  const lineTopics = new Set(data.lines.map((l) => l.project_id));
  const myUnits = data.projects.filter((p) => p.layer === 'paper' && p.active && (p.member || p.mine) && !!p.parent_id && lineTopics.has(p.parent_id) && !data.tags.some((tv) => tv.id === p.id && tv.proposed))
    .map((p): [string, string] => [p.id, t('{code} {name}（课题：{0}）', { code: p.code, name: p.name, 0: p.parent_name ?? '—' })]);
  const saveAct = (r?: PettyCash): Act => ({
    label: r ? t('保存') : t('提交申请'), title: r ? t('修改备用金申请') : t('申请备用金'),
    hint: t('备用金用于来不及办理支出申请的小额周转，同样从年度预算列支：选择一行预算，金额不得超过该预算行剩余额度；领用期间占用该预算行。由中心负责人审批，领用后凭票据由财务岗核销，未使用部分退回并释放预算。'),
    fields: [{ name: 'line_id', label: t('支出预算行'), value: r?.budget_line_id,
      options: data.lines.map((l): [string, string] => [l.id, `${l.project_code} ${l.project_name} · ${l.category_name} · ${l.purpose}`]) },
      ...(myUnits.length > 0 ? [{ name: 'unit_id', label: t('在用的研究单元（选填；须与所选预算行属同一课题；不选即课题自身的开销）'), required: false, options: myUnits }] : []),
      { name: 'amount', label: t('金额（元）'), type: 'number', value: r ? String(num(r.amount)) : '' }, { name: 'purpose', label: t('用途'), value: r?.purpose }],
    run: (v) => rpc('save_petty_cash', { id: r?.id ?? null, amount: v.amount, purpose: v.purpose, line_id: v.line_id, unit_id: v.unit_id || null }),
  });
  const decide = (r: PettyCash, action: 'approve' | 'reject' | 'withdraw'): Act => ({
    label: { approve: t('批准'), reject: t('驳回'), withdraw: t('撤回') }[action], danger: action !== 'approve',
    title: t('{0}备用金：{requester_name}，{1}', { 0: { approve: t('批准'), reject: t('驳回'), withdraw: t('撤回') }[action], requester_name: r.requester_name, 1: money(r.amount) }), hint: r.purpose,
    fields: action === 'withdraw' ? [] : [{ name: 'note', label: action === 'reject' ? t('驳回原因') : t('意见（选填）'), required: action === 'reject' }],
    run: (v) => rpc('decide_petty_cash', { id: r.id, action, note: v.note ?? null }),
  });
  const settle = (r: PettyCash): Act => ({
    label: t('核销'), title: t('核销备用金：{requester_name}，领用 {0}', { requester_name: r.requester_name, 0: money(r.amount) }),
    hint: t('预算行：{0} {1}。填写凭票据实际支出的金额，未使用部分视为退回。实际支出须对应同一预算行上一笔已批准的支出申请（先在「支出申请」中登记），全额退回的无需选择。', { 0: r.project_code ?? '', 1: r.line_purpose ?? '' }),
    fields: [{ name: 'spent', label: t('实际支出（元）'), type: 'number', value: String(num(r.amount)) }, { name: 'settled_on', label: t('核销日'), type: 'date', value: today() },
      { name: 'request_id', label: t('对应支出申请（实际支出大于 0 时必选）'), required: false,
        options: data.reqs.filter((q) => q.budget_line_id === r.budget_line_id && ['committed', 'at_school', 'posted'].includes(q.status)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 60).map((q): [string, string] => [q.id, `${day(q.created_at)} ${q.title} ${money(q.amount)}`]) },
      { name: 'note', label: t('说明（选填）'), required: false }],
    run: (v) => rpc('settle_petty_cash', { id: r.id, spent: v.spent, settled_on: v.settled_on, note: v.note, request_id: v.request_id }),
  });
  const one = only ? rows.find((r) => r.id === only) : undefined;
  const shown = only ? (one ? [one] : []) : all ? rows : open;

  // 每笔可办的动作
  const actsOf = (r: PettyCash) => {
    const b: ReactNode[] = [];
    if (r.status === 'pending' && can(me, 'petty.approve')) b.push(<Button key="a" size="sm" onClick={() => setAct(decide(r, 'approve'))}>{t('批准')}</Button>, <Button key="r" size="sm" variant="destructive" onClick={() => setAct(decide(r, 'reject'))}>{t('驳回')}</Button>);
    if (r.status === 'pending' && r.requested_by === me.id) b.push(<Button key="e" size="sm" variant="outline" onClick={() => setAct(saveAct(r))}>{t('修改')}</Button>, <Button key="w" size="sm" variant="destructive" onClick={() => setAct(decide(r, 'withdraw'))}>{t('撤回')}</Button>);
    if (r.status === 'approved' && can(me, 'petty.settle')) b.push(<Button key="s" size="sm" onClick={() => setAct(settle(r))}>{t('核销')}</Button>);
    return b;
  };
  const purpose = (r: PettyCash) => <>{only ? <span className="font-medium">{r.purpose}</span> : <a className="font-medium hover:text-brand hover:underline" href={`#/petty/${r.id}`}>{r.purpose}</a>}
    {r.decide_note && <div className={sub}>{r.decided_by_name}{t('：')}{r.decide_note}</div>}{r.settle_note && <div className={sub}>{t('核销：')}{r.settle_note}</div>}</>;
  const status = (r: PettyCash) => <><StatusBadge tone={PETTY[r.status][1]}>{PETTY[r.status][0]}</StatusBadge>{r.status === 'approved' && <div className={cn(sub, 'mt-1')}>{tn('已领用 {0} 天', { 0: days(r.decided_at ?? r.created_at) })}</div>}</>;

  const list = shown.length === 0 ? <Empty>{all ? t('暂无备用金申请。') : t('暂无在途备用金。')}</Empty> : <>
    <div className="hidden md:block"><Table>
      <TableHeader><TableRow><TableHead>{t('提交日期')}</TableHead><TableHead>{t('申请人')}</TableHead><TableHead>{t('研究单元 · 预算行')}</TableHead><TableHead className="text-right">{t('领用')}</TableHead><TableHead>{t('用途')}</TableHead><TableHead>{t('状态')}</TableHead><TableHead className="text-right">{t('实际支出')}</TableHead><TableHead className="text-right">{t('退回')}</TableHead><TableHead /></TableRow></TableHeader>
      <TableBody>{shown.map((r) => (
        <TableRow key={r.id} className="align-top">
          <TableCell>{day(r.created_at)}</TableCell><TableCell>{r.requester_name}</TableCell>
          <TableCell className="max-w-56 whitespace-normal">{r.project_code}<div className={sub}>{r.line_purpose}</div></TableCell>
          <TableCell className="text-right"><Money v={r.amount} /></TableCell>
          <TableCell className="max-w-72 whitespace-normal">{purpose(r)}</TableCell>
          <TableCell className="whitespace-normal">{status(r)}</TableCell>
          <TableCell className="text-right">{r.spent != null ? <Money v={r.spent} /> : '—'}{r.settled_on && <div className={sub}>{day(r.settled_on)}</div>}</TableCell>
          <TableCell className="text-right">{r.spent != null ? <Money v={num(r.amount) - num(r.spent)} /> : '—'}</TableCell>
          <TableCell><div className="flex flex-wrap justify-end gap-1.5">{actsOf(r)}</div></TableCell>
        </TableRow>))}</TableBody>
    </Table></div>
    <ul className="space-y-2.5 md:hidden">{shown.map((r) => { const acts = actsOf(r); return (
      <li key={r.id}><Card size="sm"><CardContent className="space-y-2">
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1">{purpose(r)}<div className={sub}>{r.requester_name} · {day(r.created_at)}</div></div><div className="font-semibold"><Money v={r.amount} /></div></div>
        <div className="text-[13px]">{r.project_code}<div className={sub}>{r.line_purpose}</div></div>
        <div className="flex items-end justify-between gap-2"><div>{status(r)}</div>
          {r.spent != null && <div className="text-right text-xs text-muted-foreground">{t('实际支出')} <Money className="text-foreground" v={r.spent} /><div>{t('退回')} <Money v={num(r.amount) - num(r.spent)} /></div></div>}</div>
        {acts.length > 0 && <div className="flex flex-wrap gap-1.5 border-t pt-2">{acts}</div>}
      </CardContent></Card></li>); })}</ul>
  </>;

  if (only) {
    if (!one) return <><PageHeader crumb={crumb} title={t('备用金')} /><Empty>{t('该笔备用金不存在或无权查看。')}<a className="text-brand underline" href="#/requests/petty">{t('返回备用金')}</a></Empty></>;
    const r = one, amt = num(r.amount), spent = r.spent != null ? num(r.spent) : null;
    const at = r.status === 'rejected' || r.status === 'withdrawn' ? 0 : r.status === 'pending' ? 2 : r.status === 'approved' ? 4 : 5;
    const link = 'text-brand hover:underline';
    return (
      <div className="pb-6">
        <PageHeader crumb={<>{crumb} › {r.requester_name} {day(r.created_at)}</>}
          title={<span className="inline-flex flex-wrap items-center gap-2">{r.purpose} <StatusBadge tone={PETTY[r.status][1]}>{PETTY[r.status][0]}</StatusBadge></span>}
          description={t('备用金 · {requester_name} · {0} 提交', { requester_name: r.requester_name, 0: day(r.created_at) })} />
        <ObjSummary label={r.status === 'settled' ? t('实际支出') : t('领用金额')} value={r.status === 'settled' && spent != null ? spent : amt}
          chart={spent != null ? <SegBar cap={t('核销 · 实际支出与退回')} segs={[{ cls: 'bg-ok/70', value: spent, text: t('实际支出 {0}', { 0: money(spent) }) }, { cls: 'bg-secondary', value: Math.max(amt - spent, 0), text: t('退回 {0}', { 0: money(amt - spent) }) }]} />
            : at === 0 ? <Empty>{tn('该申请已{0}，不占用预算。', { 0: r.status === 'rejected' ? t('驳回') : t('撤回') })}</Empty>
            : <SegBar cap={t('领用期间占用预算行')} segs={[{ cls: 'bg-gold', value: amt, text: `${r.status === 'pending' ? t('待审批') : t('已领用，待核销')} ${money(amt)}` }]} />}
          facts={[[t('研究单元 · 预算行'), <a className={link} href={topicHref(r.project_id ?? '', 'budget')}>{r.project_name ?? r.project_code}{r.line_purpose ? ` · ${r.line_purpose}` : ''}</a>], [t('领用'), money(amt)],
            ...(r.decided_by_name ? [[t('审批'), `${r.decided_by_name}${r.decided_at ? ` ${day(r.decided_at)}` : ''}`] as [string, string]] : []),
            ...(r.settled_on ? [[t('核销日'), day(r.settled_on)] as [string, string]] : []),
            ...(r.expense_request_id ? [[t('对应支出申请'), <a className={link} href={`#/req/${r.expense_request_id}`}>{t('查看')}</a>] as [string, ReactNode]] : [])]} />
        {at > 0 && <Steps at={at} items={[
          { nm: t('申请'), ds: t('选择预算行，填写金额和用途'), v: day(r.created_at), f: t('{requester_name} 提交', { requester_name: r.requester_name }) },
          { nm: t('审批'), ds: t('中心负责人审批'), v: r.status === 'pending' ? t('待审批') : t('已批准'), f: r.decided_by_name ? `${r.decided_by_name}${r.decide_note ? t('：{decide_note}', { decide_note: r.decide_note }) : ''}` : '' },
          { nm: t('领用'), ds: t('领用期间占用预算行'), v: r.status === 'pending' ? t('未领用') : money(amt), f: r.status === 'approved' ? t('已领用 {0} 天', { 0: days(r.decided_at ?? r.created_at) }) : '' },
          { nm: t('核销'), ds: t('凭票据核销，未用退回'), v: spent != null ? money(spent) : t('未核销'), f: spent != null ? t('退回 {0}{1}', { 0: money(amt - spent), 1: r.settle_note ? ` · ${r.settle_note}` : '' }) : '' },
        ]} />}
        <Section title={t('办理')}>{list}</Section>
        <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
      </div>
    );
  }

  return (
    <div className="pb-6">
      <div className="mb-3 flex justify-end"><Button onClick={() => setAct(saveAct())}>{t('申请备用金')}</Button></div>
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Stat k={t('待审批')} v={rows.filter((r) => r.status === 'pending').length} f={t('待中心负责人审批')} className={can(me, 'petty.approve') && rows.some((r) => r.status === 'pending') ? 'border-warn/40' : undefined} />
        <Stat k={t('已领用未核销')} v={<Money v={sum(out)} />} f={t('{length} 笔已领用', { length: out.length })} className={out.length ? 'border-warn/40' : undefined} />
        <Stat k={t('{year} 年已核销', { year })} v={<Money v={sum(settled, 'spent')} />} f={t('{length} 笔，退回 {0}', { length: settled.length, 0: money(sum(settled) - sum(settled, 'spent')) })} />
        <Stat k={t('最长未核销')} v={out.length ? t('{0} 天', { 0: Math.max(...out.map((r) => days(r.decided_at ?? r.created_at))) }) : '—'} f={t('领用后应及时凭票核销')} />
      </div>
      <Section title={t('备用金申请')} hint={t('备用金为先领用后报销，不在预算之外：申请时选择预算行 → 中心负责人审批 → 领用 → 财务岗凭票核销。领用期间占用该预算行；核销时实际支出部分对应同一预算行上的支出申请，由该笔申请计入经费卡，未使用部分释放回预算。')}>
        <Chips label={t('范围')} value={all ? 'all' : 'open'} onChange={(k) => setAll(k === 'all')} items={[['open', `${t('在途')} ${open.length}`], ['all', `${t('全部')} ${rows.length}`]]} />
        {list}
      </Section>
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}
