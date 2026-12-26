// 人员 › 一个人：/people/<编号|me>[/<段>]。左栏是概况、研究单元、入职（没办完时才有）、考核、离开、办理记录，右边是内容；手机上先是这几行，点进去一页。
// 概况一行一样，能改的行点一下就地改（edit.tsx，和名单里点格子是同一张单子）；「登记变动」里只有离开、长期不在岗这些状态的事。概况上面是现在，下面「经过」按时间列出每一段（Spans）；手机上「经过」单独一页。
// 本人打开自己的（/people/me）看到的是同一页，只是能办的事不同；个人资料表（/people/<编号>/form）是单独一页。
// 看不到这个人、但手上有他的交接或评价要办的，只显示自己要办的那几件。
import { useEffect, useRef, useState } from 'react';
import { ChevronRight, CircleCheck, Circle as CircleOpen } from 'lucide-react';
import { cn } from 'cn';
import { rpc, type Me } from '../../api';
import { can as has, day, money } from '../../ui';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { PersonalForm } from '../../pages/hr/PersonalForm';
import { Onboarding } from '../../pages/hr/Onboarding';
import { Loading, notify } from '../kit';
import { Group, GroupRow, Note } from '../group';
import { ActHost, DetailSheet, NavRow, Primary, type ListAct } from '../list';
import { Blank, Btn, MenuButton, PageScope, PaneHead, SectionHead, SplitView, type MenuAct, type PageInfo, type PaneItem } from '../split';
import { AssessPane } from './AssessPane';
import { LeavePane, MyShare } from './LeavePane';
import { askLeaveAct, awayAct, confirmAct, contractAct, dropContractAct, eduAct, openContract, sendContract, ignoreAct, joinAct, mergeAct, noShowAct, registerAct, restoreAct, unignoreAct } from './personActs';
import { PickUnit, type Pick } from './PickUnit';
import { EDITS, EditHost, type Open, type Target } from './edit';
import { Spans } from './Spans';
import { ALL_PEOPLE } from './reads';
import { CAMPUS, PAY_WAYS, PersonMark, studies, studyLine, ym, ROSTER, ROLES, candHref, current, during, nameOf, modeLine, orgLine, personHref, useCan, useRead, useSpans, type Event, type InUnit, type PeopleList, type PersonCard, type Contract, type Now, type PersonPane, type Private, type Span } from './data';

const TITLES: Record<PersonPane, string> = { '': t('概况'), spans: t('经过'), units: t('研究单元'), onboarding: t('入职'), assess: t('考核'), leave: t('离开'), events: t('办理记录'), form: t('个人资料') };

const UUID = /^[0-9a-f-]{36}$/;

export function NativePerson({ me, id, pane: pane0 }: { me: Me; id: string; pane: PersonPane }) {
  const q = useRead<PersonCard>('person_card', { id: id === 'me' ? null : id });
  const card = q.data, p = card?.person ?? undefined, mine = !!card?.mine;
  // 地址里就是编号的，三样同时取，不等档案回来再取另外两样；旧通知里别的编号，档案回来后按档案的编号再取
  const pid = p?.id ?? (UUID.test(id) ? id : undefined);
  const { can, why, reload: again } = useCan('person', pid);
  const time = useSpans({ person_id: pid ?? '' }, !!pid), n = card?.now, spans = time.spans;
  const mobile = useIsMobile();
  const [act, setAct] = useState<ListAct | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [page, setPage] = useState<PageInfo | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, [pane0]);
  const reload = () => { q.reload(); again(); time.reload(); };
  const done = (msg: string) => { reload(); notify.ok(msg); };
  const key = id === 'me' ? 'me' : p?.id ?? id;
  const atList = mobile && !pane0 && !!p, pane: PersonPane = !mobile && pane0 === 'spans' ? '' : pane0;
  // 手机上「概况」就在目录这一层的上面，不另进一页
  const showOnb = !!card?.onboarding && (!card.onboarding.closed || pane === 'onboarding') || p?.status === 'onboarding';
  const leaving = card?.leave?.find((x) => ['draft', 'pending', 'approved'].includes(x.state));
  const primary = !p ? undefined : can('confirm_person') ? { label: t('确认在岗'), run: () => setAct(confirmAct(p)) } : can('confirm_onboard') ? { label: t('确认入职'), run: () => setAct(joinAct(p)) }
    : card!.unassigned && can('arrange_members') ? { label: t('安排到研究单元'), run: () => setPick({ k: 'add', people: [{ ...p, units: card!.units }] }) } : undefined;
  const up = mine && card?.scope === 'self' ? { label: t('首页'), href: '#/' } : { label: t('名单'), href: personHref() };
  useToolbar({ title: p ? (mobile && !atList ? page?.title ?? p.name : p.name) : t('名单'), back: mobile && !atList && pane ? { label: p?.name ?? t('名单'), href: personHref(key) } : up,
    status: p ? [p.rank_label, nameOf(ROLES, n?.role), p.no].filter(Boolean).join(' · ') || t(p.status_label) : undefined,
    primary: primary && pane !== 'form' ? <Primary onClick={primary.run}>{primary.label}</Primary> : undefined }, [p?.name, p?.status_label, p?.rank_label, n?.role, primary?.label, mobile, atList, page?.title, pane, up.href]);
  if (!card) return <Loading error={q.error} />;
  if (!p) {
    if (pane === 'leave' || pane === 'assess') return <MyShare id={id} pane={pane} me={me} />;
    return <div className="mx-auto max-w-[880px] pt-4"><Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{id === 'me' ? t('你的账号还没有对应的档案，请联系秘书确认。') : card.note ?? t('没有这个人。')}</Blank></div>;
  }
  if (pane === 'form') return <div className="mx-auto max-w-[880px] pt-4 pb-8"><PaneHead title={t('个人资料')} back={{ label: p.name, href: personHref(key) }} sub={t('证件、手机、银行卡加密保存，只给办理的人看。学校和研究方向会同步到档案。')} />
    {mine || has(me, 'hr.manage') ? <Legacy><PersonalForm person={p.id} onSaved={reload} /></Legacy> : <Blank>{t('只有本人和管人员的人能填。')}</Blank>}</div>;

  const x = <T,>(ok: boolean, v: T): T | false => ok && v;
  const more = [x(can('ignore_person'), { label: t('忽略这个账号'), onClick: () => setAct(ignoreAct(p)) }), x(can('unignore_person'), { label: t('改回待确认'), onClick: () => setAct(unignoreAct(p)) }),
    x(can('drop_onboard'), { label: t('没有来入职'), onClick: () => setAct(noShowAct(p)) }),
    x(can('set_person_away'), { label: p.away_since ? t('撤销长期不在岗') : t('标为长期不在岗'), onClick: () => setAct(awayAct(p, !p.away_since)) }),
    x(can('register_leave'), { label: t('登记离开'), onClick: () => setAct(registerAct(p, leaving)) }), x(!can('register_leave') && can('request_leave'), { label: t('提出离开'), onClick: () => setAct(askLeaveAct) }),
    x(can('restore_person'), { label: t('恢复在岗'), onClick: () => setAct(restoreAct(p)) })].filter(Boolean) as MenuAct[];
  const items: PaneItem[] = [
    ...(mobile ? [{ key: 'spans', label: TITLES.spans, sub: spans && t('{n} 段', { n: spans.filter((s) => !s.voided).length }), href: personHref(key, 'spans') }] : [{ key: 'home', label: TITLES[''], href: personHref(key) }]),
    { key: 'units', label: TITLES.units, sub: card.units.length ? t('{n} 个', { n: card.units.length }) : card.unassigned ? t('未安排') : undefined, href: personHref(key, 'units') },
    ...(showOnb ? [{ key: 'onboarding', label: TITLES.onboarding, sub: card.onboarding ? t('办好 {n} 项，共 {m} 项', { n: card.onboarding.steps.filter((s) => s.done).length, m: card.onboarding.steps.length }) : t('还没有清单'), href: personHref(key, 'onboarding') }] : []),
    { key: 'assess', label: TITLES.assess, sub: card.assess.terms[0] ? [card.assess.terms[0].term, card.assess.terms[0].label].filter(Boolean).join(' · ') : undefined, href: personHref(key, 'assess') },
    { key: 'leave', label: TITLES.leave, href: personHref(key, 'leave') },
    { key: 'events', label: TITLES.events, href: personHref(key, 'events') }];
  const past = spans ? <Spans who={p} rows={spans} edit={can('person_span_fix')} setAct={setAct} head={!mobile} /> : <Loading error={time.error} rows={1} />;
  // 哪几行能改：在岗的人才换学校身份这几样，待入职的从到岗那天起记；已离开的到「经过」里更正
  const post = ['active', 'offroll'].includes(p.status), rec = can('save_person_record'), span = post && !!spans && can('person_school_set');
  const may = (k: string) => (k === 'year' && !studies(n) ? false : k === 'rank' ? can('set_rank') : k === 'report' ? me.role === 'director' && post : k === 'left' ? rec && p.status === 'left' : EDITS[k].part === 'record' ? rec : span);
  const files = <><Education card={card} edit={can('person_education_save')} setAct={setAct} />{(mine || has(me, 'salary.read')) && <Contracts who={p} units={card.units} setAct={setAct} act={act} />}</>;
  const about = <About card={card} status={p} now={n} term={current(spans, 'term')} since={{ school: current(spans, 'school')?.start_on, mode: current(spans, 'mode')?.start_on, term: current(spans, 'term')?.start_on }} files={files} past={mobile ? undefined : past} may={may} reload={reload}
    more={more} form={mine || has(me, 'hr.manage')} keyId={key} merge={can('link_person')} setAct={setAct} />;

  return (
    <PageScope value={setPage}>
      <SplitView items={items} value={mobile ? (pane || null) : pane || 'home'} label={p.name} top={atList ? about : undefined}>
        {pane === '' ? about
          : pane === 'spans' ? <><PaneHead title={TITLES.spans} back={back(key, p.name, mobile)} />{past}</>
          : pane === 'units' ? <Units card={card} teacher={n?.role === 'teacher'} name={p.name} pid={p.id} can={can} why={why} setAct={setAct} setPick={setPick} done={done} back={back(key, p.name, mobile)} />
          : pane === 'onboarding' ? <Joining me={me} card={card} back={back(key, p.name, mobile)} act={can('confirm_onboard') ? () => setAct(joinAct(p)) : undefined} noShow={can('drop_onboard') ? () => setAct(noShowAct(p)) : undefined} reload={reload} keyId={key} />
          : pane === 'assess' ? <AssessPane me={me} card={card} setAct={setAct} reload={reload} back={back(key, p.name, mobile)} />
          : pane === 'leave' ? <LeavePane me={me} card={card} can={can} why={why} setAct={setAct} reload={reload} back={back(key, p.name, mobile)} />
          : <><PaneHead title={TITLES.events} back={back(key, p.name, mobile)} /><Events rows={card.events} more={card.events_remaining} /></>}
      </SplitView>
      {pick && <PickUnit pick={pick} onClose={() => setPick(null)} onDone={done} />}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </PageScope>
  );
}
const back = (key: string, name: string, mobile: boolean) => (mobile ? { label: name, href: personHref(key) } : undefined);

function About({ card, status, now: n, term, since, files, past, may, reload, more, form, keyId, merge, setAct }: { card: PersonCard; status: NonNullable<PersonCard['person']>; now?: Now; term?: Span; since: Target['since']; files: React.ReactNode; past?: React.ReactNode; may: (k: string) => boolean; reload: () => void; more: MenuAct[]; form: boolean; keyId: string; merge: boolean; setAct: (a: ListAct) => void }) {
  const p = status, leave = card.leave.find((l) => ['draft', 'pending', 'approved'].includes(l.state));
  const free = useRead<PeopleList>('people_list', ALL_PEOPLE, merge);
  const others = (free.data?.rows ?? []).filter((x) => !x.user_id && x.status !== 'pending');
  const acts = [...(merge ? [{ label: t('并入已有档案'), sub: t('名单里已经登记过这个人'), disabled: !others.length, onClick: () => setAct(mergeAct(p, others)) }] : []), ...more];
  const [open, setOpen] = useState<Open | null>(null), x = (a: unknown) => (a == null ? '' : String(a));
  const target: Target = { id: p.id, name: p.name, units: card.units, report: card.report_to, since,
    v: { to: x(card.report_to?.id), rank: x(p.rank), org: x(n?.org), dept: x(n?.dept), role: x(n?.role), mentor: x(n?.mentor), co_mentor: x(n?.co_mentor), major: x(n?.major), enroll_year: x(n?.enroll_year), grad_on: ym(n?.grad_on), mode: x(n?.mode), city: x(n?.city), load: x(n?.load), roster: x(n?.roster), visiting: x(n?.visiting ?? false), end_on: x(term?.end_on).slice(0, 10),
      name: p.name, no: x(p.no), joined: x(p.joined_on).slice(0, 10), left: x(p.left_on).slice(0, 10), direction: x(p.direction), note: x(p.note) } };
  const rows: [string, string, React.ReactNode][] = [
    ['', t('状态'), (p.status !== 'active' || p.away_since || leave) && <><PersonMark p={{ ...p, leaving: leave ? { state: leave.state, label: leave.label, on: leave.on } : null }} />{p.away_since && !leave && p.status !== 'left' && <span className="ml-2 text-muted-foreground">{t('{0} 起', { 0: day(p.away_since) })}</span>}</>],
    ['name', t('姓名'), may('name') && p.name], ['rank', t('级别'), p.rank_label], ['role', t('学校身份'), nameOf(ROLES, n?.role)], ['org', t('单位'), [orgLine(n) || (p.status === 'left' && p.school), nameOf(CAMPUS, n?.campus)].filter(Boolean).join(' · ')], ['year', t('入学年份'), studies(n) && studyLine(n)], ['mentor', t('导师'), [n?.mentor, n?.co_mentor && t('小导师 {0}', { 0: n.co_mentor })].filter(Boolean).join(' · ')],
    ['report', t('汇报给'), card.report_to && <>{card.report_to.name}{card.report_to.auto && <span className="ml-2 text-small text-muted-foreground">{card.report_to.why === 'rank' ? t('按级别') : t('按研究单元')}</span>}</>],
    ['mode', t('参与方式'), modeLine(n)], ['term', t('聘期'), [nameOf(ROSTER, n?.roster), term && (term.start_on || term.end_on) && during(term), n?.visiting && t('访问')].filter(Boolean).join(' · ')],
    ['joined', t('加入日期'), p.joined_on && day(p.joined_on)], ['left', t('离开日期'), p.left_on && day(p.left_on)], ['no', t('编号'), p.no], ['', t('学历'), card.degree ? t(card.degree) : p.edu && <>{p.edu}<span className="ml-2 text-small text-muted-foreground">{t('原登记')}</span></>], ['direction', t('研究方向'), p.direction], ['note', t('备注'), p.note],
    ['', t('本学期逾期'), !!p.term_late && t('{n} 次', { n: p.term_late })], ['', t('账号'), t(p.account)], ['', t('忽略理由'), p.ignore_note], ['', t('招聘记录'), p.candidate_id && <a className="text-brand hover:underline" href={candHref(p.candidate_id)}>{t('看申请时的资料')}</a>]];
  return <>
    <PaneHead title={TITLES['']} actions={<>{form && p.status !== 'pending' && <Btn href={personHref(keyId, 'form')}>{t('填个人资料表')}</Btn>}{acts.length > 0 && <MenuButton label={p.status === 'pending' || p.status === 'ignored' ? t('其他') : t('登记变动')} acts={acts} />}</>} />
    {p.status === 'pending' && <Note className="mb-3" title={t('这个人用飞书登录过，还没有档案，账号没有启用。')}>{t('是中心的人就确认在岗；名单里登记过的并入已有档案；不是中心的人可以忽略。')}</Note>}
    <Group>{rows.map(([key, label, v]) => {
      const text = v || undefined, edit = key && may(key) ? EDITS[key] : undefined;
      if (!edit && !text) return null;
      const body = <><span className="w-24 shrink-0 text-muted-foreground">{label}</span><span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{text ?? <span className="text-[var(--zz-label-3)]">{t('填')}</span>}</span></>;
      return edit ? <button key={label} type="button" data-row={key} aria-haspopup="dialog" aria-label={t('改{0}的{1}', { 0: p.name, 1: label })} onClick={(e) => setOpen({ edit, people: [target], at: e.currentTarget })}
        className={cn('flex min-h-11 w-full items-start gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2.5 text-left last:border-b-0 hover:bg-[var(--zz-fill)]', open?.edit.key === key && 'bg-[var(--zz-fill)]')}>{body}<ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--zz-label-3)]" /></button>
        : <GroupRow key={label} className="items-start py-2.5">{body}</GroupRow>; })}</Group>
    <EditHost open={open} onClose={() => setOpen(null)} onDone={reload} />
    {files}
    {past}
  </>;
}

// 教育经历：只记已毕业的；没有记过、又不能改的，不出这一段
function Education({ card, edit, setAct }: { card: PersonCard; edit: boolean; setAct: (a: ListAct) => void }) {
  const p = card.person!, xs = card.education ?? [];
  if (!xs.length && !edit) return null;
  return <><SectionHead actions={edit && xs.length > 0 ? <Btn onClick={() => setAct(eduAct(p))}>{t('记一段')}</Btn> : undefined}>{t('教育经历')}</SectionHead>
    <Group>{xs.length === 0 ? <NavRow title={<span className="text-[var(--zz-label-3)]">{t('填')}</span>} onClick={() => setAct(eduAct(p))} />
      : xs.map((e) => <NavRow key={e.id} title={[t(e.degree_label), [e.school, e.dept].filter(Boolean).join(' '), e.major].filter(Boolean).join(' · ')} sub={[e.enroll_year && t('{0} 年入学', { 0: e.enroll_year }), e.grad_on && t('{0} 毕业', { 0: ym(e.grad_on) })].filter(Boolean).join(' · ')} onClick={edit ? () => setAct(eduAct(p, e)) : undefined} />)}</Group></>;
}

// 合同和工资：只有中心负责人、财务岗和本人看得到，单独读
function Contracts({ who, units, setAct, act }: { who: { id: string; name: string }; units: InUnit[]; setAct: (a: ListAct) => void; act: ListAct | null }) {
  const q = useRead<Private>('person_private', { id: who.id }), d = q.data, [at, setAt] = useState<Contract | null>(null), [open, setOpen] = useState<Open | null>(null);
  const pick = useRef<HTMLInputElement>(null), to = useRef<Contract | null>(null);
  const was = useRef(act);
  useEffect(() => { if (was.current && !act) q.reload(); was.current = act; }, [act]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return q.error ? <Loading error={q.error} rows={1} /> : null;
  if (d.scope === 'none') return null;
  const way = nameOf(PAY_WAYS, d.way), rows = d.edit || d.way !== 'undecided', send = (c: Contract) => { to.current = c; pick.current?.click(); };
  if (!rows && !d.contracts.length) return null;
  return <><SectionHead actions={d.edit ? <Btn onClick={() => setAct(contractAct(who))}>{t('登记合同')}</Btn> : undefined}>{t('合同和工资')}</SectionHead>
    <Group>
      {d.contracts.map((c) => <NavRow key={c.id} title={[c.kind && t(c.kind), c.party].filter(Boolean).join(' · ') || c.no || t('合同')} sub={[c.no, (c.start_on || c.end_on) && during(c), c.file ? t('有文件') : t('没有文件')].filter(Boolean).join(' · ')} onClick={c.edit || c.file ? () => setAt(c) : undefined} />)}
      {rows && (d.edit ? <button type="button" aria-haspopup="dialog" aria-label={t('改{0}的{1}', { 0: who.name, 1: t('发放办法') })} onClick={(e) => setOpen({ edit: EDITS.pay, people: [{ id: who.id, name: who.name, units, v: { way: d.way } }], at: e.currentTarget })} className="flex min-h-12 w-full items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 text-left last:border-b-0 hover:bg-[var(--zz-fill)]">
        <span className="min-w-0 flex-1">{t('发放办法')}{d.hint && <span className="block text-small text-muted-foreground">{d.hint}</span>}</span><span className="text-sub text-muted-foreground">{way}</span><ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--zz-label-3)]" /></button>
        : <NavRow title={t('发放办法')} sub={d.hint} value={way} />)}
      {d.base != null && <NavRow title={t('每月基本工资')} value={money(d.base)} />}
    </Group>
    <p className="mt-2 px-1 text-small text-muted-foreground">{t('只有中心负责人、财务岗和本人看得到。')}</p>
    <input ref={pick} type="file" accept=".pdf,application/pdf" hidden aria-label={t('合同文件')} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && to.current) void sendContract(to.current, f).then(q.reload, notify.err); }} />
    <EditHost open={open} onClose={() => setOpen(null)} onDone={q.reload} />
    {at && <DetailSheet title={t('{0}的合同', { 0: who.name })} onClose={() => setAt(null)} facts={[[t('签约单位'), at.party], [t('类型'), at.kind && t(at.kind)], [t('合同编号'), at.no], [t('起止'), (at.start_on || at.end_on) && during(at)], [t('文件'), at.file]]}
      acts={[...(at.file ? [{ label: t('下载文件'), onClick: () => void openContract(at).catch(notify.err) }] : []), ...(at.edit ? [{ label: at.file ? t('换文件') : t('传文件'), onClick: () => send(at) }, { label: t('修改'), onClick: () => setAct(contractAct(who, at)) }, { label: t('删掉这份合同'), onClick: () => setAct(dropContractAct(at)) }] : [])]} />}
  </>;
}

function Units({ card, teacher, name, pid, can, why, setAct, setPick, done, back: b }: { card: PersonCard; teacher: boolean; name: string; pid: string; can: (k: string) => boolean; why: (k: string) => string | null; setAct: (a: ListAct) => void; setPick: (p: Pick) => void; done: (m: string) => void; back?: { label: string; href: string } }) {
  // 一起做的人：同一个研究单元里在岗的，从名单里找；只看得到本人的没有名单，不写
  const all = useRead<PeopleList>('people_list', ALL_PEOPLE, card.scope === 'all');
  const mates = (u: InUnit) => (all.data?.scope === 'all' ? all.data.rows.filter((x) => x.id !== pid && (x.status === 'active' || x.status === 'offroll') && x.units.some((y) => y.id === u.id)) : []);
  const who = { id: pid, name, units: card.units }, add = can('arrange_members') ? () => setPick({ k: 'add', people: [who] }) : undefined;
  const out = (u: InUnit): ListAct => ({ title: t('把{0}移出「{1}」？', { 0: name, 1: u.name }), submitLabel: t('移出'), fields: [], hint: t('移出后不能再从这个研究单元提交支出申请、申领接口额度，已提交的照常办理。本人会收到通知。'),
    run: () => rpc('remove_project_member', { project_id: u.id, person_id: pid }).then(() => done(t('已移出'))) });
  return <>
    <PaneHead title={TITLES.units} back={b} actions={add && card.units.length > 0 && <Btn onClick={add}>{t('再加一个')}</Btn>} />
    {card.units.length === 0 ? <Blank action={add && !card.unassigned ? <Btn onClick={add}>{t('安排到研究单元')}</Btn> : undefined}>{teacher ? t('老师不用安排研究单元。') : card.wish_unit ? t('还没有安排。录用时写的是拟加入「{0}」。', { 0: card.wish_unit }) : card.unassigned && !add ? t('还没有安排，由中心负责人定。') : t('没有在研究单元里。')}</Blank>
      : <Group>{card.units.map((u) => <div key={u.id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0">
        <span className="min-w-48 flex-1"><a className="block text-body hover:text-brand hover:underline" href={unitHref(u.id)}>{u.name}</a>
          <span className="block text-small text-muted-foreground">{[u.topic, u.owner && t('负责人'), u.joined_on && t('{0} 加入', { 0: day(u.joined_on) }), u.holding > 0 && t('有 {n} 条接口额度没收回', { n: u.holding })].filter(Boolean).join(' · ')}</span>
          {mates(u).length > 0 && <span className="mt-0.5 block text-sub"><span className="text-muted-foreground">{t('一起做的：')}</span>{mates(u).map((x, i) => <span key={x.id}>{i > 0 && t('、')}<a className="hover:text-brand hover:underline" href={personHref(x.id)}>{x.name}</a></span>)}</span>}</span>
        {can('move_member') && u.member && !u.owner && (u.holding > 0 ? <Btn href={unitHref(u.id, 'resource')}>{t('去收回额度')}</Btn>
          : <span className="flex gap-2"><Btn onClick={() => setPick({ k: 'move', people: [who], from: u })}>{t('调到别的单元')}</Btn><Btn onClick={() => setAct(out(u))}>{t('移出')}</Btn></span>)}
      </div>)}</Group>}
    {card.scope === 'all' && !add && card.unassigned && why('arrange_members') && <p className="mt-2 px-1 text-small text-muted-foreground">{t('由中心负责人安排。')}</p>}
  </>;
}

function Joining({ me, card, back: b, act, noShow, reload, keyId }: { me: Me; card: PersonCard; back?: { label: string; href: string }; act?: () => void; noShow?: () => void; reload: () => void; keyId: string }) {
  const o = card.onboarding, waiting = card.person!.status === 'onboarding';
  const start = () => rpc('hr_start_person_onboarding', { person: card.person!.id }).then(reload).catch(notify.err);
  if (!o) return <><PaneHead title={TITLES.onboarding} back={b} /><Blank action={act ? <Btn onClick={start}>{t('开一份入职清单')}</Btn> : undefined}>{t('还没有入职清单。')}</Blank></>;
  const now = o.steps.find((s) => !s.done);
  return <>
    <PaneHead title={TITLES.onboarding} back={b} sub={[o.owner && t('经办 {0}', { 0: o.owner }), t('{0} 开始', { 0: day(o.started_at) })].filter(Boolean).join(' · ')} actions={noShow && <Btn onClick={noShow}>{t('没有来入职')}</Btn>} />
    <Group>{o.steps.map((s) => <GroupRow key={s.key}>{s.done ? <CircleCheck aria-hidden className="size-4.5 shrink-0 text-brand" /> : <CircleOpen aria-hidden className="size-4.5 shrink-0 text-[var(--zz-label-3)]" />}
      <span className="flex-1">{t(s.label)}</span><span className="text-sub text-muted-foreground">{s.done ? t('已办') : s === now ? t('现在办这一步') : ''}</span></GroupRow>)}</Group>
    {card.mine && o.stage === 'profile' && <div className="mt-4"><Blank action={<Btn href={personHref(keyId, 'form')}>{t('填个人资料表')}</Btn>}>{t('轮到你了：填好个人资料，秘书再约你签合同。')}</Blank></div>}
    {!o.closed && !(card.mine && o.stage === 'profile') && <><SectionHead>{t('办理')}</SectionHead><Legacy><Onboarding me={me} only={o.id} onDone={reload} /></Legacy></>}
    {waiting && !act && !card.mine && <p className="mt-3 px-1 text-sub text-muted-foreground">{t('人到岗后由管人员的人确认入职。')}</p>}
  </>;
}

export function Events({ rows, more = 0 }: { rows: Event[]; more?: number }) {
  if (!rows.length) return <Blank>{t('还没有记录。')}</Blank>;
  return <><Group>{rows.map((e, i) => <div key={i} className="flex gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0"><span className="w-22 shrink-0 text-sub text-muted-foreground tabular-nums">{day(e.at)}</span>
    <span className="min-w-0 flex-1"><span className="block text-body">{e.title}</span>{(e.detail || e.actor) && <span className="block text-small break-words whitespace-pre-wrap text-muted-foreground">{[e.detail, e.actor].filter(Boolean).join(' · ')}</span>}</span></div>)}</Group>
    {more > 0 && <p className="mt-2 px-1 text-sub text-muted-foreground">{t('更早的 {n} 条没有列出。', { n: more })}</p>}</>;
}
