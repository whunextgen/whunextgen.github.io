import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getResult, rpc, uploadFile, view, type PeoplePick } from './api';
import { usePoll } from './poll';
import { ActionDialog, day, type Field } from './ui';
import { AXES, TALK_OPTIONS, talkLen, talkMinutes, type Pitch, type Query, type Seminar } from './iterate';
import { LiveSignBar, meetingName, type Meeting, type Transcript } from './live';
import { t, tn, LOCALE } from './i18n';
import { SnapshotOpen, SnapshotViewer, ViewerDialog, openPdf, type PdfDoc } from './pdfview';

// 研讨会现场：一套全屏的会议幻灯（#193、#194）。开会的人翻页、投屏；与会者在自己的设备上默认跟着翻，也可以自己往回翻。
// 每份报告 5 或 10 分钟，讲完接着讨论同样长的时间，页顶先后显示两段倒计时；到时间只变红，不自动翻页。
// 讨论（0762）：到场的每个人一场点到一次，主持人看得到这份应点几人、还有谁没点到；想说的点「我想说」排队，排在最前；也可以随时写提问，开会的人挑出来请汇报人当场回应。
// 翻过「办结」页即结束这份的讨论，剩下的提问默认记入（记成质疑）。这一页上一律叫「提问」。
// 彩排（rehearse）：开会以前主持人自己过一遍，只读，什么都不写。
export interface Draft { id: string; pitch_id: string; axis: string | null; axis_label: string | null; body: string; parent_id: string | null; author_id: string | null; author_name: string | null;
  status: 'pending' | 'accepted' | 'dropped' | 'merged'; mine: boolean; can_accept: boolean; source: 'card' | 'transcript'; speaker: string | null; quote: string | null; created_at: string;
  page: number | null; suggested_axis: string | null; merged_into: string | null; merged_names: string[] | null; responded: 'live' | 'later' | null; picked_at: string | null }
type Sync = { id: string; feishu_no: string | null; zoom_id: string | null; sync_note: string | null; synced_at: string | null; sync_unmatched: string[] | null };
type Hand = { id: string; name: string; mine: boolean; again: boolean };
type Waiting = { id: string; name: string; own: string[] };
type Calls = { signed: number; left: number; shares: { pitch: string; done: number; need: number }[]; waiting: Waiting[] | null; called: { id: string; name: string; pitch: string | null }[] | null };
type Material = { pitch_id: string; name: string | null; kind: 'pdf' | 'ppt' | 'pptx' | null; size: number | null; uploaded_by_name: string | null; uploaded_at: string | null; can_upload: boolean };
type SnapPdf = { snapshot_id: string; status: string; error: string | null; perm_denied: boolean; ready: boolean };
export type DeckData = { m: Meeting[]; pitches: Pitch[]; queries: Query[]; people: PeoplePick[]; sync: Sync[]; drafts: Draft[]; seminars: Seminar[]; tr: Transcript[];
  cards: { pitch_id: string; cards: number }[]; mats: Material[]; spdf: SnapPdf[]; mp: { event_id: string; pitch_id: string }[] };
type P = Pitch & { title?: string | null };
// 位置：开会的人翻到哪一页（存在服务端，与会者每 2 秒读一次）
// timer：at 是这份报告开始的时刻，talk 是开始讨论的时刻
interface Pos { key: string; page?: number; timer?: { pitch: string; at: number; talk?: number } | null;
  pick?: { pitch: string; body: string; axis: string | null; page: number | null; asker: string | null } | null }
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const AXIS_HELP: Record<string, string> = { li: t('这个问题值不值得做'), ju: t('为什么别人没解决'), ti: t('方法和证据站不站得住'), yong: t('结果对别人有什么用') };
const axisName = (a: string | null | undefined) => AXES.find(([k]) => k === a)?.[1] ?? '';
const who = (p: P) => p.project_name;
const fmt = (p: P) => talkLen(p) || t('报告申请待定');
const mmss = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const SYNC_BAD = /返回|失败|取不到|未配置|权限|不对/;
const STATUS: Record<Draft['status'], string> = { pending: t('待记入'), accepted: t('已记入'), dropped: t('未记入'), merged: t('已与别人的合并') };

// ---------- PDF：pdf.js 按需加载（与看稿组件共用），同一份文件只取一次 ----------
type Doc = PdfDoc;
type Source = { kind: 'pdf'; doc: Doc; name: string; from: 'material' | 'snapshot' } | { kind: 'ppt'; url: string; name: string } | { kind: 'none'; why?: string };
const sources = new Map<string, Promise<Source>>();
function loadSource(p: P, ver: string): Promise<Source> {
  const k = `${p.id}:${ver}`;
  if (!sources.has(k)) sources.set(k, (async (): Promise<Source> => {
    const mat = await getResult<{ url: string; name: string; kind: string } | null>(`/api/material/${p.id}`).catch((e) => { throw e; });
    if (mat && mat.kind !== 'pdf') return { kind: 'ppt', url: mat.url, name: mat.name };
    const url = mat?.url ?? (await getResult<{ url: string } | null>(`/api/snapshot-pdf/${p.snapshot_id}`))?.url;
    if (!url) return { kind: 'none' };
    const doc = await openPdf(url).catch((e) => { throw new Error((e as Error)?.name === 'InvalidPDFException' ? t('不是能打开的 PDF') : (e as Error).message); });
    return { kind: 'pdf', doc, name: mat?.name ?? t('第 {seq} 次阶段稿', { seq: p.seq }), from: mat ? 'material' : 'snapshot' };
  })().catch((e) => ({ kind: 'none', why: (e as Error).message }) as Source)
    .then((r) => { if (r.kind === 'none') sources.delete(k); return r; }));   // 没有文件、没取到的不留着，下次再取
  return sources.get(k)!;
}
function useSource(p: P | undefined, ver: string) {
  const [s, setS] = useState<Source | null>(null);
  useEffect(() => { setS(null); if (!p) return; let live = true; loadSource(p, ver).then((x) => live && setS(x)); return () => { live = false; }; }, [p?.id, ver]);   // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}
// 一页画进画布：按所在区域的大小缩放，清晰度跟屏幕走
function PdfPage({ doc, page, thumb, onClick }: { doc: Doc; page: number; thumb?: boolean; onClick?: () => void }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight])); ro.observe(el); return () => ro.disconnect();
  }, []);
  useEffect(() => {
    let task: any = null, off = false;
    (async () => {
      if (!size[0] || !size[1] || !cv.current) return;
      const pg = await doc.getPage(Math.min(Math.max(1, page), doc.numPages)); if (off) return;
      const v1 = pg.getViewport({ scale: 1 });
      const scale = Math.min(size[0] / v1.width, size[1] / v1.height), dpr = window.devicePixelRatio || 1;
      const vp = pg.getViewport({ scale: scale * dpr }), c = cv.current!;
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      c.style.width = `${Math.floor(vp.width / dpr)}px`; c.style.height = `${Math.floor(vp.height / dpr)}px`;
      task = pg.render({ canvasContext: c.getContext('2d')!, viewport: vp });
      await task.promise.catch(() => null);
    })();
    return () => { off = true; task?.cancel?.(); };
  }, [doc, page, size]);
  return <div ref={box} className={thumb ? 'dk-thumb' : 'dk-pdf'} onClick={onClick}><canvas ref={cv} /></div>;
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const tv = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(tv); }, [ms]);
  return now;
}

export interface Rehearse { minutes: number; pending: number; expected: number | null; need: Map<string, number> }
export function SeminarDeck({ id, data, reload, rehearse }: { id: string; data: DeckData; reload: () => void; rehearse?: Rehearse }) {
  const m = data.m[0];
  const host = m.can_run;                    // 翻页的人
  const organizer = host && !rehearse;       // 能写的：彩排时一律没有
  const [pos, setPos] = useState<Pos>({ key: 'signin' });            // 自己看的这一页
  const [remote, setRemote] = useState<Pos | null>(null);              // 开会的人翻到的那一页
  const [follow, setFollow] = useState(true);
  const wrote = useRef(0);
  const [hands, setHands] = useState<Hand[]>([]);
  const [calls, setCalls] = useState<Calls | null>(null);
  const [projecting, setProjecting] = useState(false);
  useEffect(() => { const f = () => setProjecting(!!document.fullscreenElement); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
  const [act, setAct] = useState<Act | null>(null);
  const [sheet, setSheet] = useState<'' | 'write' | 'mine'>('');
  const [drawer, setDrawer] = useState(false);
  const [msg, setMsg] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const lastPage = useRef<Record<string, number>>({});
  const root = useRef<HTMLDivElement>(null);
  const now = useNow();

  // 议程：挂在本场的报告（0291），已接收的先 10 分钟再 5 分钟；同一期别的场次的不列
  const here = new Set(data.mp.map((x) => x.pitch_id));
  const mine = data.pitches.filter((x) => here.has(x.id)) as P[];
  const rank = (x: P) => x.format === 'poster' ? 1 : 0;
  const agenda = mine.filter((x) => x.status === 'accepted' || x.status === 'closed').sort((a, b) => rank(a) - rank(b));
  const pending = mine.filter((x) => x.status === 'pending');
  // 组织者可以加入本场的：这场会那一期（两周一期，自 2026-11-23 起；提前申请的按本场那一期）提交给本研讨会、还不在本场的
  const per = (() => { const b = Date.parse('2026-11-23T00:00:00Z'), x = Date.parse(`${day(m.held_on)}T00:00:00Z`); return new Date(b + Math.floor((x - b) / 864e5 / 14) * 14 * 864e5).toISOString().slice(0, 10); })();
  const addable = data.pitches.filter((x) => x.seminar === m.seminar && day(x.meet_period ?? x.period_start) === per && x.status !== 'declined' && !(here.has(x.id) && x.status !== 'closed')) as P[];
  const PSTATUS: Record<string, string> = { pending: t('待定'), accepted: t('已接收，在别的场次'), closed: t('已办结') };
  const addAct = () => setAct({ title: t('把报告加入本场'), label: t('加入本场'),
    hint: t('本期提交给本研讨会的报告申请都可以加入本场：待定的按所选时长接收；已接收、挂在别的场次的改到本场；办结错了的恢复为已接收（办结时已结算上期提问的除外）。加入后与会者可以对它提问，附件照常。'),
    fields: [{ name: 'pitch', label: t('报告申请'), options: addable.map((x): [string, string] => [x.id, `${who(x)} · ${PSTATUS[x.status] ?? ''}`]) },
      { name: 'format', label: t('待定的接收为'), options: TALK_OPTIONS, value: 'oral' }],
    run: (v) => rpc('pitch_to_meeting', { pitch: v.pitch, event: m.id, format: v.format }) });
  const sem = data.seminars.find((x) => x.code === m.seminar);
  const target = (p: P) => p.format === 'poster' ? sem?.poster_target ?? 1 : sem?.oral_target ?? 3;
  const priorOf = (p: P) => data.queries.filter((q) => q.project_id === p.project_id && q.status === 'open' && q.parent_id == null && q.period_start < p.period_start);
  const draftsOf = (pid: string) => data.drafts.filter((d) => d.pitch_id === pid);
  const cardCount = (pid: string) => data.cards.find((c) => c.pitch_id === pid)?.cards ?? 0;

  // 幻灯顺序
  const slides = useMemo(() => {
    const s: string[] = ['signin', 'agenda'];
    for (const p of agenda) {
      s.push(`title:${p.id}`);
      if (priorOf(p).length) s.push(`prior:${p.id}`);
      s.push(`pages:${p.id}`, `queries:${p.id}`);
      for (const d of draftsOf(p.id).filter((d) => d.picked_at && (d.status === 'pending' || d.status === 'accepted')).sort((a, b) => (a.picked_at! < b.picked_at! ? -1 : 1))) s.push(`pick:${p.id}:${d.id}`);
      s.push(`settle:${p.id}`);
    }
    s.push('end');
    return s;
  }, [data]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shown: Pos = follow && remote ? remote : pos;
  const [kind, pid, did] = shown.key.split(':');
  const idx = (() => { const i = slides.indexOf(shown.key); return i >= 0 ? i : kind === 'pick' ? slides.indexOf(`queries:${pid}`) : 0; })();
  const pitch = pid ? agenda.find((x) => x.id === pid) : undefined;

  // 与会者跟着开会的人翻：每 2 秒读一次位置（只有几十个字节）
  // 页面在后台不读；位置一直没变的，间隔逐渐放长到 5 秒，一有变化回到 2 秒（12-14）
  const seen = useRef('');
  useEffect(() => { seen.current = ''; }, [id]);
  // 「我想说」的队列和点到的人数跟位置一起读回（0762）；彩排不读
  const pull = () => view<{ pos: Pos | null; updated_at: string; hands: Hand[]; calls: Calls | null }>('meeting_deck', { event_id: id }, { fresh: true }).then((r) => {
    const at = JSON.stringify([r[0]?.updated_at, r[0]?.hands, r[0]?.calls]), changed = at !== seen.current;
    seen.current = at;
    if (changed) { setHands(r[0]?.hands ?? []); setCalls(r[0]?.calls ?? null); }
    if (Date.now() - wrote.current < 3000) return true;
    if (r[0]?.pos) setRemote(r[0].pos);
    return changed;
  });
  usePoll(pull, 2000, { max: 5000, now: true, on: !rehearse });
  const hand = (fn: 'hand_set' | 'hand_drop' | 'call_mark', args: Record<string, unknown>) => rpc(fn, { event: id, ...args }).then(pull).catch((e) => setMsg((e as Error).message));
  const myHand = hands.findIndex((h) => h.mine);
  // 开会的人翻页：写位置；进入某份的标题页开始报告的计时，第一次翻到讨论页开始讨论的计时
  const go = useCallback((next: Pos) => {
    setPos(next);
    if (organizer && m.open) {
      const [k, p] = next.key.split(':');
      const base = remote ?? pos;
      let timer = base.timer ?? null;
      if (k === 'title' && timer?.pitch !== p) timer = { pitch: p, at: Date.now() };
      if (k === 'queries' && !(timer?.pitch === p && timer.talk)) timer = { pitch: p, at: timer?.pitch === p ? timer.at : Date.now(), talk: Date.now() };
      const full: Pos = { ...next, timer };
      setPos(full); setRemote(full); setFollow(true); wrote.current = Date.now();
      rpc('deck_set', { event: id, pos: full }).catch((e) => setMsg((e as Error).message));
    } else setFollow(false);
  }, [organizer, m.open, remote, pos, id]);
  const goIdx = (i: number) => { const k = slides[Math.max(0, Math.min(slides.length - 1, i))]; go({ key: k, page: k.startsWith('pages:') ? lastPage.current[k.split(':')[1]] ?? 1 : undefined }); };

  const settle = async (p: P) => {
    if (!organizer || p.status !== 'accepted') return true;
    if (!window.confirm(t('办结这份报告：「{0}」？还没处理的提问按归类记入；没有归类的留着，七天内归类后仍可记入。', { 0: who(p) }))) return false;
    try { await rpc('close_pitch', { pitch: p.id }); reload(); return true; } catch (e) { setMsg((e as Error).message); return false; }
  };
  const step = async (d: 1 | -1, src: Source | null) => {
    if (kind === 'pages' && src?.kind === 'pdf') {
      const pg = shown.page ?? 1, np = pg + d;
      if (np >= 1 && np <= src.doc.numPages) { lastPage.current[pid] = np; go({ ...shown, key: shown.key, page: np }); return; }
    }
    if (d === 1 && kind === 'settle' && pitch && !(await settle(pitch))) return;
    goIdx(idx + d);
  };

  const curSrc = useSource(kind === 'pages' ? pitch : undefined, data.mats.find((x) => x.pitch_id === pid)?.uploaded_at ?? '-');
  const srcRef = useRef<Source | null>(null); srcRef.current = curSrc;
  // 翻页键：← → 空格 PageUp PageDown；在输入框里不翻
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tv = e.target as HTMLElement;
      if (tv.closest('input,textarea,select,dialog') || sheet || act) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); step(1, srcRef.current); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); step(-1, srcRef.current); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  });
  const stageClick = (e: React.MouseEvent) => {
    if (!host || (e.target as HTMLElement).closest('button,a,input,textarea,select,label,dialog,.dk-card,.dk-hands')) return;
    step(e.clientX < window.innerWidth / 4 ? -1 : 1, curSrc);
  };
  const project = () => { const el = root.current; if (!el) return; document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.().catch(() => null); };

  // 提问的对象：当前这一页所在的那份；不在某份的页上时，取正在计时的那份
  const target2 = (pitch?.status === 'accepted' ? pitch : undefined) ?? agenda.find((x) => x.id === shown.timer?.pitch && x.status === 'accepted') ?? agenda.find((x) => x.status === 'accepted');
  // 两段倒计时：标题到正文是报告，讨论到办结是讨论，长度相同。只是提示
  const talking = ['queries', 'pick', 'settle'].includes(kind);
  const since = pitch && shown.timer?.pitch === pitch.id ? (talking ? shown.timer.talk : shown.timer.at) : undefined;
  const span = pitch ? talkMinutes(pitch) * 60000 : 0;
  const left = since != null ? Math.min(span, span - (now - since)) : rehearse && pitch ? span : null;
  const files = useFileCheck(rehearse ? agenda : [], data.mats);

  const queue = pitch && m.open ? <Hands p={pitch} hands={hands} calls={calls} projecting={projecting} onCall={organizer ? (user, on) => hand('call_mark', { user, pitch: pitch.id, on }) : undefined} onDrop={organizer ? (user) => hand('hand_drop', { user }) : undefined} />
    : rehearse && pitch && rehearse.need.has(pitch.id) ? <p className="dk-calls"><b>{t('预计点 {0} 人', { 0: rehearse.need.get(pitch.id)! })}</b></p> : null;
  // 议程上每份该点几个人
  const share = (x: P) => { const s = calls?.shares.find((y) => y.pitch === x.id), n = rehearse?.need.get(x.id); return s ? t(' · 已点 {0} / 应点 {1}', { 0: s.done, 1: s.need }) : n != null ? t(' · 预计点 {0} 人', { 0: n }) : ''; };
  const body = (() => {
    if (kind === 'signin') return <SignInSlide m={m} reload={reload} rehearse={!!rehearse} agenda={agenda} calls={calls} />;
    if (kind === 'agenda') return <section className="dk-slide">
      <div className="dk-eyebrow">{tn('议程 · 本场 {0} · {length} / {1} 已讨论', { 0: day(m.held_on), length: agenda.filter((x) => x.status === 'closed').length, 1: agenda.length })}</div>
      {agenda.length === 0 ? <h2>{t('本场还没有接收的报告。')}</h2> : <ol className="dk-agenda">{agenda.map((x) => <li key={x.id} className={x.status === 'closed' ? 'done' : ''}>
        <b>{who(x)}</b><span>{fmt(x)} {tn('· 第 {seq} 次阶段稿', { seq: x.seq })}{x.status === 'closed' ? t(' · 已讨论') : share(x)}{rehearse && <FileNote s={files.get(x.id)} />}
          {' '}<SnapshotOpen snap={{ id: x.snapshot_id, link: x.link, title: who(x), seq: x.seq }} label={t('看稿')} className="btn sm ghost" /></span></li>)}</ol>}
      {pending.length > 0 && <p className="dk-hint">{tn('还有 {length} 份报告申请待定，', { length: pending.length })}<a href="#/iterate">{t('到「迭代」页决定 →')}</a></p>}
      {organizer && addable.length > 0 && <p className="dk-hint"><button className="sm ghost" onClick={addAct}>{t('把报告加入本场')}</button> {t('本期还有不在本场的报告申请，或办结错了的，可以加入本场')}</p>}
    </section>;
    if (kind === 'end') return <EndSlide m={m} agenda={agenda} organizer={organizer} rehearse={!!rehearse} onEnd={() => setAct({ title: t('散会：{0}', { 0: meetingName(m) }), label: t('散会'), danger: true,
      hint: t('签到码随即作废。{0}', { 0: agenda.some((x) => x.status === 'accepted') ? t('还有报告没有办结，散会后仍可在这里翻到「办结」页办结。') : '' }), fields: [], run: () => rpc('end_meeting', { event: m.id }) })} />;
    if (!pitch) return <section className="dk-slide"><h2>{t('这一份不在本场议程里了。')}</h2></section>;
    const head = <div className="dk-eyebrow">{who(pitch)} · {fmt(pitch)}</div>;
    if (kind === 'title') return <section className="dk-slide dk-title">
      <div className="dk-eyebrow">{fmt(pitch)} {tn('· 第 {seq} 次阶段稿', { seq: pitch.seq })}</div>
      <h1>{pitch.title ?? pitch.project_name}</h1>
      <p className="dk-who">{t('研究单元 {project_code}', { project_code: pitch.project_code })}</p>
      <MaterialBar p={pitch} mat={data.mats.find((x) => x.pitch_id === pitch.id)} reload={reload} />
    </section>;
    if (kind === 'prior') { const prior = priorOf(pitch); const again = new Set(data.queries.filter((q) => q.pitch_id === pitch.id && q.status === 'again').map((q) => q.parent_id));
      return <section className="dk-slide">{head}<h2>{tn('未回应的提问 {length} 条', { length: prior.length })}</h2>
        <p className="dk-hint">{t('会上有人再次提出的，组织者点「再次提出」；没人再提的，办结时即为已回应，每条 16 名义币由队员平分。')}</p>
        <ul className="dk-list">{prior.map((q) => <li key={q.id}><span><b className="dk-ax">{q.axis_label}</b>{q.body}<small>{t('队伍：')}{q.team.map((tv) => tv.name).join(t('、')) || t('还没有人组队')}</small></span>
          <em>{again.has(q.id) ? t('已再次提出') : organizer && pitch.status === 'accepted' ? <button className="sm ghost" onClick={() => rpc('add_query', { pitch: pitch.id, axis: null, body: q.body, raised_by: null, parent: q.id }).then(reload).catch((e) => setMsg((e as Error).message))}>{t('再次提出')}</button> : ''}</em></li>)}</ul>
      </section>; }
    if (kind === 'pages') return <section className="dk-slide dk-pages">
      {curSrc === null ? <p className="dk-hint">{t('正在取附件…')}</p>
        : curSrc.kind === 'pdf' ? <><PdfPage doc={curSrc.doc} page={shown.page ?? 1} />
          <div className="dk-pageno">{curSrc.from === 'material' ? t('附件') : t('阶段稿')} {tn('· 第 {0} / {numPages} 页', { 0: shown.page ?? 1, numPages: curSrc.doc.numPages })}
            {curSrc.from === 'snapshot' && <> <ZoomIn id={pitch.snapshot_id} title={who(pitch)} link={pitch.link} page={shown.page ?? 1} /></>}</div></>
        : curSrc.kind === 'ppt' ? <div className="dk-slide"><h2>{curSrc.name}</h2><p>{t('PPT 在这里翻不了页：请报告人下载后共享屏幕放映；以后会自动转成 PDF 在这里翻。')}</p><p><a className="btn" href={curSrc.url}>{t('下载')}</a></p></div>
        : <NoPages p={pitch} pdf={data.spdf.find((x) => x.snapshot_id === pitch.snapshot_id)} why={curSrc.why} />}
      <MaterialBar p={pitch} mat={data.mats.find((x) => x.pitch_id === pitch.id)} reload={() => { reload(); }} small />
    </section>;
    if (kind === 'queries') return <QueriesSlide p={pitch} head={head} drafts={draftsOf(pitch.id)} organizer={organizer} count={cardCount(pitch.id)} sel={sel} setSel={setSel} people={data.people} queue={queue}
      reload={reload} onPick={async (d) => { try { await rpc('draft_mark', { id: d.id, responded: d.responded }); reload(); go({ key: `pick:${pitch.id}:${d.id}`, pick: { pitch: pitch.id, body: d.body, axis: d.axis ?? d.suggested_axis, page: d.page, asker: d.author_name } }); } catch (e) { setMsg((e as Error).message); } }}
      setMsg={setMsg} />;
    if (kind === 'pick') { const d = data.drafts.find((x) => x.id === did); const pk = d ? { body: d.body, axis: d.axis ?? d.suggested_axis, page: d.page, asker: d.author_name } : shown.pick;
      return <PickSlide p={pitch} head={head} pick={pk ?? null} draft={organizer ? d : undefined} ver={data.mats.find((x) => x.pitch_id === pitch.id)?.uploaded_at ?? '-'} reload={reload} setMsg={setMsg} queue={queue} />; }
    if (kind === 'settle') return <SettleSlide p={pitch} head={head} target={target(pitch)} queries={data.queries} prior={priorOf(pitch)} drafts={draftsOf(pitch.id)} organizer={organizer} cards={cardCount(pitch.id)} />;
    return null;
  })();

  const syncBad = SYNC_BAD.test(data.sync[0]?.sync_note ?? '');

  return (
    <div ref={root} className={`dk${host ? ' run' : ''}`}>
      <header className="dk-bar">
        <b>{meetingName(m)}</b><span className="dk-n">{idx + 1} / {slides.length}</span>
        {left != null && pitch?.status === 'accepted' && <span className={`dk-timer${left < 0 ? ' over' : ''}`} role="timer">{talking ? t('讨论') : t('报告')} {left < 0 ? t('超出 {0}', { 0: mmss(-left) }) : mmss(left)}</span>}
        {pitch && !rehearse && pitch.status === 'accepted' && !talking && <span className="dk-got">{tn('已收到 {0} 条提问', { 0: cardCount(pitch.id) })}</span>}
        <span className="dk-sp" />
        {!follow && remote && <button className="sm" onClick={() => setFollow(true)}>{t('回到当前页')}</button>}
        <button className="sm ghost" onClick={() => step(-1, curSrc)} aria-label={t('上一页')}>←</button>
        <button className="sm ghost" onClick={() => step(1, curSrc)} aria-label={t('下一页')}>→</button>
        {!rehearse && <button className="sm ghost" onClick={() => setSheet(sheet === 'mine' ? '' : 'mine')}>{t('我提的')}</button>}
        {organizer && <button className={`sm ghost${syncBad ? ' dk-warn' : ''}`} onClick={() => setDrawer(!drawer)}>{t('会议设置')}{syncBad ? ' ·' : ''}</button>}
        <button className="sm ghost" onClick={project}>{t('投屏')}</button>
      </header>
      {rehearse ? <RehearseBar agenda={agenda} files={files} plan={rehearse} /> : <LiveSignBar m={m} reload={reload} show={!organizer} />}
      <div className="dk-stage" onClick={stageClick}>
        {body}
      </div>
      {msg && <p className="dk-msg" onClick={() => setMsg('')}>{msg}</p>}
      {m.open && <div className="dk-fabs">
        <button className="dk-fab alt" disabled={!target2} title={target2 ? '' : t('还没有正在讨论的报告')} onClick={() => setSheet(sheet === 'write' ? '' : 'write')}>{t('提问')}</button>
        <button className={`dk-fab${myHand >= 0 || organizer ? ' alt' : ''}`} aria-pressed={myHand >= 0} onClick={() => hand('hand_set', { up: myHand < 0 })}>{myHand >= 0 ? t('不说了（排第 {0}）', { 0: myHand + 1 }) : t('我想说')}</button>
      </div>}
      {sheet === 'write' && target2 && <WriteSheet p={target2} page={lastPage.current[target2.id] ?? (kind === 'pages' && pitch?.id === target2.id ? shown.page ?? null : null)} onClose={() => setSheet('')} onDone={() => { reload(); }} />}
      {sheet === 'mine' && <MineSheet drafts={data.drafts.filter((d) => d.mine && d.source === 'card' && agenda.some((x) => x.id === d.pitch_id))} agenda={agenda} onClose={() => setSheet('')} />}
      {drawer && organizer && <Settings m={m} sync={data.sync[0]} tr={data.tr[0]} people={data.people} setAct={setAct} onClose={() => setDrawer(false)} />}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}

// 点到（0762）：到场的每个人一场点到一次，人数分摊到各份报告。人数所有人看得到，还没点到的名单只有主持人有（服务端不发给别人）。
// 名单里想说的在前；接着是讲别的报告、过了这份就没有机会点的人。投屏时名单收起，点「点人」才展开。
function Hands({ p, hands, calls, projecting, onCall, onDrop }: { p: P; hands: Hand[]; calls: Calls | null; projecting: boolean; onCall?: (user: string, on: boolean) => void; onDrop?: (user: string) => void }) {
  const [open, setOpen] = useState(false);
  const share = calls?.shares.find((x) => x.pitch === p.id), others = (calls?.shares ?? []).filter((x) => x.pitch !== p.id);
  const up = new Set(hands.map((h) => h.id));
  const last = (w: Waiting) => others.every((x) => w.own.includes(x.pitch)) ? 0 : 1;
  const wait = (calls?.waiting ?? []).filter((w) => !up.has(w.id) && !w.own.includes(p.id)).sort((a, b) => last(a) - last(b));
  const done = (calls?.called ?? []).filter((c) => c.pitch === p.id);
  const names = !!onCall && !!calls?.waiting && (!projecting || open);
  return <div className="dk-hands">
    {calls && <p className="dk-calls">{share && <b>{t('本份已点 {0} / 应点 {1}', { 0: share.done, 1: share.need })}</b>}<span>{t('还有 {0} 人没点到', { 0: calls.left })}</span><span>{t('已签到 {0} 人', { 0: calls.signed })}</span>
      {onCall && projecting && <button className="xs" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('收起') : t('点人')}</button>}</p>}
    <h3>{t('想说的人')} <small>{hands.length}</small></h3>
    {hands.length === 0 ? <p className="dk-hint">{t('想说的点「我想说」排队，这场还没点到的排在前面。')}</p>
      : <ol>{hands.map((h) => <li key={h.id} className={h.mine ? 'me' : ''}><b>{h.name}</b>
        {onCall && <><button className="xs" onClick={() => onCall(h.id, true)}>{h.again ? t('说过了') : t('已点到')}</button><button className="xs" onClick={() => onDrop?.(h.id)}>{t('移出')}</button></>}</li>)}</ol>}
    {names && wait.length > 0 && <><h3>{t('还没点到')} <small>{wait.length}</small></h3>
      <div className="dk-names">{wait.map((w) => <button key={w.id} className="xs" title={t('点一下，标为已点到')} onClick={() => onCall!(w.id, true)}>{w.name}</button>)}</div></>}
    {names && done.length > 0 && <div className="dk-names done"><span>{t('本份已点到')}</span>{done.map((c) => <button key={c.id} className="xs" title={t('撤销')} aria-label={t('撤销 {0}', { 0: c.name })} onClick={() => onCall!(c.id, false)}>{c.name} ×</button>)}</div>}
  </div>;
}

// 彩排：逐份把报告的文件取一遍（一次一份）
function useFileCheck(agenda: P[], mats: Material[]) {
  const [got, setGot] = useState<Map<string, Source>>(new Map());
  const want = agenda.map((p) => [p, mats.find((x) => x.pitch_id === p.id)?.uploaded_at ?? '-'] as const), key = want.map(([p, v]) => p.id + v).join();
  useEffect(() => {
    let live = true; setGot(new Map());
    (async () => { for (const [p, v] of want) { const s = await loadSource(p, v); if (!live) return; setGot((g) => new Map(g).set(p.id, s)); } })();
    return () => { live = false; };
  }, [key]);   // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}
function FileNote({ s }: { s?: Source }) {
  if (!s) return <> · {t('正在取文件…')}</>;
  if (s.kind === 'pdf') return <> · {s.from === 'material' ? t('附件') : t('阶段稿')} {t('{0} 页', { 0: s.doc.numPages })}</>;
  return <b className="dk-miss"> · {s.kind === 'ppt' ? t('PPT 翻不了页，要共享屏幕放映') : s.why ? t('文件打不开：{0}', { 0: s.why }) : t('没有文件')}</b>;
}
function RehearseBar({ agenda, files, plan }: { agenda: P[]; files: Map<string, Source>; plan: Rehearse }) {
  const one = agenda.reduce((n, p) => n + talkMinutes(p), 0), total = one * 2, over = total - plan.minutes;
  const bad = agenda.filter((p) => files.has(p.id) && files.get(p.id)!.kind !== 'pdf');
  return <div className="dk-signbar" role="status"><b>{t('彩排')}</b>
    <span>{t('报告 {0} + 讨论 {0} = {1} 分钟，本场 {2} 分钟', { 0: one, 1: total, 2: plan.minutes })}{over > 0 && <b className="dk-miss"> · {t('超出 {0} 分钟', { 0: over })}</b>}</span>
    <span>{files.size < agenda.length ? t('正在取文件 {0} / {1}', { 0: files.size, 1: agenda.length }) : bad.length === 0 ? (agenda.length ? t('文件都能打开') : '') : <b className="dk-miss">{t('文件有问题：{0}', { 0: bad.map(who).join(t('、')) })}</b>}</span>
    {plan.expected != null && <span>{t('预计点 {0} 人（按上一场签到）', { 0: plan.expected })}</span>}
    {plan.pending > 0 && <span>{t('另有 {n} 份报告申请待定', { n: plan.pending })}</span>}
  </div>;
}

// 发言（1.20.26）：到场的每个人发言一次，平均分到各份稿子，不分到自己的那份；讨论时间按分到的人数留，每人 2 分钟。
// 名单只有开会的人读得到（calls.waiting、calls.called），投在共享屏幕上给大家看；已点到的留在点到的那份，不再变动。
const PER_SPEAKER = 2;
export function speakers(ids: string[], calls: Pick<Calls, 'waiting' | 'called'>): Map<string, string[]> {
  const out = new Map(ids.map((x): [string, string[]] => [x, []]));
  for (const c of calls.called ?? []) if (c.pitch) out.get(c.pitch)?.push(c.name);
  // 能去的稿子少的先分；同样多的按编号排，刷新时不会来回变
  const free = (w: Waiting) => ids.filter((x) => !w.own.includes(x));
  for (const w of [...(calls.waiting ?? [])].sort((a, b) => free(a).length - free(b).length || a.id.localeCompare(b.id))) {
    const to = free(w).sort((a, b) => out.get(a)!.length - out.get(b)!.length)[0];
    if (to) out.get(to)!.push(w.name);
  }
  return out;
}
function Speakers({ agenda, calls }: { agenda: P[]; calls: Calls }) {
  const list = speakers(agenda.map((p) => p.id), calls);
  return <ol className="dk-speak">{agenda.map((p) => { const w = list.get(p.id) ?? []; return <li key={p.id}>
    <b>{who(p)}</b><small>{t('报告 {0} 分钟 · 讨论 {1} 分钟', { 0: talkMinutes(p), 1: w.length * PER_SPEAKER })}</small>
    <span>{w.length ? t('发言：{0}', { 0: w.join(t('、')) }) : t('签到以后自动分到发言的人')}</span></li>; })}</ol>;
}

function SignInSlide({ m, reload, rehearse, agenda, calls }: { m: Meeting; reload: () => void; rehearse: boolean; agenda: P[]; calls: Calls | null }) {
  const [code, setCode] = useState(''), [msg, setMsg] = useState('');
  return <section className="dk-slide dk-signin">
    <div className="dk-eyebrow">{meetingName(m)} · {day(m.held_on)}{m.host_name ? t(' · 开会 {host_name}', { host_name: m.host_name }) : ''}</div>
    {m.open ? <>
      <div className="dk-code">{m.code ?? '····'}</div>
      <p className="dk-who">{tn('签到码{0} · 已签到 {1} 人', { 0: m.code_until ? t('，{0} 前有效', { 0: new Date(m.code_until).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' }) }) : '', 1: <b>{m.present}</b> })}</p>
      <p className="dk-hint">{t('在正则「任务面板」点「签到」，或在这一页输入签到码；线上线下同等计入，线上参会的也会按会议名单自动签到。')}</p>
      {calls?.waiting && agenda.length > 0 && <Speakers agenda={agenda} calls={calls} />}
      {!m.can_run && (m.my_status === 'present' ? <p className="dk-ok">{t('你已签到。')}</p>
        : <div className="dk-row"><input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={4} placeholder={t('四位签到码')} aria-label={t('签到码')} />
          <button onClick={() => rpc('check_in', { code }).then(() => { setMsg(t('已签到')); reload(); }).catch((e) => setMsg((e as Error).message))}>{t('签到')}</button>{msg && <span>{msg}</span>}</div>)}
    </> : rehearse ? <><div className="dk-code">····</div><p className="dk-who">{t('开会后这里显示签到码')}</p></> : <><h1>{t('已散会')}</h1><p className="dk-who">{tn('签到 {present} 人', { present: m.present })}{m.ended_at ? ` · ${new Date(m.ended_at).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', hour12: false })}` : ''}</p></>}
  </section>;
}

function MaterialBar({ p, mat, reload, small }: { p: P; mat?: Material; reload: () => void; small?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const up = async (f: File) => {
    if (f.size > 50 * 1024 * 1024) { setMsg(t('附件不超过 50MB')); return; }
    setMsg(t('正在上传…'));
    try { const r = await uploadFile(`/api/material/${p.id}?name=${encodeURIComponent(f.name)}`, f); setMsg(r.convert_later ? t('已上传。PPT 先只给下载，放映请共享屏幕') : t('已上传')); reload(); }
    catch (e) { setMsg((e as Error).message); }
  };
  const has = !!mat?.name, canUp = !!mat?.can_upload;
  if (!has && !canUp) return null;
  return <div className={`dk-mat${small ? ' small' : ''}`}>
    {has && <span>{tn('附件：{name}（{0} MB{1}）', { name: mat!.name, 0: ((mat!.size ?? 0) / 1048576).toFixed(1), 1: mat!.uploaded_by_name ? ` · ${mat!.uploaded_by_name}` : '' })}</span>}
    {!has && <span>{t('附件：PDF、PPT 或 PPTX，不超过 50MB；没有上传的放阶段稿的 PDF')}</span>}
    {canUp && <><button className="sm ghost" onClick={() => ref.current?.click()}>{has ? t('换一份') : t('上传附件')}</button>
      <input ref={ref} type="file" accept=".pdf,.ppt,.pptx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) up(f); e.target.value = ''; }} /></>}
    {msg && <span>{msg}</span>}
  </div>;
}

// 正文页：自己放大、搜索、往前往后看这份阶段稿（不影响大家跟着翻的那一页）
function ZoomIn({ id, title, link, page }: { id: string; title: string; link: string; page: number }) {
  const [open, setOpen] = useState(false);
  return <>{<button className="sm ghost" onClick={(e) => { e.stopPropagation(); setOpen(true); }}>{t('看稿')}</button>}
    {open && <ViewerDialog onClose={() => setOpen(false)}><SnapshotViewer id={id} title={title} link={link} startPage={page} /></ViewerDialog>}</>;
}

function NoPages({ p, pdf, why }: { p: P; pdf?: SnapPdf; why?: string }) {
  return <div className="dk-slide dk-none">
    <h2>{p.title ?? p.project_name} {tn('· 第 {seq} 次阶段稿', { seq: p.seq })}</h2>
    <p>{why ? why : !pdf ? t('这份阶段稿还没有 PDF。稿件不是飞书文档的，请作者更新阶段稿时上传本期的 PDF。') : pdf.perm_denied ? t('正则读不到这份文档，请把分享设为组织内获得链接的人可阅读。') : pdf.status === 'failed' ? t('阶段稿没能导出 PDF：{0}', { 0: pdf.error ?? '' }) : t('阶段稿正在导出 PDF，几分钟后刷新。')}</p>
    <p><a className="btn" href={p.link} target="_blank" rel="noreferrer">{t('打开稿件')}</a></p>
  </div>;
}

function QueriesSlide({ p, head, drafts, organizer, count, sel, setSel, people, reload, onPick, setMsg, queue }: { p: P; head: ReactNode; queue: ReactNode; drafts: Draft[]; organizer: boolean; count: number; sel: string[]; setSel: (v: string[]) => void;
  people: PeoplePick[]; reload: () => void; onPick: (d: Draft) => void; setMsg: (s: string) => void }) {
  const [by, setBy] = useState<Record<string, string>>({});
  const err = (e: unknown) => setMsg((e as Error).message);
  if (!organizer) {
    const own = drafts.filter((d) => d.mine && d.source === 'card');
    return <section className="dk-slide dk-q">{head}<h2>{t('讨论')}</h2>{queue}
      <h3 className="dk-h3">{t('提问')} <small>{count}</small></h3>{count === 0 && <p className="dk-hint">{t('还没有收到提问。')}</p>}
      {own.length > 0 && <ul className="dk-list">{own.map((d) => <li key={d.id}><span>{d.axis ? <b className="dk-ax">{axisName(d.axis)}</b> : null}{d.body}</span><em>{STATUS[d.status]}</em></li>)}</ul>}</section>;
  }
  const live = drafts.filter((d) => d.status === 'pending' || d.status === 'accepted');
  const groups: [string, string, Draft[]][] = [...AXES.map(([k, n, ]): [string, string, Draft[]] => [k, `${n} · ${AXIS_HELP[k]}`, live.filter((d) => (d.axis ?? d.suggested_axis) === k)]),
    ['', t('未归类'), live.filter((d) => !d.axis && !d.suggested_axis)]];
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  return <section className="dk-slide dk-q">{head}
    <h2>{t('讨论')}{p.status === 'closed' ? t('（讨论已结束）') : ''}</h2>{queue}
    <h3 className="dk-h3">{t('提问')} <small>{live.length}</small></h3>
    {sel.length >= 2 && <div className="dk-row"><span>{tn('已选 {length} 条：', { length: sel.length })}</span><button className="sm" onClick={() => rpc('draft_merge', { keep: sel[0], others: sel.slice(1) }).then(() => { setSel([]); reload(); }).catch(err)}>{t('合并为一条（留第一条的文字，记在最先提的人名下）')}</button>
      <button className="sm ghost" onClick={() => setSel([])}>{t('取消')}</button></div>}
    <div className="dk-groups">{groups.filter(([k, , ds]) => k || ds.length).map(([k, label, ds]) => <div key={k || 'none'} className="dk-group"><h3>{label} <small>{ds.length}</small></h3>
      {ds.map((d) => <div key={d.id} className={`dk-card${sel.includes(d.id) ? ' sel' : ''}${d.picked_at ? ' picked' : ''}`}>
        <p>{d.body}</p>
        <small>{d.page ? t('第 {page} 页 · ', { page: d.page }) : ''}{d.source === 'transcript' ? t('录音 · {0}', { 0: d.speaker ?? t('未知发言人') }) : d.author_name}{d.merged_names?.length ? t('（{0} 也提了）', { 0: d.merged_names.join(t('、')) }) : ''}{!d.axis && d.suggested_axis ? t(' · 建议归类') : ''}{d.status === 'accepted' ? t(' · 已记入') : ''}{d.responded === 'live' ? t(' · 已当场回应') : d.responded === 'later' ? t(' · 会后回应') : ''}</small>
        {d.status === 'pending' && <div className="dk-ctl">
          {AXES.map(([ax, n]) => <button key={ax} className={`xs${d.axis === ax ? ' on' : ''}`} title={AXIS_HELP[ax]} onClick={() => rpc('draft_set_axis', { id: d.id, axis: ax }).then(reload).catch(err)}>{n}</button>)}
          {p.status === 'accepted' && <button className="xs" onClick={() => onPick(d)}>{d.picked_at ? t('再看') : t('挑出')}</button>}
          <label className="xs"><input type="checkbox" checked={sel.includes(d.id)} onChange={() => toggle(d.id)} />{t('合并')}</label>
          <button className="xs danger" onClick={() => window.confirm(t('删掉这一条？')) && rpc('draft_delete', { id: d.id }).then(reload).catch(err)}>{t('删')}</button>
          {p.status === 'closed' && <>{d.source === 'transcript' && !d.author_id && <select value={by[d.id] ?? ''} onChange={(e) => setBy({ ...by, [d.id]: e.target.value })} aria-label={t('提出的人')}><option value="">{t('提出的人')}</option>{people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
            <button className="xs" onClick={() => rpc('accept_query_draft', { id: d.id, accept: true, raised_by: by[d.id] || d.author_id || null }).then(reload).catch(err)}>{t('记入')}</button></>}
        </div>}
      </div>)}</div>)}</div>
    {live.length === 0 && <p className="dk-hint">{t('还没有收到提问。')}</p>}
    {p.status === 'accepted' && <p className="dk-hint">{t('翻过「办结」页即办结这份报告：没删的都按归类记入（模型建议的归类也算），没有归类的留着，七天内归类后仍可记入。')}</p>}
  </section>;
}

function PickSlide({ p, head, pick, draft, ver, reload, setMsg, queue }: { p: P; head: ReactNode; queue: ReactNode; pick: { body: string; axis: string | null; page: number | null; asker: string | null } | null; draft?: Draft; ver: string; reload: () => void; setMsg: (s: string) => void }) {
  const src = useSource(pick?.page ? p : undefined, ver);
  if (!pick) return <section className="dk-slide">{head}<h2>{t('这一条已不在了。')}</h2></section>;
  return <section className="dk-slide dk-pick">{head}
    <div className="dk-pickbody">
      <div><div className="dk-eyebrow">{axisName(pick.axis) ? `${axisName(pick.axis)} · ${AXIS_HELP[pick.axis!]}` : t('未归类')}{pick.asker ? ` · ${pick.asker}` : ''}</div>
        <blockquote>{pick.body}</blockquote>
        {draft && <div className="dk-row">
          <button className={draft.responded === 'live' ? '' : 'ghost'} onClick={() => rpc('draft_mark', { id: draft.id, responded: 'live' }).then(reload).catch((e) => setMsg((e as Error).message))}>{t('已当场回应')}</button>
          <button className={draft.responded === 'later' ? '' : 'ghost'} onClick={() => rpc('draft_mark', { id: draft.id, responded: 'later' }).then(reload).catch((e) => setMsg((e as Error).message))}>{t('会后回应')}</button></div>}</div>
      {pick.page && src?.kind === 'pdf' && <figure><PdfPage doc={src.doc} page={pick.page} thumb /><figcaption>{tn('第 {page} 页', { page: pick.page })}</figcaption></figure>}
    </div>{p.status === 'accepted' && queue}
  </section>;
}

function SettleSlide({ p, head, target, queries, prior, drafts, organizer, cards }: { p: P; head: ReactNode; target: number; queries: Query[]; prior: Query[]; drafts: Draft[]; organizer: boolean; cards: number }) {
  const here = queries.filter((q) => q.pitch_id === p.id && q.status !== 'again');
  const again = new Set(queries.filter((q) => q.pitch_id === p.id && q.status === 'again').map((q) => q.parent_id));
  if (p.status === 'closed') return <section className="dk-slide">{head}<h2>{t('办结')}</h2>
    <div className="dk-stats"><div><b>{p.new_queries}</b><span>{t('新记提问 / 目标')} {target}</span></div><div><b>{p.again_queries}</b><span>{t('再次提出')}</span></div><div><b>{p.resolved}</b><span>{t('上期提问已回应')}</span></div></div>
    <p className="dk-hint">{t('这份的讨论已结束。已回应的每条 16 名义币由队员平分，进入研究单元的池子。')}</p></section>;
  const pend = drafts.filter((d) => d.status === 'pending');
  const willRecord = pend.filter((d) => d.axis || d.suggested_axis).length, loose = pend.length - willRecord;
  const resolve = prior.filter((q) => !again.has(q.id) && q.team.some((tv) => tv.from <= p.period_start));
  // 组织者看得到每张卡；与会者只看到条数（收到的卡，含已记入的）
  const got = organizer ? here.length + willRecord : Math.max(here.length, cards);
  return <section className="dk-slide">{head}<h2>{t('办结')}</h2>
    <div className="dk-stats"><div className={got >= target ? '' : 'short'}><b>{got}</b><span>{tn('新提问{0} / 目标', { 0: organizer && willRecord ? t('（含待记入 {willRecord}）', { willRecord }) : '' })} {target}</span></div>
      <div><b>{again.size}</b><span>{t('上期的再次提出')}</span></div><div><b>{resolve.length}</b><span>{t('上期提问将为已回应')}</span></div></div>
    {resolve.length > 0 && <ul className="dk-list">{resolve.map((q) => { const k = q.team.filter((tv) => tv.from <= p.period_start).length; return <li key={q.id}><span><b className="dk-ax">{q.axis_label}</b>{q.body}</span>
      <em>{tn('16 ÷ {k} 人 = 每人', { k })} {(Math.round(1600 / k) / 100).toFixed(2)}</em></li>; })}</ul>}
    {organizer && loose > 0 && <p className="dk-hint">{tn('还有 {loose} 条没有归类，结束时不记入；归类后七天内仍可记入。', { loose })}</p>}
    <p className="dk-hint">{organizer ? t('往下翻即办结这份报告。') : t('组织者往下翻即结束这份的讨论。')}</p>
  </section>;
}

function EndSlide({ m, agenda, organizer, rehearse, onEnd }: { m: Meeting; agenda: P[]; organizer: boolean; rehearse: boolean; onEnd: () => void }) {
  const s = (f: (x: P) => number) => agenda.reduce((tv, x) => tv + f(x), 0);
  return <section className="dk-slide">
    <div className="dk-eyebrow">{meetingName(m)} · {day(m.held_on)}</div><h1>{m.open || rehearse ? t('散会') : t('已散会')}</h1>
    <div className="dk-stats"><div><b>{m.present}</b><span>{t('签到')}</span></div><div><b>{agenda.filter((x) => x.status === 'closed').length} / {agenda.length}</b><span>{t('报告已讨论')}</span></div>
      <div><b>{s((x) => x.new_queries)}</b><span>{t('新记提问')}</span></div><div><b>{s((x) => x.again_queries)}</b><span>{t('再次提出')}</span></div><div><b>{s((x) => x.resolved)}</b><span>{t('上期提问已回应')}</span></div></div>
    {organizer && m.open && <p><button className="danger" onClick={onEnd}>{t('散会')}</button></p>}
  </section>;
}

function WriteSheet({ p, page, onClose, onDone }: { p: P; page: number | null; onClose: () => void; onDone: () => void }) {
  const [body, setBody] = useState(''), [axis, setAxis] = useState<string | null>(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const send = async () => {
    if (!body.trim()) { setMsg(t('先写下问题')); return; }
    setBusy(true); setMsg('');
    try { await rpc('submit_query_card', { pitch: p.id, axis, body, page }); setBody(''); setAxis(null); setMsg(t('已收到。可以接着写下一条')); onDone(); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return <div className="dk-sheet" role="dialog" aria-label={t('提问')}>
    <div className="dk-sheet-h"><b>{t('提问 ·')} {who(p)}{page ? t(' · 第 {page} 页', { page }) : ''}</b><button className="sm ghost" onClick={onClose}>{t('收起')}</button></div>
    <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={500} placeholder={t('针对这份报告的问题，一次写一条')} aria-label={t('提问')} autoFocus />
    <div className="dk-chips">{AXES.map(([k, n]) => <button key={k} className={`sm${axis === k ? '' : ' ghost'}`} onClick={() => setAxis(axis === k ? null : k)}>{n}</button>)}
      <button className={`sm${axis === null ? '' : ' ghost'}`} onClick={() => setAxis(null)}>{t('不确定')}</button></div>
    <ul className="dk-help">{AXES.map(([k, n]) => <li key={k}><b>{n}</b>{t('：')}{AXIS_HELP[k]}</li>)}<li>{t('拿不准就选「不确定」，组织者会归类。')}</li></ul>
    <div className="dk-row"><button disabled={busy} onClick={send}>{t('提交')}</button>{msg && <span>{msg}</span>}</div>
  </div>;
}

function MineSheet({ drafts, agenda, onClose }: { drafts: Draft[]; agenda: P[]; onClose: () => void }) {
  return <div className="dk-sheet" role="dialog" aria-label={t('我提的')}>
    <div className="dk-sheet-h"><b>{tn('我提的 · {length} 条', { length: drafts.length })}</b><button className="sm ghost" onClick={onClose}>{t('收起')}</button></div>
    {drafts.length === 0 ? <p className="dk-hint">{t('这场还没有提过问。')}</p> : <ul className="dk-list">{drafts.map((d) => { const p = agenda.find((x) => x.id === d.pitch_id);
      return <li key={d.id}><span>{d.axis ? <b className="dk-ax">{axisName(d.axis)}</b> : null}{d.body}<small>{p ? who(p) : ''}{d.page ? t(' · 第 {page} 页', { page: d.page }) : ''}</small></span>
        <em>{STATUS[d.status]}{d.responded === 'live' ? t(' · 已当场回应') : d.responded === 'later' ? t(' · 会后回应') : ''}</em></li>; })}</ul>}
  </div>;
}

function Settings({ m, sync, tr, people, setAct, onClose }: { m: Meeting; sync?: Sync; tr?: Transcript; people: PeoplePick[]; setAct: (a: Act) => void; onClose: () => void }) {
  const ppl = [...people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  return <aside className="dk-drawer" aria-label={t('会议设置')}>
    <div className="dk-sheet-h"><b>{t('会议设置')}</b><button className="sm ghost" onClick={onClose}>{t('收起')}</button></div>
    <p className={SYNC_BAD.test(sync?.sync_note ?? '') ? 'dk-bad' : 'dk-hint'}>
      {sync?.zoom_id ? t('Zoom 会议：{zoom_id}。散会后读 Zoom 的参会报告自动签到。', { zoom_id: sync.zoom_id }) : t('飞书会议：{0}。每 5 分钟读一次参会名单，线上参会的自动签到。', { 0: sync?.feishu_no ? `${sync.feishu_no.slice(0, 3)} ${sync.feishu_no.slice(3, 6)} ${sync.feishu_no.slice(6)}` : t('未填（加在中心日历上的飞书会议会自动找到）') })}
      {sync?.synced_at && <><br />{tn('上次同步 {0}：', { 0: new Date(sync.synced_at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' }) })}{sync.sync_note}</>}</p>
    <div className="dk-row">
      <button className="sm ghost" onClick={() => setAct({ title: t('填飞书会议'), label: t('保存'), hint: t('粘贴飞书会议链接或 9 位会议号。会议请开录制。'), fields: [{ name: 'link', label: t('飞书会议链接或会议号'), required: false, value: sync?.feishu_no ?? '' }], run: (v) => rpc('set_feishu_meeting', { event: m.id, link: v.link || null }) })}>{sync?.feishu_no ? t('改飞书会议') : t('填飞书会议')}</button>
      <button className="sm ghost" onClick={() => setAct({ title: t('填 Zoom 会议'), label: t('保存'), hint: t('粘贴 Zoom 会议链接或会议号。会议请开云录制。'), fields: [{ name: 'link', label: t('Zoom 会议链接或会议号'), required: false, value: sync?.zoom_id ?? '' }], run: (v) => rpc('set_zoom_meeting', { event: m.id, link: v.link || null }) })}>{sync?.zoom_id ? t('改 Zoom 会议') : t('填 Zoom 会议')}</button>
      <button className="sm ghost" onClick={() => setAct({ title: t('挂纪要链接'), label: t('保存'), fields: [{ name: 'link', label: t('飞书妙记或录屏的链接'), required: false, value: m.minutes_link ?? '' }], run: (v) => rpc('set_minutes', { event: m.id, link: v.link || null }) })}>{t('挂纪要链接')}</button>
    </div>
    {m.minutes_link && <p><a href={m.minutes_link} target="_blank" rel="noreferrer">{t('飞书妙记或录屏 →')}</a></p>}
    {m.open && !m.present && !(m.roll ?? []).length && !m.minutes_link && <p className="dk-row"><button className="sm ghost" onClick={() => setAct({ title: t('撤销开会：{0}', { 0: meetingName(m) }), label: t('撤销开会'),
      hint: t('开会以后还没有人签到、没有纪要、没有记入提问的，可以撤销，回到开会前：排期的那一场回到已排期，到点重新开会；误点补建的临时场次一并删掉。已经签到、写了纪要、记入提问或已到开会时间的不能撤销。'),
      fields: [], run: () => rpc('undo_meeting_open', { event: m.id }) })}>{t('撤销开会')}</button></p>}
    {(sync?.sync_unmatched ?? []).length > 0 && <p className="dk-hint">{t('参会名单里对不上账号的：')}{(sync?.sync_unmatched ?? []).map((n) => <button key={n} className="ghost sm" style={{ margin: '2px 4px' }} onClick={() => setAct({ title: t('认领：{n}', { n }), label: t('认领'),
      hint: t('选出这个名字对应的成员，即为其签到；以后用这个名字的自动对上。'), fields: [{ name: 'user', label: t('成员'), options: ppl }], run: (v) => rpc('claim_name', { event: m.id, name: n, user: v.user }) })}>{n}</button>)}</p>}
    {!m.open && <p className="dk-hint">{t('录音补漏（选用）：')}{!tr ? t('散会约 1–2 小时后取飞书妙记或 Zoom 云录制的逐字稿，从中找出会上的提问，放进各份的「讨论」页待记入，讨论结束后 7 天内可记入。')
      : !tr.body ? t('还没取到逐字稿（已试 {tries} 次）。{0}', { tries: tr.tries, 0: tr.note ?? '' }) : !tr.extracted_at ? t('已取到逐字稿 {chars} 字，正在找会上的提问。', { chars: tr.chars }) : t('已从逐字稿里找到 {0} 条提问，在各份的「讨论」页核对。{1}', { 0: tr.drafts ?? 0, 1: tr.extract_note ?? '' })}</p>}
    {!m.open && tr?.extracted_at && (tr.confirmed_at
      ? <p className="dk-hint">{t('录音整理已由 {0} 核对完毕，录音整理币按组织者平分。', { 0: tr.confirmed_by_name ?? '—' })}</p>
      : <div className="dk-row"><button className="sm" onClick={() => setAct({ title: t('录音整理核对完毕'), label: t('核对完毕'), hint: t('各份的「讨论」页都核对过、该记入的已记入后再点。点了以后记录音整理币，按本场的组织者平分。'), fields: [], run: () => rpc('confirm_transcript', { event: m.id }) })}>{t('核对完毕')}</button></div>)}
  </aside>;
}

