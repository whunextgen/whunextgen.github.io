// 研究单元主页（改版 12-16）用到的几块：页头、停滞提示、本期推进、基本项、名单、用了课题多少元。
// 数据、权限和调用与改版前相同（unitBasics.tsx、unitProgress.tsx、pages/Project.tsx ProjectMembers、pages/Unit.tsx UnitSpend），界面换成分组列表。
// 颜色：状态、金额用中性色；朱红只给本期推进的勾和进度环、主操作。基本项里另加的几行（毕业论文标记、NAS 目录、要在 Aldine 上办的事）
// 和逐笔的支出申请表沿用旧组件，放在 Legacy 容器里。
import { useState, type ReactNode } from 'react';
import { ChevronRight, ExternalLink, PauseCircle } from 'lucide-react';
import { NameTitle } from '../personTitle';
import { cn } from 'cn';
import { personLabel, rpc, type BiweeklyStatus, type Me, type PersonPick, type Project, type ProjectMember, type Req, type UnitExec } from '../../api';
import { day, money, num, Scholar } from '../../ui';
import { UNIT_STATUS } from '../../unitBasics';
import type { UnitProgress } from '../../unitProgress';
import type { UnitShare } from '../../token';
import { aldineProjectPath } from '../../aldine-core';
import { NasPath } from '../../nasPath';
import { AldineManual } from '../../aldineManual';
import { UnitThesis } from '../../mainTask';
import { RequestTable } from '../../pages/Requests';
import { personHref, topicHref } from '../../nav';
import { t, LOCALE } from '../../i18n';
import { Legacy } from '@/components/legacy';
import { Button, buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ActDialog, CheckCircle, ProgressRing, type Field } from '../kit';
import { Group, GroupHead, GroupNone, GroupRow, Note } from '../group';

export type Act = { title: string; hint?: ReactNode; submitLabel?: string; danger?: boolean; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown>; extra?: (v: Record<string, string>) => ReactNode };
type UnitStatus = NonNullable<Project['unit_status']>;
export type Stall = 'active' | 'stalled' | 'terminate';
const md = (d: string) => day(d).slice(5);

// 状态：中性的小胶囊（申请中、进行中、已结束都不用颜色区分）
export const UnitStatusPill = ({ s, className }: { s: Project['unit_status']; className?: string }) => (s
  ? <span className={cn('inline-flex h-6 items-center rounded-full bg-[var(--zz-fill)] px-2.5 text-small font-medium text-foreground/80', className)}>{UNIT_STATUS[s as UnitStatus]}</span> : null);

// ---------- 页头：名称、状态、所属课题、负责人和名单 ----------
export function UnitHead({ r, members, me, onRoster, actions }: { r: Project; members: ProjectMember[]; me: Me; onRoster: () => void; actions?: ReactNode }) {
  const list = members.filter((m) => !m.left_on).sort((a, b) => Number(b.user_id === r.owner_id) - Number(a.user_id === r.owner_id) || a.joined_on.localeCompare(b.joined_on));
  const shown = list.slice(0, 6);
  return (
    <header className="pt-4 pb-1">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <h1 className="min-w-0 flex-1 text-[22px] leading-tight font-semibold tracking-tight md:text-2xl">{r.name}</h1>
        {actions && <div className="flex items-center gap-2 pt-0.5">{actions}</div>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sub text-muted-foreground">
        <UnitStatusPill s={r.unit_status} />
        <span className="font-mono text-small">{r.code}</span>
        <span aria-hidden>·</span>
        {r.parent_id ? <a className="text-foreground/85 hover:underline" href={topicHref(r.parent_id)}>{t('课题 {0}', { 0: r.parent_name ?? '' })}</a> : <span>{t('未挂课题')}</span>}
      </div>
      <dl className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sub">
        <div className="flex items-center gap-1.5"><dt className="text-muted-foreground">{t('负责人')}</dt><dd className="font-medium">{r.owner_name ?? '—'}</dd></div>
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="text-muted-foreground">{t('名单')}</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-1">
            {list.length === 0 ? <span className="text-muted-foreground">{t('暂无')}</span> : <>
              {shown.map((m) => <span key={m.id} className={cn('inline-flex h-6 items-center rounded-full bg-[var(--zz-fill)] px-2 text-small', m.user_id === me.id && 'font-semibold')}><a href={personHref(m.person_id)}>{m.user_name}</a></span>)}
              <button type="button" onClick={onRoster} className="inline-flex h-6 items-center gap-0.5 rounded-full px-1.5 text-small text-muted-foreground hover:text-foreground">
                {list.length > shown.length ? t('共 {n} 人', { n: list.length }) : t('{n} 人', { n: list.length })}<ChevronRight className="size-3.5" /></button>
            </>}
          </dd>
        </div>
      </dl>
    </header>
  );
}

// ---------- 停滞提示：中性灰底，写明停滞和恢复要做的三项 ----------
export function StallNote({ stall, bound }: { stall: Stall; bound: boolean }) {
  if (stall === 'active') return null;
  return (
    <Note icon={<PauseCircle className="size-5" />} title={stall === 'terminate' ? t('本研究单元已停滞多期，已列入联席会议的终止议题') : t('本研究单元本期停滞：登记日没登双周表，已列入联席会议议程')}>
      <p>{stall === 'terminate' ? t('恢复须在一期之内同时做到三项：') : t('停滞不带到下一期。下一期算有推进须做到三项：')}</p>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5">
        <li>{t('登记日登记双周表（当天 24:00 截止，不补登）')}</li>
        <li>{bound ? t('绑定的 Aldine 项目本期有提交') : t('绑定 Aldine 项目，并在本期有提交')}</li>
        <li>{t('本期阶段稿在专题会上讨论')}</li>
      </ol>
    </Note>
  );
}

// ---------- 本期推进（0621）：双周表、Aldine 提交、专题会讨论三项，朱红进度环 ----------
const who = (xs: string[]) => (xs.length <= 3 ? xs.join(t('、')) : t('{0} 等 {1} 人', { 0: xs.slice(0, 3).join(t('、')), 1: xs.length }));
export type ProgressItem = 'biweekly' | 'aldine' | 'seminar';
export function PeriodProgress({ p, period, periodNo, bw, seminar, onOpen, children }: {
  p: UnitProgress; period: [string, string]; periodNo: number; bw?: BiweeklyStatus; seminar?: string; onOpen: (k: ProgressItem) => void; children?: ReactNode;
}) {
  const items: { k: ProgressItem; label: string; on: boolean | null; sub?: string; right: string }[] = [
    { k: 'biweekly', label: t('双周表'), on: p.biweekly, right: p.biweekly ? t('已登记') : bw?.open ? t('今天登记') : t('未登记') },
    { k: 'aldine', label: t('Aldine 提交'), on: p.bound ? p.commits > 0 : false, sub: p.commits > 0 ? who(p.authors) : !p.bound ? t('未绑定 Aldine 项目，本期无法算有推进') : t('从 Aldine 交阶段稿时当场记下，其余每天读一次'),
      right: p.bound ? t('{n} 次', { n: p.commits }) : t('未绑定') },
    { k: 'seminar', label: t('专题会讨论'), on: p.seminars === 0 ? null : p.discussed, sub: p.seminars === 0 ? t('本期没有研讨会，不计') : seminar,
      right: p.seminars === 0 ? '' : p.discussed ? t('已讨论') : t('未讨论') },
  ];
  const counted = items.filter((x) => x.on !== null), done = counted.filter((x) => x.on).length;
  const verdict = !p.dual ? t('本期仍按原口径；{0} 那一期起三项都满足才算有推进', { 0: md(p.dual_from) })
    : p.ok ? t('本期算有推进') : p.at_risk ? t('本期不满足即停滞') : t('三项都做到才算推进');
  return (
    <Group aria-label={t('本期推进')}>
      <GroupRow className="py-3">
        <ProgressRing value={counted.length ? done / counted.length : 0} size={48} stroke={5} label={t('本期推进：{0} 项做了 {1} 项', { 0: counted.length, 1: done })}>{done}/{counted.length}</ProgressRing>
        <div className="min-w-0">
          <b className="block text-body font-semibold">{t('本期推进')}</b>
          <small className="block text-small text-muted-foreground tabular-nums">{t('第 {n} 期 · {0} 至 {1}', { n: periodNo, 0: md(period[0]), 1: md(period[1]) })} · {verdict}</small>
        </div>
      </GroupRow>
      {items.map((x) => (
        <button key={x.k} type="button" onClick={() => onOpen(x.k)} className="flex min-h-11 w-full items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 text-left last:border-b-0 hover:bg-[var(--zz-fill)]/60">
          {x.on === null ? <span aria-hidden className="size-[22px] shrink-0 rounded-full border-[1.5px] border-dashed border-[var(--zz-label-3)]" /> : <CheckCircle checked={x.on} label={x.label} />}
          <span className={cn('min-w-0 flex-1', x.on === null && 'text-muted-foreground')}>
            <span className="block">{x.label}</span>
            {x.sub && <span className="block truncate text-small text-muted-foreground">{x.sub}</span>}
          </span>
          {x.right && <span className="shrink-0 text-sub text-muted-foreground tabular-nums">{x.right}</span>}
          <ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--zz-label-3)]" />
        </button>
      ))}
      {children}
    </Group>
  );
}

// 对不上人的 Aldine 署名：名单里的人点「这是我」认领
export function ClaimNames({ unit, names, onDone }: { unit: string; names: string[]; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [ask, setAsk] = useState<string | null>(null);
  if (!names.length) return null;
  const claim = async (a: string) => {
    setBusy(a); setMsg('');
    try { const n = await rpc('claim_aldine_name', { unit, author: a }); setMsg(t('已认领，补上了 {0} 次提交。', { 0: Number(n) || 0 })); onDone(); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(null);
  };
  return (
    <div className="space-y-2 border-t border-[var(--zz-sep)] px-3.5 py-3">
      <p className="text-small text-muted-foreground">{t('把你的 Aldine 署名对到正则：这些署名的提交对不上人。是你的，点「这是我」。')}</p>
      <div className="flex flex-wrap gap-2">{names.map((a) => <Button key={a} size="xs" variant="secondary" disabled={!!busy} onClick={() => setAsk(a)}>{a} · {t('这是我')}</Button>)}</div>
      {msg && <p className="text-small text-muted-foreground">{msg}</p>}
      {ask && <ActDialog title={t('「{0}」是你在 Aldine 上的署名？', { 0: ask })} hint={t('认领后这个研究单元里署这个名字的提交都算你的。')} submitLabel={t('认领这个署名')} fields={[]}
        onSubmit={() => claim(ask)} onClose={() => setAsk(null)} />}
    </div>
  );
}

// ---------- 基本项（0300）：在招募、Aldine 项目、代码仓库、目标会议 ----------
const KV = ({ k, children }: { k: ReactNode; children: ReactNode }) => (
  <GroupRow><span className="w-24 shrink-0 text-muted-foreground">{k}</span><span className="min-w-0 flex-1 break-words">{children}</span></GroupRow>
);
const Unset = () => <span className="text-muted-foreground">{t('未填')}</span>;
export function BasicsCard({ unit: u, me, onChange, onRoster }: { unit: Project; me: Me; onChange: () => void; onRoster: () => void }) {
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
  const endAct: Act = { title: t('结束「{name}」？', { name: u.name }), submitLabel: t('结束研究单元'), danger: true,
    hint: t('结束后研究单元不再登记双周表、交阶段稿，也不再招募，不计入本期的统计和提醒；名单里的人会收到通知。同时：没用完的名义币作废，API key 和卡时收回，未开的报告申请撤销，进行中的试做终止，未处理的意向关闭。已提交的支出申请照常办理。结束后要恢复，须由中心负责人重新开始。'),
    fields: [], run: () => rpc('end_unit', { unit: u.id }) };
  const reopenAct: Act = { title: t('重新开始「{name}」？', { name: u.name }), submitLabel: t('重新开始'),
    hint: t('研究单元恢复为进行中，在招募保持结束前的设置。'), fields: [], run: () => rpc('reopen_unit', { unit: u.id }) };
  return (
    <section aria-labelledby="h-basics">
      <GroupHead id="sec-basics">{<span id="h-basics">{t('基本项')}</span>}</GroupHead>
      <Group>
        <KV k={t('状态')}>{UNIT_STATUS[u.unit_status as UnitStatus]}{u.unit_status === 'applying' && <span className="ml-2 text-small text-muted-foreground">{t('成立后自动转为进行中')}</span>}</KV>
        {u.unit_status === 'active' && <KV k={t('在招募')}><button type="button" className="text-left hover:underline" onClick={onRoster}>{u.recruiting ? t('打开：出现在双选里，可以表达意向') : t('关上：不收新的意向')}</button></KV>}
        <KV k={t('Aldine 项目')}>{u.aldine_main ? <a className="inline-flex items-center gap-1 font-mono text-sub hover:underline" href={aldineProjectPath(u.aldine_main)} target="_blank" rel="noreferrer">{u.aldine_main}<ExternalLink className="size-3" /></a> : <span className="text-muted-foreground">{t('未绑定')}</span>}</KV>
        <KV k={t('代码仓库')}>{u.repo_url ? <a className="hover:underline" href={u.repo_url} target="_blank" rel="noreferrer">{u.repo_url}</a> : <Unset />}</KV>
        <KV k={t('目标会议')}>{u.target_venue ?? <Unset />}{u.target_due && <span className="ml-2 text-small text-muted-foreground">{t('投稿截止 {0}（北京时间）', { 0: day(u.target_due) })}</span>}</KV>
      </Group>
      {/* 毕业论文标记（0614）、NAS 目录（0411）、要在 Aldine 上办的事：沿用旧组件 */}
      <Legacy><dl className="kv" style={{ margin: '8px 0 0' }}><UnitThesis unit={u} me={me} onChange={onChange} /><NasPath project={u.id} /></dl><AldineManual unit={u.id} /></Legacy>
      {(canEdit || u.can_manage_unit || (director && ended)) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {canEdit && <Button size="sm" variant="secondary" onClick={() => setAct(editAct)}>{t('修改基本项')}</Button>}
          {u.can_manage_unit && !ended && <Button size="sm" variant="secondary" onClick={() => setAct(bindAct)}>{u.aldine_main ? t('改绑定') : t('绑定 Aldine 项目')}</Button>}
          {u.can_manage_unit && u.unit_status === 'active' && <Button size="sm" variant="secondary" onClick={() => setAct(endAct)}>{t('结束研究单元')}</Button>}
          {director && ended && <Button size="sm" variant="secondary" onClick={() => setAct(reopenAct)}>{t('重新开始')}</Button>}
        </div>
      )}
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(onChange)} onClose={() => setAct(null)} />}
    </section>
  );
}

// ---------- 名单（与 ProjectMembers 同样的规则：负责人直接新增、移出，无需本人确认） ----------
export function Members({ r, me, all, persons, shares, setAct }: { r: Project; me: Me; all: ProjectMember[]; persons: PersonPick[]; shares: UnitShare[]; setAct: (a: Act) => void }) {
  const un = t('研究单元');
  const members = all.filter((m) => m.project_id === r.id && !m.left_on).sort((a, b) => a.joined_on.localeCompare(b.joined_on));
  const gone = all.filter((m) => m.project_id === r.id && m.left_on);
  const inList = new Set(members.map((m) => m.person_id));
  const addAct: Act = { title: t('新增成员：{name}', { name: r.name }), submitLabel: t('加入名单'),
    hint: t('从人员档案里选，还没登录过正则的在岗人员也可以加（标「未登录」），本人登录后即在名单里。加入名单的人员即可从本{un}的预算行提交支出申请、申领本{un}的接口额度，无需本人确认。', { un }),
    fields: [{ name: 'person_id', label: t('成员'), options: persons.filter((u) => !inList.has(u.id)).map((u): [string, string] => [u.id, personLabel(u)]) }],
    run: (v) => rpc('add_project_member', { project_id: r.id, person_id: v.person_id }) };
  const removeAct = (m: ProjectMember): Act => ({ title: t('把 {user_name} 移出名单？', { user_name: m.user_name }), submitLabel: t('移出名单'), danger: true,
    hint: t('移出后 {user_name} 不能再从「{name}」提交支出申请和申领接口额度；已提交的申请照常办理。{0}', { user_name: m.user_name, name: r.name, 0: m.holding > 0 ? t('{user_name} 名下尚有 {holding} 条本{un}的接口额度，须先在下方收回。', { user_name: m.user_name, holding: m.holding, un }) : '' }),
    fields: [], run: () => rpc('remove_project_member', { project_id: r.id, person_id: m.person_id }) });
  return (
    <section id="sec-members" className="scroll-mt-28">
      <GroupHead right={r.can_roster ? <Button size="xs" variant="ghost" className="h-6 text-sub text-brand" onClick={() => setAct(addAct)}>{t('新增成员')}</Button> : t('{n} 人', { n: members.length })}>{t('名单')}</GroupHead>
      <Group>
        {members.length === 0 ? <GroupNone>{t('名单暂无成员。')}{r.can_roster ? t('请先将参与本{un}的人员加入名单，加入后方可提交支出申请。', { un }) : ''}</GroupNone>
          : members.map((m) => {
            const sh = shares.find((x) => x.project_id === r.id && x.user_id === m.user_id);
            const meta = [m.user_id === r.owner_id ? t('负责人') : '', m.rank_label ?? '', m.user_id === me.id ? t('本人') : '', m.linked ? '' : t('未登录')].filter(Boolean).join(' · ');
            return (
              <GroupRow key={m.id} className="flex-wrap gap-y-1">
                <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--zz-fill)] text-small font-medium">{m.user_name.slice(-1)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2"><b className="font-medium"><a className="hover:text-brand" href={personHref(m.person_id)}>{m.user_name}</a><NameTitle userId={m.user_id} /></b>{meta && <span className="text-small text-muted-foreground">{meta}</span>}<Legacy><Scholar url={m.scholar_url} /></Legacy></div>
                  <div className="text-small text-muted-foreground">{t('{0} 加入', { 0: day(m.joined_on) })}{m.added_by_name ? ` · ${m.added_by_name}` : ''}{m.holding > 0 ? ` · ${t('名下接口额度 {holding} 条', { holding: m.holding })}` : ''}</div>
                </div>
                <div className="text-right text-small text-muted-foreground tabular-nums">
                  <div className="text-sub text-foreground">{sh ? num(sh.coins).toLocaleString(LOCALE) : '—'}</div>
                  {t('池子份额')}{sh?.share ? ` · ${Math.round(num(sh.share) * 100)}%` : ''}
                </div>
                {r.can_roster && <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setAct(removeAct(m))}>{t('移出')}</Button>}
              </GroupRow>
            );
          })}
      </Group>
      <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('仅名单内人员可从本{un}的预算行提交支出申请、申领本{un}的接口额度。负责人可直接新增和移出成员，无需本人确认；负责人和副手默认在名单内。', { un })}</p>
      {gone.length > 0 && <p className="mt-1 px-1 text-small text-muted-foreground">{t('已移出：')}{gone.map((m) => t('{user_name}（{0}）', { user_name: m.user_name, 0: day(m.left_on) })).join(t('、'))}</p>}
    </section>
  );
}

// ---------- 用了课题多少元（只读，预算在课题上；金额用中性色） ----------
export function Spend({ r, me, exec, reqs, onChange }: { r: Project; me: Me; exec: UnitExec[]; reqs: Req[]; onChange: () => void }) {
  const years = [...exec].sort((a, b) => b.year - a.year);
  const sum = exec.reduce((tv, x) => ({ n: tv.n + x.n, used: tv.used + num(x.used), actual: tv.actual + num(x.actual) }), { n: 0, used: 0, actual: 0 });
  const rows = [...reqs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <section id="sec-spend" className="scroll-mt-28">
      <GroupHead right={t('只读 · 预算在课题上')}>{t('用了课题多少元')}</GroupHead>
      <Group>
        {years.length === 0 ? <GroupNone>{t('本研究单元名下还没有支出申请。')}</GroupNone> : (
          <Table>
            <TableHeader><TableRow><TableHead className="pl-3.5">{t('年度')}</TableHead><TableHead className="text-right">{t('支出申请')}</TableHead><TableHead className="text-right">{t('已用（含在途）')}</TableHead><TableHead className="pr-3.5 text-right">{t('已入账')}</TableHead></TableRow></TableHeader>
            <TableBody>{years.map((x) => <TableRow key={`${x.year}-${x.topic_id}`}><TableCell className="pl-3.5">{x.year}</TableCell><TableCell className="text-right">{t('{n} 笔', { n: x.n })}</TableCell><TableCell className="text-right tabular-nums">{money(x.used)}</TableCell><TableCell className="pr-3.5 text-right tabular-nums">{money(x.actual)}</TableCell></TableRow>)}</TableBody>
            {years.length > 1 && <TableFooter><TableRow><TableHead scope="row" className="pl-3.5">{t('合计')}</TableHead><TableCell className="text-right">{t('{n} 笔', { n: sum.n })}</TableCell><TableCell className="text-right tabular-nums">{money(sum.used)}</TableCell><TableCell className="pr-3.5 text-right tabular-nums">{money(sum.actual)}</TableCell></TableRow></TableFooter>}
          </Table>
        )}
      </Group>
      <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('研究单元不单独编预算，钱都从所属课题的预算行出。这里是提交时写明本研究单元在用的支出申请。合计全中心可见；逐笔明细只有申请人、本研究单元负责人和财务岗看得到。预算、上限、调剂和兑给本单元的名义币在课题页。')}</p>
      {rows.length > 0 && <div className="mt-3"><Legacy><RequestTable me={me} rows={rows} onChange={onChange} /></Legacy></div>}
      <div className="mt-3 flex flex-wrap gap-2">
        {r.parent_id && <a className={buttonVariants({ size: 'sm', variant: 'secondary' })} href={topicHref(r.parent_id, 'budget')}>{t('到课题页看预算')}</a>}
        {(r.member || r.owner_id === me.id) && r.unit_status === 'active' && <a className={buttonVariants({ size: 'sm', variant: 'secondary' })} href="#/requests/new">{t('提交支出申请')}</a>}
      </div>
    </section>
  );
}
