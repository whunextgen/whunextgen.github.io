// 研究目录「双选」一栏（12-23 重做）：我的试做、收到的意向和试做、可以参与的研究、名单，一行一项，点进去看介绍再办。
// 数据、权限和接口调用与原来的双选页共用（select.tsx、SelectionRoster.tsx），只改摆法。
import { useState, type ReactNode } from 'react';
import { personLabel, rpc, useViews, type Me, type PeoplePick, type PersonPick, type ResearchUnit } from '../../api';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { topicHref } from '../../nav';
import { STAGE, interestActOf, trialActOf, trialActs, type Interest, type Recruit, type Trial } from '../../select';
import { AUDIENCE, LABEL, type Recipient, type Row } from '../../SelectionRoster';
import { Input } from '@/components/ui/input';
import { FormSheet, Loading, notify } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { ActHost, DetailSheet, ListPage, NavRow, type ListAct, type SheetAct } from '../list';
import { Sel } from '../requests/shared';

type Tap = { k: 'rec' | 'mine' | 'int' | 'trial' | 'person'; id: string } | { k: 'roster' };
const link = (href: string | null, label: string) => href && <a className="text-brand hover:underline" href={href} target="_blank" rel="noreferrer">{label}</a>;

export function SelectSeg({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ rec: Recruit[]; ints: Interest[]; trials: Trial[]; people: PeoplePick[]; persons: PersonPick[]; units: ResearchUnit[]; roster: Row[] }>(
    { rec: ['recruit'], ints: ['recruit_interest'], trials: ['trial'], people: ['people_pick'], persons: ['person_pick'], units: ['research_unit'], roster: ['selection_roster'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const [tap, setTap] = useState<Tap | null>(null);
  const [only, setOnly] = useState(false);
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [kind, setKind] = useState('');
  if (!data) return <Loading error={error} />;
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'zh'), byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code);
  const people = [...data.people].sort(byName).map((p): [string, string] => [p.id, p.name]);
  const persons = data.persons.filter((p) => ['intern', 'assistant'].includes(p.rank ?? 'intern')).sort(byName).map((p): [string, string] => [p.id, personLabel(p)]);
  const topics = data.rec.filter((r) => r.layer === 'big').sort(byCode);
  const unitsOf = (id: string) => data.rec.filter((r) => r.parent_id === id && r.recruiting && (!only || r.open_queries > 0)).sort(byCode);
  const shown = topics.filter((r) => !only || r.open_queries > 0 || unitsOf(r.id).length > 0);
  const mine = data.rec.filter((r) => r.can_manage).sort(byCode);
  const trials = [...data.trials.filter((x) => x.mine), ...data.trials.filter((x) => !x.mine && x.am_mentor && x.status === 'running')];
  const myInts = data.ints.filter((i) => i.mine && i.status === 'open');
  const intsOf = (r: Recruit) => data.ints.filter((i) => i.project_id === r.id && i.status === 'open'), trialsOf = (r: Recruit) => data.trials.filter((x) => x.project_id === r.id && !x.mine && !x.am_mentor);
  const unitOpts = (topic: string) => data.units.filter((u) => u.topic_id === topic && u.unit_status === 'active').sort(byCode).map((u): [string, string] => [u.id, `${u.code} ${u.name}`]);
  const headcount = (r: Recruit) => `${t('{0} 人', { 0: r.members })}${r.layer === 'big' ? t('（含下属研究单元，已去重；直属 {direct_members} 人）', { direct_members: r.direct_members }) : ''}`;
  const trialRow = (x: Trial) => <NavRow key={x.id} title={x.mine ? x.project_name : `${x.user_name}（${x.rank_label}）`} sub={x.mine ? t('指导人 {0}', { 0: x.mentor_name }) : x.project_name} value={STAGE[x.stage]} onClick={() => setTap({ k: 'trial', id: x.id })} />;
  const intRow = (i: Interest) => <NavRow key={i.id} title={`${i.user_name}（${i.rank_label}）`} sub={i.note} value={t('意向')} onClick={() => setTap({ k: 'int', id: i.id })} />;

  // ---------- 名单 ----------
  const all = can(me, 'read.people', 'people.manage'), joined = data.roster.filter((r) => r.selection_status === 'joined').length;
  const n = (f: (r: Row) => boolean) => data.roster.filter(f).length;
  const rows = data.roster.filter((r) => (!status || (status === 'not_joined' ? r.selection_status !== 'joined' : r.selection_status === status)) && (!kind || (kind === 'master' ? r.kind === 'master' : r.rank === kind))
    && [r.name, ...r.projects.flatMap((p) => [p.code, p.name, p.parent_name ?? '', p.owner_name ?? '']), ...r.interests.map((p) => p.name)].join(' ').toLowerCase().includes(q.trim().toLowerCase())).sort(byName);
  const remind = async () => {
    try {
      const { recipients } = await rpc('preview_selection_reminders', {}) as { recipients: Recipient[] };
      setAct({ title: t('双选私信提醒预览'), submitLabel: t('确认加入私信队列'), fields: [], hint: <>
        <p>{t('仅提醒尚未加入的 Intern 及有其未处理意向的负责人；同人同类每天最多一次。')}</p>
        <p>{t('可入队 {0} 条，需核对或已提醒 {1} 条。', { 0: recipients.filter((r) => !r.blocked).length, 1: recipients.filter((r) => r.blocked).length })}</p>
        {recipients.length === 0 ? <p>{t('当前没有符合条件的提醒对象。')}</p> : <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">{recipients.map((r, i) => <li key={i}><b>{r.name} · {AUDIENCE[r.audience]}</b><span className="block">{r.blocked ? `${t('不发送：')}${r.blocked}` : r.message}</span></li>)}</ul>}
      </>, run: async () => { const r = await rpc('send_selection_reminders', {}) as { queued: number; skipped: number }; notify.ok(t('已加入正则私信队列 {queued} 条，跳过 {skipped} 条。实际送达以通知队列为准。', { queued: r.queued, skipped: r.skipped })); } });
    } catch (e) { notify.err(e); }
  };

  // ---------- 点开的明细 ----------
  const sheet = (): { title: ReactNode; facts: [string, ReactNode][]; acts: SheetAct[]; body?: ReactNode } | null => {
    if (!tap || tap.k === 'roster') return null;
    if (tap.k === 'rec') { const r = data.rec.find((x) => x.id === tap.id); if (!r) return null; const unit = r.layer === 'paper';
      return { title: r.name, facts: [[t('编号'), r.code], [t('负责人'), <>{r.owner_name ?? '—'} {link(r.owner_scholar_url, t('学术主页'))}</>], [t('成员'), headcount(r)], [t('意向'), unit && (r.am_member ? t('已在名单里') : r.my_interest && t('已表达意向'))],
        [t('怎么加入'), unit ? !r.am_member && !r.my_interest && t('表达意向，或直接私聊负责人，谈妥后由负责人加入名单。') : t('课题不直接加人，请在下面的研究单元表达意向。')],
        [t('质疑'), r.queries.length > 0 && r.queries.map((x) => <a key={x.id} className="mb-1 block text-brand hover:underline" href={`#/query/${x.id}`}>{x.axis}：{x.body}</a>)], [t('介绍'), r.intro]],
        acts: [...(unit && !r.am_member && !r.my_interest ? [{ label: t('表达意向'), onClick: () => setAct(interestActOf(r)) }] : []),
          ...(r.snapshot ? [{ label: t('看第 {0} 次阶段稿', { 0: r.snapshot.seq }), href: `#/snapshot/${r.snapshot.id}` }] : []), { label: unit ? t('打开研究单元') : t('打开课题'), href: unit ? unitHref(r.id) : topicHref(r.id) }] }; }
    if (tap.k === 'mine') { const r = data.rec.find((x) => x.id === tap.id); if (!r) return null; const unit = r.layer === 'paper', is = intsOf(r), ts = trialsOf(r);
      return { title: r.name, facts: [[t('编号'), r.code], [t('成员'), headcount(r)], [t('招募'), unit ? r.recruiting ? t('在招募') : t('不招募') : t('课题不直接加人')]],
        body: is.length + ts.length > 0 && <Group>{is.map(intRow)}{ts.map(trialRow)}</Group>,
        acts: unit ? [{ label: t('加入并开始试做'), onClick: () => setAct(trialActOf(r, persons, people, me)) }, { label: t('打开研究单元'), href: unitHref(r.id) }] : [{ label: t('打开课题'), href: topicHref(r.id) }] }; }
    if (tap.k === 'int') { const i = data.ints.find((x) => x.id === tap.id), r = i && data.rec.find((x) => x.id === i.project_id); if (!i) return null;
      return { title: i.mine ? i.project_name : i.user_name, facts: [[t('身份'), !i.mine && i.rank_label], [t('研究单元'), !i.mine && i.project_name], [t('说明'), i.note], [t('资料'), link(i.link, t('打开链接'))], [t('提交'), day(i.created_at)]],
        acts: i.mine ? [{ label: t('撤回意向'), onClick: () => setAct({ title: t('撤回对「{0}」的意向？', { 0: i.project_name }), submitLabel: t('撤回意向'), danger: true, fields: [], run: () => rpc('withdraw_interest', { id: i.id }) }) }]
          : r?.can_manage ? r.layer === 'paper' ? [{ label: t('加入并开始试做'), onClick: () => setAct(trialActOf(r, persons, people, me, i.person_id)) }]
            : [{ label: t('不接收'), onClick: () => setAct({ title: t('不接收：{user_name}', { user_name: i.user_name }), submitLabel: t('不接收'), hint: t('课题不直接加人。对方会收到通知，意向随之关闭；可以在说明里推荐课题下的研究单元。'), fields: [{ name: 'n', label: t('说明（选填，会告诉对方）'), required: false }], run: (v) => rpc('decline_interest', { id: i.id, note: v.n || null }) }) }] : [] }; }
    if (tap.k === 'trial') { const x = data.trials.find((v) => v.id === tap.id); return x ? { title: x.mine ? x.project_name : `${x.user_name} · ${x.project_name}`, facts: [
      [t('状态'), STAGE[x.stage]], [t('指导人'), x.mentor_name], [t('期限'), `${day(x.start_on)} – ${day(x.end_on)}${x.extended ? t('（已延长）') : ''}`], [t('首个小任务'), t('{0}，{1} 前提交', { 0: x.task_title, 1: day(x.task_due) })], [t('交付什么'), x.task_detail],
      [t('阶段进展'), x.mid_note && <>{x.mid_note} {link(x.mid_link, t('链接'))}</>], [t('指导人反馈'), x.mid_feedback], [t('期满交付'), x.final_note && <>{x.final_note} {link(x.final_link, t('链接'))}</>], [t('期满结论'), x.conclusion_label && `${x.conclusion_label}。${x.conclusion_note ?? ''}`],
    ], acts: [...trialActs(x, x.layer === 'big' ? unitOpts(x.project_id) : undefined).map((a) => ({ label: a.label, onClick: () => setAct(a.act) })), ...(x.appeal_motion_id ? [{ label: t('看申诉'), href: `#/motion/${x.appeal_motion_id}` }] : [])] } : null; }
    const p = data.roster.find((x) => x.id === tap.id); return p ? { title: p.name, facts: [
      [t('身份'), `${p.rank_label}${p.kind === 'master' ? t(' · 硕士研究生') : ''}`], [t('状态'), LABEL[p.selection_status]],
      [t('已加入'), p.projects.length > 0 && p.projects.map((x) => <span key={x.id} className="mb-1 block">{x.code} {x.name}<span className="block text-small text-muted-foreground">{[x.layer === 'paper' ? t('研究单元') : t('课题'), x.parent_name, t('负责人 {0}', { 0: x.owner_name ?? t('待明确') }), t('{0} 加入', { 0: day(x.joined_on ?? '') })].filter(Boolean).join(' · ')}</span></span>)],
      [t('意向'), p.interests.length > 0 && p.interests.map((x) => `${x.code} ${x.name}`).join('\n')],
      [t('说明'), p.selection_status === 'unselected' ? t('暂无有效成员关系或系统意向；线下已谈妥的，请负责人在研究单元主页添加成员。') : p.selection_status === 'unlinked' ? t('还没登录过正则，也还没进任何名单；负责人可以直接从人员档案加进名单，本人登录后自动对上。') : p.selection_status === 'inactive' && t('关联账号已停用，请有权限的经办核对人员状态。')],
    ], acts: [] } : null;
  };
  const s = sheet();

  return <ListPage>
    <GroupHead>{t('我的试做')}</GroupHead>
    <Group>
      {trials.map(trialRow)}
      {trials.length === 0 && <GroupNone>{t('没有正在进行的试做。和负责人谈妥后，由负责人开启。')}</GroupNone>}
      {myInts.map((i) => <NavRow key={i.id} title={i.project_name} sub={i.note} value={t('我的意向')} onClick={() => setTap({ k: 'int', id: i.id })} />)}
      <NavRow title={t('双选与试做怎么走')} href="#/guide" />
    </Group>
    {mine.length > 0 && <><GroupHead right={t('在招募由负责人在研究单元页开关')}>{t('我负责的')}</GroupHead>
      <Group>{mine.map((r) => <NavRow key={r.id} title={r.name} sub={[r.code, t('{0} 人', { 0: r.members }), intsOf(r).length > 0 && t('{0} 条意向', { 0: intsOf(r).length }), trialsOf(r).length > 0 && t('{0} 条试做', { 0: trialsOf(r).length })].filter(Boolean).join(' · ')} value={r.layer === 'paper' ? r.recruiting ? t('在招募') : t('不招募') : t('课题')} onClick={() => setTap({ k: 'mine', id: r.id })} />)}</Group></>}
    <GroupHead right={<label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[var(--brand)]" checked={only} onChange={(e) => setOnly(e.target.checked)} />{t('只看有质疑的')}</label>}>{t('可以参与的研究')}</GroupHead>
    {shown.length === 0 && <Group><GroupNone>{t('没有符合条件的研究单元。')}</GroupNone></Group>}
    <div className="space-y-3">{shown.map((tp) => <Group key={tp.id}>
      <NavRow strong title={tp.name} sub={t('课题 · {0}', { 0: tp.owner_name ?? '—' })} onClick={() => setTap({ k: 'rec', id: tp.id })} />
      {unitsOf(tp.id).map((u) => <NavRow key={u.id} title={u.name} sub={[u.owner_name, t('{0} 人', { 0: u.members }), u.open_queries > 0 && t('{0} 条质疑', { 0: u.open_queries })].filter(Boolean).join(' · ')} value={u.am_member ? t('已在名单里') : u.my_interest ? t('已表达意向') : ''} onClick={() => setTap({ k: 'rec', id: u.id })} />)}
    </Group>)}</div>
    <GroupHead>{t('名单')}</GroupHead>
    <Group>
      {all ? <NavRow title={t('人员双选情况')} value={t('已加入 {0} / {1}', { 0: joined, 1: data.roster.length })} onClick={() => setTap({ k: 'roster' })} />
        : data.roster.length === 0 ? <GroupNone>{t('本人不在当前双选统计范围内。')}</GroupNone> : data.roster.map((r) => <NavRow key={r.id} title={t('我的双选情况')} value={LABEL[r.selection_status]} onClick={() => setTap({ k: 'person', id: r.id })} />)}
      {can(me, 'selection.remind') && <NavRow title={t('一键提醒双选')} sub={t('先看收件人再发')} onClick={remind} />}
    </Group>
    {tap?.k === 'roster' && <FormSheet open wide onClose={() => setTap(null)} title={t('人员双选情况')} description={t('在岗及非编的 Intern、Assistant 和硕士研究生，按当前名单计；意向不算已加入。')}>
      <div className="space-y-3 pt-1">
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('姓名、课题、负责人')} aria-label={t('搜索人员或课题')} />
        <div className="grid grid-cols-2 gap-2">
          <Sel value={status} onChange={setStatus} blank={t('全部状态')} options={[['not_joined', t('尚未加入')], ...Object.entries(LABEL)]} />
          <Sel value={kind} onChange={setKind} blank={t('全部身份')} options={[['intern', 'Intern'], ['assistant', 'Assistant'], ['master', t('硕士研究生')]]} />
        </div>
        <p className="px-1 text-small text-muted-foreground" role="status">{t('显示 {0} / {1} 人。已加入 {2}，仅表达意向 {3}，未登录或停用 {4}。', { 0: rows.length, 1: data.roster.length, 2: joined, 3: n((r) => r.selection_status === 'interested'), 4: n((r) => ['unlinked', 'inactive'].includes(r.selection_status)) })}</p>
        <Group>{rows.length === 0 ? <GroupNone>{t('没有符合筛选条件的人员。')}</GroupNone> : rows.map((r) => <NavRow key={r.id} title={r.name} sub={[r.rank_label, ...r.projects.map((p) => p.name)].join(' · ')} value={LABEL[r.selection_status]} onClick={() => setTap({ k: 'person', id: r.id })} />)}</Group>
      </div>
    </FormSheet>}
    {s && <DetailSheet key={JSON.stringify(tap)} title={s.title} facts={s.facts} acts={s.acts} onClose={() => setTap(null)}>{s.body}</DetailSheet>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </ListPage>;
}
