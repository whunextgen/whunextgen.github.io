// 成员（12-23 第二次审）：名单一张表，下面是招募、意向和试做；一次试做点进去是一页（地址 t-<编号>）。
// 规则与原来相同：负责人直接新增、移出，无需本人确认；招募和试做与双选页同一套数据和动作（select.tsx）。
import { personLabel, rpc, useViews, type Me, type PeoplePick, type PersonPick, type Project, type ProjectMember } from '../../api';
import { Scholar, day, num } from '../../ui';
import { LOCALE, t } from '../../i18n';
import { STAGE, interestActOf, trialActOf, trialActs, type Act as SelAct, type Interest, type Recruit, type Trial } from '../../select';
import type { UnitShare } from '../../token';
import { NameTitle } from '../personTitle';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { Loading } from '../kit';
import { Group, GroupRow } from '../group';
import { DataTable } from '../table';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import type { Act } from './parts';

export function MembersPane({ r, me, all, persons, shares, base, item, recruits, setAct }: {
  r: Project; me: Me; all: ProjectMember[]; persons: PersonPick[]; shares: UnitShare[]; base: string; item?: string; recruits: boolean; setAct: (a: Act) => void;
}) {
  const f = { project_id: r.id };
  const { data, error, reload } = useViews<{ rec: Recruit[]; ints: Interest[]; trials: Trial[]; people: PeoplePick[] }>({ rec: ['recruit', { id: r.id }], ints: ['recruit_interest', f], trials: ['trial', f], people: ['people_pick'] }, r.id);
  const go = (a: SelAct) => setAct({ title: a.title, hint: a.hint, submitLabel: a.label, danger: a.danger, fields: a.fields, run: (v) => a.run(v).then((x) => { reload(); return x; }) });
  const un = t('研究单元');
  const members = all.filter((m) => m.project_id === r.id && !m.left_on).sort((a, b) => Number(b.user_id === r.owner_id) - Number(a.user_id === r.owner_id) || a.joined_on.localeCompare(b.joined_on)), gone = all.filter((m) => m.project_id === r.id && m.left_on);
  const inList = new Set(members.map((m) => m.person_id)), share = (m: ProjectMember) => shares.find((x) => x.project_id === r.id && x.user_id === m.user_id);
  const addAct: Act = { title: t('新增成员：{name}', { name: r.name }), submitLabel: t('加入名单'),
    hint: t('从人员档案里选，还没登录过正则的在岗人员也可以加（标「未登录」），本人登录后即在名单里。加入名单的人员即可从本{un}的预算行提交支出申请、申领本{un}的接口额度，无需本人确认。', { un }),
    fields: [{ name: 'person_id', label: t('成员'), options: persons.filter((u) => !inList.has(u.id)).map((u): [string, string] => [u.id, personLabel(u)]) }],
    run: (v) => rpc('add_project_member', { project_id: r.id, person_id: v.person_id }) };
  const removeAct = (m: ProjectMember): Act => ({ title: t('把 {user_name} 移出名单？', { user_name: m.user_name }), submitLabel: t('移出名单'), danger: true,
    hint: t('移出后 {user_name} 不能再从「{name}」提交支出申请和申领接口额度；已提交的申请照常办理。{0}', { user_name: m.user_name, name: r.name, 0: m.holding > 0 ? t('{user_name} 名下尚有 {holding} 条本{un}的接口额度，须先在「资源」里收回。', { user_name: m.user_name, holding: m.holding, un }) : '' }),
    fields: [], run: () => rpc('remove_project_member', { project_id: r.id, person_id: m.person_id }) });
  const role = (m: ProjectMember) => [m.user_id === r.owner_id && t('负责人'), m.rank_label, m.user_id === me.id && t('本人'), !m.linked && t('未登录')].filter(Boolean).join(' · ');
  const part = (m: ProjectMember) => { const s = share(m); return s ? `${num(s.coins).toLocaleString(LOCALE)}${s.share ? ` · ${Math.round(num(s.share) * 100)}%` : ''}` : '—'; };
  const out = (m: ProjectMember) => r.can_roster && <Button type="button" size="sm" variant="secondary" onClick={() => setAct(removeAct(m))}>{t('移出')}</Button>;

  // ---------- 招募 ----------
  const rec = data?.rec[0], manage = !!rec?.can_manage, active = r.unit_status === 'active';
  const people = [...(data?.people ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const juniors = persons.filter((p) => ['intern', 'assistant'].includes(p.rank ?? 'intern')).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, personLabel(p)]);
  const ints = (data?.ints ?? []).filter((i) => i.status === 'open').sort((a, b) => b.created_at.localeCompare(a.created_at)), shown = ints.filter((i) => manage || i.mine);
  const trials = [...(data?.trials ?? [])].sort((a, b) => b.start_on.localeCompare(a.start_on));
  const toggle = (): Act => ({ title: r.recruiting ? t('关上在招募：{name}', { name: r.name }) : t('打开在招募：{name}', { name: r.name }), submitLabel: r.recruiting ? t('关上') : t('打开'), danger: !!r.recruiting, fields: [],
    hint: !r.recruiting ? t('打开后出现在双选里，成员可以表达意向。') : ints.length > 0 ? t('还有 {n} 条意向没有处理。关上在招募后，这些意向随之关闭，正则会告诉对方；试做照常。', { n: ints.length }) : t('关上后不收新的意向，试做照常。'),
    run: () => rpc('set_unit_recruiting', { unit: r.id, on: !r.recruiting }) });

  const trial = item?.startsWith('t-') ? trials.find((x) => x.id === item.slice(2)) : undefined;
  if (item && !data) return <Loading error={error} />;
  if (trial) {
    const acts = trialActs(trial, [], manage ? people : undefined), link = (h: string | null) => h && <a className="ml-1.5 text-brand hover:underline" href={h} target="_blank" rel="noreferrer">{t('链接')}</a>;
    return <div key={item}>
      <PaneHead title={t('{0}的试做', { 0: trial.user_name })} sub={STAGE[trial.stage]} back={{ label: t('成员'), href: base }}
        actions={acts.length > 0 || trial.appeal_motion_id ? <>{acts.map((x) => <Btn key={x.label} onClick={() => go(x.act)}>{x.label}</Btn>)}{trial.appeal_motion_id && <Btn href={`#/motion/${trial.appeal_motion_id}`}>{t('看申诉')}</Btn>}</> : undefined} />
      <Facts rows={[[t('指导人'), trial.mentor_name], [t('起止'), `${day(trial.start_on)} – ${day(trial.end_on)}${trial.extended ? t('（已延长）') : ''}`], [t('首个小任务'), t('{0}，{1} 前提交', { 0: trial.task_title, 1: day(trial.task_due) })], [t('交付什么'), trial.task_detail],
        [t('阶段进展'), trial.mid_note && <>{trial.mid_note}{link(trial.mid_link)}</>], [t('指导人反馈'), trial.mid_feedback], [t('期满交付'), trial.final_note && <>{trial.final_note}{link(trial.final_link)}</>],
        [t('期满结论'), trial.conclusion_label && `${trial.conclusion_label}${trial.conclusion_note ? `\n${trial.conclusion_note}` : ''}`]]} />
    </div>;
  }

  return <div>
    <PaneHead title={t('成员')} actions={r.can_roster ? <Btn onClick={() => setAct(addAct)}>{t('新增成员')}</Btn> : undefined} />
    {members.length === 0 ? <Blank>{t('名单暂无成员。')}</Blank> : <DataTable label={t('成员')} rows={members} id={(m) => m.id} cols={[
      { key: 'name', label: t('姓名'), main: true, cell: (m) => <span className="inline-flex flex-wrap items-baseline gap-x-2">{m.user_name}<NameTitle userId={m.user_id} /><Legacy><Scholar url={m.scholar_url} /></Legacy></span>, sort: (m) => m.user_name },
      { key: 'role', label: t('身份'), wrap: true, cell: role, sort: (m) => m.rank_label }, { key: 'on', label: t('加入'), wide: true, cell: (m) => <>{day(m.joined_on)}{m.added_by_name && <span className="block text-small">{m.added_by_name}</span>}</>, sort: (m) => m.joined_on },
      { key: 'hold', label: t('接口额度'), wide: true, right: true, cell: (m) => (m.holding > 0 ? t('{n} 条', { n: m.holding }) : '—'), sort: (m) => m.holding },
      { key: 'share', label: t('池子份额'), right: true, cell: part, sort: (m) => num(share(m)?.coins ?? 0) },
      ...(r.can_roster ? [{ key: 'act', label: '', right: true, cell: out }] : []),
    ]} phoneRow={(m) => <div className="flex min-h-12 items-center gap-3 px-3.5 py-2">
      <span className="min-w-0 flex-1"><span className="flex flex-wrap items-baseline gap-x-2">{m.user_name}<NameTitle userId={m.user_id} /><Legacy><Scholar url={m.scholar_url} /></Legacy></span>
        <span className="block text-small text-muted-foreground">{[role(m), t('{0} 加入', { 0: day(m.joined_on) }), share(m) && t('份额 {0}', { 0: part(m) }), m.holding > 0 && t('接口额度 {n} 条', { n: m.holding })].filter(Boolean).join(' · ')}</span></span>{out(m)}</div>} />}
    <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('名单里的人可以提交支出申请、申领接口额度。')}{gone.length > 0 && <>{t('已移出：')}{gone.map((m) => t('{user_name}（{0}）', { user_name: m.user_name, 0: day(m.left_on) })).join(t('、'))}</>}</p>

    {recruits && !data && <Loading error={error} rows={2} />}
    {recruits && data && <>
      <SectionHead note={r.recruiting ? t('在招募，可以表达意向') : t('不招募，不收新的意向')} actions={<>
        {r.can_manage_unit && active && <Btn onClick={() => setAct(toggle())}>{r.recruiting ? t('关上在招募') : t('打开在招募')}</Btn>}
        {manage && <Btn onClick={() => go(trialActOf(r, juniors, people, me))}>{t('加入并开始试做')}</Btn>}
        {rec && !rec.am_member && rec.recruiting && !rec.my_interest && <Btn onClick={() => go(interestActOf(rec))}>{t('表达意向')}</Btn>}
        <Btn href="#/research/select">{t('看双选')}</Btn>
      </>}>{t('招募')}</SectionHead>
      {shown.length === 0 && trials.length === 0 ? <Blank>{t('没有待处理的意向，也没有试做。')}</Blank> : <>
        {shown.length > 0 && <Group>{shown.map((i) => <GroupRow key={i.id} className="flex-wrap items-start py-2.5">
          <span className="min-w-48 flex-1">{i.mine && !manage ? t('我的意向') : `${i.user_name} · ${i.rank_label}`}<span className="block text-small whitespace-pre-wrap text-muted-foreground">{i.note}{i.link && <a className="ml-1.5 text-brand hover:underline" href={i.link} target="_blank" rel="noreferrer">{t('资料')}</a>} · {day(i.created_at)}</span></span>
          {manage ? <span className="flex gap-2"><Btn onClick={() => go(trialActOf(r, juniors, people, me, i.person_id))}>{t('加入并开始试做')}</Btn>
            <Btn onClick={() => go({ title: t('不接收：{user_name}', { user_name: i.user_name }), label: t('不接收'), hint: t('对方会收到通知，意向随之关闭。'), fields: [{ name: 'n', label: t('说明（选填，会告诉对方）'), required: false }], run: (v) => rpc('decline_interest', { id: i.id, note: v.n || null }) })}>{t('不接收')}</Btn></span>
            : <Btn onClick={() => go({ title: t('撤回意向？'), label: t('撤回'), fields: [], run: () => rpc('withdraw_interest', { id: i.id }) })}>{t('撤回')}</Btn>}
        </GroupRow>)}</Group>}
        {trials.length > 0 && <div className={shown.length ? 'mt-3' : ''}><DataTable label={t('试做')} rows={trials} id={(x) => x.id} href={(x) => `${base}/t-${x.id}`} cols={[
          { key: 'who', label: t('试做'), main: true, cell: (x) => x.user_name, sort: (x) => x.user_name }, { key: 'mentor', label: t('指导人'), cell: (x) => x.mentor_name, sort: (x) => x.mentor_name },
          { key: 'task', label: t('首个小任务'), wide: true, wrap: true, cell: (x) => x.task_title }, { key: 'end', label: t('试做期至'), right: true, cell: (x) => day(x.end_on), sort: (x) => x.end_on }, { key: 'st', label: t('状态'), right: true, cell: (x) => STAGE[x.stage], sort: (x) => x.stage },
        ]} phone={(x) => ({ title: x.user_name, sub: `${t('指导人 {0}', { 0: x.mentor_name })} · ${t('至 {0}', { 0: day(x.end_on) })}`, value: STAGE[x.stage] })} /></div>}
      </>}
    </>}
  </div>;
}
