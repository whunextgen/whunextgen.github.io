// 研究单元主页（原生页面）用到的几块：状态三步、基本项、本期有推进的三项、成员名单、用了课题多少元。
// 与旧组件（unitBasics.tsx、unitProgress.tsx、pages/Project.tsx ProjectMembers、pages/Unit.tsx UnitSpend）同样的数据、权限和调用，界面换成 shadcn。
// 基本项里另加的几行（毕业论文标记、NAS 目录、要在 Aldine 上办的事）和逐笔的支出申请表沿用旧组件，放在 Legacy 容器里。
import { useState, type ReactNode } from 'react';
import { NameTitle } from '../personTitle';
import { Check, Circle, Minus, ExternalLink } from 'lucide-react';
import { cn } from 'cn';
import { personLabel, rpc, type Me, type PersonPick, type Project, type ProjectMember, type Req, type UnitExec } from '../../api';
import { day, money, num, Scholar } from '../../ui';
import { UNIT_STATUS, unitHref } from '../../unitBasics';
import type { UnitProgress } from '../../unitProgress';
import type { UnitShare } from '../../token';
import { aldineProjectPath } from '../../aldine-core';
import { NasPath } from '../../nasPath';
import { AldineManual } from '../../aldineManual';
import { UnitThesis } from '../../mainTask';
import { RequestTable } from '../../pages/Requests';
import { topicHref } from '../../nav';
import { t, tn, LOCALE } from '../../i18n';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ActDialog, Empty, StatusBadge, type Field } from '../kit';

export type Act = { title: string; hint?: ReactNode; submitLabel?: string; danger?: boolean; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> };
type UnitStatus = NonNullable<Project['unit_status']>;
const TONE: Record<string, string> = { applying: 'warn', active: 'ok', ended: '' };
export const UnitStatusBadge = ({ s }: { s: Project['unit_status'] }) => (s ? <StatusBadge tone={TONE[s]}>{UNIT_STATUS[s as UnitStatus]}</StatusBadge> : null);

// ---------- 状态三步：申请中 → 进行中 → 已结束 ----------
const STEPS: [UnitStatus, string][] = [['applying', t('立项申请提交后、成立之前')], ['active', t('登记双周表、交阶段稿、招募')], ['ended', t('不再登记、交稿和招募')]];
export function StatusSteps({ status }: { status: UnitStatus }) {
  const at = STEPS.findIndex(([k]) => k === status);
  return (
    <ol aria-label={t('研究单元状态')} className="grid grid-cols-3 overflow-hidden rounded-xl border bg-card">
      {STEPS.map(([k, d], i) => (
        <li key={k} aria-current={k === status ? 'step' : undefined}
          className={cn('min-w-0 border-l px-3 py-2.5 first:border-l-0', k === status && 'bg-brand-soft', i < at && 'text-muted-foreground')}>
          <b className={cn('flex items-center gap-1.5 text-[13px] font-semibold', k === status && 'text-brand')}>
            <span className={cn('flex size-4 shrink-0 items-center justify-center rounded-full border text-[10px]', k === status ? 'border-brand bg-brand text-white' : i < at ? 'border-ok bg-ok text-white' : '')}>
              {i < at ? <Check className="size-3" /> : i + 1}
            </span>{UNIT_STATUS[k]}
          </b>
          <small className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{d}</small>
        </li>
      ))}
    </ol>
  );
}

const Row = ({ k, children }: { k: ReactNode; children: ReactNode }) => (
  <div className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mt-0.5 break-words">{children}</dd></div>
);
const Dash = () => <span className="text-muted-foreground">{t('未填')}</span>;

// ---------- 基本项（0300）：状态、在招募、Aldine 项目、代码仓库、目标会议 ----------
export function BasicsCard({ unit: u, me, onChange, members }: { unit: Project; me: Me; onChange: () => void; members?: number }) {
  const [act, setAct] = useState<Act | null>(null);
  if (u.layer !== 'paper' || !u.unit_status) return null;
  const director = me.role === 'director';
  const ended = u.unit_status === 'ended';
  const canEdit = u.can_edit_basics && (!ended || director);
  // 一次改一项：只提交改动了的，空的即清掉
  const editAct: Act = { title: t('基本项：{name}', { name: u.name }), submitLabel: t('保存'),
    hint: t('负责人、名单里的人和中心负责人可以改。代码仓库只收 https:// 开头的链接；目标会议写简称和年份，如 ACL 2027；投稿截止日按北京时间，不能早于今天。目标会议和投稿截止日都填了即算设定投稿目标。留空即清掉。'),
    fields: [{ name: 'repo_url', label: t('代码仓库链接'), required: false, value: u.repo_url ?? '' },
      { name: 'target_venue', label: t('目标会议'), required: false, value: u.target_venue ?? '' },
      { name: 'target_due', label: t('投稿截止日'), type: 'date', required: false, value: u.target_due ? day(u.target_due) : '' }],
    run: async (v) => {
      for (const f of ['repo_url', 'target_venue'] as const) {
        if ((v[f] ?? '').trim() !== (u[f] ?? '')) await rpc('set_unit_basic', { unit: u.id, field: f, value: (v[f] ?? '').trim() || null });
      }
      if ((v.target_due ?? '') !== (u.target_due ? day(u.target_due) : '')) await rpc('set_unit_basic', { unit: u.id, field: 'target_due', value: v.target_due || null });
    } };
  const bindAct: Act = { title: t('绑定 Aldine 项目：{name}', { name: u.name }), submitLabel: t('保存'),
    hint: t('一个研究单元绑定一个 Aldine 项目：阶段稿、录用稿只从这个项目交，双周表按它读提交记录，研讨会质疑写成它上面的批注，名单里的人自动共享。填 Aldine 项目地址 /p/ 后面的编号；留空即解除绑定。只有负责人和中心负责人可以改。'),
    fields: [{ name: 'aldine', label: t('Aldine 项目（编号）'), required: false, value: u.aldine_main ?? '' }],
    run: (v) => rpc('set_unit_aldine', { unit: u.id, aldine: (v.aldine ?? '').trim() || null }) };
  const endAct: Act = { title: t('结束研究单元：{name}', { name: u.name }), submitLabel: t('结束'), danger: true,
    hint: t('结束后研究单元不再登记双周表、交阶段稿，也不再招募，不计入本期的统计和提醒；名单里的人会收到通知。同时：没用完的名义币作废，API key 和卡时收回，未开的报告申请撤销，进行中的试做终止，未处理的意向关闭。已提交的支出申请照常办理。结束后要恢复，须由中心负责人重新开始。'),
    fields: [], run: () => rpc('end_unit', { unit: u.id }) };
  const reopenAct: Act = { title: t('重新开始：{name}', { name: u.name }), submitLabel: t('重新开始'),
    hint: t('研究单元恢复为进行中，在招募保持结束前的设置。'), fields: [], run: () => rpc('reopen_unit', { unit: u.id }) };
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">{t('研究单元基本项')}<UnitStatusBadge s={u.unit_status} />
          {u.unit_status === 'active' && <StatusBadge tone={u.recruiting ? 'ok' : ''}>{u.recruiting ? t('在招募') : t('不招募')}</StatusBadge>}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <Row k={t('状态')}>{UNIT_STATUS[u.unit_status as UnitStatus]}{u.unit_status === 'applying' && <span className="ml-2 text-xs text-muted-foreground">{t('成立后自动转为进行中')}</span>}</Row>
          {u.unit_status === 'active' && <Row k={t('在招募')}><a className="underline-offset-4 hover:underline" href={unitHref(u.id, 'roster')}>{u.recruiting ? t('打开：出现在双选里，可以表达意向') : t('关上：不收新的意向')}</a></Row>}
          <Row k={t('Aldine 项目')}>{u.aldine_main ? <a className="inline-flex items-center gap-1 font-mono text-[13px] text-brand hover:underline" href={aldineProjectPath(u.aldine_main)} target="_blank" rel="noreferrer">{u.aldine_main}<ExternalLink className="size-3" /></a> : <span className="text-muted-foreground">{t('未绑定')}</span>}</Row>
          <Row k={t('代码仓库')}>{u.repo_url ? <a className="text-brand hover:underline" href={u.repo_url} target="_blank" rel="noreferrer">{u.repo_url}</a> : <Dash />}</Row>
          <Row k={t('目标会议')}>{u.target_venue ?? <Dash />}{u.target_due && <span className="ml-2 text-xs text-muted-foreground">{t('投稿截止 {0}（北京时间）', { 0: day(u.target_due) })}</span>}</Row>
          {members != null && <Row k={t('名单人数')}><a className="hover:underline" href={unitHref(u.id, 'roster')}>{t('{n} 人', { n: members })}</a></Row>}
        </dl>
        {/* 毕业论文标记（0614）、NAS 目录（0411）、要在 Aldine 上办的事：沿用旧组件 */}
        <Legacy><dl className="kv" style={{ margin: 0 }}><UnitThesis unit={u} me={me} onChange={onChange} /><NasPath project={u.id} /></dl><AldineManual unit={u.id} /></Legacy>
        {(canEdit || u.can_manage_unit || (director && ended)) && (
          <div className="flex flex-wrap gap-2">
            {canEdit && <Button size="sm" variant="outline" onClick={() => setAct(editAct)}>{t('修改基本项')}</Button>}
            {u.can_manage_unit && !ended && <Button size="sm" variant="outline" onClick={() => setAct(bindAct)}>{u.aldine_main ? t('改绑定') : t('绑定 Aldine 项目')}</Button>}
            {u.can_manage_unit && u.unit_status === 'active' && <Button size="sm" variant="outline" className="text-bad" onClick={() => setAct(endAct)}>{t('结束研究单元')}</Button>}
            {director && ended && <Button size="sm" variant="outline" onClick={() => setAct(reopenAct)}>{t('重新开始')}</Button>}
          </div>
        )}
      </CardContent>
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(onChange)} onClose={() => setAct(null)} />}
    </Card>
  );
}

// ---------- 本期有推进的三项（0621）：双周表、Aldine 提交、专题会讨论 ----------
const who = (xs: string[]) => (xs.length <= 3 ? xs.join(t('、')) : t('{0} 等 {1} 人', { 0: xs.slice(0, 3).join(t('、')), 1: xs.length }));
export function Progress({ p }: { p: UnitProgress }) {
  const items: [boolean | null, string][] = [
    [p.biweekly, p.biweekly ? t('双周表 已交') : t('双周表 未交')],
    [p.commits > 0, p.commits > 0 ? t('Aldine 提交 {0} 次（{1}）', { 0: p.commits, 1: who(p.authors) }) : p.bound ? t('Aldine 提交 0 次') : t('Aldine 提交 —')],
    [p.seminars === 0 ? null : p.discussed, p.seminars === 0 ? t('专题会讨论 本期没有研讨会（不计）') : p.discussed ? t('专题会讨论 ✓') : t('专题会讨论 未讨论')],
  ];
  return (
    <div className="space-y-2">
      {!p.bound && <p className="text-xs text-warn">{t('未绑定 Aldine，本期无法算有推进')}</p>}
      <ul aria-label={t('本期有推进的三项')} className="grid gap-1.5 sm:grid-cols-3">
        {items.map(([ok, text], i) => (
          <li key={i} className={cn('flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px]', ok ? 'border-ok/25 bg-ok/5 text-ok' : ok === null ? 'text-muted-foreground' : 'bg-muted')}>
            {ok ? <Check className="size-4 shrink-0" /> : ok === null ? <Minus className="size-4 shrink-0" /> : <Circle className="size-3.5 shrink-0 opacity-60" />}<span className="min-w-0">{text}</span>
          </li>
        ))}
      </ul>
      <p className={cn('text-[13px] font-medium', p.ok ? 'text-ok' : p.at_risk ? 'text-bad' : 'text-muted-foreground')}>
        {!p.dual ? t('本期仍按原口径；{0} 那一期起三项都满足才算有推进', { 0: day(p.dual_from).slice(5) })
          : p.ok ? t('本期算有推进') : p.at_risk ? t('本期不满足即停滞') : t('本期还不算有推进')}
      </p>
    </div>
  );
}

// 对不上人的 Aldine 署名：名单里的人点「这是我」认领
export function ClaimNames({ unit, names, onDone }: { unit: string; names: string[]; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  if (!names.length) return null;
  const claim = async (a: string) => {
    if (!window.confirm(t('确认「{0}」是你在 Aldine 上的署名？认领后这个研究单元里署这个名字的提交都算你的。', { 0: a }))) return;
    setBusy(a); setMsg('');
    try { const n = await rpc('claim_aldine_name', { unit, author: a }); setMsg(t('已认领，补上了 {0} 次提交。', { 0: Number(n) || 0 })); onDone(); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(null);
  };
  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3">
      <p className="text-xs text-muted-foreground">{t('把你的 Aldine 署名对到正则：这些署名的提交对不上人。是你的，点「这是我」。')}</p>
      <div className="flex flex-wrap gap-2">{names.map((a) => <Button key={a} size="xs" variant="outline" disabled={!!busy} onClick={() => claim(a)}>{a} · {t('这是我')}</Button>)}</div>
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  );
}

// ---------- 成员名单（与 ProjectMembers 同样的规则：负责人直接新增、移出，无需本人确认） ----------
export function Members({ r, me, all, persons, shares, setAct }: { r: Project; me: Me; all: ProjectMember[]; persons: PersonPick[]; shares: UnitShare[]; setAct: (a: Act) => void }) {
  const un = t('研究单元');
  const members = all.filter((m) => m.project_id === r.id && !m.left_on).sort((a, b) => a.joined_on.localeCompare(b.joined_on));
  const gone = all.filter((m) => m.project_id === r.id && m.left_on);
  const inList = new Set(members.map((m) => m.person_id));
  const addAct: Act = { title: t('新增成员：{name}', { name: r.name }), submitLabel: t('加入名单'),
    hint: t('从人员档案里选，还没登录过正则的在岗人员也可以加（标「未登录」），本人登录后即在名单里。加入名单的人员即可从本{un}的预算行提交支出申请、申领本{un}的接口额度，无需本人确认。', { un }),
    fields: [{ name: 'person_id', label: t('成员'), options: persons.filter((u) => !inList.has(u.id)).map((u): [string, string] => [u.id, personLabel(u)]) }],
    run: (v) => rpc('add_project_member', { project_id: r.id, person_id: v.person_id }) };
  const removeAct = (m: ProjectMember): Act => ({ title: t('移出名单：{user_name}', { user_name: m.user_name }), submitLabel: t('移出'), danger: true,
    hint: t('移出后 {user_name} 不能再从「{name}」提交支出申请和申领接口额度；已提交的申请照常办理。{0}', { user_name: m.user_name, name: r.name, 0: m.holding > 0 ? t('{user_name} 名下尚有 {holding} 条本{un}的接口额度，须先在下方收回。', { user_name: m.user_name, holding: m.holding, un }) : '' }),
    fields: [], run: () => rpc('remove_project_member', { project_id: r.id, person_id: m.person_id }) });
  return (
    <Card id="sec-members">
      <CardHeader>
        <CardTitle>{t('成员')} <span className="ml-1 text-xs font-normal text-muted-foreground">{members.length} {t('人')}</span></CardTitle>
        <CardDescription>{tn('仅名单内人员可从本{un}的预算行提交支出申请、申领本{un}的接口额度。负责人可直接新增和移出成员，无需本人确认；负责人和副手默认在名单内。', { un })}</CardDescription>
        {r.can_roster && <CardAction><Button size="sm" onClick={() => setAct(addAct)}>{t('新增成员')}</Button></CardAction>}
      </CardHeader>
      <CardContent>
        {members.length === 0 ? <Empty>{t('名单暂无成员。')}{r.can_roster ? t('请先将参与本{un}的人员加入名单，加入后方可提交支出申请。', { un }) : ''}</Empty> : (
          <ul className="divide-y">
            {members.map((m) => {
              const sh = shares.find((x) => x.project_id === r.id && x.user_id === m.user_id);
              const meta = [m.user_id === r.owner_id ? t('负责人') : '', m.rank_label ?? ''].filter(Boolean).join(' · ');
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <b className="font-semibold">{m.user_name}<NameTitle userId={m.user_id} /></b>
                      {m.user_id === me.id && <StatusBadge tone="pri">{t('本人')}</StatusBadge>}
                      {!m.linked && <StatusBadge>{t('未登录')}</StatusBadge>}
                      {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
                      <Legacy><Scholar url={m.scholar_url} /></Legacy>
                    </div>
                    <div className="text-xs text-muted-foreground">{t('{0} 加入', { 0: day(m.joined_on) })}{m.added_by_name ? ` · ${m.added_by_name}` : ''}{m.holding > 0 ? ` · ${t('名下接口额度 {holding} 条', { holding: m.holding })}` : ''}</div>
                  </div>
                  <div className="text-right text-xs tabular-nums text-muted-foreground">
                    <div className="text-sm text-foreground">{sh ? num(sh.coins).toLocaleString(LOCALE) : '—'}</div>
                    {t('池子份额')}{sh?.share ? ` · ${Math.round(num(sh.share) * 100)}%` : ''}
                  </div>
                  {r.can_roster && <Button size="xs" variant="ghost" className="text-bad" onClick={() => setAct(removeAct(m))}>{t('移出')}</Button>}
                </li>
              );
            })}
          </ul>
        )}
        {gone.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{t('已移出：')}{gone.map((m) => t('{user_name}（{0}）', { user_name: m.user_name, 0: day(m.left_on) })).join(t('、'))}</p>}
      </CardContent>
    </Card>
  );
}

// ---------- 用了课题多少元（只读，预算在课题上） ----------
export function Spend({ r, me, exec, reqs, onChange }: { r: Project; me: Me; exec: UnitExec[]; reqs: Req[]; onChange: () => void }) {
  const years = [...exec].sort((a, b) => b.year - a.year);
  const sum = exec.reduce((tv, x) => ({ n: tv.n + x.n, used: tv.used + num(x.used), actual: tv.actual + num(x.actual) }), { n: 0, used: 0, actual: 0 });
  const rows = [...reqs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <Card id="sec-spend">
      <CardHeader>
        <CardTitle>{t('用了课题多少元')} <span className="ml-1 text-xs font-normal text-muted-foreground">{t('只读 · 预算在课题上')}</span></CardTitle>
        <CardDescription>{t('研究单元不单独编预算，钱都从所属课题的预算行出。这里是提交时写明本研究单元在用的支出申请。合计全中心可见；逐笔明细只有申请人、本研究单元负责人和财务岗看得到。预算、上限、调剂和兑给本单元的名义币在课题页。')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {years.length === 0 ? <Empty>{t('本研究单元名下还没有支出申请。')}</Empty> : (
          <Table>
            <TableHeader><TableRow><TableHead>{t('年度')}</TableHead><TableHead className="text-right">{t('支出申请')}</TableHead><TableHead className="text-right">{t('已用（含在途）')}</TableHead><TableHead className="text-right">{t('已入账')}</TableHead></TableRow></TableHeader>
            <TableBody>{years.map((x) => <TableRow key={`${x.year}-${x.topic_id}`}><TableCell>{x.year}</TableCell><TableCell className="text-right">{t('{n} 笔', { n: x.n })}</TableCell><TableCell className="text-right tabular-nums">{money(x.used)}</TableCell><TableCell className="text-right tabular-nums">{money(x.actual)}</TableCell></TableRow>)}</TableBody>
            {years.length > 1 && <TableFooter><TableRow><TableHead scope="row">{t('合计')}</TableHead><TableCell className="text-right">{t('{n} 笔', { n: sum.n })}</TableCell><TableCell className="text-right tabular-nums">{money(sum.used)}</TableCell><TableCell className="text-right tabular-nums">{money(sum.actual)}</TableCell></TableRow></TableFooter>}
          </Table>
        )}
        {rows.length > 0 && <Legacy><RequestTable me={me} rows={rows} onChange={onChange} /></Legacy>}
        <div className="flex flex-wrap gap-2">
          {r.parent_id && <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href={topicHref(r.parent_id, 'budget')}>{t('到课题页看预算')}</a>}
          {(r.member || r.owner_id === me.id) && r.unit_status === 'active' && <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href="#/requests/new">{t('提交支出申请')}</a>}
        </div>
      </CardContent>
    </Card>
  );
}
