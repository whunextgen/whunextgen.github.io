import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from './api';
import { ActionDialog, Badge, Empty, Loading, day, money, type Field } from './ui';
import { t, tn } from './i18n';

// 加入与考核：人员加入（推荐、名额、联席会议表决、中心负责人决定、人事建档）和学期成员考核（进展小组、合作者评价、匿名短评、改进目标）
interface Quota { year: number; kind: string; kind_label: string; quota: number | null; used: number }
interface Admission { id: string; seq: number; year: number; name: string; kind: string; kind_label: string; needs_vote: boolean; school: string | null; direction: string | null; intro: string; link: string | null;
  recommender: string; recommender_name: string; status: 'pending' | 'voting' | 'recommended' | 'admitted' | 'declined' | 'withdrawn'; decided_by_name: string | null; decided_at: string | null; decision_note: string | null;
  created_at: string; motion_id: string | null; motion_seq: number | null; can_withdraw: boolean; can_confirm: boolean; can_decide: boolean; unit_id: string | null; unit_name: string | null }
interface Newcomer { person_id: string; name: string; kind_label: string | null; joined_on: string; days: number; units: string | null; flagged: boolean }
interface Review { id: string; term: string; user_id: string; user_name: string; rank_label: string; track: 'group' | 'collab'; status: 'open' | 'voting' | 'leave_pending' | 'done';
  conclusion: string | null; conclusion_label: string | null; opinion: string | null; goals: string | null; goals_due: string | null; goals_met: boolean | null; goals_note: string | null;
  drafted_by_name: string | null; defense: string | null; decided_note: string | null; reviewers: { id: string; name: string; signed: boolean }[];
  am_reviewer: boolean; i_signed: boolean; mine: boolean; can_comment: boolean; my_comment: string | null; comment_count: number; comments: string[] | null;
  motion_id: string | null; motion_seq: number | null; prev_conclusion: string | null; prev_goals_met: boolean | null; can_decide: boolean; can_chair: boolean }
interface Record_ { id: string; term_from: string; term_to: string; units: string | null; biweekly_count: number; progress_count: number; biweekly_ended: boolean; path_done: number; path_titles: string | null; snapshots: number; queries: number; queries_raised: number;
  spent: string; spent_count: number; lecture_total: number; lecture_ok: number; seminar_total: number; seminar_ok: number }
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const ADM: Record<Admission['status'], [string, string]> = { pending: ['warn', t('待人事确认')], voting: ['warn', t('联席会议议程中')], recommended: ['warn', t('待中心负责人决定')], admitted: ['ok', t('已加入')], declined: ['', t('未接收')], withdrawn: ['', t('已撤回')] };
const REV: Record<Review['status'], [string, string]> = { open: ['warn', t('审阅中')], voting: ['warn', t('联席会议议程中')], leave_pending: ['warn', t('待中心负责人决定')], done: ['ok', t('已办结')] };
const KINDS: [string, string][] = [['phd', t('博士研究生（联席会议表决）')], ['postdoc', t('博士后（联席会议表决）')], ['ra', t('研究助理（联席会议表决）')], ['master', t('硕士研究生')], ['ri', t('研究实习生（本科生）')], ['visitor', t('访问学生')]];
const plus = (n: number) => new Date(Date.now() + n * 864e5 + 8 * 3600e3).toISOString().slice(0, 10);
const LAB = { normal: t('正常'), improve: t('需改进'), leave: t('建议退组') } as Record<string, string>;

export function MembersPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ quota: Quota[]; adm: Admission[]; newc: Newcomer[]; rev: Review[]; rec: Record_[]; people: PeoplePick[]; proj: { id: string; name: string; layer: string; active: boolean }[] }>(
    { quota: ['admission_quota'], adm: ['admission'], newc: ['newcomer'], rev: ['term_review'], rec: ['term_record'], people: ['people_pick'], proj: ['project'] });
  const [act, setAct] = useState<Act | null>(null);
  const [tab, setTab] = useState<'join' | 'term'>('join');
  if (!data) return <Loading error={error} />;
  // 拟加入的研究单元：在办的研究单元
  const units = data.proj.filter((p) => p.layer === 'paper' && p.active).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  // 考核人须为 Researcher 及以上，且不是被考核人本人（#76）
  const reviewerPick = (self: string) => [...data.people].filter((p) => p.id !== self && ['researcher', 'rising_star', 'pi', 'director'].includes(p.rank ?? '')).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const isDirector = me.role === 'director';
  const chair = data.rev.some((r) => r.can_chair) || isDirector || me.perms.includes('budget.evaluate');
  const recOf = (id: string) => data.rec.find((x) => x.id === id);
  const curTerm = data.rev.map((r) => r.term).sort().pop();
  const rows = data.rev.filter((r) => r.term === curTerm);

  const submitAct = (): Act => ({ title: t('推荐加入'), label: t('提交'), hint: <>{t('加入中心即为 Intern（RI），不做小任务。博士研究生、博士后、研究助理在中心负责人确定的年度名额内推荐，由正则列入联席会议议程表决，决议生效后由中心负责人决定； 硕士研究生、研究实习生、访问学生由人事确认建档。建档后本人用飞书登录即可使用，加入后第一期内写出开题稿。与申请人有私人关系的，在联席会议表决时申报回避。')}</>,
    fields: [{ name: 'name', label: t('姓名') }, { name: 'kind', label: t('类别'), options: KINDS }, { name: 'school', label: t('学校或单位（选填）'), required: false }, { name: 'dir', label: t('研究方向（选填）'), required: false },
      { name: 'intro', label: t('推荐理由：研究兴趣、已有工作、拟参与的课题或研究单元'), type: 'area' }, { name: 'link', label: t('主页、简历或作品链接（选填）'), required: false },
      { name: 'unit', label: t('拟加入的研究单元（选填）'), required: false, options: units }],
    run: async (v) => {
      const id = await rpc('submit_admission', { name: v.name, kind: v.kind, school: v.school || null, direction: v.dir || null, intro: v.intro, link: v.link || null });
      if (v.unit) await rpc('set_admission_unit', { id, unit: v.unit });
    } });

  const AdmRow = ({ a }: { a: Admission }) => (
    <li style={{ marginBottom: 10 }}><b>{a.name}</b> · {a.kind_label}{a.school ? ` · ${a.school}` : ''}{a.direction ? ` · ${a.direction}` : ''} <Badge tone={ADM[a.status][0]}>{ADM[a.status][1]}</Badge>
      <div className="sub2" style={{ marginLeft: 0 }}>{tn('第 {seq} 号 · 推荐人 {recommender_name} ·', { seq: a.seq, recommender_name: a.recommender_name })} {day(a.created_at)}{a.motion_seq ? <> · <a href={`#/motion/${a.motion_id}`}>{tn('联席会议第 {motion_seq} 号', { motion_seq: a.motion_seq })}</a></> : null}</div>
      <div className="sub2" style={{ marginLeft: 0 }}>{a.intro}{a.link && <> <a href={a.link} target="_blank" rel="noreferrer">{t('材料')}</a></>}</div>
      {a.unit_name && <div className="sub2" style={{ marginLeft: 0 }}>{t('拟加入的研究单元：')}{a.unit_id ? <a href={`#/unit/${a.unit_id}`}>{a.unit_name}</a> : a.unit_name}</div>}
      {a.decision_note && <div className="sub2" style={{ marginLeft: 0 }}>{t('说明：')}{a.decision_note}</div>}
      <div className="ir-acts">
        {['pending', 'voting', 'recommended'].includes(a.status) && (a.recommender === me.id || me.perms.includes('people.manage')) && <button className="sm ghost" onClick={() => setAct({ title: t('拟加入的研究单元：{name}', { name: a.name }), label: t('保存'),
          fields: [{ name: 'unit', label: t('研究单元（留空为不定）'), required: false, value: a.unit_id ?? '', options: units }], run: (v) => rpc('set_admission_unit', { id: a.id, unit: v.unit || null }) })}>{t('拟加入的研究单元')}</button>}
        {a.can_withdraw && <button className="sm ghost" onClick={() => setAct({ title: t('撤回：{name}', { name: a.name }), label: t('撤回'), danger: true, fields: [], run: () => rpc('withdraw_admission', { id: a.id }) })}>{t('撤回')}</button>}
        {a.can_confirm && <><button className="sm" onClick={() => setAct({ title: t('确认建档：{name}', { name: a.name }), label: t('建档'), hint: t('建一条在岗档案，身份为 Intern（RI），加入日期为今天，并自动发起入职办理；填了拟加入的研究单元的，单元负责人会收到「开始试做或加入名单」的任务。本人首次飞书登录时，请在人员档案里并入这一条。'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }],
          run: (v) => rpc('confirm_admission', { id: a.id, accept: true, note: v.n || null }) })}>{t('确认建档')}</button>
          <button className="sm ghost" onClick={() => setAct({ title: t('不予建档：{name}', { name: a.name }), label: t('不予建档'), danger: true, fields: [{ name: 'n', label: t('原因'), type: 'area' }], run: (v) => rpc('confirm_admission', { id: a.id, accept: false, note: v.n }) })}>{t('不予建档')}</button></>}
        {a.can_decide && <><button className="sm" onClick={() => setAct({ title: t('决定接收：{name}', { name: a.name }), label: t('接收'), hint: t('接收的，建档为 Intern（RI），以后按成长路径认定身份；并通知人事在本人首次登录时并入档案。'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }],
          run: (v) => rpc('decide_admission', { id: a.id, accept: true, note: v.n || null }) })}>{t('接收')}</button>
          <button className="sm ghost" onClick={() => setAct({ title: t('不予采纳：{name}', { name: a.name }), label: t('不予采纳'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_admission', { id: a.id, accept: false, note: v.n || null }) })}>{t('不予采纳')}</button></>}
      </div></li>);

  const reviewerAct = (r: Review): Act => ({ title: t('{0}：{user_name}', { 0: r.track === 'group' ? t('登记进展小组') : t('指定合作者'), user_name: r.user_name }), label: t('登记'),
    hint: r.track === 'group' ? t('进展小组由联席会议指定两名成员组成（Researcher 及以上），这里按联席会议的指定登记。本人、与本人有私人关系的不担任。') : t('由合作的 Researcher 及以上成员评价，默认取本人所在研究单元的负责人。本人、与本人有私人关系的不担任。'),
    fields: [{ name: 'a', label: t('考核人一'), options: reviewerPick(r.user_id), value: r.reviewers[0]?.id ?? '' }, { name: 'b', label: r.track === 'group' ? t('考核人二') : t('考核人二（选填）'), options: reviewerPick(r.user_id), value: r.reviewers[1]?.id ?? '', required: r.track === 'group' },
      { name: 'ok', label: t('考核人与本人没有私人关系'), type: 'check', value: 'false' }],
    run: (v) => rpc('set_term_reviewers', { id: r.id, users: [v.a, v.b].filter(Boolean), no_conflict: v.ok === 'true' }) });
  const draftAct = (r: Review): Act => ({ title: t('出具意见：{user_name}', { user_name: r.user_name }), label: t('起草并签署'),
    hint: <>{tn('依据下面汇总的记录和合作者匿名短评，不要求本人另写总结。需改进的，写明与本人商定的两个月改进目标。{0}建议退组的，列入联席会议议程，须投票者三分之二同意、不记名，本人可以书面申辩一次。改了意见，另一人的签署作废。', { 0: r.track === 'group' ? t('进展小组两人都签署后，由正则列入联席会议议程表决。') : t('正常、需改进的报联席会议备案；') })}</>,
    fields: [{ name: 'c', label: t('结论'), options: [['normal', t('正常')], ['improve', t('需改进')], ['leave', t('建议退组')]], value: r.conclusion ?? '' }, { name: 'o', label: t('意见'), type: 'area', value: r.opinion ?? '' },
      { name: 'g', label: t('改进目标（需改进的填）'), type: 'area', required: false, value: r.goals ?? '' }, { name: 'd', label: t('改进期限（需改进的填，约两个月）'), type: 'date', required: false, value: r.goals_due ?? plus(60) }],
    run: (v) => rpc('draft_term_review', { id: r.id, conclusion: v.c, opinion: v.o, goals: v.c === 'improve' ? v.g : null, goals_due: v.c === 'improve' ? v.d : null }) });

  const RevCard = ({ r }: { r: Review }) => { const rc = recOf(r.id); return (
    <li style={{ marginBottom: 14 }}><b>{r.user_name}</b>{tn('（{rank_label}）· {0}：', { rank_label: r.rank_label, 0: r.track === 'group' ? t('进展小组') : t('合作者评价') })}{r.reviewers.length ? r.reviewers.map((x) => `${x.name}${x.signed ? '✓' : ''}`).join(t('、')) : t('未指定')}
      {' '}<Badge tone={REV[r.status][0]}>{REV[r.status][1]}</Badge>{r.conclusion_label && r.status !== 'open' && <> <Badge tone={r.conclusion === 'normal' ? 'ok' : 'warn'}>{r.conclusion_label}</Badge></>}
      {r.prev_conclusion && <span className="sub2"> {t('上学期：')}{LAB[r.prev_conclusion]}{r.prev_conclusion === 'improve' ? (r.prev_goals_met == null ? t('，改进目标未记录') : r.prev_goals_met ? t('，改进目标已达成') : t('，改进目标未达成')) : ''}</span>}
      {rc && <div className="sub2" style={{ marginLeft: 0 }}>{tn('记录（{0} 至 {1}）：研究单元 {2}；负责的研究单元{4}；阶段稿署名 {snapshots} 次； 入队回应质疑 {queries} 条，提出质疑 {queries_raised} 条；主线完成 {path_done} 项{3}；周日讲座签到 {lecture_ok} / {lecture_total} 次，主题研讨会签到 {seminar_ok} / {seminar_total} 次； 支出申请 {spent_count} 笔', { 0: day(rc.term_from), 1: day(rc.term_to), 2: rc.units ?? t('无'), 4: [rc.biweekly_count || !rc.biweekly_ended ? t('登记双周表 {0} 次', { 0: rc.biweekly_count }) : '', rc.biweekly_ended ? t('2027-01-04 一期起有推进 {0} 期', { 0: rc.progress_count }) : ''].filter(Boolean).join(t('、')), snapshots: rc.snapshots, queries: rc.queries, queries_raised: rc.queries_raised, path_done: rc.path_done, 3: rc.path_titles ? t('（{path_titles}）', { path_titles: rc.path_titles }) : '', lecture_ok: rc.lecture_ok, lecture_total: rc.lecture_total, seminar_ok: rc.seminar_ok, seminar_total: rc.seminar_total, spent_count: rc.spent_count })} {money(rc.spent)}</div>}
      {r.comments && <div className="sub2" style={{ marginLeft: 0 }}>{tn('合作者匿名短评 {length} 条：', { length: r.comments.length })}{r.comments.length ? r.comments.map((c, i) => <span key={i}>{i ? t('；') : ''}{tn('「{c}」', { c })}</span>) : t('暂无')}</div>}
      {!r.comments && r.comment_count > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{tn('已收到合作者匿名短评 {comment_count} 条', { comment_count: r.comment_count })}</div>}
      {r.opinion && <div className="sub2" style={{ marginLeft: 0 }}>{tn('意见（{drafted_by_name} 起草）：', { drafted_by_name: r.drafted_by_name })}{r.opinion}</div>}
      {r.goals && <div className="sub2" style={{ marginLeft: 0 }}>{tn('改进目标（{0} 前）：', { 0: day(r.goals_due) })}{r.goals}{r.goals_met != null && <>{t('。')}{r.goals_met ? t('已达成') : t('未达成')}{r.goals_note ? t('：{goals_note}', { goals_note: r.goals_note }) : ''}</>}</div>}
      {r.defense && <div className="sub2" style={{ marginLeft: 0 }}>{t('本人书面申辩：')}{r.defense}</div>}
      {r.decided_note && <div className="sub2" style={{ marginLeft: 0 }}>{r.decided_note}</div>}
      <div className="ir-acts">
        {r.motion_seq && <a className="sm" href={`#/motion/${r.motion_id}`}>{tn('联席会议第 {motion_seq} 号 →', { motion_seq: r.motion_seq })}</a>}
        {r.can_chair && r.status === 'open' && <button className="sm ghost" onClick={() => setAct(reviewerAct(r))}>{r.reviewers.length ? t('更换考核人') : r.track === 'group' ? t('登记进展小组') : t('指定合作者')}</button>}
        {r.am_reviewer && r.status === 'open' && <button className="sm" onClick={() => setAct(draftAct(r))}>{r.conclusion ? t('修改意见') : t('出具意见')}</button>}
        {r.am_reviewer && r.status === 'open' && r.conclusion && !r.i_signed && <button className="sm" onClick={() => setAct({ title: t('签署：{user_name}', { user_name: r.user_name }), label: t('签署'), hint: t('结论：{conclusion_label}。签署后{0}。', { conclusion_label: r.conclusion_label, 0: r.track === 'group' || r.conclusion === 'leave' ? t('两人都签署的，列入联席会议议程') : t('报联席会议备案') }), fields: [], run: () => rpc('sign_term_review', { id: r.id }) })}>{t('签署')}</button>}
        {r.can_comment && <button className="sm ghost" onClick={() => setAct({ title: t('匿名短评：{user_name}', { user_name: r.user_name }), label: t('提交'), hint: t('合作者短评只给考核人和联席会议主持人看，不显示作者；考核意见出具之前可以修改。三百字以内，写具体的事。'), fields: [{ name: 'b', label: t('短评'), type: 'area', value: r.my_comment ?? '' }],
          run: (v) => rpc('write_term_comment', { id: r.id, body: v.b }) })}>{r.my_comment ? t('修改短评') : t('写匿名短评')}</button>}
        {r.mine && r.status === 'voting' && !r.defense && r.conclusion !== 'normal' && <button className="sm ghost" onClick={() => setAct({ title: t('书面申辩'), label: t('提交'), hint: t('书面申辩只有一次，附在联席会议议题后；也可以在议题页申请到会陈述。'), fields: [{ name: 't', label: t('申辩'), type: 'area' }], run: (v) => rpc('defend_term_review', { id: r.id, text: v.t }) })}>{t('书面申辩')}</button>}
        {r.am_reviewer && r.status === 'done' && r.conclusion === 'improve' && r.goals_met == null && <button className="sm ghost" onClick={() => setAct({ title: t('改进目标：{user_name}', { user_name: r.user_name }), label: t('记录'), fields: [{ name: 'm', label: t('是否达成'), options: [['true', t('已达成')], ['false', t('未达成')]] }, { name: 'n', label: t('说明（选填）'), required: false }],
          run: (v) => rpc('check_term_goals', { id: r.id, met: v.m === 'true', note: v.n || null }) })}>{t('记录改进目标')}</button>}
        {r.can_decide && <><button className="sm" onClick={() => setAct({ title: t('决定：{user_name} 退组', { user_name: r.user_name }), label: t('同意退组'), danger: true, hint: t('同意的，人员档案记为已离开，账号随即停用，并通知本人。'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_term_leave', { id: r.id, accept: true, note: v.n || null }) })}>{t('同意退组')}</button>
          <button className="sm ghost" onClick={() => setAct({ title: t('决定：{user_name} 退组', { user_name: r.user_name }), label: t('不予采纳'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_term_leave', { id: r.id, accept: false, note: v.n || null }) })}>{t('不予采纳')}</button></>}
      </div></li>); };

  const mineRev = rows.filter((r) => r.mine);
  const todo = rows.filter((r) => !r.mine && (r.am_reviewer && r.status === 'open' || r.can_comment || r.can_decide));
  const open = data.adm.filter((a) => ['pending', 'voting', 'recommended'].includes(a.status));
  const done = data.adm.filter((a) => !['pending', 'voting', 'recommended'].includes(a.status)).slice(0, 20);
  return (
    <div className="wb">
      <div className="top"><h2>{t('考核')}</h2>
        <div className="ir-acts" role="tablist">{([['join', t('人员加入')], ['term', t('学期考核')]] as const).map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'sm' : 'sm ghost'} onClick={() => setTab(k)}>{n}</button>)}</div></div>
      {tab === 'join' ? <>
        <p className="lede">{t('加入中心即为 Intern（RI），不需要考核，也不做小任务。博士研究生、博士后、研究助理在中心负责人确定的年度名额内推荐，经联席会议表决、中心负责人决定后建档（章程第十八条、第三十条）；硕士研究生、研究实习生、访问学生由人事确认建档。加入满两期仍未进入任何研究单元的，办理离开（成长路径第三节）。')}</p>
        <div className="ir-acts"><button className="sm" onClick={() => setAct(submitAct())}>{t('推荐加入')}</button></div>
        <section className="wb-sec"><h3>{t('年度名额')} <span className="h3sub">{t('由中心负责人确定；已用含在办和已加入的')}</span></h3>
          <table className="wb-table"><thead><tr><th>{t('年度')}</th><th>{t('类别')}</th><th className="r">{t('名额')}</th><th className="r">{t('已用')}</th><th /></tr></thead>
            <tbody>{data.quota.map((x) => <tr key={`${x.year}${x.kind}`}><td>{x.year}</td><td>{x.kind_label}</td><td className="r">{x.quota ?? t('未确定')}</td><td className="r">{x.used}</td>
              <td className="r">{isDirector && <button className="sm ghost" onClick={() => setAct({ title: t('{year} 年度{kind_label}名额', { year: x.year, kind_label: x.kind_label }), label: t('确定'), fields: [{ name: 'q', label: t('名额（人）'), type: 'number', value: String(x.quota ?? '') }],
                run: (v) => rpc('set_admission_quota', { year: x.year, kind: x.kind, quota: v.q }) })}>{t('确定名额')}</button>}</td></tr>)}</tbody></table></section>
        <section className="wb-sec"><h3>{t('在办')} <span className="h3sub">{open.length} {t('份')}</span></h3>
          {open.length === 0 ? <Empty>{t('没有在办理中的加入申请。')}</Empty> : <ul className="path-hist">{open.map((a) => <AdmRow key={a.id} a={a} />)}</ul>}</section>
        <section className="wb-sec"><h3>{t('新加入的成员')} <span className="h3sub">{t('加入四个月内的 Intern；满两期仍未进入研究单元的已通知人事')}</span></h3>
          {data.newc.length === 0 ? <Empty>{t('近四个月没有新加入的成员。')}</Empty> : <table className="wb-table"><thead><tr><th>{t('姓名')}</th><th>{t('类别')}</th><th>{t('加入')}</th><th className="r">{t('天数')}</th><th>{t('所在研究单元')}</th></tr></thead>
            <tbody>{[...data.newc].sort((a, b) => b.joined_on.localeCompare(a.joined_on)).map((n) => <tr key={n.person_id}><td>{n.name}</td><td>{n.kind_label ?? '—'}</td><td>{day(n.joined_on)}</td><td className="r">{n.days}</td>
              <td>{n.units ?? (n.days >= 28 ? <Badge tone="bad">{t('满两期未进研究单元')}</Badge> : <span className="sub2">{t('尚未进入')}</span>)}</td></tr>)}</tbody></table>}</section>
        {done.length > 0 && <section className="wb-sec"><h3>{t('已办结')}</h3><ul className="path-hist">{done.map((a) => <AdmRow key={a.id} a={a} />)}</ul></section>}
      </> : <>
        <p className="lede">{t('联席会议每学期组织一次成员考核，依据研究单元的推进、成长主线、研究单元名单、支出和出勤记录，以及合作者匿名短评，不另写总结（章程第三十六至三十八条）。Researcher、Rising Star 由进展小组两人审阅，出具意见后提交联席会议表决；Intern、Assistant 由合作的 Researcher 及以上成员评价，报联席会议备案。结论分正常、需改进、建议退组；需改进的商定两个月的改进目标；建议退组的经联席会议三分之二同意、中心负责人决定，本人可以书面申辩一次。')}</p>
        {chair && <div className="ir-acts"><button className="sm" onClick={() => setAct({ title: t('发起本学期成员考核'), label: t('发起'), hint: t('本学期在册的 Intern、Assistant、Researcher、Rising Star 每人一条；Intern、Assistant 默认由所在研究单元的负责人评价，进展小组按联席会议的指定登记。已发起的不重复。'), fields: [],
          run: () => rpc('open_term_review', {}) })}>{t('发起本学期考核')}</button></div>}
        {rows.length === 0 ? <Empty>{t('本学期的成员考核尚未发起。')}</Empty> : <>
          {mineRev.length > 0 && <section className="wb-sec"><h3>{t('我的考核')} <span className="h3sub">{curTerm} {t('学期')}</span></h3><ul className="path-hist">{mineRev.map((r) => <RevCard key={r.id} r={r} />)}</ul></section>}
          {todo.length > 0 && <section className="wb-sec"><h3>{t('待我办理')} <span className="h3sub">{t('出具意见、写匿名短评或决定')}</span></h3><ul className="path-hist">{todo.map((r) => <RevCard key={r.id} r={r} />)}</ul></section>}
          <section className="wb-sec"><h3>{curTerm} {t('学期全部')} <span className="h3sub">{rows.length} {t('人；有表决权的成员和主持人看得到全部；合作者只看到可写短评的')}</span></h3>
            <ul className="path-hist">{[...rows].filter((r) => !mineRev.includes(r) && !todo.includes(r)).sort((a, b) => a.user_name.localeCompare(b.user_name, 'zh')).map((r) => <RevCard key={r.id} r={r} />)}</ul></section>
        </>}
      </>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}
