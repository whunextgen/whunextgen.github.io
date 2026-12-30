import { useState } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from './api';
import { day, money } from './base';
import { type Act, ActHost, Button, Empty, Group, Loading, Page, PageHeader, SectionHead, Status, Tag, toneOf } from './native/kit';
import { DoneIcon } from './native/icons';
import { t, tn } from './i18n';

// 学期成员考核（进展小组、合作者评价、匿名短评、改进目标）
interface Review { id: string; term: string; user_id: string; user_name: string; rank_label: string; track: 'group' | 'collab'; status: 'open' | 'voting' | 'leave_pending' | 'done';
  conclusion: string | null; conclusion_label: string | null; opinion: string | null; goals: string | null; goals_due: string | null; goals_met: boolean | null; goals_note: string | null;
  drafted_by_name: string | null; defense: string | null; decided_note: string | null; reviewers: { id: string; name: string; signed: boolean }[];
  am_reviewer: boolean; i_signed: boolean; mine: boolean; can_comment: boolean; my_comment: string | null; comment_count: number; comments: string[] | null;
  motion_id: string | null; motion_seq: number | null; prev_conclusion: string | null; prev_goals_met: boolean | null; can_decide: boolean; can_chair: boolean }
interface Record_ { id: string; term_from: string; term_to: string; units: string | null; path_done: number; path_titles: string | null; snapshots: number; queries: number; queries_raised: number;
  spent: string; spent_count: number; lecture_total: number; lecture_ok: number; seminar_total: number; seminar_ok: number }

const REV: Record<Review['status'], [string, string]> = { open: ['warn', t('审阅中')], voting: ['warn', t('待中心负责人决定')], leave_pending: ['warn', t('待中心负责人决定')], done: ['ok', t('已办结')] };
const plus = (n: number) => new Date(Date.now() + n * 864e5 + 8 * 3600e3).toISOString().slice(0, 10);
const LAB = { normal: t('正常'), improve: t('需改进'), leave: t('建议退组') } as Record<string, string>;

export function MembersPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ rev: Review[]; rec: Record_[]; people: PeoplePick[] }>({ rev: ['term_review'], rec: ['term_record'], people: ['people_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  // 考核人须为 Researcher 及以上，且不是被考核人本人（#76）
  const reviewerPick = (self: string) => [...data.people].filter((p) => p.id !== self && ['researcher', 'rising_star', 'pi', 'director'].includes(p.rank ?? '')).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const isDirector = me.role === 'director';
  const chair = data.rev.some((r) => r.can_chair) || isDirector || me.perms.includes('budget.evaluate');
  const recOf = (id: string) => data.rec.find((x) => x.id === id);
  const curTerm = data.rev.map((r) => r.term).sort().pop();
  const rows = data.rev.filter((r) => r.term === curTerm);

  const reviewerAct = (r: Review): Act => ({ title: t('{0}：{user_name}', { 0: r.track === 'group' ? t('登记进展小组') : t('指定合作者'), user_name: r.user_name }), label: t('登记'),
    hint: r.track === 'group' ? t('进展小组由两名成员组成（Researcher 及以上）。本人、与本人有私人关系的不担任。') : t('由合作的 Researcher 及以上成员评价，默认取本人所在研究单元的负责人。本人、与本人有私人关系的不担任。'),
    fields: [{ name: 'a', label: t('考核人一'), options: reviewerPick(r.user_id), value: r.reviewers[0]?.id ?? '' }, { name: 'b', label: r.track === 'group' ? t('考核人二') : t('考核人二（选填）'), options: reviewerPick(r.user_id), value: r.reviewers[1]?.id ?? '', required: r.track === 'group' },
      { name: 'ok', label: t('考核人与本人没有私人关系'), type: 'check', value: 'false' }],
    run: (v) => rpc('set_term_reviewers', { id: r.id, users: [v.a, v.b].filter(Boolean), no_conflict: v.ok === 'true' }) });
  const draftAct = (r: Review): Act => ({ title: t('出具意见：{user_name}', { user_name: r.user_name }), label: t('起草并签署'),
    hint: <>{tn('依据下面汇总的记录和合作者匿名短评，不要求本人另写总结。需改进的，写明与本人商定的两个月改进目标。{0}建议退组的，由中心负责人决定，同意退组之前，中心负责人先和本人谈一次 1v1。改了意见，另一人的签署作废。', { 0: r.track === 'group' ? t('进展小组两人都签署后，由中心负责人决定。') : t('正常、需改进的签署后即办结；') })}</>,
    fields: [{ name: 'c', label: t('结论'), options: [['normal', t('正常')], ['improve', t('需改进')], ['leave', t('建议退组')]], value: r.conclusion ?? '' }, { name: 'o', label: t('意见'), type: 'area', value: r.opinion ?? '' },
      { name: 'g', label: t('改进目标（需改进的填）'), type: 'area', required: false, value: r.goals ?? '' }, { name: 'd', label: t('改进期限（需改进的填，约两个月）'), type: 'date', required: false, value: r.goals_due ?? plus(60) }],
    run: (v) => rpc('draft_term_review', { id: r.id, conclusion: v.c, opinion: v.o, goals: v.c === 'improve' ? v.g : null, goals_due: v.c === 'improve' ? v.d : null }) });

  const RevCard = ({ r }: { r: Review }) => { const rc = recOf(r.id); return (
    <div className="space-y-2 border-b border-sep px-4 py-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><p className="min-w-0 flex-1 basis-full text-body md:basis-0"><b className="font-semibold">{r.user_name}</b>{tn('（{rank_label}）· {0}：', { rank_label: r.rank_label, 0: r.track === 'group' ? t('进展小组') : t('合作者评价') })}{r.reviewers.length ? r.reviewers.map((x, i) => <span key={x.id}>{i > 0 && t('、')}{x.name}{x.signed && <DoneIcon role="img" aria-label={t('已签署')} className="ml-1 inline size-4 align-text-bottom text-ok" />}</span>) : t('未指定')}</p>
        {r.conclusion_label && r.status !== 'open' && <Tag>{r.conclusion_label}</Tag>}<Status tone={toneOf(REV[r.status][0])}>{REV[r.status][1]}</Status></div>
      {r.prev_conclusion && <div className="text-sub text-muted-foreground">{t('上学期：')}{LAB[r.prev_conclusion]}{r.prev_conclusion === 'improve' ? (r.prev_goals_met == null ? t('，改进目标未记录') : r.prev_goals_met ? t('，改进目标已达成') : t('，改进目标未达成')) : ''}</div>}
      {rc && <div className="text-sub break-words text-muted-foreground">{tn('记录（{0} 至 {1}）：研究单元 {2}；阶段稿署名 {snapshots} 次； 入队回应质疑 {queries} 条，提出质疑 {queries_raised} 条；主线完成 {path_done} 项{3}；周日讲座签到 {lecture_ok} / {lecture_total} 次，主题研讨会签到 {seminar_ok} / {seminar_total} 次； 支出申请 {spent_count} 笔', { 0: day(rc.term_from), 1: day(rc.term_to), 2: rc.units ?? t('无'), snapshots: rc.snapshots, queries: rc.queries, queries_raised: rc.queries_raised, path_done: rc.path_done, 3: rc.path_titles ? t('（{path_titles}）', { path_titles: rc.path_titles }) : '', lecture_ok: rc.lecture_ok, lecture_total: rc.lecture_total, seminar_ok: rc.seminar_ok, seminar_total: rc.seminar_total, spent_count: rc.spent_count })} {money(rc.spent)}</div>}
      {r.comments && <div className="text-sub break-words text-muted-foreground">{tn('合作者匿名短评 {length} 条：', { length: r.comments.length })}{r.comments.length ? r.comments.map((c, i) => <span key={i}>{i ? t('；') : ''}{tn('「{c}」', { c })}</span>) : t('暂无')}</div>}
      {!r.comments && r.comment_count > 0 && <div className="text-sub break-words text-muted-foreground">{tn('已收到合作者匿名短评 {comment_count} 条', { comment_count: r.comment_count })}</div>}
      {r.opinion && <div className="text-sub break-words text-muted-foreground">{tn('意见（{drafted_by_name} 起草）：', { drafted_by_name: r.drafted_by_name })}{r.opinion}</div>}
      {r.goals && <div className="text-sub break-words text-muted-foreground">{tn('改进目标（{0} 前）：', { 0: day(r.goals_due) })}{r.goals}{r.goals_met != null && <>{t('。')}{r.goals_met ? t('已达成') : t('未达成')}{r.goals_note ? t('：{goals_note}', { goals_note: r.goals_note }) : ''}</>}</div>}
      {r.defense && <div className="text-sub break-words text-muted-foreground">{t('本人书面申辩：')}{r.defense}</div>}
      {r.decided_note && <div className="text-sub break-words text-muted-foreground">{r.decided_note}</div>}
      <div className="flex flex-wrap gap-2 pt-1 empty:hidden">
        {r.can_chair && r.status === 'open' && <Button size="sm" onClick={() => setAct(reviewerAct(r))}>{r.reviewers.length ? t('更换考核人') : r.track === 'group' ? t('登记进展小组') : t('指定合作者')}</Button>}
        {r.am_reviewer && r.status === 'open' && <Button size="sm" kind="primary" onClick={() => setAct(draftAct(r))}>{r.conclusion ? t('修改意见') : t('出具意见')}</Button>}
        {r.am_reviewer && r.status === 'open' && r.conclusion && !r.i_signed && <Button size="sm" kind="primary" onClick={() => setAct({ title: t('签署：{user_name}', { user_name: r.user_name }), label: t('签署'), hint: t('结论：{conclusion_label}。签署后{0}。', { conclusion_label: r.conclusion_label, 0: r.track === 'group' || r.conclusion === 'leave' ? t('两人都签署的，由中心负责人决定') : t('即办结') }), fields: [], run: () => rpc('sign_term_review', { id: r.id }) })}>{t('签署')}</Button>}
        {r.can_comment && <Button size="sm" onClick={() => setAct({ title: t('匿名短评：{user_name}', { user_name: r.user_name }), label: t('提交'), hint: t('合作者短评只给考核人和秘书岗看，不显示作者；考核意见出具之前可以修改。三百字以内，写具体的事。'), fields: [{ name: 'b', label: t('短评'), type: 'area', value: r.my_comment ?? '' }],
          run: (v) => rpc('write_term_comment', { id: r.id, body: v.b }) })}>{r.my_comment ? t('修改短评') : t('写匿名短评')}</Button>}
        {r.mine && r.status === 'voting' && !r.defense && r.conclusion === 'improve' && <Button size="sm" onClick={() => setAct({ title: t('书面申辩'), label: t('提交'), hint: t('书面申辩只有一次，附在材料后，由中心负责人决定时一并看。'), fields: [{ name: 't', label: t('申辩'), type: 'area' }], run: (v) => rpc('defend_term_review', { id: r.id, text: v.t }) })}>{t('书面申辩')}</Button>}
        {r.am_reviewer && r.status === 'done' && r.conclusion === 'improve' && r.goals_met == null && <Button size="sm" onClick={() => setAct({ title: t('改进目标：{user_name}', { user_name: r.user_name }), label: t('记录'), fields: [{ name: 'm', label: t('是否达成'), options: [['true', t('已达成')], ['false', t('未达成')]] }, { name: 'n', label: t('说明（选填）'), required: false }],
          run: (v) => rpc('check_term_goals', { id: r.id, met: v.m === 'true', note: v.n || null }) })}>{t('记录改进目标')}</Button>}
        {r.can_decide && <Button size="sm" kind="primary" href={`#/decide/${r.id}`}>{t('去决定')}</Button>}
      </div></div>); };

  const mineRev = rows.filter((r) => r.mine);
  const todo = rows.filter((r) => !r.mine && (r.am_reviewer && r.status === 'open' || r.can_comment || r.can_decide));
  const rest = [...rows].filter((r) => !mineRev.includes(r) && !todo.includes(r)).sort((a, b) => a.user_name.localeCompare(b.user_name, 'zh'));
  const sec = (title: string, note: string, list: Review[]) => <section><SectionHead note={note}>{title}</SectionHead><Group>{list.map((r) => <RevCard key={r.id} r={r} />)}</Group></section>;
  return (
    <Page>
      <PageHeader title={t('考核')} actions={<>
        <Button href="#/recruit">{t('推荐新人加入')}</Button>
        {chair && <Button kind="primary" main onClick={() => setAct({ title: t('发起本学期成员考核'), label: t('发起'), hint: t('本学期在册的 Intern、Assistant、Researcher、Rising Star 每人一条；Intern、Assistant 默认由所在研究单元的负责人评价，进展小组另行登记。已发起的不重复。'), fields: [],
          run: () => rpc('open_term_review', {}) })}>{t('发起本学期考核')}</Button>}</>} />
      <p className="max-w-prose text-sub text-muted-foreground">{t('每学期组织一次成员考核，依据成长主线、研究单元名单、支出和出勤记录，以及合作者匿名短评，不另写总结。Researcher、Rising Star 由进展小组两人审阅，出具意见后由中心负责人决定；Intern、Assistant 由合作的 Researcher 及以上成员评价，签署即办结。结论分正常、需改进、建议退组；需改进的商定两个月的改进目标；建议退组的由中心负责人决定，本人可以书面申辩一次。')}</p>
      {rows.length === 0 ? <div className="mt-6"><Empty>{t('本学期的成员考核尚未发起。')}</Empty></div> : <>
        {mineRev.length > 0 && sec(t('我的考核'), `${curTerm} ${t('学期')}`, mineRev)}
        {todo.length > 0 && sec(t('待我办理'), t('出具意见、写匿名短评或决定'), todo)}
        <section><SectionHead note={<>{rows.length} {t('人；Researcher 及以上和秘书岗看得到全部；合作者只看到可写短评的')}</>}>{curTerm} {t('学期全部')}</SectionHead>
          {rest.length > 0 && <Group>{rest.map((r) => <RevCard key={r.id} r={r} />)}</Group>}</section>
      </>}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </Page>
  );
}
