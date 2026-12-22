import { useEffect, useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from './api';
import { usePoll } from './poll';
import { ActionDialog, Badge, Empty, Loading, day, type Field } from './ui';
import { CouncilChat, SessionList } from './schedule';
import { t, tn, LOCALE } from './i18n';
import { UnitFiles } from './unitFiles';

// 联席会议：议题从提案、附议、讨论、表决到否决期和生效，全在中台办。会上表决在会议现场页，紧急议题可以会外表决
export interface Motion { id: string; seq: number; executor_id?: string | null; executor_name?: string | null; exec_due?: string | null; exec_task?: string | null; exec_status?: string | null; exec_progress?: string | null; can_assign_executor?: boolean; can_director_pass?: boolean; direct_pass?: boolean; mtype: 'main' | 'amend' | 'reconsider' | 'procedural' | 'inquiry'; decided_note?: string | null; director_decision?: string | null; can_decide?: boolean; can_decide_assist?: boolean; can_execute?: boolean; auto?: boolean; category: string; title: string; body: string; link: string | null;
  parent_id: string | null; parent_seq: number | null; parent_title: string | null; proposer_id: string; proposer_name: string; seconder_name: string | null; subject_names: string[];
  threshold: 'majority' | 'two_thirds' | 'abs_majority'; total?: number | null; ballot: 'open' | 'secret'; urgent: boolean; ref_kind: string | null; ref_id: string | null;
  status: 'proposed' | 'seconded' | 'voting' | 'passed' | 'failed' | 'vetoed' | 'effective' | 'withdrawn'; round: number; meeting_id: string | null; online: boolean;
  vote_open_at: string | null; vote_until: string | null; yes: number | null; no: number | null; abstain: number | null; eligible: number | null; note: string | null;
  decided_at: string | null; veto_until: string | null; veto_reason: string | null; effective_at: string | null; body_prev: string | null; created_at: string; seconded_at: string | null;
  cast_count: number; my_vote: 'yes' | 'no' | 'abstain' | null; can_vote: boolean; can_second: boolean; can_withdraw: boolean; can_chair: boolean; can_veto: boolean;
  recused: boolean; recused_names: string[]; meeting_requests: number; my_request: boolean; open_amendments: number }
interface Info { term: string; electorate: number; am_voter: boolean; am_rep: boolean; can_rep_vote: boolean; can_chair: boolean; am_director: boolean; rep_name: string | null; my_rep_vote: string | null; by_roster: boolean;
  roster_enabled: boolean; unreachable_names: string[] | null }
interface RosterRow { id: string; user_id: string; name: string; rank_label: string; active: boolean; added_at: string; added_by_name: string | null; add_reason: string;
  removed_at: string | null; removed_by_name: string | null; remove_reason: string | null }
interface Speech { id: string; motion_id: string; round: number; user_id: string; user_name: string; side: 'pro' | 'con' | 'neutral'; requested_at: string; spoke_at: string | null; mine: boolean; spoken: number }
// 决议执行进度（0317）：秘书岗（中心助理、科研助理）或中心负责人填写，只追加；最新一条为当前状态
interface Progress { id: string; motion_id: string; seq: number; title: string; state: 'not_started' | 'in_progress' | 'done' | 'blocked'; state_label: string; progress: string; plan: string | null; by_name: string | null; at: string; latest: boolean }
// 联席会议议程三部分（0317）：每条带一行排好的文字
export interface AgendaParts { report: { motion_id: string; line: string }[]; online: { motion_id: string; line: string }[]; items: { motion_id: string; line: string }[];
  // 缺交通报（0318）：没登双周表、没交阶段稿的研究单元，列在第三部分最前面，不表决
  notice_title?: string; notice?: { project_id: string; line: string }[] }
const PSTATE: [Progress['state'], string][] = [['not_started', t('未开始')], ['in_progress', t('进行中')], ['done', t('已完成')], ['blocked', t('受阻')]];
const PTONE: Record<Progress['state'], string> = { not_started: '', in_progress: 'warn', done: 'ok', blocked: 'bad' };
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

export const CAT: Record<string, string> = { research: t('研究方向与项目'), unit: t('研究单元'), topic: t('课题立项与延续'), path: t('成长主线认定'), budget: t('预算'), assessment: t('考核推荐'), personnel: t('人员推荐'), removal: t('建议退组'), rules: t('议事规则'), other: t('其他事务'), procedure: t('程序') };
// 类别的显示名：正则按轮转规则自动提出的免去助理岗位议题（ref_kind = assist_removal）类别仍记为 personnel（不动类别约束），显示为「免去岗位」
export const catLabel = (m: { category: string; ref_kind?: string | null }) : string => (m.ref_kind === 'assist_removal' ? t('免去岗位') : CAT[m.category]);
const TYPE: Record<Motion['mtype'], string> = { main: t('议题'), amend: t('修正案'), reconsider: t('复议'), procedural: t('程序动议'), inquiry: t('过问') };
const ST: Record<Motion['status'], [string, string]> = { proposed: ['warn', t('待附议')], seconded: ['', t('待表决')], voting: ['warn', t('表决中')], passed: ['ok', t('通过，否决期内')],
  failed: ['bad', t('未通过')], vetoed: ['bad', t('被否决')], effective: ['ok', t('已生效')], withdrawn: ['', t('已撤回')] };
const SIDE: Record<Speech['side'], string> = { pro: t('支持'), con: t('反对'), neutral: t('中立') };
const CHOICE: Record<string, string> = { yes: t('同意'), no: t('反对'), abstain: t('弃权') };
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
const submit = (v: Record<string, string>, extra: Record<string, unknown> = {}) => rpc('submit_motion', { title: v.title, category: v.category ?? null, body: v.body, link: v.link || null,
  subjects: (v.subjects ?? '').split(',').filter(Boolean), urgent: v.urgent === 'true', mtype: 'main', parent: null, ref_kind: null, ref_id: null, two_thirds: false, ...extra });

// ---------- 联席会议页 ----------
export function CouncilPage(_: { me: Me }) {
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
  return (
    <div className="wb">
      <div className="top"><h2>{t('联席会议')}</h2>{canPropose && <button onClick={() => setAct({ title: t('提交提案'), label: t('提交'), fields: motionFields(data.people),
        hint: t('研究单元申请、课题立项与延续、预算、考核和主线任务审核在各自的申请里提交，由正则自动列入议程；研究单元停滞由正则自动列入过问。其他事项在这里提案，须经另一名有表决权的成员附议才列入议程；表决前三天提交。涉及人员的事项不记名表决；建议退组、修订议事规则须三分之二同意。'), run: (v) => submit(v).then((id) => { location.hash = `#/motion/${id}`; }) })}>{t('提交提案')}</button>}
        {canPropose && <button className="ghost" onClick={() => setAct({ title: t('提议终止或结项'), label: t('提交'), hint: t('负责人本人申请的免附议，直接列入议程；其他成员提议的须附议。研究单元决议生效即停用；课题转中心负责人和财务办理。'),
          fields: [{ name: 'p', label: t('研究单元或课题'), options: [...data.targets].sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, t('{code} {0}「{name}」{1}', { code: x.code, 0: x.layer === 'paper' ? t('研究单元') : t('课题'), name: x.name, 1: x.owner_name ? t('（{owner_name}）', { owner_name: x.owner_name }) : '' })]) },
            { name: 'k', label: t('类别'), options: [['close', t('结项：工作完成')], ['end', t('终止：不再继续')]] }, { name: 'r', label: t('理由'), type: 'area' }],
          run: (v) => rpc('propose_project_end', { project: v.p, kind: v.k, reason: v.r }).then((id) => { location.hash = `#/motion/${id}`; }) })}>{t('提议终止或结项')}</button>}
        {info?.am_voter && <button className="ghost" onClick={() => setAct({ title: t('建议退组'), label: t('提交'), danger: true, hint: t('按章程，连续两次需改进且未达成改进目标的，可以表决建议退组：须附议，投票者三分之二同意，不记名；本人可以到会申辩。通过后由中心负责人决定。'),
          fields: [{ name: 'p', label: t('成员'), options: [...data.persons].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, t('{name}（{rank_label}）', { name: x.name, rank_label: x.rank_label })]) }, { name: 'r', label: t('依据'), type: 'area' }],
          run: (v) => rpc('propose_removal', { person: v.p, reason: v.r }).then((id) => { location.hash = `#/motion/${id}`; }) })}>{t('建议退组')}</button>}</div>
      <p className="lede">{tn('有表决权的成员 {0} 人（{2}）· {term}学期代表 {1}（列席，有发言权）· Director 不参加，决议通过后三个工作日内可以否决。会上表决在会议现场页进行。', { 0: info?.electorate ?? '—', term: info?.term, 1: info?.rep_name ?? t('尚未推选'),
        2: info?.by_roster ? t('按联席会议名单') : t('联席会议名单尚未启用，暂按身份 Researcher、Rising Star、PI') })}</p>
      {info?.roster_enabled && !info.by_roster && <p className="msg warn">{t('联席会议名单已启用，但名单里没有人在册：表决权暂按身份为 Researcher、Rising Star、PI 的在用账号。请由中心助理或中心负责人在下方「联席会议名单」加入成员。')}</p>}
      {(info?.unreachable_names?.length ?? 0) > 0 && <p className="msg warn">{tn('还没有选联席会议的飞书群，会议通知、改期和取消通知、签到卡片改为私信有表决权的成员和中心负责人；其中 {0} 人没有飞书账号，收不到：{1}。请他们登录一次正则补上飞书编号，或由中心负责人选定联席会议群。', { 0: info?.unreachable_names?.length, 1: info?.unreachable_names?.join(t('、')) })}</p>}
      <SessionList kind="council" canSchedule={!!(info?.can_chair || info?.am_director)} title={t('联席会议排期')} />
      <section className="wb-sec" style={{ marginTop: -8 }}><CouncilChat director={!!info?.am_director} /></section>
      {groups.map(([name, rows]) => rows.length > 0 && <section className="wb-sec" key={name}>
        <h3>{name} <span className="h3sub">{rows.length} {t('份')}</span></h3>
        <div className="scroll"><table className="wb-table"><thead><tr><th>{t('议题')}</th><th>{t('类别')}</th><th>{t('提案人')}</th><th>{t('规则')}</th><th>{t('状态')}</th></tr></thead>
          <tbody>{rows.map((m) => <tr key={m.id}><td><a href={`#/motion/${m.id}`}>{label(m)} {m.title}</a>{m.open_amendments > 0 && <span className="sub2">{tn('修正案 {open_amendments} 份待表决', { open_amendments: m.open_amendments })}</span>}</td>
            <td>{catLabel(m)}</td><td>{m.proposer_name}{m.seconder_name ? <span className="sub2">{t('附议')} {m.seconder_name}</span> : m.auto ? <span className="sub2">{t('申请自动列入')}</span> : null}</td><td className="sub2">{rule(m)}</td>
            <td><Badge tone={ST[m.status][0]}>{stLabel(m)}</Badge>{m.status === 'voting' && m.online && <span className="sub2">{m.threshold === 'abs_majority' ? tn('在线表决，{0} 截止', { 0: tv(m.vote_until) }) : tn('会外表决，{0} 截止', { 0: tv(m.vote_until) })}</span>}
              {m.status === 'passed' && <span className="sub2">{tv(m.veto_until)} {t('前未否决即生效')}</span>}
              {m.status === 'effective' && m.mtype === 'main' && seeProg && (() => { const p = data.prog.find((x) => x.motion_id === m.id && x.latest);
                return <span className="sub2">{p ? t('执行：{0}（{1} 汇报）', { 0: p.state_label, 1: day(p.at) }) : t('执行：未汇报')}</span>; })()}</td></tr>)}</tbody></table></div>
      </section>)}
      {mains.length === 0 && <Empty>{t('还没有议题。')}</Empty>}
      <Roster people={data.people} can={!!info?.can_chair} enabled={!!info?.roster_enabled} onChange={reload} />
      <Specials />
      <Filings />
      <section className="wb-sec"><h3>{t('{term}学期代表', { term: info?.term ?? '' })} <span className="h3sub">{t('Assistant 和 Intern 推选一名，列席联席会议，有发言权、无表决权；得票最多者当选，可以改票')}</span></h3>
        <p>{data.rep.length ? [...data.rep].sort((a, b) => b.votes - a.votes).map((r) => t('{name} {votes} 票', { name: r.name, votes: r.votes })).join(t('，')) : t('还没有人投票。')}</p>
        {info?.can_rep_vote && <div className="ir-acts"><button className="sm ghost" onClick={() => setAct({ title: t('推选代表'), label: t('投票'), fields: [{ name: 'c', label: t('代表'), options: data.pick.map((p): [string, string] => [p.id, p.name]), value: info.my_rep_vote ?? '' }],
          run: (v) => rpc('vote_council_rep', { candidate: v.c }) })}>{info.my_rep_vote ? t('改票') : t('推选代表')}</button></div>}
      </section>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// ---------- 议题页 ----------
export function MotionPage({ id }: { id: string; me: Me }) {
  const { data, error, reload } = useViews<{ ms: Motion[]; info: Info[]; ballot: { motion_id: string; name: string; choice: string }[]; people: PeoplePick[]; meetings: { id: string; kind: string; open: boolean }[]; prog: Progress[] }>(
    { ms: ['council_motion'], info: ['council_info'], ballot: ['council_ballot', { motion_id: id }], people: ['people_pick'], meetings: ['meeting'], prog: ['motion_progress', { motion_id: id }] }, id);
  const [act, setAct] = useState<Act | null>(null);
  const [err, setErr] = useState('');
  if (!data) return <Loading error={error} />;
  const m = data.ms.find((x) => x.id === id);
  if (!m) return <Empty>{t('议题不存在。')}</Empty>;
  const info = data.info[0];
  const kids = data.ms.filter((x) => x.parent_id === m.id).sort((a, b) => a.seq - b.seq);
  const council = data.meetings.find((e) => e.kind === 'council' && e.open);
  const go = (p: Promise<unknown>) => { setErr(''); p.then(reload).catch((e) => setErr((e as Error).message)); };
  const decided = ['passed', 'failed', 'vetoed', 'effective'].includes(m.status);
  return (
    <div className="wb">
      <div className="crumb" style={{ fontSize: 12, color: 'var(--mute)', margin: '14px 0 6px' }}><a href="#/council">{t('联席会议')}</a> › {label(m)}</div>
      <div className="top"><h2>{m.title}</h2></div>
      <p className="lede">{TYPE[m.mtype]}{m.parent_id && <> {t('· 针对')} <a href={`#/motion/${m.parent_id}`}>{tn('第 {parent_seq} 号「{parent_title}」', { parent_seq: m.parent_seq, parent_title: m.parent_title })}</a></>} {tn('· {0} · {1} · 提案人 {proposer_name}，{2} 提交', { 0: catLabel(m), 1: rule(m), proposer_name: m.proposer_name, 2: tv(m.created_at) })}
        {m.seconder_name ? t(' · {seconder_name} 附议', { seconder_name: m.seconder_name }) : ''}{m.subject_names.length ? t(' · 涉及 {0}（不参加投票）', { 0: m.subject_names.join(t('、')) }) : ''}{m.recused_names.length ? t(' · 回避 {0}', { 0: m.recused_names.join(t('、')) }) : ''}</p>
      <section className="wb-sec"><h3>{t('状态')} <Badge tone={ST[m.status][0]}>{stLabel(m)}</Badge>
        <span className="h3sub">{m.status === 'voting' ? (m.threshold === 'abs_majority' ? t('在线表决中，可以投票的 {0} 人，已投 {cast_count} 人；赞成过半即立项，赞成已不可能过半即未通过；{1} 截止（北京时间），到截止时间仍未过半即未通过', { 0: m.total ?? '—', cast_count: m.cast_count, 1: tv(m.vote_until) }) : m.online ? t('会外表决，{0} 截止；已投 {cast_count} 人{1}', { 0: tv(m.vote_until), cast_count: m.cast_count, 1: m.meeting_requests ? t('；{meeting_requests} 人要求当面讨论（两人即转到会上）', { meeting_requests: m.meeting_requests }) : '' }) : t('会上表决中，已投 {cast_count} 人', { cast_count: m.cast_count }))
          : m.status === 'passed' ? t('{0} 前未否决即生效', { 0: tv(m.veto_until) }) : m.status === 'effective' ? t('{0} 生效', { 0: tv(m.effective_at) }) + (m.direct_pass ? t(' · 中心负责人直接通过') : '') : ''}</span></h3>
        {m.decided_note && <p>{m.mtype === 'inquiry' ? t('过问结果') : t('中心负责人说明')}{t('：')}{m.decided_note}</p>}
        {m.status === 'effective' && m.executor_name && <p>{t('执行人：{0}，{1} 前办完', { 0: m.executor_name, 1: m.exec_due ? day(m.exec_due) : '—' })}
          {m.exec_task && <> · <a href={`#/tasks/${m.exec_task}`}>{m.exec_status === 'done' ? t('执行任务已办结') : m.exec_status === 'cancelled' ? t('执行任务已撤销') : t('执行任务')}</a></>}
          {m.exec_progress ? t(' · 进度：{0}', { 0: m.exec_progress }) : ''}</p>}
        {m.director_decision && <p>{t('中心负责人决定：')}{m.director_decision === 'accepted' ? t('同意退组') : t('不予采纳')}</p>}
        {decided && m.mtype !== 'inquiry' && m.yes != null && <p>{tn('同意 {yes}，反对 {no}，弃权 {abstain}（可以投票的 {eligible} 人）', { yes: m.yes, no: m.no, abstain: m.abstain, eligible: m.eligible })}{m.note ? t('。{note}', { note: m.note }) : ''}{m.veto_reason ? t('。否决理由：{veto_reason}', { veto_reason: m.veto_reason }) : ''}</p>}
        {decided && data.ballot.length > 0 && <p className="sub2">{data.ballot.map((b) => `${b.name} ${CHOICE[b.choice]}`).join(t('、'))}</p>}
        {m.my_vote && <p className="sub2">{t('我的票：')}{CHOICE[m.my_vote]}{m.status === 'voting' ? t('（截止前可以改）') : ''}</p>}
        <div className="ir-acts" style={{ alignItems: 'center' }}>
          {m.can_second && <button className="sm" onClick={() => go(rpc('second_motion', { id: m.id }))}>{t('附议')}</button>}
          {m.status === 'voting' && m.can_vote && (['yes', 'no', 'abstain'] as const).map((c) => <button key={c} className={m.my_vote === c ? 'sm' : 'sm ghost'} onClick={() => go(rpc('cast_vote', { id: m.id, choice: c }))}>{CHOICE[c]}</button>)}
          {m.status === 'voting' && m.online && m.threshold !== 'abs_majority' && info?.am_voter && !m.my_request && <button className="sm ghost" onClick={() => go(rpc('request_meeting', { id: m.id }))}>{t('要求当面讨论')}</button>}
          {m.can_chair && m.status === 'seconded' && m.urgent && m.mtype === 'main' && <button className="sm ghost" onClick={() => setAct({ title: t('会外表决：{title}', { title: m.title }), label: t('开始表决'),
            hint: t('正则通知每一名有表决权的成员。有表决权的成员过半数投票方为有效；两名成员要求当面讨论的，转到下次会议。'), fields: [{ name: 'h', label: t('开放时长（小时）'), type: 'number', value: '48' }], run: (v) => rpc('open_online_vote', { id: m.id, hours: Number(v.h) }) })}>{t('召集会外表决')}</button>}
          {m.can_chair && m.status === 'seconded' && council && <a className="btn sm ghost" href={`#/live/${council.id}`}>{t('到会议现场表决 →')}</a>}
          {m.can_director_pass && <button className="sm ghost" onClick={() => setAct({ title: t('直接通过：{title}', { title: m.title }), label: t('直接通过'), hint: t('不经表决直接通过，即时生效，不设否决期；提案人收到通知，执行进度里记一条。研究单元申请通过后，由助理确认成立。'), fields: [{ name: 'n', label: t('说明（选填）'), required: false, type: 'area' }], run: (v) => rpc('motion_director_pass', { id: m.id, note: v.n || null }) })}>{t('直接通过')}</button>}
          {info?.am_voter && !m.recused && ['proposed', 'seconded', 'voting'].includes(m.status) && <button className="sm ghost" onClick={() => setAct({ title: t('申报回避'), label: t('回避'),
            hint: t('与表决事项有私人关系等情形的，申报后不参加这一份的投票，可以陈述。'), fields: [{ name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('recuse_motion', { id: m.id, note: v.note || null }) })}>{t('申报回避')}</button>}
          {m.mtype === 'main' && ['proposed', 'seconded'].includes(m.status) && (info?.am_voter || info?.am_director || info?.am_rep) && <button className="sm ghost" onClick={() => setAct({ title: t('修正案：{title}', { title: m.title }), label: t('提交'),
            hint: t('写出修正后的全文。修正案须有人附议，先于原议题表决；通过的，原议题按修正后的文本表决。'), fields: [{ name: 'title', label: t('修正要点') }, { name: 'body', label: t('修正后的全文'), type: 'area', value: m.body }],
            run: (v) => submit(v, { mtype: 'amend', parent: m.id, category: null }) })}>{t('提修正案')}</button>}
          {m.mtype === 'main' && ['passed', 'failed'].includes(m.status) && info?.am_voter && <button className="sm ghost" onClick={() => setAct({ title: t('复议：{title}', { title: m.title }), label: t('提交'),
            hint: t('由投了多数一方票的成员在本次或下一次会议提出，经附议、过半数同意的，原议题重新表决。同一议题只能复议一次。'), fields: [{ name: 'title', label: t('复议理由（一句话）') }, { name: 'body', label: t('说明'), type: 'area' }],
            run: (v) => submit(v, { mtype: 'reconsider', parent: m.id, category: null }) })}>{t('提复议')}</button>}
          {m.can_execute && <button className="sm" onClick={() => go(rpc('execute_fixed_change', { id: m.ref_id }))}>{t('按决议调整核定数')}</button>}
          {m.can_assign_executor && <button className="sm ghost" onClick={() => setAct({ title: t('执行人：{title}', { title: m.title }), label: t('保存'),
            hint: t('决议生效时默认由提案人执行。改派后任务转到新执行人名下，双方收到通知；执行人在任务里更新进度，会上按进度汇报。'),
            fields: [{ name: 'u', label: t('执行人'), options: data.people.map((p): [string, string] => [p.id, p.name]), value: m.executor_id ?? '' },
              { name: 'd', label: t('期限'), type: 'date', value: m.exec_due ? day(m.exec_due) : '' }, { name: 'n', label: t('说明（选填）'), required: false }],
            run: (v) => rpc('assign_motion_executor', { motion: m.id, user: v.u, due: v.d || null, note: v.n || null }) })}>{m.executor_id ? t('改派执行人') : t('指定执行人')}</button>}
          {m.mtype === 'inquiry' && m.can_chair && ['proposed', 'seconded'].includes(m.status) && <button className="sm" onClick={() => setAct({ title: t('记下过问结果：{title}', { title: m.title }), label: t('记下'), fields: [{ name: 'n', label: t('过问结果（负责人的说明、恢复计划、会上意见）'), type: 'area' }], run: (v) => rpc('close_inquiry', { id: m.id, note: v.n }) })}>{t('记下过问结果')}</button>}
          {m.can_decide && <><button className="sm" onClick={() => setAct({ title: t('决定：{title}', { title: m.title }), label: t('同意退组'), danger: true, hint: t('同意的，人员档案记为已离开，并通知本人。'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_removal', { id: m.id, accept: true, note: v.n || null }) })}>{t('同意退组')}</button>
            <button className="sm ghost" onClick={() => setAct({ title: t('决定：{title}', { title: m.title }), label: t('不予采纳'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_removal', { id: m.id, accept: false, note: v.n || null }) })}>{t('不予采纳')}</button></>}
          {m.can_decide_assist && <><button className="sm" onClick={() => setAct({ title: t('决定：{title}', { title: m.title }), label: t('同意免去'), danger: true, hint: t('同意的，收回本人的反馈分工并留记录，通知本人。'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_assist_removal', { id: m.id, accept: true, note: v.n || null }) })}>{t('同意免去')}</button>
            <button className="sm ghost" onClick={() => setAct({ title: t('决定：{title}', { title: m.title }), label: t('不予采纳'), fields: [{ name: 'n', label: t('说明（选填）'), required: false }], run: (v) => rpc('decide_assist_removal', { id: m.id, accept: false, note: v.n || null }) })}>{t('不予采纳')}</button></>}
          {m.can_withdraw && <button className="sm ghost danger" onClick={() => go(rpc('withdraw_motion', { id: m.id }))}>{t('撤回')}</button>}
          {m.can_veto && <button className="sm danger" onClick={() => setAct({ title: t('否决：{title}', { title: m.title }), label: t('否决'), danger: true, hint: t('否决须写明理由，理由向全体成员公开。'),
            fields: [{ name: 'r', label: t('理由'), type: 'area' }], run: (v) => rpc('veto_motion', { id: m.id, reason: v.r }) })}>{t('否决')}</button>}
          {err && <span className="sub2" style={{ color: 'var(--bad)' }}>{err}</span>}
        </div>
      </section>
      {m.status === 'effective' && m.mtype === 'main' && info && (info.am_voter || info.am_rep || info.can_chair || info.am_director) && <ProgressBlock m={m} rows={data.prog} can={!!info?.can_chair} onAct={setAct} />}
      <section className="wb-sec"><h3>{t('提案')}</h3>
        <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>{m.body}</div>
        {m.link && <p><a href={m.link} target="_blank" rel="noreferrer">{t('附件 →')}</a></p>}
        {m.ref_kind === 'unit' && m.ref_id && <UnitFiles unit={m.ref_id} />}
        {m.body_prev && <details><summary className="sub2">{t('修正前的文本')}</summary><div style={{ whiteSpace: 'pre-wrap' }}>{m.body_prev}</div></details>}</section>
      {kids.length > 0 && <section className="wb-sec"><h3>{t('修正案与复议')} <span className="h3sub">{kids.length} {t('份')}</span></h3>
        <ul className="path-hist">{kids.map((k) => <li key={k.id}><a href={`#/motion/${k.id}`}>{label(k)} {k.title}</a> · {k.proposer_name} · <Badge tone={ST[k.status][0]}>{stLabel(k)}</Badge></li>)}</ul></section>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// 决议执行进度：每次联席会议议程的第一部分由秘书岗汇报。历史全部保留，最新一条为当前状态
function ProgressBlock({ m, rows, can, onAct }: { m: Motion; rows: Progress[]; can: boolean; onAct: (a: Act) => void }) {
  const hist = [...rows].filter((x) => x.motion_id === m.id).sort((a, b) => b.at.localeCompare(a.at));
  const cur = hist[0];
  return <section className="wb-sec"><h3>{t('执行进度')} {cur ? <Badge tone={PTONE[cur.state]}>{cur.state_label}</Badge> : <Badge tone="warn">{t('未汇报')}</Badge>}
    <span className="h3sub">{t('秘书岗在每次联席会议前填写，列入议程第一部分「决议执行汇报」；汇报为已完成的，在下一次会议上报告一次后不再列入')}</span></h3>
    {can && <div className="ir-acts"><button className="sm" onClick={() => onAct({ title: t('填写执行进度：{title}', { title: m.title }), label: t('提交'),
      hint: t('每次填写另记一条，最新的一条为当前状态。已完成的可以不写下一步计划。'),
      fields: [{ name: 's', label: t('执行状态'), options: PSTATE, value: cur?.state ?? 'in_progress' }, { name: 'p', label: t('进展（不超过 2000 字）'), type: 'area' },
        { name: 'n', label: t('下一步计划（已完成的可不填）'), type: 'area', required: false, value: cur?.plan ?? '' }],
      run: (v) => rpc('report_motion_progress', { motion: m.id, state: v.s, progress: v.p, plan: v.n || null }) })}>{t('填写执行进度')}</button></div>}
    {hist.length === 0 ? <Empty>{t('还没有汇报。')}</Empty> : <ul className="path-hist">{hist.map((x) => <li key={x.id}>{tv(x.at)} · {x.by_name ?? '—'} · <Badge tone={PTONE[x.state]}>{x.state_label}</Badge>
      <div style={{ whiteSpace: 'pre-wrap' }}>{t('进展：')}{x.progress}</div>{x.plan && <div style={{ whiteSpace: 'pre-wrap' }}>{t('下一步：')}{x.plan}</div>}</li>)}</ul>}
  </section>;
}

// 议程三部分的前两部分：决议执行汇报、在线表决情况（只通报，不在会上表决）
export function AgendaHead({ parts }: { parts: AgendaParts | null | undefined }) {
  if (!parts) return null;
  const block = (title: string, rows: { motion_id: string; line: string }[], empty: string) => <div style={{ marginBottom: 8 }}>
    <div className="ir-mono"><span>{title}</span><span>{rows.length ? t('{0} 项', { 0: rows.length }) : ''}</span></div>
    {rows.length === 0 ? <p className="ir-hint" style={{ marginTop: 0 }}>{empty}</p>
      : <ol className="ir-ch">{rows.map((x) => <li key={x.motion_id}><i /><div><a href={`#/motion/${x.motion_id}`}>{x.line}</a></div></li>)}</ol>}</div>;
  return <>{block(t('一、决议执行汇报（秘书岗）'), parts.report, t('暂无已生效的决议'))}{block(t('二、在线表决情况'), parts.online, t('暂无在线表决'))}</>;
}
// 第三部分最前面的缺交通报；没有时不显示
export function AgendaNotice({ parts }: { parts: AgendaParts | null | undefined }) {
  const rows = parts?.notice ?? [];
  if (rows.length === 0) return null;
  return <div style={{ marginBottom: 8 }}><p className="ir-hint" style={{ margin: '0 0 4px' }}><b>{parts?.notice_title ?? t('双周表与阶段稿缺交通报（不表决）')}</b></p>
    <ul className="path-hist" style={{ marginTop: 0 }}>{rows.map((x) => <li key={x.project_id}>{x.line}</li>)}</ul></div>;
}

// ---------- 会议现场：联席会议 ----------
// 议程是已附议、待表决的议题；选一份，按发言规则安排讨论，开放表决，出席的成员各自投票，结束后当场公布
export function CouncilLive({ meetingId, open, canRun }: { meetingId: string; open: boolean; canRun: boolean }) {
  const { data, reload } = useViews<{ ms: Motion[]; sp: Speech[]; cm: { id: string; electorate: number; present_voters: number; observers: number; observer_names: string[] | null; agenda_parts: AgendaParts | null }[]; info: Info[] }>(
    { ms: ['council_motion'], sp: ['council_speech'], cm: ['council_meeting', { id: meetingId }], info: ['council_info'] }, meetingId);
  const [cur, setCur] = useState('');
  const [err, setErr] = useState('');
  usePoll(() => reload(), 10000);   // 页面在后台不刷新，回到页面立即刷新（12-14）
  if (!data) return null;
  const info = data.info[0];
  const cm = data.cm[0];
  const agenda = data.ms.filter((m) => (m.status === 'seconded' && !m.online) || m.meeting_id === meetingId)   // 研究单元的议题在线表决，不上会（0316）
    .sort((a, b) => (a.status === 'voting' ? 0 : a.status === 'seconded' ? 1 : 2) - (b.status === 'voting' ? 0 : b.status === 'seconded' ? 1 : 2) || a.seq - b.seq);
  const m = agenda.find((x) => x.id === cur) ?? agenda.find((x) => x.status === 'voting') ?? agenda[0];
  const go = (p: Promise<unknown>) => { setErr(''); p.then(reload).catch((e) => setErr((e as Error).message)); };
  const sp = m ? data.sp.filter((s) => s.motion_id === m.id) : [];
  const done = sp.filter((s) => s.spoke_at).sort((a, b) => (a.spoke_at ?? '').localeCompare(b.spoke_at ?? ''));
  const last = done[done.length - 1]?.side;
  // 发言顺序：没发过言的在前；支持和反对轮流；同等情况按申请先后
  const queue = sp.filter((s) => !s.spoke_at).sort((a, b) => a.spoken - b.spoken || Number(a.side === last && last !== 'neutral') - Number(b.side === last && last !== 'neutral') || a.requested_at.localeCompare(b.requested_at));
  const mineQ = sp.find((s) => s.mine && !s.spoke_at);
  const canSpeak = !!(info?.am_voter || info?.am_rep);
  const quorum = cm ? cm.present_voters * 2 > cm.electorate : false;
  return <>
    <section className="ir-t ir-third">
      <AgendaHead parts={cm?.agenda_parts} />
      <div className="ir-mono"><span>{t('三、其他议程')}</span><span>{agenda.filter((x) => !['seconded', 'voting'].includes(x.status)).length} {tn('/ {length} 已表决', { length: agenda.length })}</span></div>
      <p className="ir-hint" style={{ marginTop: 0 }}>{tn('出席的有表决权成员 {0} / {1} 人，{2}。', { 0: cm?.present_voters ?? 0, 1: cm?.electorate ?? 0, 2: quorum ? t('已过半数，可以表决') : t('不足半数，不能表决') })}
        {cm?.observers ? tn('列席 {0} 人（没有表决权，不计入）{1}', { 0: cm.observers, 1: cm.observer_names?.length ? t('：{0}', { 0: cm.observer_names.join(t('、')) }) : '' }) : ''}</p>
      <AgendaNotice parts={cm?.agenda_parts} />
      {agenda.length === 0 ? <p className="ir-hint">{t('没有待表决的议题。议题在「联席会议」页提交，经附议后列入议程。')}</p>
        : <ol className="ir-ch">{agenda.map((x) => <li key={x.id} className={['seconded', 'voting'].includes(x.status) ? '' : 'd'} style={{ cursor: 'pointer', background: m?.id === x.id ? 'var(--i-soft)' : undefined }} onClick={() => setCur(x.id)}>
          <i /><div>{label(x)} {x.title}<small>{TYPE[x.mtype]} · {rule(x)} · {stLabel(x)}</small></div></li>)}</ol>}
    </section>
    <section className="ir-t ir-main">
      {!m ? <p className="ir-hint">{t('选一份议题开始。')}</p> : <>
        <div className="ir-mono"><span>{label(m)} · {catLabel(m)} · {rule(m)}</span><a href={`#/motion/${m.id}`}>{t('议题页 →')}</a></div>
        <h2 style={{ font: '700 28px/1.3 var(--i-serif)', margin: '0 0 6px' }}>{m.title}</h2>
        <p className="ir-hint">{t('提案人')} {m.proposer_name}{m.seconder_name ? t(' · {seconder_name} 附议', { seconder_name: m.seconder_name }) : ''}{m.subject_names.length ? t(' · 涉及 {0}，不参加投票', { 0: m.subject_names.join(t('、')) }) : ''}{m.open_amendments ? t(' · 修正案 {open_amendments} 份待表决，先表决修正案', { open_amendments: m.open_amendments }) : ''}</p>
        <details><summary className="ir-hint">{t('提案全文')}</summary><div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>{m.body}</div>{m.ref_kind === 'unit' && m.ref_id && <UnitFiles unit={m.ref_id} />}</details>
        {['seconded', 'voting'].includes(m.status) && <>
          <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>{t('讨论')} <span className="h3sub">{t('提案人先陈述；没发过言的在前，支持和反对轮流；每人最多两次')}</span></h3>
          {queue.length ? <div className="ir-acts" style={{ alignItems: 'center' }}><b style={{ font: '700 20px/1.3 var(--i-serif)' }}>{tn('请 {user_name}（{0}）发言', { user_name: queue[0].user_name, 0: SIDE[queue[0].side] })}</b>
            {canRun && open && <button className="sm" onClick={() => go(rpc('mark_spoken', { speech: queue[0].id }))}>{t('发言完毕，下一位')}</button>}</div> : <p className="ir-hint">{t('发言队列是空的。')}</p>}
          {queue.length > 1 && <p className="ir-hint">{t('之后：')}{queue.slice(1).map((s) => t('{user_name}（{0}）', { user_name: s.user_name, 0: SIDE[s.side] })).join(t('、'))}</p>}
          {done.length > 0 && <p className="ir-hint">{t('已发言：')}{done.map((s) => t('{user_name}（{0}）', { user_name: s.user_name, 0: SIDE[s.side] })).join(t('、'))}</p>}
          {open && canSpeak && <div className="ir-acts" style={{ alignItems: 'center' }}>{mineQ ? <><span className="ir-hint" style={{ margin: 0 }}>{tn('已申请发言（{0}）', { 0: SIDE[mineQ.side] })}</span>
            <button className="sm ghost" onClick={() => go(rpc('cancel_speech', { speech: mineQ.id }))}>{t('取消')}</button></>
            : (['pro', 'con', 'neutral'] as const).map((s) => <button key={s} className="sm ghost" onClick={() => go(rpc('request_speech', { id: m.id, side: s }))}>{t('申请发言：')}{SIDE[s]}</button>)}</div>}
        </>}
        {m.mtype === 'inquiry' ? <>{['proposed', 'seconded'].includes(m.status) && canRun && open && <InquiryClose id={m.id} onDone={reload} />}
          {m.decided_note && <p>{t('过问结果：')}{m.decided_note}</p>}</> : <>
        <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>{t('表决')} <span className="h3sub">{t('出席的有表决权成员在自己的手机或电脑上投票，结束前可以改票')}</span></h3>
        {m.status === 'seconded' && (canRun && open ? <div className="ir-acts"><button className="sm" disabled={!quorum} onClick={() => go(rpc('open_vote', { id: m.id, meeting: meetingId }))}>{t('开始表决')}</button></div>
          : <p className="ir-hint">{t('等主持人开始表决。')}</p>)}
        {m.status === 'voting' && <>
          <div className="ir-conv" style={{ marginTop: 0 }}><div><small>{t('已投票')}</small><b>{m.cast_count}</b><em>{tn('/ 出席 {0} 人', { 0: cm?.present_voters ?? 0 })}</em></div></div>
          {m.can_vote ? <div className="ir-acts">{(['yes', 'no', 'abstain'] as const).map((c) => <button key={c} className={m.my_vote === c ? 'sm' : 'sm ghost'} onClick={() => go(rpc('cast_vote', { id: m.id, choice: c }))}>{CHOICE[c]}</button>)}
            {m.my_vote && <span className="ir-hint" style={{ margin: 0 }}>{t('已投：')}{CHOICE[m.my_vote]}</span>}</div>
            : <p className="ir-hint">{info?.am_voter ? t('这份涉及本人或已申报回避，不参加投票。') : t('列席的成员不参加投票。')}</p>}
          {canRun && !m.online && <div className="ir-acts"><button className="sm" onClick={() => go(rpc('close_vote', { id: m.id }))}>{t('结束表决，公布结果')}</button></div>}
        </>}
        {['passed', 'failed', 'effective', 'vetoed'].includes(m.status) && m.yes != null && <p style={{ font: '700 20px/1.4 var(--i-serif)' }}>{m.status === 'failed' ? t('未通过') : t('通过')}{tn('：同意 {yes}，反对 {no}，弃权', { yes: m.yes, no: m.no })} {m.abstain}
          {m.mtype === 'main' && m.status === 'passed' ? t('；{0} 前中心负责人未否决即生效', { 0: tv(m.veto_until) }) : ''}</p>}</>}
        {err && <p className="sub2" style={{ color: 'var(--bad)' }}>{err}</p>}
      </>}
    </section>
  </>;
}

function InquiryClose({ id, onDone }: { id: string; onDone: () => void }) {
  const [n, setN] = useState('');
  const [err, setErr] = useState('');
  return <><h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>{t('过问')} <span className="h3sub">{t('负责人说明情况和恢复计划，不表决；主持人记下结果')}</span></h3>
    <textarea rows={3} value={n} onChange={(e) => setN(e.target.value)} placeholder={t('负责人的说明、恢复计划、会上意见')} style={{ width: '100%' }} aria-label={t('过问结果')} />
    <div className="ir-acts"><button className="sm" onClick={() => rpc('close_inquiry', { id, note: n }).then(onDone).catch((e) => setErr((e as Error).message))}>{t('记下过问结果')}</button>{err && <span className="sub2" style={{ color: 'var(--bad)' }}>{err}</span>}</div></>;
}

// 联席会议名单（0288、0330）：表决权按名单判断，名单先录入、再「启用」；没启用或名单为空时暂按身份。
// 所有人可见，中心助理和中心负责人添加、移出、启用，每次变动记下谁、何时、原因
function Roster({ people, can, enabled, onChange }: { people: PeoplePick[]; can: boolean; enabled: boolean; onChange: () => void }) {
  const { data, reload } = useViews<{ r: RosterRow[] }>({ r: ['council_roster'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const cur = data.r.filter((x) => !x.removed_at).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const gone = data.r.filter((x) => x.removed_at).sort((a, b) => (b.removed_at ?? '').localeCompare(a.removed_at ?? ''));
  const reason = (label: string) => ({ name: 'r', label, type: 'area' as const });
  const state = !enabled ? tn('{0} 人，名单尚未启用：表决权暂按身份 Researcher、Rising Star、PI', { 0: cur.length })
    : cur.length === 0 ? t('名单已启用，但名单里没有人：表决权暂按身份 Researcher、Rising Star、PI，请加入成员')
    : tn('{0} 人，名单已启用，有表决权的成员按这份名单', { 0: cur.length });
  return (
    <section className="wb-sec"><h3>{t('联席会议名单')} <span className="h3sub">{state}</span></h3>
      {enabled && cur.length === 0 && <p className="msg warn">{t('名单已启用，但名单里没有人，表决权暂按身份判断。加入成员后即按名单。')}</p>}
      {can && <div className="ir-acts">
        <button className="sm ghost" onClick={() => setAct({ title: t('加入联席会议名单'), label: t('加入'), hint: t('章程第十四条：联席会议由全体博士研究生和博士后组成。先把成员逐个加入，全部加入后再点「启用名单」，录入期间不影响已开的表决。'),
          fields: [{ name: 'u', label: t('成员'), options: people.filter((p) => !cur.some((x) => x.user_id === p.id)).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]) }, reason(t('原因（不超过 200 字）'))],
          run: (v) => rpc('council_member_add', { user: v.u, reason: v.r }) })}>{t('加入成员')}</button>
        {!enabled ? <button className="sm" onClick={() => setAct({ title: t('启用联席会议名单'), label: t('启用'), hint: t('启用后表决权只按这份名单，不再按身份。有议题正在表决的，表决结束后才能启用。'),
          fields: [], run: () => rpc('council_roster_enable', { on: true }) })}>{t('启用名单')}</button>
          : <button className="sm ghost" onClick={() => setAct({ title: t('停用联席会议名单'), label: t('停用'), danger: true, hint: t('停用后表决权改为按身份 Researcher、Rising Star、PI，名单和记录保留。有议题正在表决的，表决结束后才能停用。'),
            fields: [], run: () => rpc('council_roster_enable', { on: false }) })}>{t('停用名单')}</button>}</div>}
      {cur.length === 0 ? <Empty>{t('名单里还没有人。')}</Empty> : <div className="scroll"><table className="wb-table"><thead><tr><th>{t('成员')}</th><th>{t('加入')}</th><th>{t('原因')}</th>{can && <th />}</tr></thead>
        <tbody>{cur.map((x) => <tr key={x.id}><td>{x.name}<span className="sub2">{x.rank_label}{x.active ? '' : t(' · 账号已停用')}</span></td><td>{day(x.added_at)}<span className="sub2">{x.added_by_name ?? '—'}</span></td><td className="wrap">{x.add_reason}</td>
          {can && <td><button className="sm ghost danger" onClick={() => setAct({ title: t('移出联席会议名单：{name}', { name: x.name }), label: t('移出'), danger: true, hint: t('移出后不再有表决权，记录保留。'),
            fields: [reason(t('原因（不超过 200 字）'))], run: (v) => rpc('council_member_remove', { user: x.user_id, reason: v.r }) })}>{t('移出')}</button></td>}</tr>)}</tbody></table></div>}
      {gone.length > 0 && <details><summary className="sub2">{tn('已移出的记录 {0} 条', { 0: gone.length })}</summary>
        <ul className="path-hist">{gone.map((x) => <li key={x.id}>{t('{name}：{0} 由 {1} 加入（{2}），{3} 由 {4} 移出（{5}）', { name: x.name, 0: day(x.added_at), 1: x.added_by_name ?? '—', 2: x.add_reason, 3: day(x.removed_at), 4: x.removed_by_name ?? '—', 5: x.remove_reason ?? '' })}</li>)}</ul></details>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(() => { reload(); onChange(); })} onClose={() => setAct(null)} />}
    </section>);
}

// 报联席会议备案：项目双选的试做期结论
function Filings() {
  const { data } = useViews<{ f: { id: string; project_name: string; user_name: string; rank_label: string; mentor_name: string; start_on: string; end_on: string; conclusion_label: string; conclusion: string; conclusion_note: string | null; concluded_at: string }[] }>({ f: ['trial_filing'] });
  if (!data || data.f.length === 0) return null;
  const rows = [...data.f].sort((a, b) => b.concluded_at.localeCompare(a.concluded_at));
  return <section className="wb-sec"><h3>{t('试做期结论备案')} <span className="h3sub">{t('项目双选的期满结论，指导人给出，报联席会议备案；结束参与的本人可以申诉')}</span></h3>
    <div className="scroll"><table className="wb-table"><thead><tr><th>{t('成员')}</th><th>{t('课题或研究单元')}</th><th>{t('指导人')}</th><th>{t('试做期')}</th><th>{t('结论')}</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td>{r.user_name}<span className="sub2">{r.rank_label}</span></td><td>{r.project_name}</td><td>{r.mentor_name}</td><td className="sub2">{day(r.start_on)} {t('至')} {day(r.end_on)}</td>
        <td><Badge tone={r.conclusion === 'end' ? 'bad' : r.conclusion === 'continue' ? 'ok' : 'warn'}>{r.conclusion_label}</Badge>{r.conclusion_note && <span className="sub2">{r.conclusion_note}</span>}</td></tr>)}</tbody></table></div></section>;
}

// 中心负责人特批：不经联席会议、不受登记日限制；记录全中心可见，每一次都在全员群通报
function Specials() {
  const { data, reload } = useViews<{ s: { id: string; seq: number; kind: 'tier' | 'biweekly'; project_code: string; project_name: string; owner_name: string | null; year: number | null; period: string | null;
      tier_name: string | null; tier_amount: string | null; reason: string; approved_by_name: string | null; approved_at: string }[];
    t: { id: string; code: string; name: string; layer: 'big' | 'paper' }[]; tiers: { id: string; year: number; name: string; amount: string; slots: number }[] }>(
    { s: ['special_approval'], t: ['special_targets'], tiers: ['budget_tier'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const can = data.t.length > 0;
  if (!can && data.s.length === 0) return null;
  const opt = (layer: string) => data.t.filter((x) => x.layer === layer).sort((a, b) => a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}`]);
  const reason = { name: 'r', label: t('理由（在全员群通报）'), type: 'area' as const };
  return (
    <section className="wb-sec"><h3>{t('中心负责人特批')} <span className="h3sub">{t('中心负责人的权限，不经联席会议、不受登记日限制；每一次都写明理由，在全员群通报')}</span></h3>
      {can && <div className="ir-acts">
        <button className="sm ghost" onClick={() => setAct({ title: t('特批课题档次'), label: t('特批'), hint: t('直接定当年档次，占该档次的名额；年度预算已下达的，同时下达课题当年额度。不列入联席会议议程。'),
          fields: [{ name: 'p', label: t('课题'), options: opt('big') }, { name: 't', label: t('档次'), options: [...data.tiers].sort((a, b) => b.year - a.year || Number(a.amount) - Number(b.amount)).map((x): [string, string] => [x.id, t('{year} 年度 {name}，{0} 元，{slots} 个名额', { year: x.year, name: x.name, 0: Number(x.amount).toLocaleString(LOCALE), slots: x.slots })]) }, reason],
          run: (v) => rpc('special_tier', { project: v.p, year: data.tiers.find((x) => x.id === v.t)?.year, tier: v.t, reason: v.r }) })}>{t('特批课题档次')}</button>
        <button className="sm ghost" onClick={() => setAct({ title: t('特批双周表登记'), label: t('特批'), hint: t('准许该研究单元在本期登记日之外登记本期的双周表，并从本期起计登记。'),
          fields: [{ name: 'p', label: t('研究单元'), options: opt('paper') }, reason], run: (v) => rpc('special_biweekly', { unit: v.p, reason: v.r }) })}>{t('特批双周表登记')}</button></div>}
      {data.s.length === 0 ? <Empty>{t('还没有特批。')}</Empty> : <div className="scroll"><table className="wb-table"><thead><tr><th>{t('编号')}</th><th>{t('事项')}</th><th>{t('理由')}</th><th>{t('时间')}</th></tr></thead>
        <tbody>{[...data.s].sort((a, b) => b.seq - a.seq).map((x) => <tr key={x.id}><td>{x.seq}</td>
          <td className="wrap">{x.kind === 'tier' ? t('{project_code} {project_name}：{year} 年度「{tier_name}」，{0} 元', { project_code: x.project_code, project_name: x.project_name, year: x.year, tier_name: x.tier_name, 0: Number(x.tier_amount ?? 0).toLocaleString(LOCALE) }) : t('{project_code} {project_name}：登记 {0} 一期双周表', { project_code: x.project_code, project_name: x.project_name, 0: day(x.period) })}
            <span className="sub2">{t('负责人')} {x.owner_name ?? '—'}</span></td><td className="wrap">{x.reason}</td><td>{day(x.approved_at)}</td></tr>)}</tbody></table></div>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>);
}
