import { useState, type ReactNode } from 'react';
import { personLabel, rpc, useViews, type Me, type PeoplePick, type PersonPick, type Project, type ProjectMember, type ResearchUnit } from './api';
import { ActionDialog, Badge, Empty, Loading, day, type Field } from './ui';
import { SelectionRoster } from './SelectionRoster';
import { ResearchIntro } from './ResearchIntro';
import { t, tn } from './i18n';
import { SnapshotOpen } from './pdfview';

// 项目双选与试做期：成员找可以参与的研究、表达意向；负责人维护招募信息、加人并开试做期；指导人给反馈和期满结论
interface Recruit { id: string; code: string; name: string; layer: 'big' | 'paper'; parent_id: string | null; parent_name: string | null; owner_id: string | null; owner_name: string | null; owner_scholar_url: string | null;
  intro: string | null; snapshot: { id: string; seq: number; link: string; period_start: string } | null; open_queries: number; queries: { id: string; axis: string; body: string }[];
  members: number; direct_members: number; can_manage: boolean; am_member: boolean; my_interest: boolean; recruiting: boolean }
interface Interest { id: string; project_id: string; project_name: string; user_id: string | null; person_id: string; user_name: string; rank_label: string; note: string; link: string | null; status: string; created_at: string; mine: boolean }
interface Trial { id: string; project_id: string; project_name: string; layer: 'big' | 'paper'; user_id: string | null; person_id: string; linked: boolean; user_name: string; rank_label: string; mentor_id: string; mentor_name: string; start_on: string; end_on: string; extended: boolean;
  task_title: string; task_detail: string; task_due: string; status: 'running' | 'done'; mid_note: string | null; mid_link: string | null; mid_at: string | null; mid_feedback: string | null;
  final_note: string | null; final_link: string | null; final_at: string | null; conclusion: string | null; conclusion_label: string | null; conclusion_note: string | null; concluded_at: string | null;
  stage: 'running' | 'mid' | 'feedback' | 'final' | 'done'; mine: boolean; am_mentor: boolean; can_manage: boolean; can_appeal: boolean; appeal_motion_id: string | null }
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
const STAGE: Record<Trial['stage'], string> = { running: t('试做中'), mid: t('待阶段进展'), feedback: t('待指导人反馈'), final: t('待期满结论'), done: t('已办结') };
const plus = (n: number) => new Date(Date.now() + n * 864e5 + 8 * 3600e3).toISOString().slice(0, 10);
const STANDARD = t('考察标准按身份：Intern 和硕士研究生看研究热情和投入（按时交付，讲清做了什么、遇到什么问题、下一步打算）；Assistant 另看研究能力（结果可以核对，说明回答了什么问题、改变了什么判断，过程符合科研规范）。均不以发表为标准，负责人和指导人不另设标准。');

// 加入并开始试做：双选页和研究单元主页「名单与招募」共用
// 成员从人员档案里选（还没登录过的也可以，标「未登录」）；指导人须是已登录的 Researcher 及以上，从账号里选
const trialActOf = (r: { id: string; name: string }, persons: [string, string][], people: [string, string][], me: Me, who?: string): Act => ({ title: t('加入并开始试做：{name}', { name: r.name }), label: t('开始'),
  hint: <>{t('成员加入名单，同时开试做期（一个月，可延长一次）。适用于 Intern 和 Assistant；已在名单中的成员，只要身份是 Intern 或 Assistant，同样可以开试做期。')}{STANDARD}</>,
  fields: [{ name: 'person', label: t('成员'), options: persons, value: who ?? '' }, { name: 'mentor', label: t('指导人（Researcher 及以上）'), options: people, value: me.id },
    { name: 'end', label: t('试做期至'), type: 'date', value: plus(30) }, { name: 'title', label: t('首个小任务：做什么（一句话，不超过 80 字）') }, { name: 'detail', label: t('交付什么（不超过 1000 字）'), type: 'area' },
    { name: 'due', label: t('何时提交'), type: 'date', value: plus(10) }, { name: 'ok', label: t('指导人与该成员没有私人关系'), type: 'check', value: 'false' }],
  run: (v) => rpc('start_trial', { project: r.id, person: v.person, mentor: v.mentor, end: v.end, task_title: v.title, task_detail: v.detail, task_due: v.due, no_conflict: v.ok === 'true' }) });

const interestActOf = (r: { id: string; name: string; owner_name: string | null }): Act => ({ title: t('表达意向：{name}', { name: r.name }), label: t('提交'), hint: t('提交后负责人 {0} 会收到通知。也可以直接私聊联系，谈妥后由负责人在正则上把你加入成员名单。', { 0: r.owner_name ?? '' }),
  fields: [{ name: 'note', label: t('本人情况，对哪个方向感兴趣'), type: 'area' }, { name: 'link', label: t('研究兴趣、能力或作品的链接（选填）'), required: false }],
  run: (v) => rpc('express_interest', { project: r.id, note: v.note, link: v.link || null }) });

// 一条试做：本人、指导人、负责人各自的按钮
// mentors：研究单元的负责人看试做时可另指定指导人（0371：原指导人不在岗时待办会提醒）
// units：课题上的试做（0653 之前开的）继续参与时须选定的下属研究单元
function TrialItem({ tv, setAct, mentors, units = [] }: { tv: Trial; setAct: (a: Act) => void; mentors?: [string, string][]; units?: [string, string][] }) {
  const onTopic = tv.layer === 'big';
  return (
    <li style={{ marginBottom: 12 }}><b>{tv.mine ? tv.project_name : t('{user_name}（{rank_label}）· {project_name}', { user_name: tv.user_name, rank_label: tv.rank_label, project_name: tv.project_name })}</b> {tn('· 指导人 {mentor_name} · {0} 至 {1}{2} ·', { mentor_name: tv.mentor_name, 0: day(tv.start_on), 1: day(tv.end_on), 2: tv.extended ? t('（已延长）') : '' })} <Badge tone={tv.stage === 'done' ? '' : 'warn'}>{STAGE[tv.stage]}</Badge>
      <div className="sub2" style={{ marginLeft: 0 }}>{tn('首个小任务：{task_title}，{0} 前提交。', { task_title: tv.task_title, 0: day(tv.task_due) })}{tv.task_detail}</div>
      {tv.mid_note && <div className="sub2" style={{ marginLeft: 0 }}>{t('阶段进展：')}{tv.mid_note}{tv.mid_link && <> <a href={tv.mid_link} target="_blank" rel="noreferrer">{t('链接')}</a></>}</div>}
      {tv.mid_feedback && <div className="sub2" style={{ marginLeft: 0 }}>{t('指导人反馈：')}{tv.mid_feedback}</div>}
      {tv.final_note && <div className="sub2" style={{ marginLeft: 0 }}>{t('期满交付：')}{tv.final_note}{tv.final_link && <> <a href={tv.final_link} target="_blank" rel="noreferrer">{t('链接')}</a></>}</div>}
      {tv.conclusion_label && <div className="sub2" style={{ marginLeft: 0 }}>{tn('期满结论：{conclusion_label}。', { conclusion_label: tv.conclusion_label })}{tv.conclusion_note}</div>}
      <div className="ir-acts">
        {tv.mine && tv.status === 'running' && <><button className="sm ghost" onClick={() => setAct({ title: t('提交阶段进展'), label: t('提交'), fields: [{ name: 'note', label: t('已完成什么、遇到什么困难、下一步'), type: 'area', value: tv.mid_note ?? '' }, { name: 'link', label: t('文档、代码或成果链接（选填）'), required: false, value: tv.mid_link ?? '' }],
          run: (v) => rpc('submit_trial', { id: tv.id, stage: 'mid', note: v.note, link: v.link || null }) })}>{t('提交阶段进展')}</button>
          <button className="sm ghost" onClick={() => setAct({ title: t('提交期满交付'), label: t('提交'), fields: [{ name: 'note', label: t('交付物说明和简短自述'), type: 'area', value: tv.final_note ?? '' }, { name: 'link', label: t('交付物链接（选填）'), required: false, value: tv.final_link ?? '' }],
            run: (v) => rpc('submit_trial', { id: tv.id, stage: 'final', note: v.note, link: v.link || null }) })}>{t('提交期满交付')}</button></>}
        {tv.can_appeal && <button className="sm ghost" onClick={() => setAct({ title: t('申诉：{project_name}', { project_name: tv.project_name }), label: t('提交'), hint: t('申诉由正则列入联席会议议程（免附议、不记名），你可以到会陈述；表决通过的恢复成员资格。须在结论作出后七日内提出。'),
          fields: [{ name: 'r', label: t('申诉理由'), type: 'area' }], run: (v) => rpc('appeal_trial', { id: tv.id, reason: v.r }).then((id) => { location.hash = `#/motion/${id}`; }) })}>{t('向联席会议申诉')}</button>}
        {tv.appeal_motion_id && <a className="sm" href={`#/motion/${tv.appeal_motion_id}`}>{t('申诉议题 →')}</a>}
        {mentors && tv.status === 'running' && <button className="sm ghost" onClick={() => setAct({ title: t('另指定指导人：{user_name}', { user_name: tv.user_name }), label: t('保存'),
          hint: t('原指导人离开或不再指导时，由负责人另指定；新指导人须在岗，会收到通知。'),
          fields: [{ name: 'm', label: t('指导人（Researcher 及以上）'), options: mentors, value: '' }], run: (v) => rpc('set_trial_mentor', { trial: tv.id, mentor: v.m }) })}>{t('另指定指导人')}</button>}
        {tv.am_mentor && tv.status === 'running' && <><button className="sm ghost" onClick={() => setAct({ title: t('反馈：{user_name}', { user_name: tv.user_name }), label: t('反馈'), fields: [{ name: 'n', label: t('已完成什么、遇到什么困难、下一阶段继续或调整什么'), type: 'area', value: tv.mid_feedback ?? '' }],
          run: (v) => rpc('trial_feedback', { id: tv.id, note: v.n }) })}>{t('阶段反馈')}</button>
          <button className="sm" onClick={() => setAct({ title: t('期满结论：{user_name} · {project_name}', { user_name: tv.user_name, project_name: tv.project_name }), label: t('给出结论'), hint: <>{STANDARD} {t('结论只影响这里的成员资格，不影响身份；报联席会议备案。结束参与的，本人可以在七日内向联席会议申诉。')}{onTopic && <> {t('这是课题上的试做：课题不直接加人，继续参与须选定课题下的一个研究单元，本人加入该研究单元名单。')}</>}</>,
            fields: [{ name: 'c', label: t('结论'), options: [['continue', t('继续参与')], ['extend', t('延长试做（只能一次，不超过一个月）')], ['adjust', t('调整研究单元或指导安排（由科研助理协调）')], ['end', t('结束参与')]] },
              ...(onTopic ? [{ name: 'u', label: t('转入的研究单元（继续参与时选）'), options: units, required: false }] : []),
              { name: 'n', label: t('对照考察标准写明理由'), type: 'area' }, { name: 'e', label: t('延长至（只在延长时填）'), type: 'date', required: false }, { name: 'k', label: t('延长期间的任务（只在延长时填）'), required: false }],
            run: (v) => rpc('conclude_trial', { id: tv.id, conclusion: v.c, note: v.n, new_end: v.e || null, new_task: v.k || null, unit: v.u || null }) })}>{t('期满结论')}</button></>}
      </div></li>);
}

// inDir：放在研究目录「双选」一栏里（第二轮整理第 4 步，原 #/select），大标题由研究目录给，这里不再出
export function SelectPage({ me, inDir }: { me: Me; inDir?: boolean }) {
  const { data, error, reload } = useViews<{ rec: Recruit[]; ints: Interest[]; trials: Trial[]; people: PeoplePick[]; persons: PersonPick[]; units: ResearchUnit[]; members: ProjectMember[] }>(
    { rec: ['recruit'], ints: ['recruit_interest'], trials: ['trial'], people: ['people_pick'], persons: ['person_pick'], units: ['research_unit'], members: ['project_member'] });
  const [act, setAct] = useState<Act | null>(null);
  const [only, setOnly] = useState(false);
  const [openIntro, setOpenIntro] = useState<Record<string, boolean>>({});
  const [openMembers, setOpenMembers] = useState<Record<string, boolean>>({});
  if (!data) return <Loading error={error} />;
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const persons = [...data.persons].filter((p) => ['intern', 'assistant'].includes(p.rank ?? 'intern')).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, personLabel(p)]);
  const topics = data.rec.filter((r) => r.layer === 'big').sort((a, b) => a.code.localeCompare(b.code));
  const unitsOf = (id: string) => data.rec.filter((r) => r.parent_id === id && r.recruiting).sort((a, b) => a.code.localeCompare(b.code));
  const hasQ = (r: Recruit) => r.open_queries > 0;
  const shown = (r: Recruit) => !only || hasQ(r) || unitsOf(r.id).some(hasQ);
  const mine = data.rec.filter((r) => r.can_manage).sort((a, b) => a.code.localeCompare(b.code));
  const myTrials = data.trials.filter((tv) => tv.mine);
  const mentoring = data.trials.filter((tv) => tv.am_mentor && tv.status === 'running');
  const interestAct = interestActOf;
  // 课题上原有的意向：课题不直接加人，只能不接收，请对方改选下属研究单元
  const declineAct = (i: Interest): Act => ({ title: t('不接收：{user_name}', { user_name: i.user_name }), label: t('不接收'), hint: t('课题不直接加人。对方会收到通知，意向随之关闭；可以在说明里推荐课题下的研究单元。'),
    fields: [{ name: 'n', label: t('说明（选填，会告诉对方）'), required: false }], run: (v) => rpc('decline_interest', { id: i.id, note: v.n || null }) });
  const trialAct = (r: Recruit, who?: string) => trialActOf(r, persons, people, me, who);
  const unitOpts = (topic: string) => data.units.filter((u) => u.topic_id === topic && u.unit_status === 'active').sort((a, b) => a.code.localeCompare(b.code)).map((u): [string, string] => [u.id, `${u.code} ${u.name}`]);
  const TrialCard = ({ tv }: { tv: Trial }) => <TrialItem tv={tv} setAct={setAct} units={tv.layer === 'big' ? unitOpts(tv.project_id) : undefined} />;
  const Card = ({ r }: { r: Recruit }) => (
    <div style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
      <div><b>{t('{0}「{name}」', { 0: r.layer === 'big' ? t('课题') : t('研究单元'), name: r.name })}</b> <span className="sub2">{r.code} {tn('· 负责人 {0}{1} · 成员 {members} 人', { 0: r.owner_name ?? '—', 1: r.owner_scholar_url && <> <a href={r.owner_scholar_url} target="_blank" rel="noreferrer">{t('学术主页')}</a></>, members: r.members })}{r.layer === 'big' && t('（含下属研究单元，已去重；直属 {direct_members} 人）', { direct_members: r.direct_members })}</span></div>
      <div className='ir-acts' style={{ alignItems: 'center', marginTop: 4 }}>
        {r.intro && <button className='sm ghost' onClick={() => setOpenIntro((s) => ({ ...s, [r.id]: !s[r.id] }))}>{openIntro[r.id] ? t('收起介绍') : t('展开介绍')}</button>}
        {r.layer === 'paper' && <button className='sm ghost' onClick={() => setOpenMembers((s) => ({ ...s, [r.id]: !s[r.id] }))}>{t('成员（{n} 人）', { n: r.members })}</button>}
      </div>
      {r.intro && openIntro[r.id] && <ResearchIntro text={r.intro} />}
      {r.layer === 'paper' && openMembers[r.id] && (data.members.filter((m) => m.project_id === r.id && !m.left_on).length > 0
        ? <ul className='path-hist' style={{ margin: '2px 0' }}>{data.members.filter((m) => m.project_id === r.id && !m.left_on).map((m) => <li key={m.id}><a href={`#/profile/${m.person_id}`}>{m.person_name || m.user_name}</a>{!m.linked && <span className='sub2'>{t('（未登录）')}</span>}</li>)}</ul>
        : <div className='sub2' style={{ marginLeft: 0 }}>{t('名单暂无成员。')}</div>)}
      {r.snapshot && <div className="sub2" style={{ marginLeft: 0 }}>{t('最新阶段稿：')}<SnapshotOpen snap={{ id: r.snapshot.id, link: r.snapshot.link, title: r.name, seq: r.snapshot.seq }} label={tn('第 {seq} 次（{0} 起一期）', { seq: r.snapshot.seq, 0: day(r.snapshot.period_start) })} /></div>}
      {r.queries.length > 0 && <div style={{ marginTop: 4 }}>{tn('还没回应的质疑 {open_queries} 条，回应它们可以加入质疑小队：', { open_queries: r.open_queries })}
        <ul className="path-hist" style={{ margin: '2px 0' }}>{r.queries.map((x) => <li key={x.id}><a href={`#/query/${x.id}`}>{x.axis}{t('：')}{x.body}</a></li>)}</ul></div>}
      <div className="ir-acts" style={{ alignItems: 'center' }}>
        {r.layer === 'paper' && (r.am_member ? <span className="sub2" style={{ marginLeft: 0 }}>{t('已在名单里')}</span> : r.my_interest ? <span className="sub2" style={{ marginLeft: 0 }}>{t('已表达意向')}</span> : <button className="sm ghost" onClick={() => setAct(interestAct(r))}>{t('表达意向')}</button>)}
        {r.layer === 'big' && <span className="sub2" style={{ marginLeft: 0 }}>{t('课题不直接加人，请在下面的研究单元表达意向；没有合适的，')}<a href="#/research/apply/new">{t('申请研究单元')}</a></span>}</div>
    </div>);
  return (
    <div className="wb">
      {inDir ? <p className="hint" style={{ margin: '0 0 8px' }}><a href="#/guide">{t('查看使用指南')}</a></p> : <div className="top"><h2>{t('双选')}</h2><a href="#/guide">{t('查看使用指南')}</a></div>}
      <p className="lede">{t('中心已有的 Intern、Assistant 和硕士研究生选择参与的研究单元。课题不直接加人，人经研究单元进入课题。看研究单元的介绍、阶段稿和还没回应的质疑，表达意向或直接私聊负责人，谈妥后由负责人加入研究单元名单；新加入的可以开一个月的试做期，期满结论报联席会议备案。规则见联席会议议题《项目双选与试做期规则（草案）》。')}</p>
      <section className="wb-sec"><h3>{t('我的试做')}</h3>
        {myTrials.length > 0 || mentoring.length > 0
          ? <ul className="path-hist">{myTrials.map((tv) => <TrialCard key={tv.id} tv={tv} />)}{mentoring.filter((tv) => !tv.mine).map((tv) => <TrialCard key={tv.id} tv={tv} />)}</ul>
          : <div className="sub2" style={{ marginLeft: 0 }}>
            {data.rec.some((r) => r.am_member)
              ? <>{t('你已在研究单元名单中，当前没有正在进行的试做。试做由研究单元负责人在「我负责的招募与成员」里开，适用于 Intern 和 Assistant；需要试做或调整安排，直接私聊负责人即可。')}</>
              : <>{t('你还没有试做记录。试做由研究单元负责人在双方谈妥后开启，开启后这一栏会显示研究单元、指导人、试做期限和首个小任务，以及「提交阶段进展」「提交期满交付」两个按钮。')}</>}
            <div style={{ marginTop: 4 }}>{t('想先参与：在下方「可以参与的研究」选一个研究单元点「表达意向」，或直接私聊负责人；谈妥后由负责人把你加入研究单元名单并开试做期。没有试做期不影响加入中心，也不影响申请其他事项。')}</div>
            <div style={{ marginTop: 4 }}><a href="#/guide">{t('使用指南 · 双选与试做怎么走')}</a></div>
          </div>}
      </section>
      {mine.length > 0 && <section className="wb-sec"><h3>{t('我负责的招募与成员')} <span className="h3sub">{mine.length} {t('个课题或研究单元')}{t(' · 研究单元的在招募由负责人在研究单元页开关')}{t(' · 课题不直接加人')}</span></h3>
        {mine.map((r) => { const ints = data.ints.filter((i) => i.project_id === r.id && i.status === 'open'); const trs = data.trials.filter((tv) => tv.project_id === r.id && !tv.mine && !tv.am_mentor); return (
          <div key={r.id} style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
            <div><b>{r.name}</b> {r.layer === 'paper' && <Badge>{r.recruiting ? t('在招募') : t('不招募')}</Badge>} <span className="sub2">{r.code} {tn('· 成员 {members} 人', { members: r.members })}{r.layer === 'big' && t('（含下属研究单元，已去重；直属 {direct_members} 人）', { direct_members: r.direct_members })}</span>
              {r.layer === 'paper' && <span className="ir-acts" style={{ display: 'inline-flex', marginLeft: 8 }}><button className="sm ghost" onClick={() => setAct(trialAct(r))}>{t('加入并开始试做')}</button></span>}</div>
            {ints.length > 0 && <ul className="path-hist">{ints.map((i) => <li key={i.id}>{i.user_name}{tn('（{rank_label}）：{note}{0}', { rank_label: i.rank_label, note: i.note, 0: i.link && <> <a href={i.link} target="_blank" rel="noreferrer">{t('资料')}</a></> })} <span className="sub2">{day(i.created_at)}</span>
              {r.layer === 'paper' ? <button className="sm ghost" style={{ marginLeft: 8 }} onClick={() => setAct(trialAct(r, i.person_id))}>{t('加入并开始试做')}</button>
                : <button className="sm ghost" style={{ marginLeft: 8 }} onClick={() => setAct(declineAct(i))}>{t('不接收')}</button>}</li>)}</ul>}
            {trs.length > 0 && <ul className="path-hist">{trs.map((tv) => <TrialCard key={tv.id} tv={tv} />)}</ul>}
          </div>); })}
      </section>}
      <section className="wb-sec"><h3>{t('可以参与的研究')} <span className="h3sub">{t('课题和研究单元的介绍取自立项时的说明，负责人不另填；')}{t('在研究单元表达意向；')}{t('只列进行中、在招募的研究单元；')}<label><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> {t('只看有待回应质疑的')}</label></span></h3>
        {topics.filter(shown).length === 0 ? <Empty>{t('没有符合条件的研究单元。')}</Empty> : topics.filter(shown).map((tp) => (
          <div key={tp.id} style={{ marginBottom: 18 }}><Card r={tp} />
            <div style={{ marginLeft: 20 }}>{unitsOf(tp.id).filter((u) => !only || hasQ(u)).map((u) => <Card key={u.id} r={u} />)}</div></div>))}
      </section>
      {data.ints.some((i) => i.mine && i.status === 'open') && <section className="wb-sec"><h3>{t('我的意向')}</h3>
        <ul className="path-hist">{data.ints.filter((i) => i.mine && i.status === 'open').map((i) => <li key={i.id}>{i.project_name}{tn('：{note}', { note: i.note })} <button className="sm ghost" onClick={() => rpc('withdraw_interest', { id: i.id }).then(reload)}>{t('撤回')}</button></li>)}</ul></section>}
      <SelectionRoster me={me} />
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// 研究单元主页「名单与招募」：本单元的在招募、收到的意向和试做，取自双选的视图（recruit、recruit_interest、trial），规则与双选页一致
export function UnitRecruit({ unit, me, onChange }: { unit: Project; me: Me; onChange: () => void }) {
  const f = { project_id: unit.id };
  const { data, reload } = useViews<{ rec: Recruit[]; ints: Interest[]; trials: Trial[]; people: PeoplePick[]; persons: PersonPick[] }>(
    { rec: ['recruit', { id: unit.id }], ints: ['recruit_interest', f], trials: ['trial', f], people: ['people_pick'], persons: ['person_pick'] }, unit.id);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const r = data.rec[0];
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const persons = [...data.persons].filter((p) => ['intern', 'assistant'].includes(p.rank ?? 'intern')).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, personLabel(p)]);
  const ints = data.ints.filter((i) => i.status === 'open').sort((a, b) => b.created_at.localeCompare(a.created_at));
  const trials = [...data.trials].sort((a, b) => b.start_on.localeCompare(a.start_on));
  const manage = !!r?.can_manage;
  const active = unit.unit_status === 'active';
  return (
    <section className="card" id="sec-recruit">
      <h3>{t('招募')} {active && <Badge>{unit.recruiting ? t('在招募') : t('不招募')}</Badge>}
        <span className="h3sub">{t('意向、试做与双选页同步')}</span></h3>
      <p className="hint">{!active ? t('只有进行中的研究单元招募。') : unit.recruiting ? t('在招募打开：本研究单元出现在双选「可以参与的研究」里，成员可以表达意向。') : t('在招募关上：不收新的意向，关上时开着的意向随之关闭并告诉对方；试做照常处理。')}</p>
      <div className="ir-acts">
        {unit.can_manage_unit && active && <button className="sm ghost" onClick={() => (unit.recruiting && ints.length > 0
          ? setAct({ title: t('关上在招募：{name}', { name: unit.name }), label: t('关上'), danger: true, fields: [],
              hint: t('还有 {n} 条意向没有处理。关上在招募后，这些意向随之关闭，正则会告诉对方；试做照常。', { n: ints.length }),
              run: () => rpc('set_unit_recruiting', { unit: unit.id, on: false }).then(onChange) })
          : rpc('set_unit_recruiting', { unit: unit.id, on: !unit.recruiting }).then(onChange))}>{unit.recruiting ? t('关上在招募') : t('打开在招募')}</button>}
        {manage && <button className="sm ghost" onClick={() => setAct(trialActOf(unit, persons, people, me))}>{t('加入并开始试做')}</button>}
        {r && !r.am_member && r.recruiting && (r.my_interest ? <span className="sub2" style={{ marginLeft: 0 }}>{t('已表达意向')}</span> : <button className="sm ghost" onClick={() => setAct(interestActOf(r))}>{t('表达意向')}</button>)}
        <a className="btn ghost sm" href="#/research/select">{t('双选')}</a>
      </div>
      {manage && <>
        <h4>{t('收到的意向')} <span className="sub2">{ints.length} {t('条')}</span></h4>
        {ints.length === 0 ? <Empty>{t('暂无待处理的意向。')}</Empty> : <ul className="path-hist">{ints.map((i) => <li key={i.id}>{i.user_name}{tn('（{rank_label}）：{note}{0}', { rank_label: i.rank_label, note: i.note, 0: i.link && <> <a href={i.link} target="_blank" rel="noreferrer">{t('资料')}</a></> })} <span className="sub2">{day(i.created_at)}</span>
          <button className="sm ghost" style={{ marginLeft: 8 }} onClick={() => setAct(trialActOf(unit, persons, people, me, i.person_id))}>{t('加入并开始试做')}</button>
          <button className="sm ghost" onClick={() => setAct({ title: t('不接收：{user_name}', { user_name: i.user_name }), label: t('不接收'), hint: t('对方会收到通知，意向随之关闭。'),
            fields: [{ name: 'n', label: t('说明（选填，会告诉对方）'), required: false }], run: (v) => rpc('decline_interest', { id: i.id, note: v.n || null }) })}>{t('不接收')}</button></li>)}</ul>}
      </>}
      {!manage && ints.some((i) => i.mine) && <ul className="path-hist">{ints.filter((i) => i.mine).map((i) => <li key={i.id}>{t('我的意向：')}{i.note} <button className="sm ghost" onClick={() => rpc('withdraw_interest', { id: i.id }).then(reload)}>{t('撤回')}</button></li>)}</ul>}
      <h4>{t('试做')} <span className="sub2">{trials.length} {t('条')}</span></h4>
      {trials.length === 0 ? <Empty>{t('暂无本研究单元的试做记录。')}</Empty> : <ul className="path-hist">{trials.map((tv) => <TrialItem key={tv.id} tv={tv} setAct={setAct} mentors={manage ? people : undefined} />)}</ul>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}
