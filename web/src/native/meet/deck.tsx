// 研讨会的共享翻页（#193、#194；重做后页序简化）：签到页 → 每份的稿子各页 → 这一份的讨论，一个人一个人来 → 下一份。
// 主持人翻，大家跟着看；成员可以自己翻，点「跟随」回来。只有人点了才翻：倒计时到点只变色。没有散会、结束讨论、写质疑、排队、点到。
// 彩排（rehearse）：主持人开会以前自己过一遍，不写位置。
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { getResult, rpc, uploadFile, useViews, view, type Me } from '../../api';
import { usePoll } from '../../poll';
import { t } from '../../i18n';
import { SnapshotViewer, ViewerDialog, openPdf, type PdfDoc } from '../../pdfview';
import { clock, keepZoom, leftMs, missed, mySpeak, normPos, perSpeaker, pitchNow, reportsOf, slidesOf, timerAt, turn, type Meet, type Pos, type Report } from './model';
import { Button, Group, notify, Segmented, Face, NavGroup, ListRow, Empty } from '../kit';
import { BackIcon, FullIcon, NextIcon } from '../icons';
import { keepTrying, latestWriter, same as samePos } from './sync';
import { useZoom } from './useZoom';
import { UpdateDraft, verText } from './draft';

export interface Material { pitch_id: string; name: string | null; uploaded_at: string | null; can_upload: boolean }

// ---------- 稿子的文件：先用报告人传的附件，没有的用阶段稿的 PDF；同一份只取一次 ----------
export type Source = { kind: 'pdf'; doc: PdfDoc } | { kind: 'ppt'; url: string; name: string } | { kind: 'none'; why?: string; retry?: boolean };   // retry：是没取成，不是没有文件，再取可能就好
const sources = new Map<string, Promise<Source>>();
export function loadSource(r: Report, ver: string): Promise<Source> {
  const k = `${r.pitch_id}:${r.snapshot_id}:${ver}`;
  if (!sources.has(k)) sources.set(k, (async (): Promise<Source> => {
    const mat = await getResult<{ url: string; name: string; kind: string } | null>(`/api/material/${r.pitch_id}`);
    if (mat && mat.kind !== 'pdf') return { kind: 'ppt', url: mat.url, name: mat.name };
    const url = mat?.url ?? (await getResult<{ url: string } | null>(`/api/snapshot-pdf/${r.pitch_id}`))?.url;
    if (!url) return { kind: 'none' };
    return { kind: 'pdf', doc: await openPdf(url).catch((e: Error) => { if (e?.name === 'InvalidPDFException') throw new BadPdf(t('不是能打开的 PDF')); throw new Error(t('取文件时断了')); }) };
  })().catch((e: Error): Source => ({ kind: 'none', why: e.message, retry: !(e instanceof BadPdf) }))
    .then((s) => { if (s.kind === 'none' && sources.get(k) === mine) sources.delete(k); return s; }));   // 没取到的不留着，下次再取
  const mine = sources.get(k)!;
  return mine;
}
class BadPdf extends Error {}
export const verOf = (mats: Material[], r: Report) => mats.find((x) => x.pitch_id === r.pitch_id)?.uploaded_at ?? r.version_at ?? '-';
// 没取成的，这一页开着就隔 3、8、20 秒自己再取（trying）；again 是人点了再取一次；slow 是等了一阵还没取到
function useSource(r: Report | undefined, ver: string) {
  const k = r ? `${r.pitch_id}:${r.snapshot_id}:${ver}` : '';
  const [got, set] = useState<{ k: string; s: Source; trying: boolean } | null>(null), [round, setRound] = useState(0), [late, setLate] = useState('');
  useEffect(() => {
    if (!r) return;
    const slow = setTimeout(() => setLate(k), 8000);
    const stop = keepTrying(() => loadSource(r, ver), (s) => s.kind === 'none' && !!s.retry, (s, trying) => { clearTimeout(slow); set({ k, s, trying }); });
    return () => { stop(); clearTimeout(slow); setLate(''); };
  }, [k, round]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = got?.k === k ? got : null;
  return { src: cur?.s ?? null, trying: !!cur?.trying, slow: !cur && late === k, again: () => { sources.delete(k); set(null); setRound((n) => n + 1); } };
}

export function ReadPaper({ r, page }: { r: Report; page?: number }) {
  const [open, setOpen] = useState(false);
  return <><Button size="sm" onClick={() => setOpen(true)}>{t('看稿')}</Button>
    {open && <ViewerDialog onClose={() => setOpen(false)}><SnapshotViewer id={r.pitch_id} ver={r.version_at} title={r.title} startPage={page} /></ViewerDialog>}</>;
}
// 报告人可以另传一份放映用的文件
export function Attach({ r, mat, onDone }: { r: Report; mat?: Material; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  if (!mat?.can_upload) return null;
  const up = async (f: File) => {
    if (f.size > 50 * 1024 * 1024) { notify.err(t('附件不超过 50MB')); return; }
    setBusy(true);
    try { const x = await uploadFile(`/api/material/${r.pitch_id}?name=${encodeURIComponent(f.name)}`, f); notify.ok(x.convert_later ? t('已上传。PPT 先只给下载，放映请共享屏幕') : t('已上传')); onDone(); } catch (e) { notify.err(e); }
    setBusy(false);
  };
  return <><Button size="sm" disabled={busy} title={t('PDF、PPT 或 PPTX，不超过 50MB')} onClick={() => ref.current?.click()}>{busy ? t('正在上传…') : mat.name ? t('换幻灯') : t('传幻灯')}</Button>
    <input ref={ref} type="file" accept=".pdf,.ppt,.pptx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) up(f); e.target.value = ''; }} /></>;
}

function useNow() {
  const [now, set] = useState(Date.now());
  useEffect(() => { const x = setInterval(() => set(Date.now()), 1000); return () => clearInterval(x); }, []);
  return now;
}

// ---------- 共享翻页：位置和外框，研讨会（Deck）和财务人事会（FinDeck）共用 ----------
// 主持人翻到哪一页写在服务端；别人跟着看，自己翻过就停在自己的一页，点「跟随」回来。stamp：主持人写位置时另带的（研讨会的计时）
export function useShared(m: Meet, rehearse?: boolean, stamp: (to: Pos, shared: Pos | null) => Pos = (to) => to) {
  const live = !rehearse && m.state === 'live' && !!m.event_id, lead = live && m.can_run;   // lead：翻页给大家看的人
  const [own, setOwn] = useState<Pos>({ key: 'signin' });         // 自己看的一页
  const [shared, setShared] = useState<Pos | null>(null);          // 主持人翻到的一页
  const [follow, setFollow] = useState(true);
  const [mine, setMine] = useState(false);                         // shared 是不是这个窗口自己翻到的（另一位主持人也可能在翻）
  const seen = useRef('');
  const pen = useMemo(() => latestWriter<Pos>({ send: (pos) => rpc('deck_set', { event: m.event_id, pos }, AbortSignal.timeout?.(8000)), fail: (e) => notify.err(t('没有同步给大家，请再翻一次：{0}', { 0: (e as Error).message })) }), [m.event_id]);
  useEffect(() => { addEventListener('pagehide', pen.flush); return () => { removeEventListener('pagehide', pen.flush); pen.flush(); }; }, [pen]);
  // 每 2 秒读一次位置，没有变化放长到 5 秒；页面在后台不读
  const pull = () => { const at = pen.mark(); return view<{ pos: Pos | null; updated_at: string }>('meeting_deck', { event_id: m.event_id! }, { fresh: true }).then(([x]) => {
    if (at === null || pen.mark() !== at) return true;   // 自己翻的还没写完，或读的时候又翻了：读到的可能是旧的，不用
    const changed = (x?.updated_at ?? '') !== seen.current; seen.current = x?.updated_at ?? '';
    const to = x?.pos && normPos(x.pos);
    if (to && !samePos(to, shared)) { setShared(to); setMine(false); }
    return changed;
  }); };
  usePoll(pull, 2000, { max: 5000, now: true, on: live });
  // soft：放大、拖动时连着来的，写得稀一点
  const show = (to: Pos, soft = false) => {
    if (!lead) { setOwn(to); setFollow(false); return; }
    const full = stamp(to, shared);
    setOwn(full); setShared(full); setMine(true); setFollow(true);
    pen.put(full, soft);
  };
  const on = follow && !!shared;
  return { live, lead, shared, at: on ? shared! : own, drive: !on || mine, follow, show, setFollow: (v: boolean, pos: Pos) => { if (!v) setOwn(pos); setFollow(v); } };
}
// 一页的外框：题目、「跟随 / 自己翻」、上一页下一页、投屏。flow：手机上按内容高，不在框里滚。翻页键：← → 空格 PageUp PageDown，稿子页另有 + - 0 放大、缩小、整页；在输入框、分段控件、对话框里不翻
export function DeckFrame({ d, pos, title, sub, bare, flow, extra, timer, count, zoom, end, step, children }: { d: ReturnType<typeof useShared>; pos: Pos; title: string; sub: string; bare?: boolean; flow?: boolean; extra?: ReactNode; timer?: ReactNode; count?: string; zoom?: { bar: ReactNode; key: (d: 1 | -1 | 0) => void };
  end: (d: 1 | -1) => boolean; step: (d: 1 | -1) => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest?.('input,textarea,select,[role=radiogroup],[role=tablist]') || document.querySelector('dialog[open],[role=dialog]')) return;
      const to = e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !el.closest?.('button,a')) ? 1 : e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : 0;
      if (to) { e.preventDefault(); step(to); return; }
      const z = e.key === '+' || e.key === '=' ? 1 : e.key === '-' || e.key === '_' ? -1 : e.key === '0' ? 0 : null;
      if (zoom?.bar && z !== null) { e.preventDefault(); zoom.key(z); }
    };
    addEventListener('keydown', h); return () => removeEventListener('keydown', h);
  });
  const project = () => { if (document.fullscreenElement) document.exitFullscreen(); else root.current?.requestFullscreen?.().catch(() => null); };
  return <section ref={root} data-deck={pos.key} aria-label={t('共享翻页')} className="flex min-w-0 flex-col bg-background [&:fullscreen]:p-4">
    <div className={cn('mb-2 flex min-h-9 items-center gap-x-3 gap-y-1 px-1', !bare && 'max-md:flex-wrap')}>
      <div data-stage="" className={cn('min-w-0 flex-1 max-md:basis-1/2', bare && 'max-md:hidden')}><p className="truncate text-body font-semibold">{title}</p>
        <p className="truncate text-small text-muted-foreground max-md:hidden">{sub}</p></div>
      {extra && <span className="flex gap-2 max-md:hidden in-[:fullscreen]:hidden">{extra}</span>}
      {timer}
      {d.live && !d.lead && <Segmented size="sm" label={t('翻页')} value={d.follow ? 'follow' : 'own'} onChange={(v) => d.setFollow(v === 'follow', pos)} options={[['follow', t('跟随')], ['own', t('自己翻')]]} />}
    </div>
    <div data-stage="" className={cn('flex h-[42dvh] min-h-80 flex-col overflow-auto rounded-xl bg-card p-3 ring-1 ring-sep md:h-[calc(100dvh-var(--deck-used,13.5rem))] in-[:fullscreen]:h-auto in-[:fullscreen]:flex-1', flow && 'max-md:h-auto')}>{children}</div>
    <div data-deck-bar="" className={cn('mt-2 flex items-center gap-2 in-[:fullscreen]:[&_svg]:size-6!', zoom?.bar && 'max-md:grid max-md:grid-cols-[1fr_auto_1fr]')}>
      <Button className="max-md:flex-1" disabled={end(-1)} onClick={() => step(-1)}><BackIcon />{t('上一页')}</Button>
      {zoom?.bar}
      <span data-stage="" className="min-w-14 text-center text-sub text-muted-foreground tabular-nums md:flex-1">{count}</span>
      <Button kind={d.lead ? 'primary' : 'normal'} className="max-md:flex-1" disabled={end(1)} onClick={() => step(1)}>{t('下一页')}<NextIcon /></Button>
      <Button kind="quiet" size="icon" className="max-md:hidden" onClick={project} title={t('投屏')} aria-label={t('投屏')}><FullIcon /></Button>
    </div>
  </section>;
}
export const CodeCard = ({ m }: { m: Meet }) => <Group className="px-4 py-3 text-center"><p className="text-small text-muted-foreground">{t('签到码')}</p><p className="indent-[.1em] text-stage font-semibold tracking-widest tabular-nums [--zz-stage:2.5rem]">{m.code ?? '····'}</p><p className="text-small text-muted-foreground">{t('{0} 人已签到', { 0: m.signed ?? 0 })}</p></Group>;

// ---------- 研讨会 ----------
// sorter：主持人调整报告顺序时，换下右边的报告列表
export function Deck({ m, me: who, mats, rehearse, extra, sorter, onDone }: { m: Meet; me: Me; mats: Material[]; rehearse?: boolean; extra?: ReactNode; sorter?: (now?: string) => ReactNode; onDone: () => void }) {
  const me = who.id, reports = reportsOf(m), keys = slidesOf(reports);
  const d = useShared(m, rehearse, (to, was) => ({ ...to, timer: timerAt(was?.timer, to, Date.now()) })), { live, lead, shared, at } = d;
  const said = useRef(new Set<string>()), busy = useRef(false), last = useRef<Record<string, number>>({});
  const now = useNow();
  const pos = keys.includes(at.key) ? at : { key: 'signin' };
  const [kind, pid] = pos.key.split(':'), r = reports.find((x) => x.pitch_id === pid);
  const { src, trying, slow, again } = useSource(kind === 'pages' ? r : undefined, r ? verOf(mats, r) : '-');
  const mat = r && mats.find((x) => x.pitch_id === r.pitch_id);
  const pages = src?.kind === 'pdf' ? src.doc.numPages : null, page = Math.min(pos.page ?? 1, pages ?? Infinity);

  const zoom = useZoom({ doc: kind === 'pages' && src?.kind === 'pdf' ? src.doc : null, page, view: kind === 'pages' ? pos.view : undefined, drive: d.drive, onView: (v) => d.show({ key: pos.key, page, ...(v && { view: v }) }, true) });
  const here: Pos = { ...pos, view: zoom.view };   // 跟着的人自己翻开时，从自己屏幕上看到的接着

  const show = (to: Pos) => {
    if (to.key.startsWith('pages:')) last.current[to.key.slice(6)] = to.page ?? 1;
    if (lead && to.speaker) said.current.add(to.speaker.id);
    d.show(to);
  };
  const loading = kind === 'pages' && (!src || trying);   // 稿子还没取到、没取成正要再取时不往后翻，免得跳过整份；要跳过的点「跳过这份」
  const next = (d: 1 | -1, xs = reports) => turn(xs, { ...pos, page }, d, pages, last.current);
  const same = (to: Pos) => to.key === pos.key && (kind !== 'pages' || to.page === page) && to.speaker?.id === pos.speaker?.id;
  const end = (d: 1 | -1) => same(next(d)) || (loading && d === 1);
  const step = async (d: 1 | -1) => {
    if (busy.current) return;
    // 这份的人都说完、要往下翻时先取一次名单：刚签到、刚分到这一份的排在最后，不漏掉
    if (lead && d === 1 && kind === 'queries' && next(1).key !== pos.key) {
      busy.current = true;
      const [x] = await view<Meet>('meeting_page', { id: m.id }, { fresh: true }).catch(() => []); busy.current = false;
      if (x) { const to = next(1, reportsOf(x)); if (to.key === pos.key) onDone(); if (!same(to)) show(to); return; }
    }
    if (!end(d)) show(keepZoom(here, next(d)));
  };

  const left = leftMs(shared?.timer, pos, r, now);
  const more = r && <div className="mt-4 flex flex-wrap justify-center gap-2"><Button onClick={again}>{t('再取一次')}</Button>{loading && <Button kind="quiet" onClick={() => show({ key: `queries:${r.pitch_id}` })}>{t('跳过这份')}</Button>}</div>;
  const body: ReactNode = !r ? <SignSlide m={m} reports={reports} rehearse={rehearse} />
    : kind === 'queries' ? <TalkSlide r={r} at={pos.speaker} live={live} me={me} />
    : !src ? <div className="m-auto text-center"><p className="text-sub text-muted-foreground">{t('正在取稿子…')}</p>{slow && more}</div>
    : src.kind === 'pdf' ? zoom.stage
    : src.kind === 'ppt' ? <div className="m-auto max-w-md text-center min-[1600px]:max-w-4xl"><p className="text-title font-semibold">{src.name}</p><p className="mt-1 mb-3 text-sub text-muted-foreground">{t('PPT 在这里翻不了页，请报告人共享屏幕放映。')}</p><Button href={src.url}>{t('下载')}</Button></div>
    : <NoFile r={r} why={src.why} trying={trying}>{more}</NoFile>;

  // 跟着的人看到的名单可能还没有刚分到的这一位：补取一次
  const calling = pos.speaker?.id, known = !calling || !!r?.speakers?.some((s) => s.id === calling);
  useEffect(() => { if (!known) onDone(); }, [known, calling]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 你发言的稿子；主持人翻到本人时换成「轮到你发言」，自己翻着的也看得到
  const mine = live ? mySpeak(m, me) : undefined, turnMe = live && !!shared?.key.startsWith('queries:') && shared.speaker?.id === me, signin = kind === 'signin', side = !signin || !!sorter;   // 签到页自己列了报告和发言，右边不再列

  return (
    <div style={mine ? { '--deck-used': '18.5rem' } as CSSProperties : undefined}>
    {mine && <section aria-label={turnMe ? t('轮到你发言') : t('你发言的稿子')} data-mine={turnMe ? 'now' : ''} className={cn('mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-4 py-3 ring-2 ring-brand', turnMe ? 'bg-brand text-white' : 'bg-card')}>
      <div className="min-w-0 flex-1 basis-56"><p className={cn('font-semibold', turnMe ? 'text-title' : 'text-sub text-brand')}>{turnMe ? t('轮到你发言') : t('你发言的稿子')}</p><p className={turnMe ? 'text-body' : 'text-title font-semibold'}>{mine.title}</p>{!turnMe && <p className="text-sub text-muted-foreground">{t('第 {0} 份 · {1}', { 0: reports.indexOf(mine) + 1, 1: mine.reporter })}</p>}</div><ReadPaper r={mine} /></section>}
    <div className={cn('grid gap-x-6 gap-y-4', side && 'lg:grid-cols-[minmax(0,1fr)_260px]')}>
      <DeckFrame d={d} pos={here} zoom={zoom} bare={kind !== 'pages'} title={r ? r.title : t('签到')} extra={!side && extra} end={end} step={step} count={kind === 'pages' && pages ? `${page} / ${pages}` : ''}
        sub={r ? [t('第 {0} 份，共 {1} 份', { 0: reports.indexOf(r) + 1, 1: reports.length }), r.reporter, kind === 'queries' ? t('讨论') : verText(r, mat)].filter(Boolean).join(' · ') : t('{0} 份报告', { 0: reports.length })}
        timer={left != null && <span role="timer" data-stage="" data-over={left < 0 ? '' : undefined} className={cn('shrink-0 text-title font-semibold tabular-nums', left < 0 && 'text-brand')}>{left < 0 ? t('超出 {0}', { 0: clock(left) }) : clock(left)}</span>}>{body}</DeckFrame>
      <aside className={cn('min-w-0', !side && 'md:hidden')}>
        {extra && <div className="mb-3 flex flex-wrap gap-2">{extra}</div>}
        {lead && kind !== 'signin' && <CodeCard m={m} />}
        {sorter?.(pitchNow(shared)) ?? (!signin && <NavGroup className={lead ? 'mt-6' : undefined} title={t('报告和发言')}>{reports.length === 0 ? <Empty plain>{t('还没有报告')}</Empty> : reports.map((x, i) => { /* 整份跳过的从稿子看起；只差几位的直接请人 */ const left = lead ? missed(reports, pitchNow(shared), x.pitch_id, said.current) : [], n = x.speakers?.findIndex((s) => s.id === left[0]?.id) ?? -1; return (
          <ListRow key={x.pitch_id} nav selected={x.pitch_id === pid} onClick={() => show(n >= 0 && left.length < x.speakers!.length ? { key: `queries:${x.pitch_id}`, speaker: { id: left[0].id, name: left[0].name, n } } : { key: `pages:${x.pitch_id}`, page: 1 })}
            icon={<span className="w-4 shrink-0 self-start text-center text-sub leading-6 text-muted-foreground tabular-nums">{i + 1}</span>} title={x.title} sub={x.reporter} foot={<>
              {!!x.speakers?.length && <span className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-small">{x.speakers.map((s) => <span key={s.id} className="inline-flex items-center gap-1">{s.avatar && <Face who={s} className="size-5" />}{s.name}</span>)}</span>}
              {left.length > 0 && <span data-missed className="mt-1 block text-small font-semibold text-brand">{t('还没发言：{0}', { 0: left.map((s) => s.name).join(t('、')) })}</span>}</>} />); })}</NavGroup>)}
        {r && <div className="mt-3 flex flex-wrap items-center gap-2"><ReadPaper r={r} page={kind === 'pages' ? page : undefined} /><Attach r={r} mat={mat} onDone={onDone} />{rehearse && <UpdateDraft key={r.pitch_id} r={r} mat={mat} me={who} onDone={onDone} />}
          <span className="text-small text-muted-foreground md:hidden">{verText(r, mat)}</span></div>}
      </aside>
    </div>
    </div>
  );
}

// 签到页：签到码，每份谁发言
function SignSlide({ m, reports, rehearse }: { m: Meet; reports: Report[]; rehearse?: boolean }) {
  return <div className="m-auto w-full max-w-2xl py-4 text-center min-[1600px]:max-w-6xl">
    {m.can_run && <><p className="text-sub text-muted-foreground">{t('签到码')}</p>
    <p className="indent-[.1em] text-code font-semibold tracking-widest tabular-nums">{m.code ?? '····'}</p></>}
    <p className="text-sub text-muted-foreground">{rehearse ? t('开会后显示签到码') : t('{0} 人已签到', { 0: m.signed ?? 0 })}</p>
    {reports.length > 0 && <ol className="mt-6 text-left">{reports.map((r, i) => <li key={r.pitch_id} className="flex gap-3 border-t border-sep py-3"><span className="min-w-5 text-muted-foreground tabular-nums">{i + 1}</span>
      <span className="min-w-0 flex-1"><span className="block font-medium">{r.title}</span><span className="block text-sub text-muted-foreground">{r.speakers?.length ? t('发言：{0}', { 0: r.speakers.map((s) => s.name).join(t('、')) }) : r.reporter}</span></span></li>)}</ol>}
  </div>;
}
// 讨论页：一次一个人。中间是正在说的，下面一排是这一份的其他人，说过的变淡；倒计时在页眉
function TalkSlide({ r, at, live, me }: { r: Report; at?: Pos['speaker']; live: boolean; me: string }) {
  const who = r.speakers ?? [], i = at ? who.findIndex((s) => s.id === at.id) : -1, now = at ? who[i] ?? at : undefined, done = i >= 0 ? i : at?.n ?? 0;
  if (!now) return <div className="m-auto w-full max-w-3xl py-4 text-center min-[1600px]:max-w-6xl">
    <p className="text-sub text-muted-foreground">{r.title}</p>
    <p className="mt-2 text-title font-semibold">{who.length ? t('请 {0} 位发言，每人 {1} 分钟', { 0: who.length, 1: perSpeaker(r) }) : live ? t('还没有分到发言的人，签到后自动分') : t('开会签到后自动分发言的人')}</p>
    {who.length > 0 && <Queue who={who} done={0} />}</div>;
  return <div data-speaker={now.id} className="m-auto flex w-full max-w-3xl flex-col min-[1600px]:max-w-6xl items-center py-2 text-center">
    <p className="text-sub text-muted-foreground">{r.title}</p>
    <Face who={now} className="mt-6 size-28 text-large md:size-48 md:text-stage" />
    <p className="mt-4 text-stage font-semibold">{now.name}</p>
    <p className="mt-1 text-sub text-muted-foreground">{now.id === me && live ? t('轮到你发言') : i >= 0 ? t('第 {0} 位，共 {1} 位', { 0: i + 1, 1: who.length }) : ' '}</p>
    {who.length > 1 && <Queue who={who} done={done} now={now.id} />}
  </div>;
}
const Queue = ({ who, done, now }: { who: NonNullable<Report['speakers']>; done: number; now?: string }) =>
  <ul className="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-3">{who.map((s, i) => <li key={s.id} aria-current={s.id === now || undefined} data-done={i < done && s.id !== now ? '' : undefined} className={cn('flex w-14 flex-col min-[1600px]:w-28 items-center gap-1', i < done && s.id !== now && 'opacity-35')}>
    <Face who={s} className={cn('size-10 text-small min-[1600px]:size-16', s.id === now && 'ring-2 ring-brand ring-offset-2 ring-offset-card')} /><span className={cn('w-full truncate text-small', s.id === now ? 'font-semibold text-brand' : 'text-muted-foreground')}>{s.name}</span></li>)}</ul>;
function NoFile({ r, why, trying, children }: { r: Report; why?: string; trying: boolean; children: ReactNode }) {
  const { data } = useViews<{ s: { snapshot_id: string; status: string; error: string | null; perm_denied: boolean }[] }>({ s: ['snapshot_pdf', { snapshot_id: r.snapshot_id }] });
  const s = data?.s[0];
  return <div className="m-auto max-w-md text-center min-[1600px]:max-w-4xl"><p className="text-title font-semibold">{trying ? t('没取到，正在再取…') : t('这份稿子还不能在这里翻')}</p>
    <p className="mt-1 text-sub text-muted-foreground">{why ?? (!s ? t('还没有 PDF，请报告人传一份。') : s.perm_denied ? t('正则读不到这份文档，请把分享设为组织内获得链接的人可阅读。') : s.status === 'failed' ? t('阶段稿没能导出 PDF：{0}', { 0: s.error ?? '' }) : t('阶段稿正在导出 PDF，几分钟后再取一次。'))}</p>{children}</div>;
}
