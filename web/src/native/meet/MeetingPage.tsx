// 一场会（/meeting/<编号>）：同一页按状态显示会前、会中、会后。编号是排期的；?rehearse=1 是主持人彩排。
// 会前：报告这一场（对话框和接口与原来相同，apply.tsx）；主持人接收、排序、彩排、改时间、取消。会中：共享翻页（deck.tsx）。会后：各稿收到的意见、录音、签到名单。财务人事会会中、会后都是幻灯（FinDeck.tsx）。
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useRoute } from '@/app/Shell';
import { useToolbar } from '@/app/Toolbar';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { rpc, useViews, type Me } from '../../api';
import { ApplyDialog } from '../../apply';
import { go } from '../../bridge';
import { Attach, Deck, ReadPaper, loadSource, verOf, type Material, type Source } from './deck';
import { FinDeck } from './FinDeck';
import { periodOf } from '../../iterate';
import { usePresence } from '../../live';
import { usePoll } from '../../poll';
import { bjAt, bjDay, bjTime, type Session } from '../../schedule';
import { today } from '../../ui';
import { t } from '../../i18n';
import { PrimaryBtn } from '../finance/kit';
import { Group, GroupHead, GroupNone, GroupRow } from '../group';
import { Loading, Segmented, notify } from '../kit';
import { ActHost, type ListAct } from '../list';
import { Blank, Btn, Facts, MenuButton } from '../split';
import { names, pendingOf, reportsOf, type Meet, type Report } from './model';

const Wide = 'mx-auto max-w-[1200px] pt-3 pb-8';
const Two = 'grid gap-x-7 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]';
interface Minutes { id: string; link: string | null; body: string | null }

export function NativeMeeting({ me, id }: { me: Me; id: string }) {
  const rehearse = new URLSearchParams(useRoute().split('?')[1] ?? '').get('rehearse') === '1';
  const { data, error, reload } = useViews<{ m: Meet[]; s: Session[]; mats: Material[] }>({ m: ['meeting_page', { id }], s: ['meeting_session', { id }], mats: ['pitch_material'] }, id);
  const m = data?.m[0], s = data?.s[0], live = m?.state === 'live';
  usePoll(() => reload(['m']), live ? 10000 : 30000, { on: !!m && (live || m.state === 'next') });   // 签到、发言名单跟着变；到点开会自己换到会中
  const [act, setAct] = useState<ListAct | null>(null), [apply, setApply] = useState(false), [sorting, setSorting] = useState(false);
  const refresh = () => reload();
  const seminar = m?.kind === 'seminar', fin = m?.kind === 'finance', can = !!m?.can_run && m.state === 'next' && (seminar || fin) && !rehearse;
  const canReport = m?.state === 'next' && seminar && !!s?.seminar && !(s.cfp_until && Date.parse(s.cfp_until) < Date.now());
  useToolbar({ title: m?.title ?? t('会议'), back: rehearse ? { label: t('会前'), href: `#/meeting/${id}` } : fin ? { label: t('财务人事会议'), href: `#/finmeet/${id}` } : { label: t('会议'), href: '#/meetings' },
    status: m && [rehearse ? t('彩排') : m.state === 'live' ? t('正在开') : m.state === 'past' ? t('已开完') : m.state === 'cancelled' ? t('已取消') : null, bjAt(m.starts_at)].filter(Boolean).join(' · '),
    primary: can ? <PrimaryBtn onClick={() => go(`#/meeting/${id}?rehearse=1`)}>{t('彩排')}</PrimaryBtn> : canReport && !rehearse ? <PrimaryBtn onClick={() => setApply(true)}>{t('报告这一场')}</PrimaryBtn> : undefined }, [data, rehearse]);
  if (!data) return <Loading error={error} />;
  if (!m) return <div className={Wide}><Blank action={<Btn href="#/meetings">{t('看会议')}</Btn>}>{t('没有这场会，或无权查看。')}</Blank></div>;
  const reports = reportsOf(m);

  // ---------- 主持人能办的 ----------
  const move: ListAct = { title: t('改时间'), label: t('保存'), hint: t('开会前 72 小时内改的，群里会收到更改通知；中心日历一并改。'),
    fields: [{ name: 'on', label: t('日期（北京时间）'), type: 'date', value: bjDay(m.starts_at) }, { name: 'time', label: t('开始时间（北京时间）'), type: 'time', value: bjTime(m.starts_at) }],
    // 报告截止照原来的；新的开会时间早于它的才重算（开会前 2 小时）
    run: (v) => { const cfp = s?.cfp_until && Date.parse(s.cfp_until) < Date.parse(`${v.on}T${v.time}:00+08:00`) ? s.cfp_until : null;
      return rpc('edit_session', { id, on: v.on, time: v.time, minutes: s?.minutes ?? 90, cfp_on: cfp && bjDay(cfp), cfp_time: cfp && bjTime(cfp), theme: s?.theme ?? null, note: s?.note ?? null }); } };
  const cancel: ListAct = { title: t('取消这场：{0}', { 0: m.title }), label: t('取消这场'), hint: t('已发过通知的群会收到取消通知，中心日历上的这一次一并删掉。'),
    fields: [{ name: 'reason', label: t('原因（选填，写进通知）'), required: false }], run: (v) => rpc('cancel_session', { id, reason: v.reason || null }) };
  const link = (title: string, fn: string, hint: string, label: string): ListAct => ({ title, label: t('保存'), hint, fields: [{ name: 'link', label, required: false }], run: (v) => rpc(fn, { event: m.event_id, link: v.link || null }) });
  const links = m.can_run && seminar && m.event_id && !rehearse && <MenuButton label={t('会议设置')} acts={[
    ...(live && reports.length > 1 ? [{ label: t('报告顺序'), onClick: () => setSorting(true) }] : []),
    { label: t('飞书会议'), onClick: () => setAct(link(t('填飞书会议'), 'set_feishu_meeting', t('粘贴飞书会议链接或 9 位会议号。会议请开录制。'), t('飞书会议链接或会议号'))) },
    { label: t('Zoom 会议'), onClick: () => setAct(link(t('填 Zoom 会议'), 'set_zoom_meeting', t('粘贴 Zoom 会议链接或会议号。会议请开云录制。'), t('Zoom 会议链接或会议号'))) },
    { label: t('录音'), onClick: () => setAct(link(t('填录音链接'), 'set_minutes', t('没有自动挂上录音时再填。'), t('飞书妙记或录屏的链接'))) }]} />;
  // 讲座等会的会议设置、写纪要还在原来的现场页；财务人事会的旧地址会换到这里，设置另带 ?set=1
  const old = m.can_run && !seminar && m.event_id && <Btn href={`#/live/${m.event_id}${fin ? '?set=1' : ''}`}>{t('会议设置')}</Btn>;
  const join = m.meet_url && <a className="text-brand underline underline-offset-2" href={m.meet_url} target="_blank" rel="noreferrer">{t('进入')}</a>;
  const tools = (m.meet_url || links || old) && <>{m.meet_url && <Btn href={m.meet_url}>{t('进入视频会议')}</Btn>}{links}{old}</>;
  const dialogs = <><ActHost act={act} onClose={() => setAct(null)} onDone={() => { notify.ok(t('已办：{0}', { 0: act!.title })); refresh(); }} />
    {apply && s?.seminar && <Legacy><ApplyDialog seminar={s.seminar} session={id} me={me.id} period={periodOf(today())} onClose={(ok) => { setApply(false); if (ok) { notify.ok(t('已提交报告')); refresh(); } }} /></Legacy>}</>;

  // ---------- 彩排、会中 ----------
  if (rehearse && !m.can_run) return <div className={Wide}><Blank>{t('只有主持人可以彩排。')}</Blank></div>;
  if (rehearse && m.state === 'next') return <div className="pt-3 pb-8"><p className="mb-3 px-1 text-sub text-muted-foreground">{t('彩排只有你看得到，翻页不同步给别人。')}</p>{fin ? <FinDeck m={m} rehearse /> : <Deck m={m} me={me.id} mats={data.mats} rehearse onDone={refresh} />}</div>;
  if (live) return <div className="pt-3 pb-8">
    <SignIn m={m} onDone={refresh} />
    {seminar ? <Deck m={m} me={me.id} mats={data.mats} extra={tools} sorter={sorting && m.can_run ? (now) => <><Lineup id={id} reports={reports} can mats={data.mats} brief now={now} onDone={refresh} pending={[]} /><div className="mt-3"><Btn onClick={() => setSorting(false)}>{t('完成')}</Btn></div></> : undefined} onDone={refresh} /> : fin ? <FinDeck m={m} extra={tools} /> : <div className={Two}><Code m={m} /><div>{tools && <div className="flex flex-wrap gap-2">{tools}</div>}<Roll m={m} /></div></div>}
    {dialogs}
  </div>;

  // ---------- 会后 ----------
  if (m.state === 'past') return <div className={Wide}>{fin && <FinDeck m={m} />}<div className={Two}>
    <div>{seminar ? <Notes m={m} reports={reports} /> : <MinutesText event={m.event_id} />}</div>
    <div><GroupHead>{t('录音')}</GroupHead><Group>{m.recording ? <a href={m.recording} target="_blank" rel="noreferrer" className="flex min-h-11 items-center px-3.5 text-body text-brand">{t('会议录音')}</a> : <GroupNone>{t('还没有录音。')}</GroupNone>}</Group>
      {(links || old) && <div className="mt-2 flex justify-end">{links}{old}</div>}<Roll m={m} /></div>
  </div>{dialogs}</div>;

  // ---------- 会前、已取消 ----------
  return <div className={Wide}><div className={Two}>
    <div>{seminar ? <>{can && <Pending rows={pendingOf(m)} onDone={refresh} />}<Lineup id={id} reports={reports} can={can} mats={data.mats} onDone={refresh} pending={can ? [] : pendingOf(m)} /></> : <><GroupHead>{t('这场会')}</GroupHead><Facts rows={facts(m, s, join)} /></>}</div>
    <div>{seminar && <><GroupHead>{t('这场会')}</GroupHead><Facts rows={facts(m, s, join)} /></>}
      {m.kind === 'dmeet' && m.state === 'next' && <div className="mt-4"><Btn href="#/tasks/meet">{t('改约、取消')}</Btn></div>}
      {fin && <div className="mt-4"><Btn href={`#/finmeet/${id}`}>{t('看议程')}</Btn></div>}
      {m.can_run && m.state === 'next' && (seminar || m.kind === 'lecture') && <div className="mt-4 flex flex-wrap gap-2">{seminar && canReport && can && <Btn onClick={() => setApply(true)}>{t('报告这一场')}</Btn>}<Btn onClick={() => setAct(move)}>{t('改时间')}</Btn><Btn onClick={() => setAct(cancel)}>{t('取消这场')}</Btn></div>}</div>
  </div>{dialogs}</div>;
}

const facts = (m: Meet, s: Session | undefined, join: React.ReactNode): [string, React.ReactNode][] => [[m.kind === 'lecture' ? t('讲者') : t('主持'), m.host], [t('时间'), bjAt(m.starts_at)],
  ...(m.minutes ? [[t('时长'), t('{0} 分钟', { 0: m.minutes })] as [string, React.ReactNode]] : []), ...(m.kind === 'seminar' ? [[t('报告截止'), s?.cfp_until && bjAt(s.cfp_until)] as [string, React.ReactNode]] : []), [t('视频会议'), join]];

// 还没签到的：页面开着累计够时间自动签到，也可以输签到码。主持人不显示，照样自动签
function SignIn({ m, onDone }: { m: Meet; onDone: () => void }) {
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [ok, setOk] = useState(false);
  const p = usePresence(m.event_id ?? '', !!m.event_id && !m.my_signed && !ok, () => { setOk(true); onDone(); });
  if (m.my_signed || ok || m.can_run) return null;
  const left = p?.open ? Math.max(1, Math.ceil((p.need - p.seconds) / 60)) : null;
  const sign = () => { if (!/^\d{4}$/.test(code)) { notify.err(t('请输入四位签到码')); return; }
    setBusy(true); rpc('check_in', { code }).then(() => { setOk(true); notify.ok(t('已签到')); onDone(); }, notify.err).finally(() => setBusy(false)); };
  return <form onSubmit={(e) => { e.preventDefault(); sign(); }} className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--zz-fill)] px-4 py-3">
    <span className="min-w-0 flex-1 basis-56 text-body">{left ? t('再过 {0} 分钟自动签到，也可以输签到码', { 0: left }) : t('还没签到')}</span>
    <Input className="h-9 w-28 bg-card text-center tabular-nums" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder={t('四位签到码')} aria-label={t('四位签到码')} /><Button type="submit" className="h-9" disabled={busy}>{t('签到')}</Button></form>;
}
const Code = ({ m }: { m: Meet }) => <Group className="px-4 py-10 text-center">{m.can_run && <><p className="text-sub text-muted-foreground">{t('签到码')}</p><p className="pl-[.12em] text-[clamp(3.5rem,11vw,7rem)] leading-tight font-semibold tracking-[.12em] tabular-nums">{m.code ?? '····'}</p></>}<p className="text-sub text-muted-foreground">{t('{0} 人已签到', { 0: m.signed ?? 0 })}</p></Group>;

function Roll({ m }: { m: Meet }) {
  const xs = names(m.roll);
  return <><GroupHead right={t('{0} 人', { 0: m.signed ?? xs.length })}>{t('签到')}</GroupHead><Group>{xs.length ? <ul className="grid grid-cols-3 gap-x-2 gap-y-1.5 px-3.5 py-3 text-sub sm:grid-cols-4">{xs.map((x, i) => <li key={i} className="truncate">{x}</li>)}</ul> : <GroupNone>{m.my_signed ? t('你已签到。') : t('没有签到记录。')}</GroupNone>}</Group></>;
}
function Notes({ m, reports }: { m: Meet; reports: Report[] }) {
  return <><GroupHead right={t('由录音自动整理')}>{t('各稿收到的意见')}</GroupHead>
    {!m.minutes_ready && !m.notes?.length ? <Group><GroupNone>{m.recording ? t('正在整理录音。') : t('还没有录音，拿到以后自动整理。')}</GroupNone></Group>
      : reports.length === 0 ? <Group><GroupNone>{t('这一场没有报告。')}</GroupNone></Group>
      : <div className="space-y-3">{reports.map((r) => { const xs = (m.notes ?? []).filter((x) => x.pitch_id === r.pitch_id); return <Group key={r.pitch_id}>
        <div className="flex items-center gap-3 border-b border-[var(--zz-sep)] bg-[var(--zz-fill)] px-3.5 py-2"><span className="min-w-0 flex-1"><b className="block text-body font-semibold">{r.title}</b><span className="block text-small text-muted-foreground">{r.reporter}</span></span><ReadPaper r={r} /></div>
        {xs.length ? xs.map((x, i) => <GroupRow key={i}><span className="min-w-0 flex-1"><span className="block text-body">{x.body}</span>{x.speaker && <span className="block text-small text-muted-foreground">{x.speaker}</span>}</span></GroupRow>) : <GroupNone>{t('没有整理出意见。')}</GroupNone>}</Group>; })}</div>}</>;
}
function MinutesText({ event }: { event: string | null }) {
  const { data } = useViews<{ x: Minutes[] }>({ x: ['meeting_minutes', { id: event ?? '00000000-0000-0000-0000-000000000000' }] });
  const body = data?.x[0]?.body;
  return <><GroupHead>{t('纪要')}</GroupHead><Group>{body ? <p className="px-3.5 py-3 text-body whitespace-pre-wrap">{body}</p> : <GroupNone>{t('还没有纪要。')}</GroupNone>}</Group></>;
}

// ---------- 会前 ----------
function Pending({ rows, onDone }: { rows: Report[]; onDone: () => void }) {
  const [long, setLong] = useState<Record<string, 'oral' | 'poster'>>({}), [busy, setBusy] = useState('');
  if (!rows.length) return null;
  const lenOf = (r: Report) => long[r.pitch_id] ?? (r.talk === 5 ? 'poster' : 'oral');
  const decide = (r: Report, accept: boolean) => { setBusy(r.pitch_id); rpc('decide_pitch', { pitch: r.pitch_id, accept, note: null, format: accept ? lenOf(r) : null }).then(() => { notify.ok(accept ? t('已接收') : t('未接收')); onDone(); }, notify.err).finally(() => setBusy('')); };
  return <><GroupHead right={t('{0} 份', { 0: rows.length })}>{t('待接收')}</GroupHead><Group>{rows.map((r) => <GroupRow key={r.pitch_id} className="flex-wrap gap-y-2">
    <span className="min-w-0 flex-1 basis-48"><span className="block text-body font-medium">{r.title}</span><span className="block text-small text-muted-foreground">{r.reporter} · {r.unit_code}</span></span>
    <Segmented size="sm" className="max-md:max-w-44" label={t('报告时长')} value={lenOf(r)} onChange={(v) => setLong({ ...long, [r.pitch_id]: v })} options={[['poster', t('5 分钟')], ['oral', t('10 分钟')]]} />
    <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => decide(r, false)}>{t('不接收')}</Button><Button size="sm" variant="secondary" disabled={!!busy} onClick={() => decide(r, true)}>{t('接收')}</Button></GroupRow>)}</Group></>;
}

// 主持人会前看得到每份的文件打不打得开（一次取一份）
function useFiles(reports: Report[], mats: Material[], on: boolean) {
  const [got, set] = useState<Record<string, Source>>({}), key = on ? reports.map((r) => r.pitch_id + verOf(mats, r)).sort().join() : '';
  useEffect(() => { if (!key) return; let live = true; (async () => { for (const r of reports) { const s = await loadSource(r, verOf(mats, r)); if (!live) return; set((x) => ({ ...x, [r.pitch_id]: s })); } })(); return () => { live = false; }; }, [key]);   // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}
// brief：会中在幻灯右边用，只列题目和上移、下移
function Lineup({ id, reports, can, mats, pending, brief, now: cur, onDone }: { id: string; reports: Report[]; can: boolean; brief?: boolean; now?: string; mats: Material[]; pending: Report[]; onDone: () => void }) {
  const files = useFiles(reports, mats, can && !brief);
  const now = reports.map((r) => r.pitch_id).join();
  const [ids, setIds] = useState<string[] | null>(null), [busy, setBusy] = useState(false);   // 刚调过、还没重取回来的先后
  useEffect(() => { setIds(null); }, [now]);
  const rows = ids?.length === reports.length ? ids.map((x) => reports.find((r) => r.pitch_id === x)).filter((x): x is Report => !!x) : reports;
  const swap = (i: number, d: 1 | -1) => { const to = rows.map((r) => r.pitch_id); [to[i], to[i + d]] = [to[i + d], to[i]]; setIds(to); setBusy(true);
    rpc('order_session_pitches', { session: id, pitches: to }).then(onDone, (e) => { setIds(null); notify.err(e); onDone(); }).finally(() => setBusy(false)); };
  const file = (r: Report) => { const s = files[r.pitch_id]; return !can ? null : !s ? t('正在取文件…') : s.kind === 'pdf' ? t('{0} 页', { 0: s.doc.numPages }) : <span className="text-brand">{s.kind === 'ppt' ? t('PPT 翻不了页') : t('文件打不开')}</span>; };
  return <><GroupHead right={t('{0} 份', { 0: reports.length })}>{can ? t('报告顺序') : t('本场报告')}</GroupHead>
    <Group>{reports.length === 0 ? <GroupNone>{t('还没有报告，照常开。')}</GroupNone> : rows.map((r, i) => <GroupRow key={r.pitch_id}>
      <span className="w-4 shrink-0 text-center text-sub text-muted-foreground tabular-nums">{i + 1}</span>
      <span className="min-w-0 flex-1"><span className="block text-body font-medium">{r.title}</span><span className="block text-small text-muted-foreground">{r.reporter} · {t('{0} 分钟', { 0: r.talk })}{can && !brief && <> · {file(r)}</>}</span></span>
      {!brief && <Attach r={r} mat={mats.find((x) => x.pitch_id === r.pitch_id)} onDone={onDone} />}
      {can && rows.length > 1 && <span className="flex shrink-0"><Button size="icon" variant="ghost" disabled={busy || i === 0 || rows[i - 1].pitch_id === cur} aria-label={t('{0} 上移', { 0: r.title })} onClick={() => swap(i, -1)}><ArrowUp /></Button><Button size="icon" variant="ghost" disabled={busy || i === rows.length - 1 || r.pitch_id === cur} aria-label={t('{0} 下移', { 0: r.title })} onClick={() => swap(i, 1)}><ArrowDown /></Button></span>}
    </GroupRow>)}</Group>
    {pending.length > 0 && <><GroupHead>{t('待主持人接收')}</GroupHead><Group>{pending.map((r) => <GroupRow key={r.pitch_id}><span className="min-w-0 flex-1"><span className="block text-body font-medium">{r.title}</span><span className="block text-small text-muted-foreground">{r.reporter}</span></span></GroupRow>)}</Group></>}
    {brief && cur && <p className="mt-2 px-1 text-small text-muted-foreground">{t('还没讨论的不能移到正在进行的这一份前面。')}</p>}
    {!brief && <p className="mt-2 px-1 text-small text-muted-foreground">{t('签到的人平均分到各份报告，每人发言一次；讨论时间按人数留。')}</p>}</>;
}
