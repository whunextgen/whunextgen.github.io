// 人员 › 招聘 › 一个申请人：/recruit/<编号>[/interview|mail|decision]。左栏资料、面试、邮件往来、决定，右边是内容。
// 面试官从待办进来的（看不到申请人资料），只显示自己那一场（InterviewWork）。编号也认面试和旧人才库的（旧通知里的链接）。
import { useEffect, useState } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { can as has, day } from '../../ui';
import { t } from '../../i18n';
import type { HrNav } from '../../nav';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { openAttachment, uploadAttachment } from '../../pages/hr/MailSettings';
import { CollectionLinkDialog } from '../../pages/hr/CollectionLinkDialog';
import { Loading, notify } from '../kit';
import { Group, GroupRow, Note } from '../group';
import { ActHost, Primary, type ListAct } from '../list';
import { Blank, Btn, Facts, MenuButton, PageScope, PaneHead, SectionHead, SplitView, type MenuAct, type PageInfo, type PaneItem } from '../split';
import { INTAKE_KINDS, againAct, decideAct, inviteAct, recallAct, rejectAct, submitAct, withdrawnAct, type Tpl, type TplDefault } from './candActs';
import { bothTimes, type Place } from '../../localTime';
import { joinFields, planText, termText, type JoinPlan } from './joinPlan';
import { Events } from './PersonPage';
import { InterviewWork } from './InterviewWork';
import { ADVICE, when, type Talent } from './RecruitPage';
import { Mark, candBody, candFields, candHref, personHref, useCan, useRead, type CandCard, type CandPane } from './data';

const TITLES: Record<CandPane, string> = { '': t('资料'), interview: t('面试'), mail: t('邮件往来'), decision: t('决定') };
export const isCandPane = (x: string): x is CandPane => Object.hasOwn(TITLES, x);
interface FileRow { id: string; mail_id: string | null; filename: string; bytes: number }
interface HrData extends Record<string, unknown[]> { talents: Talent[]; tpl: Tpl[]; def: TplDefault[]; files: FileRow[] }

export function NativeCandidate({ me, hrNav, id, pane }: { me: Me; hrNav: HrNav; id: string; pane: CandPane }) {
  const q = useRead<CandCard>('candidate_card', { id }), card = q.data, c = card?.candidate ?? undefined;
  const { can, reload: again } = useCan('candidate', c?.id);
  const mobile = useIsMobile(), hr = has(me, 'hr.manage'), full = card?.scope === 'all';
  const ex = useViews<HrData>({ talents: ['hr_talent', { id: c?.id ?? id }], tpl: ['hr_template'], def: ['hr_invitation_default'], files: ['hr_mail_attachment'] });
  const units = useViews<{ rows: { id: string; name: string; layer: string; active: boolean }[] }>({ rows: ['project'] });
  const [act, setAct] = useState<ListAct | null>(null), [link, setLink] = useState(''), [page, setPage] = useState<PageInfo | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, [pane]);
  const reload = () => { q.reload(); again(); ex.reload(); };
  const talent = ex.data?.talents[0], live = card?.interviews?.find((x) => !x.closed_at), passed = live?.state === 'onboarding' && live.result === 'pass';
  const atList = mobile && !pane && !!c, key = c?.id ?? id;
  const start: ListAct | null = c ? { title: t('开始筛选{0}？', { 0: c.name }), submitLabel: t('开始筛选'), hint: t('开始后可以发面试邀约；之后要面试通过才能送决定。不用面试的，直接送中心负责人决定。'), fields: [], run: () => rpc('hr_open_candidate_intake', { candidate: c.id }).then(() => notify.ok(t('已开始筛选'))) } : null;
  const submit = () => c && setAct(submitAct(c, (units.data?.rows ?? []).filter((u) => u.layer === 'paper' && u.active).map((u): [string, string] => [u.id, u.name]).sort((a, b) => a[1].localeCompare(b[1], 'zh')), passed ? live!.second_note ?? '' : ''));
  const invite = () => c && talent && setAct(inviteAct([{ ...talent, name: c.name }], ex.data!.tpl, ex.data!.def, () => {}));
  // 现在该办的一件：待决定的由中心负责人定；面试通过的送决定；开始筛选了的发邀约；还没开始的先筛选
  const primary = !c || !card ? undefined : can('decide_center') && card.decision ? { label: t('录用'), run: () => setAct(decideAct(card.decision!.id, c, true)) }
    : can('submit_candidate') && passed ? { label: t('送决定'), run: submit } : can('hr_send_default_invitations') && talent?.state === 'screening' ? { label: t('发面试邀约'), run: invite }
    : can('hr_open_candidate_intake') ? { label: t('开始筛选'), run: () => setAct(start) } : can('submit_candidate') ? { label: t('送决定'), run: submit } : undefined;
  useToolbar({ title: c ? (mobile && !atList ? page?.title ?? c.name : c.name) : t('面试'), back: mobile && !atList && c ? { label: c.name, href: candHref(key) } : c ? { label: t('招聘'), href: candHref() } : { label: t('我的面试'), href: '#/recruit/mine' },
    status: c ? [t(c.apply_kind), t(c.status_label)].join(' · ') : undefined, primary: primary ? <Primary onClick={primary.run}>{primary.label}</Primary> : undefined }, [c?.name, c?.status_label, primary?.label, mobile, atList, page?.title, !!c && !!talent, !!c && !!units.data, !!c && !!live]);
  if (!card) return <Loading error={q.error} />;
  if (!c) return hrNav.recruit || pane === 'interview' ? <div className="mx-auto max-w-[880px] pt-4 pb-8"><InterviewWork me={me} id={id} alone /></div>
    : <div className="mx-auto max-w-[880px] pt-4"><Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{card.note ?? t('没有这位申请人。')}</Blank></div>;

  const edit = can('save_candidate') ? () => setAct({ title: t('修改{0}的资料', { 0: c.name }), submitLabel: t('保存'), fields: [...candFields(c), { name: 'city', label: t('现居城市（约面试换算当地时间用）'), value: (c as JoinPlan).city ?? '', required: false }, ...(['hired', 'reject', 'withdrawn'].includes(c.status) ? [] : joinFields(c as JoinPlan))],
    run: (v) => rpc('save_candidate', candBody(c.id, v)).then(() => saveFill(c, v)).then(() => notify.ok(t('已保存'))) }) : undefined;
  const more = [
    primary?.label !== t('送决定') && can('submit_candidate') && { label: t('不面试，直接送决定'), onClick: submit }, can('不录用') && { label: t('不录用'), onClick: () => setAct(rejectAct(c)) }, can('本人放弃') && { label: t('本人放弃'), onClick: () => setAct(withdrawnAct(c)) },
    can('withdraw_admission') && { label: t('撤回送审'), onClick: () => setAct(recallAct(c)) }, can('重新考虑') && { label: t('重新考虑'), onClick: () => setAct(againAct(c)) }].filter(Boolean) as MenuAct[];
  const items: PaneItem[] = [...(mobile ? [] : [{ key: 'home', label: TITLES[''], href: candHref(key) }]),
    ...(full ? [{ key: 'interview', label: TITLES.interview, sub: live ? t(live.label) : card.interviews?.length ? t('已结束') : t('没有安排'), href: candHref(key, 'interview') }] : []),
    ...(hr ? [{ key: 'mail', label: TITLES.mail, sub: card.mails_total ? t('{n} 封', { n: card.mails_total }) : t('没有邮件'), href: candHref(key, 'mail') }] : []),
    { key: 'decision', label: TITLES.decision, sub: t(c.status_label), href: candHref(key, 'decision') }];
  const back = mobile ? { label: c.name, href: candHref(key) } : undefined;
  const actions = <>{edit && <Btn onClick={edit}>{t('修改资料')}</Btn>}{more.length > 0 && <MenuButton label={t('更多')} acts={more} />}</>;
  const about = <>
    <PaneHead title={TITLES['']} actions={(edit || more.length > 0) && actions} />
    {!full && <Note className="mb-3" title={t('你推荐的人')}>{t('这里只有推荐内容和结果。')}</Note>}
    <Facts rows={[[t('状态'), <Mark key="s" kind="candidate" status={c.status}>{t(c.status_label)}</Mark>], [t('申请岗位'), t(c.apply_kind)], [t('学校'), c.origin], [t('现居城市'), (c as JoinPlan).city], [t('学历'), c.edu && t(c.edu)], [t('毕业时间'), c.grad_time], [t('研究方向'), c.direction], [t('意向方向'), c.track && t(c.track)], [t('来源'), c.source],
      [t('邮箱'), c.email], [t('电话'), c.phone], [t('简历'), c.resume_link && <a className="text-brand hover:underline" href={c.resume_link} target="_blank" rel="noreferrer">{t('打开简历')}</a>], [t('简历分'), c.resume_score], [t('登记日期'), day(c.entered_on)], [t('发表与经历'), c.pubs]]} />
    {hr && <Files rows={ex.data?.files ?? []} talent={talent} reload={reload} />}
    {(card.screening?.recommendation || card.screening?.reason || card.screening?.summary) && <><SectionHead>{t('筛选建议')}</SectionHead><Group><GroupRow className="items-start"><span className="min-w-0 flex-1"><b className="block font-medium">{ADVICE[card.screening.recommendation ?? ''] ?? t('没有建议')}</b>
      {(card.screening.reason || card.screening.summary) && <span className="block text-sub whitespace-pre-wrap text-muted-foreground">{card.screening.reason || card.screening.summary}</span>}
      {(card.screening.evidence ?? []).map((e, i) => <span key={i} className="mt-1 block border-l-2 border-[var(--zz-sep)] pl-2 text-small text-muted-foreground">{[e.field, e.quote ?? e.text].filter(Boolean).join(t('：'))}</span>)}
      {card.screening.model && <span className="mt-1 block text-small text-muted-foreground">{t('由 {0} 从邮件里抽取，只供参考。', { 0: card.screening.model })}</span>}</span></GroupRow></Group></>}
    {c.email_text && <Long title={t('来信')} text={c.email_text} />}{c.legacy_note && <Long title={t('飞书导入记录')} text={c.legacy_note} />}
  </>;

  return (
    <PageScope value={setPage}>
      <SplitView items={items} value={mobile ? (pane || null) : pane || 'home'} label={c.name} top={atList ? about : undefined}>
        {pane === '' ? about
          : pane === 'interview' ? <><PaneHead title={TITLES.interview} back={back} /><Interviews me={me} card={card} name={c.name} talent={talent} canStart={can('hr_open_candidate_intake') ? () => setAct(start) : undefined} invite={can('hr_send_default_invitations') && talent?.state === 'screening' ? invite : undefined} setAct={setAct} setLink={setLink} reload={reload} hr={hr} /></>
          : pane === 'mail' ? <><PaneHead title={TITLES.mail} back={back} /><Mails card={card} files={ex.data?.files ?? []} setAct={setAct} /></>
          : <><PaneHead title={TITLES.decision} back={back} actions={more.length > 0 && <MenuButton label={t('更多')} acts={more} />} /><Decision card={card} can={can} setAct={setAct} submit={submit} me={me} /></>}
      </SplitView>
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
      {link && <Legacy><CollectionLinkDialog link={link} onClose={() => setLink('')} /></Legacy>}
    </PageScope>
  );
}

// 改资料时这几项有变动才存，清空也算
const saveFill = (c: JoinPlan & { id: string }, v: Record<string, string>) => {
  const f = Object.fromEntries(['city', 'join_mode', 'join_load', 'join_city'].filter((k) => k in v && (v[k] ?? '') !== ((c as unknown as Record<string, unknown>)[k] ?? '')).map((k) => [k, v[k]]));
  return Object.keys(f).length ? rpc('candidate_fill', { id: c.id, fields: f }) : Promise.resolve();
};
const far = (x: object) => ((x as { places?: { first: Place[]; second: Place[] } }).places ?? { first: [], second: [] });

const Long = ({ title, text }: { title: string; text: string }) => <><SectionHead>{title}</SectionHead><Group><p className="px-3.5 py-3 text-sub leading-relaxed break-words whitespace-pre-wrap">{text}</p></Group></>;

// 附件：来信带的和补传的
function Files({ rows, talent, reload }: { rows: FileRow[]; talent?: Talent; reload: () => void }) {
  const extra = (talent?.profile?.attachment_ids ?? []) as string[], mine = rows.filter((f) => (talent?.mail_id && f.mail_id === talent.mail_id) || extra.includes(f.id));
  const add = (file?: File) => { if (!file || !talent) return; uploadAttachment(file, talent.mail_id ?? undefined).then(async (id) => {
    if (!talent.mail_id) await rpc('hr_talent_action', { action: 'save', id: talent.id, data: { name: (talent as unknown as { name: string }).name, email: talent.email, kind: talent.kind, profile: { ...talent.profile, attachment_ids: [...extra, id] } }, revision: talent.revision });
    reload(); notify.ok(t('已上传')); }).catch(notify.err); };
  if (!talent) return null;
  return <><SectionHead actions={talent.state === 'screening' && <label className="inline-flex h-8 cursor-pointer items-center rounded-lg bg-secondary px-3 text-sub font-medium focus-within:ring-2">{t('上传附件')}<input type="file" className="sr-only" accept=".pdf,.docx,.txt" onChange={(e) => { add(e.target.files?.[0]); e.target.value = ''; }} /></label>}>{t('附件')}</SectionHead>
    {mine.length ? <Group>{mine.map((f) => <GroupRow key={f.id}><span className="min-w-0 flex-1 break-all">{f.filename}</span><span className="text-small text-muted-foreground tabular-nums">{Math.ceil(f.bytes / 1024)} KB</span><Btn onClick={() => { openAttachment(f.id).catch(notify.err); }}>{t('下载')}</Btn></GroupRow>)}</Group> : <Blank>{t('没有附件。')}</Blank>}</>;
}

// 面试：先是结果和评分，再是办理（选时间、换面试官、收评分、二面），办理在 InterviewWork
function Interviews({ me, card, name, talent, canStart, invite, setAct, setLink, reload, hr }: { me: Me; card: CandCard; name: string; talent?: Talent; canStart?: () => void; invite?: () => void; setAct: (a: ListAct) => void; setLink: (s: string) => void; reload: () => void; hr: boolean }) {
  const list = card.interviews ?? [], live = list.find((x) => !x.closed_at);
  const collect = (x: Talent) => rpc('hr_talent_collection', { id: x.id }).then((r) => { setLink(`${location.origin}/#/hr-form/${(r as { token: string }).token}`); reload(); });
  const kindAct = (x: Talent): ListAct => ({ title: t('写明{0}申请的岗位', { 0: name }), submitLabel: t('保存'), hint: t('邀约按岗位选模板。'), fields: [{ name: 'kind', label: t('申请岗位'), options: INTAKE_KINDS, value: x.kind ?? '' }],
    run: (v) => rpc('hr_talent_action', { action: 'save', id: x.id, data: { name, email: x.email, kind: v.kind, category: x.category, profile: x.profile ?? {} }, revision: x.revision }).then(() => notify.ok(t('已保存'))) });
  const waiting = talent && ['invitation_queued', 'awaiting_slots'].includes(talent.state);
  return <>
    {!list.length && talent && !(hr && (talent.state === 'screening' || waiting)) && <Blank>{t('还没有安排面试。')}</Blank>}
    {!list.length && !talent && <Blank action={canStart && <Btn onClick={canStart}>{t('开始筛选')}</Btn>}>{t('还没有安排面试。')}</Blank>}
    {hr && talent?.state === 'screening' && !live && <Blank action={<span className="flex flex-wrap gap-2">{invite && <Btn onClick={invite}>{t('发面试邀约')}</Btn>}<Btn onClick={() => setAct(kindAct(talent))}>{talent.kind ? t('改申请岗位') : t('写明申请岗位')}</Btn>
      <Btn onClick={() => setAct({ title: t('不发信，自己把链接给本人？'), submitLabel: t('生成链接'), hint: t('生成一个选时间的链接，由你转给本人；不经邮箱发信。'), fields: [], run: async () => { await rpc('hr_talent_action', { action: 'approve_offline', id: talent.id, data: { base_url: location.origin }, revision: talent.revision }); await collect(talent); } })}>{t('不发信，生成链接')}</Btn></span>}>
      {talent.kind ? t('在筛选。合适的就发面试邀约，本人选好时间后系统通知面试官。') : t('在筛选。发邀约前先写明申请的岗位。')}</Blank>}
    {hr && waiting && <Note className="mb-3" title={talent!.state === 'invitation_queued' ? t('邀约在排队发送。') : t('等本人选时间。选好后系统通知第一位面试官。')}><span className="mt-2 flex flex-wrap gap-2">
      <Btn onClick={() => setAct({ title: t('重新生成选时间的链接？'), submitLabel: t('重新生成'), hint: t('原来的链接马上失效，要把新链接再给本人一次。'), fields: [], run: () => collect(talent!) })}>{t('重新生成链接')}</Btn>
      {talent!.state === 'invitation_queued' && <Btn onClick={() => setAct({ title: t('取消这封邀约？'), submitLabel: t('取消邀约'), hint: t('链接作废，回到筛选。已在发送的取消不了。'), fields: [], run: () => rpc('hr_talent_action', { action: 'cancel_invitation', id: talent!.id, data: {}, revision: talent!.revision }) })}>{t('取消邀约')}</Btn>}</span></Note>}
    {list.map((x) => <section key={x.id} className="mb-4"><Facts rows={[[t('进度'), x.closed_at && x.state !== 'rejected' ? t('已关闭') : t(x.label)], [t('方向'), x.direction], [t('经办'), x.owner], [t('面试官'), x.judges?.join(t('、'))], [t('一面'), bothTimes(x.first_at, far(x).first, when(x.first_at), null, '\n')], [t('二面'), bothTimes(x.second_at, far(x).second, when(x.second_at), null, '\n')], [t('二面协调'), x.second_by],
      [t('结果'), x.result === 'pass' ? t('通过') : x.result === 'fail' ? t('未通过') : ''], [t('二面记录'), x.second_note]]} />
      {!!x.scores?.length && <><SectionHead>{t('一面评分')}</SectionHead><Group>{x.scores.map((s, i) => <GroupRow key={i} className="items-start"><span className="min-w-0 flex-1"><span className="block text-body">{s.by}</span><span className="block text-small text-muted-foreground">{Object.entries(s.dimensions ?? {}).map(([k, v]) => `${t(k)} ${v}`).join(' · ')}</span>{s.reason && <span className="block text-sub whitespace-pre-wrap text-muted-foreground">{s.reason}</span>}</span>
        <b className="text-title font-semibold tabular-nums">{Number(s.overall)}</b></GroupRow>)}</Group></>}</section>)}
    {live && hr && !waiting && <><SectionHead>{t('办理')}</SectionHead><InterviewWork me={me} id={live.id} onDone={reload} /></>}
  </>;
}

interface MailRow { id: string; subject: string; sender?: string; recipient?: string; body: string; note?: string | null; state?: string; purpose?: string; resend_of?: string | null; attachment_ids?: string[] }
const OUT: Record<string, string> = { queued: t('待发送'), sending: t('发送中'), sent: t('已发出'), failed: t('没有发出，要核对'), cancelled: t('已取消') };
function Mails({ card, files, setAct }: { card: CandCard; files: FileRow[]; setAct: (a: ListAct) => void }) {
  const [open, setOpen] = useState('');
  if (!card.mails.length) return <Blank>{t('没有往来邮件。')}</Blank>;
  return <><Group>{card.mails.map((m) => <div key={m.id} className="border-b border-[var(--zz-sep)] last:border-b-0">
    <button type="button" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? '' : m.id)} className="flex min-h-12 w-full items-start gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--zz-fill)]">
      <span className="w-10 shrink-0 pt-0.5 text-small text-muted-foreground">{m.dir === 'in' ? t('来信') : t('去信')}</span><span className="min-w-0 flex-1"><span className="block text-body">{m.subject || t('没有主题')}</span>{open !== m.id && <span className="line-clamp-2 text-small text-muted-foreground">{m.summary}</span>}</span>
      <span className="shrink-0 pt-0.5 text-right text-small text-muted-foreground tabular-nums">{when(m.at)}{m.state && <span className="block">{OUT[m.state] ?? m.state}</span>}</span></button>
    {open === m.id && <MailBody id={m.id} out={m.dir === 'out'} files={files} setAct={setAct} />}</div>)}</Group>
    {card.mails_remaining > 0 && <p className="mt-2 px-1 text-sub text-muted-foreground">{t('更早的 {n} 封没有列出，在「设置 › 招聘」的邮件库里。', { n: card.mails_remaining })}</p>}</>;
}
function MailBody({ id, out, files, setAct }: { id: string; out: boolean; files: FileRow[]; setAct: (a: ListAct) => void }) {
  const { data, error, reload } = useViews<{ m: MailRow[] }>({ m: [out ? 'hr_invitation' : 'hr_mail', { id }] });
  if (!data) return <div className="px-3.5 pb-3"><Loading error={error} rows={1} /></div>;
  const m = data.m[0]; if (!m) return null;
  const mine = files.filter((f) => (out ? m.attachment_ids?.includes(f.id) : f.mail_id === id));
  const doit = (title: string, hint: string, label: string, run: (v: Record<string, string>) => Promise<unknown>, fields: ListAct['fields'] = []): ListAct => ({ title, hint, submitLabel: label, fields, run: (v) => run(v).then(reload) });
  return <div className="space-y-2 px-3.5 pb-3 pl-[66px] text-sub"><p className="text-small text-muted-foreground">{out ? t('发给 {0}', { 0: m.recipient ?? '' }) : m.sender}</p><p className="leading-relaxed break-words whitespace-pre-wrap">{m.body}</p>{m.note && <p className="text-muted-foreground">{m.note}</p>}
    {(mine.length > 0 || (out && ['failed', 'sending', 'sent', 'queued'].includes(m.state ?? ''))) && <div className="flex flex-wrap gap-2">{mine.map((f) => <Btn key={f.id} onClick={() => { openAttachment(f.id).catch(notify.err); }}>{f.filename}</Btn>)}
      {out && ['failed', ...((m.purpose ?? 'invite') === 'invite' ? ['sent'] : [])].includes(m.state!) && <Btn onClick={() => setAct(doit(t('再发一次？'), t('沿用原来的正文和链接，再发给 {0}。先看一眼发件箱，免得重复。', { 0: m.recipient ?? '' }), t('再发一次'), () => rpc('hr_resend_invitation', { id, confirmed: true })))}>{t('再发一次')}</Btn>}
      {out && ['failed', 'queued'].includes(m.state!) && (m.purpose ?? 'invite') !== 'invite' && <Btn onClick={() => setAct(doit(t('不发这封信了？'), t('先核对发件箱，确认没有发出。'), t('取消这封信'), () => rpc('hr_cancel_invitation', { id, note: t('核对发件箱后取消') })))}>{t('取消这封信')}</Btn>}
      {out && m.state === 'sending' && <Btn onClick={() => setAct(doit(t('核对有没有发出'), t('发送超过 30 分钟还没有结果时用。先看发件箱。'), t('登记'), (v) => rpc('hr_reconcile_invitation', { id, delivered: v.delivered === 'true' }), [{ name: 'delivered', label: t('核对结果'), type: 'radio', options: [['true', t('已经发出')], ['false', t('没有发出')]], value: 'true' }]))}>{t('核对有没有发出')}</Btn>}</div>}</div>;
}

// 决定：送审的内容、是不是同一人、中心负责人的决定和结果
function Decision({ card, can, setAct, submit, me }: { card: CandCard; can: (k: string) => boolean; setAct: (a: ListAct) => void; submit: () => void; me: Me }) {
  const c = card.candidate!, j = card.join, d = card.decision, r = card.result, ask = card.same_name.filter((p) => ['left', 'pending'].includes(p.status));
  const same = (p?: { id: string; name: string }): ListAct => ({ title: p ? t('是同一个人？') : t('不是同一个人？'), submitLabel: p ? t('是同一个人') : t('不是同一个人'), hint: p ? t('录用后接着用这份档案，不另建一份。') : t('录用后另建一份档案。'), fields: [], run: () => rpc('check_candidate_person', { id: c.id, person: p?.id ?? null }).then(() => notify.ok(t('已核对'))) });
  return <>
    {c.status === 'deciding' && <Note className="mb-3" title={can('decide_center') ? t('等你决定。') : t('已送中心负责人，等决定。')}>{can('decide_center') && d && <span className="mt-2 flex gap-2"><Btn onClick={() => setAct(decideAct(d.id, c, true))}>{t('同意录用')}</Btn><Btn onClick={() => setAct(decideAct(d.id, c, false))}>{t('不录用')}</Btn></span>}</Note>}
    {c.status === 'hired' && <Note className="mb-3" title={t('已录用，档案已建好。')}>{r.person_id && has(me, 'read.people', 'hr.manage') && <span className="mt-2 block"><Btn href={personHref(r.person_id, r.person_status === '待入职' ? 'onboarding' : '')}>{t('看他的档案')}</Btn></span>}</Note>}
    {!j && !['hired', 'reject', 'withdrawn'].includes(c.status) && <Blank action={can('submit_candidate') && <Btn onClick={submit}>{t('送中心负责人决定')}</Btn>}>{can('submit_candidate') ? t('还没有送决定。') : t('还没有送决定，面试通过后再送。')}</Blank>}
    <Facts rows={[[t('申请岗位'), j && t(j.kind_label)], [t('推荐理由'), j?.intro], [t('推荐人'), j?.recommender], [t('送决定'), j && day(j.at)], [t('拟加入'), j?.unit], [t('来了以后'), planText(c as JoinPlan)], [t('聘期'), termText(c as JoinPlan)], [t('结论'), ['hired', 'reject', 'withdrawn'].includes(c.status) && <Mark kind="candidate" status={c.status}>{t(c.status_label)}</Mark>], [t('决定人'), r.by], [t('决定日期'), r.at && day(r.at)], [t('说明'), r.note], [t('现在'), r.person_status && t(r.person_status)]]} />
    {ask.length > 0 && <><SectionHead note={card.person_checked ? t('已核对') : t('录用前要核对')}>{t('档案里有同名的人')}</SectionHead><Group>{ask.map((p) => <GroupRow key={p.id}><span className="min-w-0 flex-1"><a className="block text-body hover:text-brand" href={personHref(p.id)}>{p.name}</a><span className="block text-small text-muted-foreground">{[t(p.label), p.school, p.left_on && t('{0} 离开', { 0: day(p.left_on) })].filter(Boolean).join(' · ')}</span></span>
      {p.chosen ? <span className="text-sub text-muted-foreground">{t('是同一个人')}</span> : can('check_candidate_person') && <Btn onClick={() => setAct(same(p))}>{t('是同一个人')}</Btn>}</GroupRow>)}
      {can('check_candidate_person') && !card.person_checked && <GroupRow><span className="flex-1 text-muted-foreground">{t('都不是')}</span><Btn onClick={() => setAct(same())}>{t('不是同一个人')}</Btn></GroupRow>}</Group></>}
    <SectionHead>{t('经过')}</SectionHead><Events rows={card.events} />
  </>;
}
