import { useState } from 'react';
import { useViews, type Me } from './api';
import { day } from './base';
import { Empty, Fold, Group, ListRow, Loading, Page, PageHeader, SectionHead, Status, toneOf } from './native/kit';
import { FileIcon, NextIcon } from './native/icons';
import { t, tn, LOCALE } from './i18n';

// 联席会议已取消（0713）：这里只留历史。议题页（/motion/<编号>）、以前各场会上议过的议题，都只读
export interface Motion { id: string; seq: number; mtype: 'main' | 'amend' | 'reconsider' | 'procedural' | 'inquiry'; category: string; title: string; body: string; link: string | null;
  parent_id: string | null; parent_seq: number | null; parent_title: string | null; proposer_name: string | null; seconder_name: string | null; subject_names: string[]; recused_names: string[];
  threshold: 'majority' | 'two_thirds' | 'abs_majority'; ballot: 'open' | 'secret'; ref_kind: string | null; auto: boolean; online: boolean;
  status: 'proposed' | 'seconded' | 'voting' | 'passed' | 'failed' | 'vetoed' | 'effective' | 'withdrawn'; meeting_id: string | null;
  yes: number | null; no: number | null; abstain: number | null; eligible: number | null; note: string | null; decided_note: string | null; director_decision: 'accepted' | 'declined' | null;
  decided_at: string | null; veto_reason: string | null; effective_at: string | null; body_prev: string | null; created_at: string; my_vote: 'yes' | 'no' | 'abstain' | null }
interface Progress { id: string; motion_id: string; state_label: string; progress: string; plan: string | null; by_name: string | null; at: string }

export const CAT: Record<string, string> = { research: t('研究方向与项目'), unit: t('研究单元'), topic: t('课题立项与延续'), path: t('成长主线认定'), budget: t('预算'), assessment: t('考核推荐'), personnel: t('人员推荐'), removal: t('建议退组'), rules: t('修订规则'), other: t('其他'), procedure: t('程序') };
// 正则按轮转规则提出的免去助理岗位议题类别记为 personnel，显示为「免去岗位」
export const catLabel = (m: { category: string; ref_kind?: string | null }): string => (m.ref_kind === 'assist_removal' ? t('免去岗位') : CAT[m.category]);
const TYPE: Record<Motion['mtype'], string> = { main: t('议题'), amend: t('修正案'), reconsider: t('复议'), procedural: t('程序动议'), inquiry: t('过问') };
const ST: Record<Motion['status'], [string, string]> = { proposed: ['', t('未表决')], seconded: ['', t('未表决')], voting: ['', t('未表决')], passed: ['ok', t('通过')],
  failed: ['bad', t('未通过')], vetoed: ['bad', t('被否决')], effective: ['ok', t('已生效')], withdrawn: ['', t('已撤回')] };
const CHOICE: Record<string, string> = { yes: t('同意'), no: t('反对'), abstain: t('弃权') };
export const motionNo = (m: Motion) => t('第 {seq} 号{0}', { seq: m.seq, 0: m.mtype === 'main' ? '' : TYPE[m.mtype] });
export const motionStatus = (m: Motion) => m.mtype === 'inquiry' ? (m.status === 'effective' ? t('已过问') : t('已撤下')) : ST[m.status][1];
const tv = (v: string | null) => (v ? new Date(v).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

// inline：在「决定 › 历史决议」右边显示，标题由那一页写
export function MotionPage({ id, inline }: { id: string; me: Me; inline?: boolean }) {
  const { data, error } = useViews<{ ms: Motion[]; ballot: { motion_id: string; name: string; choice: string }[]; prog: Progress[]; dec: { id: string; from_motion: string | null }[] }>(
    { ms: ['council_motion'], ballot: ['council_ballot', { motion_id: id }], prog: ['motion_progress', { motion_id: id }], dec: ['center_decision'] }, id);
  const [prev, setPrev] = useState(false);
  if (!data) return <Loading error={error} />;
  const m = data.ms.find((x) => x.id === id);
  if (!m) return <Empty>{t('议题不存在。')}</Empty>;
  const kids = data.ms.filter((x) => x.parent_id === m.id).sort((a, b) => a.seq - b.seq);
  const hist = data.prog.filter((x) => x.motion_id === id).sort((a, b) => b.at.localeCompare(a.at));
  const dec = data.dec.find((x) => x.from_motion === id);
  const LINK = 'text-brand hover:underline', body = 'rounded-xl bg-card px-4 py-4 text-body leading-relaxed break-words whitespace-pre-wrap ring-1 ring-sep';
  const inner = <>
    <p className="text-sub text-muted-foreground">{TYPE[m.mtype]}{m.parent_id && <> {t('· 针对')} <a className={LINK} href={`#/decide/history/${m.parent_id}`}>{tn('第 {parent_seq} 号「{parent_title}」', { parent_seq: m.parent_seq, parent_title: m.parent_title })}</a></>} · {catLabel(m)} · {t('提案人 {0}', { 0: m.proposer_name ?? t('正则') })} · {day(m.created_at)}
      {m.seconder_name ? t(' · {seconder_name} 附议', { seconder_name: m.seconder_name }) : ''}{m.subject_names.length ? t(' · 涉及 {0}（不参加投票）', { 0: m.subject_names.join(t('、')) }) : ''}{m.recused_names.length ? t(' · 回避 {0}', { 0: m.recused_names.join(t('、')) }) : ''}</p>
    <section><SectionHead note={m.effective_at && t('{0} 生效', { 0: tv(m.effective_at) })} actions={<Status tone={toneOf(ST[m.status][0])}>{motionStatus(m)}</Status>}>{t('结果')}</SectionHead>
      <div className="space-y-2 rounded-xl bg-card px-4 py-4 text-body break-words ring-1 ring-sep empty:hidden">
        {m.yes != null && <p>{tn('同意 {yes}，反对 {no}，弃权 {abstain}（可以投票的 {eligible} 人）', { yes: m.yes, no: m.no, abstain: m.abstain, eligible: m.eligible })}</p>}
        {m.note && <p>{m.note}{dec && <> <a className={`inline-flex items-center gap-1 ${LINK}`} href={`#/decide/${dec.id}`}>{t('看决定')}<NextIcon aria-hidden className="size-4" /></a></>}</p>}
        {m.veto_reason && <p>{t('否决理由：')}{m.veto_reason}</p>}
        {m.decided_note && <p>{m.mtype === 'inquiry' ? t('过问结果') : t('中心负责人说明')}{t('：')}{m.decided_note}</p>}
        {m.director_decision && <p>{t('中心负责人决定：')}{m.director_decision === 'accepted' ? t('同意') : t('不予采纳')}</p>}
        {data.ballot.length > 0 && <p className="text-sub text-muted-foreground">{data.ballot.map((b) => `${b.name} ${CHOICE[b.choice]}`).join(t('、'))}</p>}
        {m.my_vote && <p className="text-sub text-muted-foreground">{t('我的票：')}{CHOICE[m.my_vote]}</p>}
      </div>
    </section>
    {hist.length > 0 && <section><SectionHead>{t('执行进度')}</SectionHead><Group>{hist.map((x) => <div key={x.id} className="space-y-1 border-b border-sep px-4 py-3 text-body last:border-b-0">
      <p className="text-small text-muted-foreground">{tv(x.at)} · {x.by_name ?? '—'} · {x.state_label}</p>
      <p className="break-words whitespace-pre-wrap">{t('进展：')}{x.progress}</p>{x.plan && <p className="break-words whitespace-pre-wrap">{t('下一步：')}{x.plan}</p>}</div>)}</Group></section>}
    <section><SectionHead>{t('提案')}</SectionHead>
      <div className={body}>{m.body}</div>
      {m.link && <p className="mt-3 px-1"><a className={`inline-flex min-h-11 items-center gap-2 text-sub md:min-h-0 ${LINK}`} href={m.link} target="_blank" rel="noreferrer"><FileIcon aria-hidden className="size-4" />{t('打开附件')}</a></p>}
      {m.body_prev && <Group className="mt-3"><Fold title={t('修正前的文本')} open={prev} onToggle={() => setPrev(!prev)}><p className="px-4 pb-4 text-body leading-relaxed break-words whitespace-pre-wrap">{m.body_prev}</p></Fold></Group>}</section>
    {kids.length > 0 && <section><SectionHead note={<>{kids.length} {t('份')}</>}>{t('修正案与复议')}</SectionHead>
      <Group>{kids.map((k) => <ListRow key={k.id} href={`#/decide/history/${k.id}`} title={`${motionNo(k)} ${k.title}`} sub={k.proposer_name} value={motionStatus(k)} />)}</Group></section>}
  </>;
  return inline ? inner : <Page><PageHeader crumb={<><a className="hover:text-brand" href="#/decide/history">{t('历史决议')}</a> / {motionNo(m)}</>} title={m.title} />{inner}</Page>;
}

// 以前的联席会议：会议现场页列出那一场议过的议题
export function PastCouncil({ meetingId }: { meetingId: string }) {
  const { data } = useViews<{ ms: Motion[] }>({ ms: ['council_motion'] });
  const rows = (data?.ms ?? []).filter((m) => m.meeting_id === meetingId).sort((a, b) => a.seq - b.seq);
  return <section className="col-span-full"><SectionHead note={rows.length ? t('{0} 项', { 0: rows.length }) : undefined}>{t('议过的议题')}</SectionHead>
    {rows.length === 0 ? <Empty>{t('没有记录。')}</Empty> : <Group>{rows.map((m) => <ListRow key={m.id} href={`#/motion/${m.id}`} title={`${motionNo(m)} ${m.title}`} value={motionStatus(m)} />)}</Group>}</section>;
}
