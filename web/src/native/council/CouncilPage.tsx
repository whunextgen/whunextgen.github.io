// 中心 › 联席会议（原生页面）：议题按状态分组、联席会议名单、中心负责人特批、试做期结论备案、学期代表。
// 视图、动作与改版前 council.tsx 的 CouncilPage 相同；排期（SessionList）和联席会议群（CouncilChat）与迭代页、研讨会页共用，仍是旧组件（在 Legacy 容器里）。
// 议题页（/motion/<编号>）和会议现场仍是旧页面。时间按北京时间
import { useState, type ReactNode } from 'react';
import { FilePlus2, Flag, UserMinus } from 'lucide-react';
import { rpc, useViews, type Me, type PeoplePick } from '../../api';
import { day, type Field } from '../../ui';
import { catLabel, CAT, type Motion } from '../../council';
import { CouncilChat, SessionList } from '../../schedule';
import { go } from '../../bridge';
import { t, tn, LOCALE } from '../../i18n';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ActDialog, Empty, Loading, PageHeader, StatusBadge, notify } from '../kit';
import { RowTable, Sub } from './RowTable';

interface Info { term: string; electorate: number; am_voter: boolean; am_rep: boolean; can_rep_vote: boolean; can_chair: boolean; am_director: boolean; rep_name: string | null; my_rep_vote: string | null; by_roster: boolean;
  roster_enabled: boolean; unreachable_names: string[] | null }
interface RosterRow { id: string; user_id: string; name: string; rank_label: string; active: boolean; added_at: string; added_by_name: string | null; add_reason: string;
  removed_at: string | null; removed_by_name: string | null; remove_reason: string | null }
interface Progress { id: string; motion_id: string; state_label: string; at: string; latest: boolean }
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const TYPE: Record<Motion['mtype'], string> = { main: t('议题'), amend: t('修正案'), reconsider: t('复议'), procedural: t('程序动议'), inquiry: t('过问') };
const ST: Record<Motion['status'], [string, string]> = { proposed: ['warn', t('待附议')], seconded: ['', t('待表决')], voting: ['warn', t('表决中')], passed: ['ok', t('通过，否决期内')],
  failed: ['bad', t('未通过')], vetoed: ['bad', t('被否决')], effective: ['ok', t('已生效')], withdrawn: ['', t('已撤回')] };
const tv = (v: string | null) => (v ? new Date(v).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const label = (m: Motion) => t('第 {seq} 号{0}', { seq: m.seq, 0: m.mtype === 'main' ? '' : TYPE[m.mtype] });
const stLabel = (m: Motion) => m.mtype === 'inquiry' ? (m.status === 'effective' ? t('已过问') : m.status === 'withdrawn' ? t('已撤下') : t('待过问')) : ST[m.status][1];
const rule = (m: Motion) => m.mtype === 'inquiry' ? t('过问，不表决') : `${m.threshold === 'abs_majority' ? t('在线表决，赞成超过{0}即通过', { 0: m.total ? t(' {0} 人', { 0: Math.floor(m.total / 2) }) : t('可投票人数一半') }) : m.threshold === 'two_thirds' ? t('三分之二') : t('过半数')} · ${m.ballot === 'secret' ? t('不记名') : t('记名')}${m.urgent ? t(' · 紧急') : ''}`;

const motionFields = (people: PeoplePick[]): Field[] => [
  { name: 'title', label: t('题目（不超过 80 字）') },
  { name: 'category', label: t('类别'), options: Object.entries(CAT).filter(([k]) => !['procedure', 'assessment', 'unit', 'topic'].includes(k)) },
  { name: 'body', label: t('提案（一页以内：问题、与个人研究愿景及中心核心问题的关系、首个最小实验、所需算力与合作者、预算、计划投稿去向；不涉及的可略）'), type: 'area' },
  { name: 'link', label: t('附件链接（选填）'), required: false },
  { name: 'subjects', label: t('涉及的人（本人或其合作者，不参加投票）'), type: 'multi', required: false, options: [...people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]), value: '' },
  { name: 'urgent', label: t('紧急事项（可以不等开会，由科研助理召集会外表决）'), type: 'check', required: false, value: 'false' },
];
const submit = (v: Record<string, string>) => rpc('submit_motion', { title: v.title, category: v.category ?? null, body: v.body, link: v.link || null,
  subjects: (v.subjects ?? '').split(',').filter(Boolean), urgent: v.urgent === 'true', mtype: 'main', parent: null, ref_kind: null, ref_id: null, two_thirds: false });
const toMotion = (id: unknown) => go(`/motion/${id}`);

// 区块：标题、说明、内容
function Block({ title, sub, actions, children }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card size="sm" className="mt-4">
      <CardHeader>
        <CardTitle className="text-[15px]">{title}</CardTitle>
        {sub && <CardDescription className="text-xs">{sub}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-3">
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        {children}
      </CardContent>
    </Card>
  );
}

export function NativeCouncil(_: { me: Me }) {
  const { data, error, reload } = useViews<{ ms: Motion[]; info: Info[]; rep: { id: string; name: string; votes: number }[]; pick: { id: string; name: string }[]; people: PeoplePick[];
    targets: { id: string; code: string; name: string; layer: string; owner_name: string | null }[]; persons: { id: string; name: string; rank_label: string }[]; prog: Progress[] }>(
    { ms: ['council_motion'], info: ['council_info'], rep: ['council_rep'], pick: ['council_rep_pick'], people: ['people_pick'], targets: ['council_targets'], persons: ['council_people'], prog: ['motion_progress'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const info = data.info[0];
  const mains = data.ms.filter((m) => m.mtype === 'main' || m.mtype === 'inquiry').sort((a, b) => b.seq - a.seq);
  const groups: [string, Motion[]][] = [
    [t('表决中'), mains.filter((m) => m.status === 'voting')], [t('待附议'), mains.filter((m) => m.status === 'proposed')], [t('已列入议程，待表决或过问'), mains.filter((m) => m.status === 'seconded')],
    [t('已通过，否决期内'), mains.filter((m) => m.status === 'passed')], [t('已生效'), mains.filter((m) => m.status === 'effective')],
    [t('未通过、被否决、已撤回'), mains.filter((m) => ['failed', 'vetoed', 'withdrawn'].includes(m.status))]];
  const canPropose = info && (info.am_voter || info.am_director || info.am_rep);
  const seeProg = !!info && (info.am_voter || info.am_rep || info.can_chair || info.am_director);   // 执行进度的记录只给联席会议成员、秘书岗和中心负责人看
  const actions = <>
    {canPropose && <Button onClick={() => setAct({ title: t('提交提案'), label: t('提交'), fields: motionFields(data.people),
      hint: t('研究单元申请、课题立项与延续、预算、考核和主线任务审核在各自的申请里提交，由正则自动列入议程；研究单元停滞由正则自动列入过问。其他事项在这里提案，须经另一名有表决权的成员附议才列入议程；表决前三天提交。涉及人员的事项不记名表决；建议退组、修订议事规则须三分之二同意。'), run: (v) => submit(v).then(toMotion) })}><FilePlus2 />{t('提交提案')}</Button>}
    {canPropose && <Button variant="outline" onClick={() => setAct({ title: t('提议终止或结项'), label: t('提交'), hint: t('负责人本人申请的免附议，直接列入议程；其他成员提议的须附议。研究单元决议生效即停用；课题转中心负责人和财务办理。'),
      fields: [{ name: 'p', label: t('研究单元或课题'), options: [...data.targets].sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, t('{code} {0}「{name}」{1}', { code: x.code, 0: x.layer === 'paper' ? t('研究单元') : t('课题'), name: x.name, 1: x.owner_name ? t('（{owner_name}）', { owner_name: x.owner_name }) : '' })]) },
        { name: 'k', label: t('类别'), options: [['close', t('结项：工作完成')], ['end', t('终止：不再继续')]] }, { name: 'r', label: t('理由'), type: 'area' }],
      run: (v) => rpc('propose_project_end', { project: v.p, kind: v.k, reason: v.r }).then(toMotion) })}><Flag />{t('提议终止或结项')}</Button>}
    {info?.am_voter && <Button variant="outline" onClick={() => setAct({ title: t('建议退组'), label: t('提交'), danger: true, hint: t('按章程，连续两次需改进且未达成改进目标的，可以表决建议退组：须附议，投票者三分之二同意，不记名；本人可以到会申辩。通过后由中心负责人决定。'),
      fields: [{ name: 'p', label: t('成员'), options: [...data.persons].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, t('{name}（{rank_label}）', { name: x.name, rank_label: x.rank_label })]) }, { name: 'r', label: t('依据'), type: 'area' }],
      run: (v) => rpc('propose_removal', { person: v.p, reason: v.r }).then(toMotion) })}><UserMinus />{t('建议退组')}</Button>}
  </>;
  return (
    <div className="pb-4">
      <PageHeader title={t('联席会议')} actions={actions}
        description={tn('有表决权的成员 {0} 人（{2}）· {term}学期代表 {1}（列席，有发言权）· Director 不参加，决议通过后三个工作日内可以否决。会上表决在会议现场页进行。', { 0: info?.electorate ?? '—', term: info?.term, 1: info?.rep_name ?? t('尚未推选'),
          2: info?.by_roster ? t('按联席会议名单') : t('联席会议名单尚未启用，暂按身份 Researcher、Rising Star、PI') })} />
      {info?.roster_enabled && !info.by_roster && <Alert className="mb-3 border-warn/30 bg-warn/5 text-warn"><AlertDescription className="text-warn">{t('联席会议名单已启用，但名单里没有人在册：表决权暂按身份为 Researcher、Rising Star、PI 的在用账号。请由中心助理或中心负责人在下方「联席会议名单」加入成员。')}</AlertDescription></Alert>}
      {(info?.unreachable_names?.length ?? 0) > 0 && <Alert className="mb-3 border-warn/30 bg-warn/5"><AlertDescription className="text-warn">{tn('还没有选联席会议的飞书群，会议通知、改期和取消通知、签到卡片改为私信有表决权的成员和中心负责人；其中 {0} 人没有飞书账号，收不到：{1}。请他们登录一次正则补上飞书编号，或由中心负责人选定联席会议群。', { 0: info?.unreachable_names?.length, 1: info?.unreachable_names?.join(t('、')) })}</AlertDescription></Alert>}
      <Legacy className="wb">
        <SessionList kind="council" canSchedule={!!(info?.can_chair || info?.am_director)} title={t('联席会议排期')} />
        <section className="wb-sec" style={{ marginTop: -8 }}><CouncilChat director={!!info?.am_director} /></section>
      </Legacy>
      {groups.map(([name, rows]) => rows.length > 0 && (
        <section key={name} className="mt-5">
          <h2 className="mb-2 text-[15px] font-semibold">{name} <span className="ml-1 text-xs font-normal text-muted-foreground">{rows.length} {t('份')}</span></h2>
          <RowTable rows={rows} rowKey={(m) => m.id} cols={[
            { head: t('议题'), main: true, className: 'min-w-64', cell: (m) => <><a className="font-medium hover:text-brand" href={`/motion/${m.id}`}>{label(m)} {m.title}</a>{m.open_amendments > 0 && <Sub>{tn('修正案 {open_amendments} 份待表决', { open_amendments: m.open_amendments })}</Sub>}</> },
            { head: t('类别'), cell: (m) => catLabel(m) },
            { head: t('提案人'), cell: (m) => <>{m.proposer_name}{m.seconder_name ? <Sub>{t('附议')} {m.seconder_name}</Sub> : m.auto ? <Sub>{t('申请自动列入')}</Sub> : null}</> },
            { head: t('规则'), cell: (m) => <span className="text-xs text-muted-foreground">{rule(m)}</span> },
            { head: t('状态'), cell: (m) => <>
              <StatusBadge tone={ST[m.status][0]}>{stLabel(m)}</StatusBadge>
              {m.status === 'voting' && m.online && <Sub className="mt-1">{m.threshold === 'abs_majority' ? tn('在线表决，{0} 截止', { 0: tv(m.vote_until) }) : tn('会外表决，{0} 截止', { 0: tv(m.vote_until) })}</Sub>}
              {m.status === 'passed' && <Sub className="mt-1">{tv(m.veto_until)} {t('前未否决即生效')}</Sub>}
              {m.status === 'effective' && m.mtype === 'main' && seeProg && (() => { const p = data.prog.find((x) => x.motion_id === m.id && x.latest);
                return <Sub className="mt-1">{p ? t('执行：{0}（{1} 汇报）', { 0: p.state_label, 1: day(p.at) }) : t('执行：未汇报')}</Sub>; })()}
            </> },
          ]} />
        </section>
      ))}
      {mains.length === 0 && <Empty className="mt-4">{t('还没有议题。')}</Empty>}
      <Roster people={data.people} can={!!info?.can_chair} enabled={!!info?.roster_enabled} onChange={reload} />
      <Specials />
      <Filings />
      <Block title={t('{term}学期代表', { term: info?.term ?? '' })} sub={t('Assistant 和 Intern 推选一名，列席联席会议，有发言权、无表决权；得票最多者当选，可以改票')}
        actions={info?.can_rep_vote && <Button size="sm" variant="outline" onClick={() => setAct({ title: t('推选代表'), label: t('投票'), fields: [{ name: 'c', label: t('代表'), options: data.pick.map((p): [string, string] => [p.id, p.name]), value: info.my_rep_vote ?? '' }],
          run: (v) => rpc('vote_council_rep', { candidate: v.c }) })}>{info.my_rep_vote ? t('改票') : t('推选代表')}</Button>}>
        <p className="text-sm">{data.rep.length ? [...data.rep].sort((a, b) => b.votes - a.votes).map((r) => t('{name} {votes} 票', { name: r.name, votes: r.votes })).join(t('，')) : t('还没有人投票。')}</p>
      </Block>
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} wide={act.fields.some((f) => f.type === 'area')}
        onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); })} onClose={() => setAct(null)} />}
    </div>
  );
}

// 联席会议名单：中心助理、中心负责人加入、移出，启用或停用名单
function Roster({ people, can, enabled, onChange }: { people: PeoplePick[]; can: boolean; enabled: boolean; onChange: () => void }) {
  const { data, reload } = useViews<{ r: RosterRow[] }>({ r: ['council_roster'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const cur = data.r.filter((x) => !x.removed_at).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const gone = data.r.filter((x) => x.removed_at).sort((a, b) => (b.removed_at ?? '').localeCompare(a.removed_at ?? ''));
  const reason = (lb: string) => ({ name: 'r', label: lb, type: 'area' as const });
  const state = !enabled ? tn('{0} 人，名单尚未启用：表决权暂按身份 Researcher、Rising Star、PI', { 0: cur.length })
    : cur.length === 0 ? t('名单已启用，但名单里没有人：表决权暂按身份 Researcher、Rising Star、PI，请加入成员')
    : tn('{0} 人，名单已启用，有表决权的成员按这份名单', { 0: cur.length });
  return (
    <Block title={t('联席会议名单')} sub={state} actions={can && <>
      <Button size="sm" variant="outline" onClick={() => setAct({ title: t('加入联席会议名单'), label: t('加入'), hint: t('章程第十四条：联席会议由全体博士研究生和博士后组成。先把成员逐个加入，全部加入后再点「启用名单」，录入期间不影响已开的表决。'),
        fields: [{ name: 'u', label: t('成员'), options: people.filter((p) => !cur.some((x) => x.user_id === p.id)).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]) }, reason(t('原因（不超过 200 字）'))],
        run: (v) => rpc('council_member_add', { user: v.u, reason: v.r }) })}>{t('加入成员')}</Button>
      {!enabled ? <Button size="sm" onClick={() => setAct({ title: t('启用联席会议名单'), label: t('启用'), hint: t('启用后表决权只按这份名单，不再按身份。有议题正在表决的，表决结束后才能启用。'),
        fields: [], run: () => rpc('council_roster_enable', { on: true }) })}>{t('启用名单')}</Button>
        : <Button size="sm" variant="outline" onClick={() => setAct({ title: t('停用联席会议名单'), label: t('停用'), danger: true, hint: t('停用后表决权改为按身份 Researcher、Rising Star、PI，名单和记录保留。有议题正在表决的，表决结束后才能停用。'),
          fields: [], run: () => rpc('council_roster_enable', { on: false }) })}>{t('停用名单')}</Button>}
    </>}>
      {enabled && cur.length === 0 && <Alert className="border-warn/30 bg-warn/5"><AlertDescription className="text-warn">{t('名单已启用，但名单里没有人，表决权暂按身份判断。加入成员后即按名单。')}</AlertDescription></Alert>}
      {cur.length === 0 ? <Empty>{t('名单里还没有人。')}</Empty> : <RowTable rows={cur} rowKey={(x) => x.id} cols={[
        { head: t('成员'), main: true, cell: (x) => <>{x.name}<Sub>{x.rank_label}{x.active ? '' : t(' · 账号已停用')}</Sub></> },
        { head: t('加入'), cell: (x) => <>{day(x.added_at)}<Sub>{x.added_by_name ?? '—'}</Sub></> },
        { head: t('原因'), cell: (x) => x.add_reason },
        ...(can ? [{ head: '', cell: (x: RosterRow) => <Button size="xs" variant="destructive" onClick={() => setAct({ title: t('移出联席会议名单：{name}', { name: x.name }), label: t('移出'), danger: true, hint: t('移出后不再有表决权，记录保留。'),
          fields: [reason(t('原因（不超过 200 字）'))], run: (v) => rpc('council_member_remove', { user: x.user_id, reason: v.r }) })}>{t('移出')}</Button> }] : []),
      ]} />}
      {gone.length > 0 && <Collapsible>
        <CollapsibleTrigger className="text-xs text-muted-foreground underline underline-offset-2">{tn('已移出的记录 {0} 条', { 0: gone.length })}</CollapsibleTrigger>
        <CollapsibleContent><ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">{gone.map((x) => <li key={x.id}>{t('{name}：{0} 由 {1} 加入（{2}），{3} 由 {4} 移出（{5}）', { name: x.name, 0: day(x.added_at), 1: x.added_by_name ?? '—', 2: x.add_reason, 3: day(x.removed_at), 4: x.removed_by_name ?? '—', 5: x.remove_reason ?? '' })}</li>)}</ul></CollapsibleContent>
      </Collapsible>}
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); onChange(); })} onClose={() => setAct(null)} />}
    </Block>
  );
}

// 报联席会议备案：项目双选的试做期结论
function Filings() {
  const { data } = useViews<{ f: { id: string; project_name: string; user_name: string; rank_label: string; mentor_name: string; start_on: string; end_on: string; conclusion_label: string; conclusion: string; conclusion_note: string | null; concluded_at: string }[] }>({ f: ['trial_filing'] });
  if (!data || data.f.length === 0) return null;
  const rows = [...data.f].sort((a, b) => b.concluded_at.localeCompare(a.concluded_at));
  return (
    <Block title={t('试做期结论备案')} sub={t('项目双选的期满结论，指导人给出，报联席会议备案；结束参与的本人可以申诉')}>
      <RowTable rows={rows} rowKey={(r) => r.id} cols={[
        { head: t('成员'), main: true, cell: (r) => <>{r.user_name}<Sub>{r.rank_label}</Sub></> },
        { head: t('课题或研究单元'), cell: (r) => r.project_name },
        { head: t('指导人'), cell: (r) => r.mentor_name },
        { head: t('试做期'), cell: (r) => <span className="text-xs text-muted-foreground">{day(r.start_on)} {t('至')} {day(r.end_on)}</span> },
        { head: t('结论'), cell: (r) => <><StatusBadge tone={r.conclusion === 'end' ? 'bad' : r.conclusion === 'continue' ? 'ok' : 'warn'}>{r.conclusion_label}</StatusBadge>{r.conclusion_note && <Sub className="mt-1">{r.conclusion_note}</Sub>}</> },
      ]} />
    </Block>
  );
}

// 中心负责人特批：不经联席会议、不受登记日限制；记录全中心可见，每一次都在全员群通报
function Specials() {
  const { data, reload } = useViews<{ s: { id: string; seq: number; kind: 'tier' | 'biweekly'; project_code: string; project_name: string; owner_name: string | null; year: number | null; period: string | null;
      tier_name: string | null; tier_amount: string | null; reason: string; approved_by_name: string | null; approved_at: string }[];
    t: { id: string; code: string; name: string; layer: 'big' | 'paper'; bw_ok: boolean }[]; tiers: { id: string; year: number; name: string; amount: string; slots: number }[] }>(
    { s: ['special_approval'], t: ['special_targets'], tiers: ['budget_tier'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const can = data.t.length > 0;
  if (!can && data.s.length === 0) return null;
  const opt = (layer: string) => data.t.filter((x) => x.layer === layer).sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}`]);
  const reason = { name: 'r', label: t('理由（在全员群通报）'), type: 'area' as const };
  return (
    <Block title={t('中心负责人特批')} sub={t('中心负责人的权限，不经联席会议、不受登记日限制；每一次都写明理由，在全员群通报')} actions={can && <>
      <Button size="sm" variant="outline" onClick={() => setAct({ title: t('特批课题档次'), label: t('特批'), hint: t('直接定当年档次，占该档次的名额；年度预算已下达的，同时下达课题当年额度。不列入联席会议议程。'),
        fields: [{ name: 'p', label: t('课题'), options: opt('big') }, { name: 't', label: t('档次'), options: [...data.tiers].sort((a, b) => b.year - a.year || Number(a.amount) - Number(b.amount)).map((x): [string, string] => [x.id, t('{year} 年度 {name}，{0} 元，{slots} 个名额', { year: x.year, name: x.name, 0: Number(x.amount).toLocaleString(LOCALE), slots: x.slots })]) }, reason],
        run: (v) => rpc('special_tier', { project: v.p, year: data.tiers.find((x) => x.id === v.t)?.year, tier: v.t, reason: v.r }) })}>{t('特批课题档次')}</Button>
      {data.t.some((x) => x.bw_ok) && <Button size="sm" variant="outline" onClick={() => setAct({ title: t('特批双周表登记'), label: t('特批'), hint: t('准许该研究单元在本期登记日之外登记本期的双周表，并从本期起计登记。'),
        fields: [{ name: 'p', label: t('研究单元'), options: opt('paper') }, reason], run: (v) => rpc('special_biweekly', { unit: v.p, reason: v.r }) })}>{t('特批双周表登记')}</Button>}
    </>}>
      {data.s.length === 0 ? <Empty>{t('还没有特批。')}</Empty> : <RowTable rows={[...data.s].sort((a, b) => b.seq - a.seq)} rowKey={(x) => x.id} cols={[
        { head: t('编号'), cell: (x) => x.seq, className: 'w-14' },
        { head: t('事项'), main: true, cell: (x) => <>{x.kind === 'tier' ? t('{project_code} {project_name}：{year} 年度「{tier_name}」，{0} 元', { project_code: x.project_code, project_name: x.project_name, year: x.year, tier_name: x.tier_name, 0: Number(x.tier_amount ?? 0).toLocaleString(LOCALE) }) : t('{project_code} {project_name}：登记 {0} 一期双周表', { project_code: x.project_code, project_name: x.project_name, 0: day(x.period) })}
          <Sub>{t('负责人')} {x.owner_name ?? '—'}</Sub></> },
        { head: t('理由'), cell: (x) => x.reason },
        { head: t('时间'), cell: (x) => day(x.approved_at) },
      ]} />}
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(() => { notify.ok(t('已办：{0}', { 0: act.title })); reload(); })} onClose={() => setAct(null)} />}
    </Block>
  );
}
