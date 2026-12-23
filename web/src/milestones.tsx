import { useState, type ReactNode } from 'react';
import { aldineForm, aldineErrText } from './aldine';
import { list, postForm, rpc, useViews, type Achievement, type Me, type Milestone, type MilestoneKind, type Project, type ProjectMember } from './api';
import { ActionDialog, Badge, Empty, day, today, type Field } from './ui';
import { SUB_STATUS } from './review';
import { unitHref } from './unitBasics';
import { t, tn } from './i18n';
import { topicHref } from './nav';

// 里程碑与成果（0303）。研究单元只有三个状态；投稿、评审、录用、发表都是迭代时间线上可重复的点。
// 投稿点就是投稿登记（submission）的那一轮：登记投稿、登记评审、改投稿状态都会自动打点，打点也会改投稿登记，两边是同一份数据。
// 平行投稿报备挂在投稿点下，论文支持挂在成果下，组内宣传只放入口链接（第 6 步另做）。录用后铸造实际币不在这里，见研究单元页「资源」里的成果等级。

export const KIND: Record<MilestoneKind, string> = { kickoff: t('开题'), draft: t('完整稿'), submit: t('投稿'), review: t('评审结果'), reject: t('被拒'), withdraw: t('撤稿'), accept: t('录用'), publish: t('发表') };
const TONE: Partial<Record<MilestoneKind, string>> = { submit: 'warn', reject: 'bad', accept: 'ok', publish: 'ok' };
export const kindText = (m: { kind: MilestoneKind; desk: boolean }) => (m.kind === 'reject' && m.desk ? t('被拒（桌拒）') : KIND[m.kind]);
export const KindBadge = ({ m }: { m: { kind: MilestoneKind; desk: boolean } }) => <Badge tone={TONE[m.kind]}>{kindText(m)}</Badge>;
// 期次两周一期，自 2026-11-23 起为第 1 期（与迭代历史同一口径）；更早的不编期次
const periodNo = (p: string) => Math.round((Date.parse(`${day(p)}T00:00:00Z`) - Date.parse('2026-11-23T00:00:00Z')) / (14 * 864e5)) + 1;
const when = (m: Milestone) => m.on_date ? day(m.on_date) : t('日期未登');
export const periodText = (m: Milestone) => (m.period_start && day(m.period_start) >= '2026-11-23' ? tn('第 {n} 期', { n: periodNo(m.period_start) }) : '');
export const cycleText = (m: { venue: string | null; cycle: string | null }) => [m.venue, m.cycle ? day(m.cycle).slice(0, 7) : null].filter(Boolean).join(' ');
export const sortDesc = (a: Milestone, b: Milestone) => day(b.sort_on).localeCompare(day(a.sort_on)) || b.kind_ord - a.kind_ord || b.created_at.localeCompare(a.created_at);
export const linkOf = (a: Achievement) => a.link ?? (a.doi ? `https://doi.org/${a.doi}` : null);

export type Act = { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> };
export interface Report { id: string; seq: number; status: string; status_label: string; project_name: string; partner: string; milestone_id: string | null; mine: boolean }
export interface PaperPostRow { id: string; seq: number; title: string | null; hf_id: string; status: string; status_label: string; achievement_id: string | null; support_count: number }
// 0319：按成果查已关联的组内宣传（api.promotion_of_achievement）
export interface PromoRow { id: string; seq: number; achievement_id: string; status: string; status_label: string; channels_label: string }
export interface Snap { id: string; seq: number; period_start: string }

// 打点用的表单：按类型给不同的几项
const NEW_HINT: Record<MilestoneKind, string> = {
  kickoff: t('开题：研究问题定下来、开始做的那一天。可以挂上那一期的阶段稿。'),
  draft: t('完整稿：第一次有了能投出去的完整稿。可以挂上那一期的阶段稿。'),
  submit: t('投稿点就是登记一轮投稿：会议、轮次、题目照投稿登记填，登记后评审和分数在下面「投稿与评审」里逐轮登记。重投的另登一轮。'),
  review: t('评审结果出来了。分数和评审原文在下面「投稿与评审」里逐位登记；这里只记哪天出的。'),
  reject: t('被拒（含桌拒，即未送审退回）。那一轮投稿的状态随之改为未录用或未送审退回。'),
  withdraw: t('撤稿。那一轮投稿的状态随之改为已撤稿。'),
  accept: t('录用。登记后自动生成一条成果；同一篇之后发表，再登「发表」补全，不另起一条。没有登记投稿的（如期刊），填去向和题目。'),
  publish: t('发表（正式出版、上线）。已经有录用生成的成果的，选它补全；没有的另起一条成果。'),
};

// 打点、修改的表单和接口调用：研究单元页（原生）和旧页共用
export function milestoneAct({ unit, kind, subs, snaps, achievements, cur, sub }: { unit: Project; kind: MilestoneKind; subs: Milestone[]; snaps: Snap[]; achievements: Achievement[]; cur?: Milestone; sub?: string }): Act {
  const snapOpts: [string, string][] = [['', t('不挂')], ...[...snaps].sort((a, b) => b.seq - a.seq).map((s): [string, string] => [s.id, t('第 {seq} 次阶段稿 · {0}', { seq: s.seq, 0: day(s.period_start) })])];
  const subOpts: [string, string][] = subs.filter((m) => m.kind === 'submit' && m.submission_id).sort(sortDesc)
    .map((m): [string, string] => [m.submission_id!, `${cycleText(m)} · ${m.submission_title ?? ''}${m.relation === 'prior' ? t('（前作）') : ''}`]);
  const base: Field[] = [{ name: 'on', label: t('日期'), type: 'date', value: cur?.on_date ? day(cur.on_date) : cur ? '' : today(), required: !cur }];
  const tail: Field[] = [{ name: 'snapshot', label: t('挂哪一期的阶段稿（选填）'), value: cur?.snapshot_id ?? '', options: snapOpts, required: false },
    { name: 'note', label: t('备注（选填）'), type: 'area', value: cur?.note ?? '', required: false }];
  let fields: Field[];
  if (cur) {
    fields = [...base, ...(cur.submission_id ? [] : [{ name: 'venue', label: t('会议或期刊'), value: cur.venue ?? '', required: false } as Field]),
      ...(cur.kind === 'reject' && !cur.submission_id ? [{ name: 'desk', label: t('桌拒（未送审退回）'), type: 'check', value: String(cur.desk) } as Field] : []), ...tail];
  } else if (kind === 'submit') {
    fields = [...base, { name: 'venue', label: t('会议或期刊，如 ACL ARR、ICLR、NeurIPS') }, { name: 'cycle', label: t('轮次所在的年月'), type: 'month' }, { name: 'title', label: t('稿件题目') },
      { name: 'number', label: t('投稿编号（没有就空着）'), type: 'number', required: false }, { name: 'link', label: t('OpenReview 帖子链接（没有就空着）'), required: false },
      { name: 'scale', label: t('总评的分制'), value: '5', options: [['5', t('5 分制（ACL ARR 等）')], ['6', t('6 分制（NeurIPS 等）')], ['10', t('10 分制（ICLR、ICML 等）')]] }, ...tail];
  } else if (kind === 'review' || kind === 'reject' || kind === 'withdraw') {
    fields = [...base, { name: 'submission', label: t('哪一轮投稿'), value: sub ?? subOpts[0]?.[0] ?? '', options: subOpts },
      ...(kind === 'reject' ? [{ name: 'desk', label: t('桌拒（未送审退回）'), type: 'check', value: 'false' } as Field] : []), ...tail];
  } else if (kind === 'accept') {
    fields = [...base, { name: 'submission', label: t('哪一轮投稿（没有登记投稿的选「没有」）'), value: sub ?? subOpts[0]?.[0] ?? '', options: [...subOpts, ['', t('没有，直接填去向和题目')]], required: false },
      { name: 'venue', label: t('会议或期刊（没有登记投稿的必填）'), required: false }, { name: 'title', label: t('题目（没有登记投稿的必填）'), required: false },
      { name: 'link', label: t('论文链接或 DOI（选填）'), required: false }, ...tail];
  } else if (kind === 'publish') {
    const open = achievements.filter((a) => !a.publish_id);
    fields = [...base, { name: 'achievement', label: t('发表的是哪项成果'), value: open[0]?.id ?? '', options: [...open.map((a): [string, string] => [a.id, `${a.title}${a.venue ? ` · ${a.venue}` : ''}`]), ['', t('新的一项（没有录用记录）')]], required: false },
      { name: 'venue', label: t('发表在哪里（会议、期刊；选填，填了即更新成果的去向）'), required: false }, { name: 'title', label: t('题目（新的一项必填）'), required: false },
      { name: 'link', label: t('论文链接或 DOI（选填）'), required: false }, ...tail];
  } else {
    fields = [...base, ...tail];
  }
  const title = cur ? t('修改：{0} · {1}', { 0: kindText(cur), 1: cur.on_date ? day(cur.on_date) : t('日期未登') }) : t('打点：{0}', { 0: KIND[kind] });
  return { title, hint: cur ? t('只改日期、挂的阶段稿和备注；会议、轮次、题目跟着投稿登记，在下面「投稿与评审」里改。类型不能改，登错了删掉重打。') : NEW_HINT[kind],
    fields, submitLabel: cur ? t('保存') : t('打点'),
    run: (v) => rpc('milestone_save', {
      id: cur?.id ?? null, project_id: unit.id, kind: cur ? null : kind, on: v.on || null, venue: v.venue || null, cycle: v.cycle || null,
      submission_id: v.submission || null, snapshot_id: v.snapshot || null, note: v.note || null, title: v.title || null,
      number: v.number || null, link: v.link || null, scale: v.scale || null, desk: v.desk === 'true' ? true : v.desk === 'false' ? false : null, achievement_id: v.achievement || null,
    }) };
}

export function MilestoneDialog({ onClose, onDone, ...p }: Parameters<typeof milestoneAct>[0] & { onClose: () => void; onDone: () => void }) {
  const a = milestoneAct(p);
  return <ActionDialog title={a.title} hint={a.hint} fields={a.fields} submitLabel={a.submitLabel} onClose={onClose} onSubmit={(v) => a.run(v).then(onDone)} />;
}

export const milestoneDelAct = (m: Milestone): Act => ({ title: t('删除：{0}', { 0: kindText(m) }), danger: true, submitLabel: t('删除'), fields: [],
    hint: m.submission_id && ['reject', 'accept', 'withdraw'].includes(m.kind) ? t('那一轮投稿的状态随之改回在审。录用点删掉后，只靠它的成果一并删掉；已经登了发表的成果留下。') : m.kind === 'publish' ? t('只靠这个发表点的成果一并删掉；有录用点的成果留下。') : t('删掉这个点，不能恢复。'),
    run: () => rpc('milestone_delete', { id: m.id }) });

// 修改成果：作者从负责人和名单里选
export function achievementAct(a: Achievement, unit: Project, members: ProjectMember[]): Act {
  const people = (): [string, string][] => {
    const m = new Map<string, string>(); if (unit.owner_id) m.set(unit.owner_id, unit.owner_name ?? t('负责人'));
    for (const x of members) if (x.user_id) m.set(x.user_id, x.user_name + (x.left_on ? t('（已离开）') : ''));
    return [...m.entries()];
  };
  return { title: t('修改成果'), submitLabel: t('保存'),
    hint: t('作者从负责人和名单里选，按点选的先后排署名顺序；中心以外的作者照署名另写。链接和 DOI 选填。'),
    fields: [{ name: 'title', label: t('题目'), value: a.title }, { name: 'venue', label: t('会议或期刊'), value: a.venue ?? '', required: false },
      { name: 'year', label: t('年份'), type: 'number', value: a.year != null ? String(a.year) : '', required: false },
      { name: 'authors', label: t('中心的作者（按署名顺序点选）'), type: 'multi', options: people(), value: list(a.author_ids).join(','), required: false },
      { name: 'other_authors', label: t('中心以外的作者（选填）'), value: a.other_authors ?? '', required: false },
      { name: 'link', label: t('论文链接（选填）'), value: a.link ?? '', required: false }, { name: 'doi', label: t('DOI（选填，10. 开头）'), value: a.doi ?? '', required: false }],
    run: (v) => rpc('achievement_save', { id: a.id, title: v.title, venue: v.venue || null, year: v.year || null, link: v.link || null, doi: v.doi || null, authors: v.authors ? v.authors.split(',').filter(Boolean) : [], other_authors: v.other_authors || null }) };
}

// 研究单元主页「里程碑与成果」：迭代时间线、打点、成果
export function UnitMilestones({ unit, me, snaps }: { unit: Project; me: Me; snaps: Snap[] }) {
  const f = { project_id: unit.id };
  const { data, reload } = useViews<{ ms: Milestone[]; achs: Achievement[]; reps: Report[]; posts: PaperPostRow[]; promos: PromoRow[]; members: ProjectMember[] }>({
    ms: ['milestone', f], achs: ['achievement', f], reps: ['parallel_report', { unit_id: unit.id }], posts: ['paper_post'], promos: ['promotion_of_achievement'], members: ['project_member', f] }, unit.id);
  const [dlg, setDlg] = useState<{ kind: MilestoneKind; cur?: Milestone; sub?: string } | null>(null);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const ended = unit.unit_status === 'ended';
  const canMark = me.role === 'director' || unit.mine || unit.member;
  const rows = [...data.ms].sort(sortDesc);
  const achs = [...data.achs].sort((a, b) => (b.publish_on ?? b.accept_on ?? b.created_at).localeCompare(a.publish_on ?? a.accept_on ?? a.created_at));
  const kinds: MilestoneKind[] = ended ? ['review', 'reject', 'withdraw', 'accept', 'publish'] : ['submit', 'review', 'reject', 'accept', 'publish', 'withdraw', 'kickoff', 'draft'];
  const hasSub = rows.some((m) => m.kind === 'submit' && m.submission_id);
  const del = (m: Milestone) => setAct(milestoneDelAct(m));
  const editAch = (a: Achievement) => setAct(achievementAct(a, unit, data.members));
  return <>
    <section className="card" id="sec-milestones">
      <h3>{t('迭代时间线')} <span className="h3sub">{tn('{n} 个点 · 从近到远', { n: rows.length })}</span></h3>
      <p className="hint">{t('投稿、评审结果、被拒、录用、发表都是可以重复的点，不是研究单元的状态。投稿点就是投稿登记的那一轮：在下面「投稿与评审」里登记投稿、评审、改状态，这里自动打点；在这里打点，投稿登记也随之更新。日期在 2026-11-23 以后的标出是第几期，与迭代历史对得上；早先导入的评审结果日期未登，排在那一轮投稿之后。')}</p>
      {canMark && <div className="actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <span className="sub2" style={{ marginLeft: 0 }}>{t('打点：')}</span>
        {kinds.map((k) => <button key={k} className={k === 'submit' ? 'sm' : 'ghost sm'} disabled={(['review', 'reject', 'withdraw'].includes(k)) && !hasSub} onClick={() => setDlg({ kind: k })}>{KIND[k]}</button>)}
        {ended && <span className="sub2">{t('研究单元已结束：可以补登评审结果、录用、发表，不再登新投稿。')}</span>}
      </div>}
      {rows.length === 0 ? <Empty>{t('还没有里程碑。投稿后在这里打「投稿」点，或在下面「投稿与评审」里登记。')}</Empty> : <ol className="ms-line">{rows.map((m) => {
        const reps = m.kind === 'submit' ? data.reps.filter((r) => r.milestone_id === m.id) : [];
        const a = m.achievement_id ? data.achs.find((x) => x.id === m.achievement_id) : undefined;
        return <li key={m.id} className={`ms-pt ms-${m.kind}`}>
          <div className="ms-when"><b>{when(m)}</b>{periodText(m) && <span className="sub2" style={{ marginLeft: 0 }}>{periodText(m)}</span>}</div>
          <div className="ms-what">
            <div><KindBadge m={m} /> {m.relation === 'prior' && <Badge>{t('前作')}</Badge>} {cycleText(m)}{m.submission_title ? ` · ${m.submission_title}` : ''}
              {m.submission_status && m.kind === 'submit' && <span className="sub2">{SUB_STATUS[m.submission_status] ?? m.submission_status}</span>}</div>
            {m.note && <p className="hint" style={{ margin: '2px 0', whiteSpace: 'pre-wrap' }}>{m.note}</p>}
            <div className="sub2" style={{ marginLeft: 0 }}>
              {m.snapshot_id && <><a href={`#/snapshot/${m.snapshot_id}`}>{tn('第 {seq} 次阶段稿', { seq: m.snapshot_seq ?? 0 })}</a> · </>}
              {m.source === 'backfill' ? t('由投稿登记回填') : m.source === 'auto' ? t('随投稿登记生成') : t('{0} 登记', { 0: m.created_by_name ?? '—' })}
              {a && <> · <a href={`#sec-ach-${a.id}`}>{t('成果：{0}', { 0: a.title })}</a></>}
            </div>
            {m.kind === 'submit' && <div className="ms-sub">
              {reps.map((r) => <div key={r.id} className="sub2" style={{ marginLeft: 0 }}>{t('平行投稿报备')} <a href="#/parallel-report">{tn('第 {seq} 号', { seq: r.seq })}</a> · {r.partner} · {r.status_label}</div>)}
              {canMark && m.submission_id && <div className="actions" style={{ justifyContent: 'flex-start', margin: '4px 0 0' }}>
                {!rows.some((x) => x.submission_id === m.submission_id && x.kind === 'review') && <button className="ghost sm" onClick={() => setDlg({ kind: 'review', sub: m.submission_id! })}>{t('登评审结果')}</button>}
                {!rows.some((x) => x.submission_id === m.submission_id && ['reject', 'accept', 'withdraw'].includes(x.kind)) && <>
                  <button className="ghost sm" onClick={() => setDlg({ kind: 'reject', sub: m.submission_id! })}>{t('登被拒')}</button>
                  <button className="ghost sm" onClick={() => setDlg({ kind: 'accept', sub: m.submission_id! })}>{t('登录用')}</button></>}
                {m.relation === 'self' && unit.aldine_main && !rows.some((x) => x.submission_id === m.submission_id && ['reject', 'withdraw'].includes(x.kind)) && <AcceptedFromAldine submission={m.submission_id} aldine={unit.aldine_main} onDone={reload} />}
                {m.relation === 'self' && !ended && <a className="btn ghost sm" href={`#/parallel-report/from/${m.id}`}>{t('报备平行投稿')}</a>}
              </div>}
            </div>}
          </div>
          {m.can_edit && <div className="ms-ops"><button className="ghost sm" onClick={() => setDlg({ kind: m.kind, cur: m })}>{t('修改')}</button>{!(m.kind === 'submit' && m.submission_id) && <button className="ghost sm" onClick={() => del(m)}>{t('删除')}</button>}</div>}
        </li>; })}</ol>}
    </section>
    <section className="card" id="sec-achievements">
      <h3>{t('成果')} <span className="h3sub">{t('由录用、发表生成，一篇一条')}</span></h3>
      <p className="hint">{tn('录用时生成，发表时补全，同一篇不重复。论文支持和组内宣传都从成果发起（能从成果发起的：能标里程碑的人、成果作者）；不属于任何研究单元的，也可以在「{0}」直接申请。成果等级和按池子份额铸造实际币在「{1}」，由助理核对，不在这里。', { 0: <a href="#/promotion">{t('组内宣传')}</a>, 1: <a href={unitHref(unit.id, 'resource')}>{t('资源')}</a> })}</p>
      {achs.length === 0 ? <Empty>{t('还没有成果。登「录用」或「发表」点后自动生成。')}</Empty> : achs.map((a) => {
        const posts = data.posts.filter((p) => p.achievement_id === a.id);
        // 0319：这项成果名下已经申请过的组内宣传（反向显示）
        const promos = data.promos.filter((p) => p.achievement_id === a.id).sort((x, y) => y.seq - x.seq);
        const href = linkOf(a);
        return <div key={a.id} id={`sec-ach-${a.id}`} className="ms-ach">
          <div><b>{a.title}</b> {a.status === 'withdrawn' ? <Badge tone="bad">{t('录用已撤销')}</Badge> : <Badge tone="ok">{a.status === 'published' ? t('已发表') : t('已录用')}</Badge>}</div>
          {a.status === 'withdrawn' && <div className="sub2" style={{ marginLeft: 0 }}>{t('录用点已撤销，成果和对应的成果等级标为已撤回；论文支持、组内宣传的记录保留。')}{a.withdrawn_note ?? ''}</div>}
          {a.final_aldine_project && <div className="sub2" style={{ marginLeft: 0 }}>{t('录用稿：Aldine {0} · 版本 {1}', { 0: a.final_aldine_project, 1: (a.final_commit ?? '').slice(0, 7) })}{a.final_at ? ` · ${day(a.final_at)}` : ''}</div>}
          <div className="sub2" style={{ marginLeft: 0 }}>{[a.venue, a.year].filter(Boolean).join(' · ') || '—'}{a.accept_on ? t(' · 录用 {0}', { 0: day(a.accept_on) }) : ''}{a.publish_on ? t(' · 发表 {0}', { 0: day(a.publish_on) }) : ''}</div>
          <div className="sub2" style={{ marginLeft: 0 }}>{t('作者：')}{[a.author_names, a.other_authors].filter(Boolean).join(t('、')) || t('未填')}
            {href && <> · <a href={href} target="_blank" rel="noreferrer">{a.doi ? `DOI ${a.doi}` : t('论文链接')}</a></>}</div>
          {posts.length > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{t('论文支持：')}{posts.map((p, i) => <span key={p.id}>{i ? t('、') : ''}<a href={`#/paper-post/${p.seq}`}>{tn('第 {seq} 号', { seq: p.seq })}</a> {p.status_label}</span>)}</div>}
          {promos.length > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{t('组内宣传：')}{promos.map((p, i) => <span key={p.id}>{i ? t('、') : ''}<a href="#/promotion">{tn('第 {seq} 号', { seq: p.seq })}</a> {p.status_label}{p.channels_label ? t('（{0}）', { 0: p.channels_label }) : ''}</span>)}</div>}
          <div className="actions" style={{ justifyContent: 'flex-start', margin: '4px 0 0' }}>
            {a.can_post && <a className="btn ghost sm" href={`#/paper-post/from/${a.id}`}>{t('发起论文支持')}</a>}
            {a.can_post && <a className="btn ghost sm" href={`#/promotion/from/${a.id}`}>{t('发起组内宣传')}</a>}
            <a className="btn ghost sm" href={unitHref(unit.id, 'resource')}>{t('成果等级与铸造')}</a>
            {a.can_edit && <button className="ghost sm" onClick={() => editAch(a)}>{t('修改成果')}</button>}
          </div>
        </div>; })}
    </section>
    {dlg && <MilestoneDialog unit={unit} kind={dlg.kind} cur={dlg.cur} sub={dlg.sub} subs={data.ms} snaps={snaps} achievements={data.achs} onClose={() => setDlg(null)} onDone={reload} />}
    {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </>;
}

// 全中心最近的里程碑：成果页（#/outcome）和研究纵览共用。可按类型、课题筛；limit 给了只列最近几条（研究汇总用）
export function MilestoneFeed({ limit, filters = true }: { limit?: number; filters?: boolean }) {
  const { data } = useViews<{ ms: Milestone[] }>({ ms: ['milestone'] });
  const [kind, setKind] = useState<'' | MilestoneKind>('');
  const [topic, setTopic] = useState('');
  if (!data) return null;
  const topics = [...new Map(data.ms.map((m) => [m.topic_id ?? '', `${m.topic_code ?? ''} ${m.topic_name ?? t('未挂课题')}`.trim()])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const all = data.ms.filter((m) => (!kind || m.kind === kind) && (!topic || (m.topic_id ?? '') === topic)).sort(sortDesc);
  const rows = limit ? all.slice(0, limit) : all;
  return <>
    {filters && <div className="tabs" style={{ marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <button className="sm" aria-pressed={kind === ''} onClick={() => setKind('')}>{t('全部')}</button>
      {(['submit', 'review', 'reject', 'accept', 'publish'] as MilestoneKind[]).map((k) => <button key={k} className="sm" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k]}</button>)}
      <select aria-label={t('课题')} value={topic} onChange={(e) => setTopic(e.target.value)}><option value="">{t('全部课题')}</option>{topics.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
    </div>}
    {rows.length === 0 ? <Empty>{t('没有符合的里程碑。')}</Empty> : <div className="scroll"><table className="wb-table">
      <thead><tr><th>{t('日期')}</th><th>{t('里程碑')}</th><th>{t('会议或期刊 · 轮次')}</th><th>{t('研究单元')}</th><th>{t('课题')}</th></tr></thead>
      <tbody>{rows.map((m) => <tr key={m.id}>
        <td>{when(m)}{periodText(m) && <span className="sub2 blk">{periodText(m)}</span>}</td>
        <td><KindBadge m={m} />{m.relation === 'prior' && <> <Badge>{t('前作')}</Badge></>}</td>
        <td className="wrap">{cycleText(m) || '—'}{m.submission_title && <span className="sub2 blk">{m.submission_title}</span>}</td>
        <td><a href={unitHref(m.project_id, 'outcome')}>{m.name}</a><span className="sub2 blk">{m.code}</span></td>
        <td>{m.topic_id ? <a href={topicHref(m.topic_id)}>{m.topic_code}</a> : '—'}</td>
      </tr>)}</tbody>
    </table></div>}
    {limit && all.length > limit && <p className="hint">{tn('只列最近 {n} 条，全部在「{0}」。', { n: limit, 0: <a href="#/outcome">{t('成果')}</a> })}</p>}
  </>;
}

// 全中心的成果：一篇一条
export function AchievementList() {
  const { data } = useViews<{ achs: Achievement[] }>({ achs: ['achievement'] });
  if (!data) return null;
  const rows = [...data.achs].sort((a, b) => (b.publish_on ?? b.accept_on ?? b.created_at).localeCompare(a.publish_on ?? a.accept_on ?? a.created_at));
  if (rows.length === 0) return <Empty>{t('还没有成果。研究单元登「录用」或「发表」点后自动生成。')}</Empty>;
  return <div className="scroll"><table className="wb-table">
    <thead><tr><th>{t('题目')}</th><th>{t('去向 · 年份')}</th><th>{t('作者')}</th><th>{t('研究单元')}</th><th>{t('状态')}</th></tr></thead>
    <tbody>{rows.map((a) => { const href = linkOf(a); return <tr key={a.id}>
      <td className="wrap">{href ? <a href={href} target="_blank" rel="noreferrer">{a.title}</a> : a.title}</td>
      <td>{[a.venue, a.year].filter(Boolean).join(' · ') || '—'}</td>
      <td className="wrap">{[a.author_names, a.other_authors].filter(Boolean).join(t('、')) || <span className="sub2" style={{ marginLeft: 0 }}>{t('未填')}</span>}</td>
      <td><a href={`${unitHref(a.project_id, 'outcome')}`}>{a.name}</a><span className="sub2 blk">{a.code}</span></td>
      <td><Badge tone="ok">{a.status === 'published' ? t('已发表') : t('已录用')}</Badge></td>
    </tr>; })}</tbody>
  </table></div>;
}

// 从 Aldine 交录用稿（0373）：用本人的 Aldine 登录编译研究单元绑定的项目，PDF 和版本号交给正则；这一轮投稿随之记为录用，生成成果和待核对的成果等级
export function AcceptedFromAldine({ submission, aldine, onDone }: { submission: string; aldine: string; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ReactNode>(null);
  const go = async () => {
    if (!window.confirm(t('编译 Aldine 项目 {0} 的 main 分支，作为这一轮投稿的录用稿交上，并记为录用。继续吗？', { 0: aldine }))) return;
    setErr(null);
    try {
      const fd = await aldineForm(aldine, setBusy, { submission });
      await postForm('/api/accepted-aldine', fd);
      setBusy(null); onDone();
    } catch (e) { setErr(aldineErrText(e, aldine)); setBusy(null); }
  };
  return <>{busy ? <span className="sub2">{busy}</span> : <button className="ghost sm" onClick={go}>{t('从 Aldine 交录用稿')}</button>}{err && <span className="sub2 bad">{err}</span>}</>;
}
