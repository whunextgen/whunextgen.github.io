import { useEffect, useState, type ReactNode } from 'react';
import { UPLOAD_PDF_HINT, feishuExportable, postForm, rpc, uploadSnapshotPdf, view, type Me } from './api';
import { withAldineAliases, ALDINE_BASE, ALDINE_TIMEOUT_MS, AldineTimeout, COMPILE_MAX_MS, COMPILE_POST_MS, PDF_FETCH_MS, aldineProjectOfLink, aldineProjectPath, authorsSince, compileOutcome, compileWaitStage, COMMIT_RE, periodStartAt, previousVersion, safeOutputUrl, withTimeout, type AldineCommit, type AldineCompile } from './aldine-core';
import type { Snapshot } from './iterate';
import { act as actName, explain, word } from './terms-ui';
import { day } from './base';
import { t, tn } from './i18n';
import { Button, CheckLine, ConfirmDialog, FormSheet, Input, Labeled, Note, RadioLine, Segmented, Textarea } from './native/kit';
import { FilePick } from './native/filePick';

const LINK = 'underline underline-offset-2', HINT = 'text-small text-muted-foreground';

// 提交阶段稿（研究单元，以及报告申请里的当场提交）：从 Aldine 选项目，或贴稿件的链接。阶段稿只由研究单元交（本人稿件已并入研究单元，0304）。
// 从 Aldine：浏览器用本人的 Aldine 登录（同源 /nas/aldine/，Cookie 只在那条路径下）列出本人看得到的项目、编译 main、取 PDF，
// 交给正则存进云空间（0293、0294）；按 Aldine 的提交记录预先勾好本期有改动的成员。
// 正则不保存、也不需要任何 Aldine 的凭据

type AldineProject = { id: string; name: string; ownerName?: string | null; access?: 'owner' | 'member' | 'link'; lastEdit?: { at?: string } | null; createdAt?: string };
export class NeedLogin extends Error {}
// 读 Aldine 的接口：一般 15 秒为限，到时报 AldineTimeout（界面写「Aldine 暂时没有响应」，给「重试」）
export async function aj<T>(path: string, init?: { method?: string; body?: unknown; timeout?: number }): Promise<T> {
  return withTimeout(async (signal) => {
    let r: Response;
    try {
      r = await fetch(`${ALDINE_BASE}${path}`, { method: init?.method ?? 'GET', credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal,
        headers: init?.body !== undefined ? { 'content-type': 'application/json' } : undefined, body: init?.body !== undefined ? JSON.stringify(init.body) : undefined });
    } catch { if (signal.aborted) throw new AldineTimeout(); throw new Error(t('连不上 Aldine，请稍后再试')); }
    if (r.type === 'opaqueredirect' || r.status === 401) throw new NeedLogin();
    const body = await r.json().catch(() => null) as (T & { error?: string }) | null;
    if (!r.ok) { const e = new Error(body?.error ? String(body.error) : t('Aldine 返回 {0}', { 0: r.status })) as Error & { status?: number; body?: unknown }; e.status = r.status; e.body = body; throw e; }
    return body as T;
  }, init?.timeout ?? ALDINE_TIMEOUT_MS);
}
// Aldine 暂时没有响应：说明、「重试」和打开 Aldine 的链接
export const AldineDown = ({ onRetry }: { onRetry: () => void }) =>
  <Note tone="bad"><p>{t('Aldine 暂时没有响应。')}</p><div className="mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={onRetry}>{t('重试')}</Button><Button size="sm" kind="quiet" href={`${ALDINE_BASE}/`} target="_blank">{t('打开 Aldine')}</Button></div></Note>;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// 编译 main，等它编完：直接等编译的应答（最多 90 秒）；应答断了、超时（经隧道转发，编得久的可能断）或别人正在编的，改为每 3 秒查一次编译状态，总共最多等 5 分钟
async function compileMain(id: string, onTick: (s: number) => void): Promise<AldineCompile> {
  const t0 = Date.now();
  const tick = setInterval(() => onTick(Math.round((Date.now() - t0) / 1000)), 1000);
  // 发起编译：编完的、Aldine 给了说法的（编译额度、正在删除分支等）直接用；断了、超时的返回 null，改为查状态
  const post = async (): Promise<AldineCompile | null> => {
    try { return await aj<AldineCompile>(`/api/projects/${id}/compile`, { method: 'POST', body: { branch: 'main' }, timeout: COMPILE_POST_MS }); }
    catch (e) {
      if (e instanceof NeedLogin) throw e;
      const st = (e as { status?: number }).status, body = (e as { body?: AldineCompile }).body;
      if (st && st !== 429 && st < 500 && body) return body;
      if (st && st >= 500 && st !== 502 && st !== 504 && st !== 524 && body) return body;
      return null;
    }
  };
  try {
    const first = await post();
    if (first) return first;
    let again = false;
    for (let i = 0; Date.now() - t0 < COMPILE_MAX_MS; i++) {
      await sleep(3000);
      const s = await aj<{ running: boolean; result: AldineCompile | null; finishedAt: number | null }>(`/api/projects/${id}/compile-status?branch=main`).catch((e) => { if (e instanceof NeedLogin) throw e; return null; });
      if (s && !s.running && s.result && (s.finishedAt ?? 0) >= t0 - 1000) return s.result;
      // 没在编、也没有这一次的结果（刚才的编译根本没开始，如同时编译的太多）：再编一次，只重来一回
      if (s && !s.running && i >= 2 && !again) { again = true; const r = await post(); if (r) return r; }
    }
    throw new Error(t('编译等了 5 分钟还没有结束，阶段稿没有提交。请在 Aldine 里打开项目看看能不能编出 PDF，再回来提交。'));
  } finally { clearInterval(tick); }
}
// 提交记录：从新到旧一页 250 条，翻到上一份的版本号（或早于本期开始）为止，最多 1000 条
// details：带上每次提交改了哪些文件、增删多少行
export async function readLog(id: string, since: { hash?: string | null; at: string }, details = false): Promise<AldineCommit[]> {
  const out: AldineCommit[] = [], from = Date.parse(since.at);
  for (let skip = 0; skip < 1000; skip += 250) {
    const page = await aj<AldineCommit[]>(`/api/projects/${id}/log?branch=main&limit=250&skip=${skip}${details ? '&details=1' : ''}`);
    out.push(...page);
    if (page.length < 250) break;
    if (since.hash ? page.some((c) => c.hash === since.hash) : Date.parse(page[page.length - 1].date) < from) break;
  }
  return out;
}

export type Authors = { commits: number; basis: 'hash' | 'time'; since: string; ids: string[]; unmatched: string[]; ambiguous: string[]; head?: AldineCommit | null };
type Hist = { period_start: string; seq: number; aldine_project?: string | null; aldine_commit?: string | null };

// 编译出错、额度用完、没编出新的：说明给人看
export class CompileFailed extends Error { constructor(public outcome: ReturnType<typeof compileOutcome>) { super('compile'); } }
export function compileFailText(o: ReturnType<typeof compileOutcome>, pick: string): ReactNode {
  if (o.kind === 'quota') return t('Aldine 本月的编译额度用完了，请联系中心负责人。');
  if (o.kind === 'stale') return t('这次编译没有生成新的 PDF。请在 Aldine 里打开项目看一下，再交。');
  if (o.kind !== 'failed') return null;
  const why = o.error === 'timeout' ? t('编译超时') : o.error === 'stopped' ? t('编译被人停下了') : o.error;
  return <>{t('Aldine 编译失败，没有生成 PDF，阶段稿没有提交。')}{why && <> {t('原因：{0}', { 0: why })}</>}
    {o.errors.length > 0 && <ul className="my-2 list-disc space-y-1 pl-4 text-small">{o.errors.slice(0, 8).map((e, i) => <li key={i} className="break-words"><code>{e.file ?? 'main.tex'}{e.line ? `:${e.line}` : ''}</code> {e.message}</li>)}</ul>}
    {o.errors.length > 8 && <div>{t('还有 {0} 处报错。', { 0: o.errors.length - 8 })}</div>}
    <div>{t('在 Aldine 里改好、能编出 PDF 后再交。')} <a className={LINK} href={aldineProjectPath(pick)} target="_blank" rel="noreferrer">{t('在 Aldine 中打开')}</a></div></>;
}
// 提交时出的错：编译的、Aldine 登录过期的、其余照原话
export function aldineErrText(e: unknown, pick: string): ReactNode {
  if (e instanceof CompileFailed) return compileFailText(e.outcome, pick);
  if (e instanceof AldineTimeout) return t('Aldine 暂时没有响应，阶段稿没有提交。请稍后再点一次提交。');
  if (e instanceof NeedLogin) return <>{t('Aldine 登录已过期。')}<a className={LINK} href={`${ALDINE_BASE}/`} target="_blank" rel="noreferrer">{t('打开 Aldine 重新登录')}</a>{t('，再回来提交。')}</>;
  return (e as Error).message;
}

// 编译 main、取编出的 PDF 和 main 当前的版本号，装进交给正则的表单（研究单元、当场提交共用）
export async function aldineForm(pick: string, setBusy: (s: string) => void, fields: Record<string, string | null | undefined>, expect?: string | null): Promise<FormData> {
  setBusy(t('正在编译…'));
  const res = await compileMain(pick, (s) => { const w = compileWaitStage(s);
    setBusy(w === 'normal' ? t('正在编译… {0} 秒', { 0: s }) : w === 'slow' ? t('正在编译… {0} 秒（稿件大、或同时编译的人多，会慢一些）', { 0: s }) : t('正在编译… {0} 秒（最多等 5 分钟）', { 0: s })); });
  const o = compileOutcome(res, pick);
  // 额度用完：报给正则，资源岗收到通知（0480）；报不上不影响提示
  if (o.kind === 'quota') await rpc('aldine_quota_report', { aldine: pick, unit: fields.project ?? null }).catch(() => null);
  if (o.kind !== 'ok') throw new CompileFailed(o);
  if (!safeOutputUrl(o.pdfUrl, pick)) throw new Error(t('Aldine 给的 PDF 地址不对'));
  setBusy(t('正在取 PDF…'));
  const [pdf, head] = await Promise.all([
    withTimeout((signal) => fetch(o.pdfUrl, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal }).then(async (r) => { if (r.type === 'opaqueredirect' || r.status === 401) throw new NeedLogin(); if (!r.ok) throw new Error(t('取不到编译出的 PDF（{0}）', { 0: r.status })); return r.blob(); }), PDF_FETCH_MS),
    aj<AldineCommit[]>(`/api/projects/${pick}/log?branch=main&limit=1`),
  ]);
  const commit = head[0]?.hash;
  if (!commit || !COMMIT_RE.test(commit)) throw new Error(t('读不到 main 的版本号：项目里还没有提交'));
  // 负责人确认的是哪一次提交：编译期间 main 上又有新提交的，请重新确认（0621）
  if (expect && commit !== expect) throw new Error(t('编译时 main 上又有新提交（{0}），阶段稿没有提交。请关掉重新打开，确认最新的一次再交。', { 0: commit.slice(0, 7) }));
  if (pdf.size > 50 * 1024 * 1024) throw new Error(t('编译出的 PDF 超过 50MB，正则存不下'));
  setBusy(t('正在存进正则…'));
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v != null && v !== '') fd.append(k, v);
  fd.append('aldine', pick); fd.append('commit', commit);
  fd.append('file', new Blob([pdf], { type: 'application/pdf' }), 'draft.pdf');
  return fd;
}

// 选 Aldine 项目：列出本人看得到的项目；给了名单的（研究单元），按提交记录对出本期有改动的成员，交给 onAuthors 预先勾上
// 各人登录 Aldine 时用过的名字（0370），读不到的按名单姓名对
type AldineAlias = { user_id: string; aldine_names?: string[] | null };
let aliasCache: Promise<AldineAlias[]> | null = null;
const aldineAliases = () => (aliasCache ??= view<AldineAlias>('aldine_people').catch(() => { aliasCache = null; return []; }));
export function AldinePicker({ pick, setPick, history, period, roster, me, onAuthors }: {
  pick: string; setPick: (id: string) => void; history: Hist[]; period: string; roster?: [string, string][] | null; me: string; onAuthors?: (a: Authors | null) => void;
}) {
  const [projects, setProjects] = useState<AldineProject[] | 'loading' | 'login' | 'timeout' | { error: string }>('loading');
  const [selfName, setSelfName] = useState<string | null>(null);
  const [info, setInfo] = useState<Authors | 'loading' | 'timeout' | { error: string } | null>(null);
  const [round, setRound] = useState(0);
  const [logRound, setLogRound] = useState(0);
  const [aliases, setAliases] = useState<AldineAlias[] | null>(null);
  useEffect(() => { aldineAliases().then(setAliases); }, []);
  // 本人看得到的 Aldine 项目；没登录 Aldine 的，请先点开 Aldine 用正则登录
  useEffect(() => {
    let off = false; setProjects('loading');
    Promise.all([aj<AldineProject[]>('/api/projects'), aj<{ user?: { name?: string | null } | null }>('/api/auth/me').catch(() => null)])
      .then(([ps, m]) => { if (off) return; if (!Array.isArray(ps)) { setProjects({ error: t('Aldine 返回的不是项目列表') }); return; } setProjects(ps); setSelfName(m?.user?.name ?? null); if (pick && !ps.some((p) => p.id === pick)) setPick(''); })
      .catch((e) => { if (!off) setProjects(e instanceof NeedLogin ? 'login' : e instanceof AldineTimeout ? 'timeout' : { error: (e as Error).message }); });
    return () => { off = true; };
  }, [round]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 选了项目：读提交记录，自上一份阶段稿的版本号（没有的从本期开始）以来提交的人，对到名单上
  useEffect(() => {
    if (!roster || !pick || !Array.isArray(projects)) { setInfo(null); onAuthors?.(null); return; }
    let off = false; setInfo('loading');
    const prev = previousVersion(history, pick, period);
    const since = { hash: prev?.aldine_commit ?? null, at: periodStartAt(period) };
    readLog(pick, since).then((log) => {
      if (off) return;
      const r = authorsSince(log, since, withAldineAliases(roster, aliases), selfName ? { name: selfName, id: me } : null);
      const a: Authors = { commits: r.commits, basis: r.basis, since: r.basis === 'hash' ? prev!.aldine_commit!.slice(0, 7) : day(period), ids: r.ids, unmatched: r.unmatched, ambiguous: r.ambiguous, head: log[0] ?? null };
      setInfo(a); onAuthors?.(a);
    }).catch((e) => { if (!off) { setInfo(e instanceof NeedLogin ? { error: t('Aldine 登录已过期，请重新打开 Aldine 登录') } : e instanceof AldineTimeout ? 'timeout' : { error: (e as Error).message }); onAuthors?.(null); } });
    return () => { off = true; };
  }, [pick, projects, selfName, !!roster, logRound, aliases]);   // eslint-disable-line react-hooks/exhaustive-deps

  const projList = Array.isArray(projects) ? [...projects].sort((a, b) => (b.lastEdit?.at ?? b.createdAt ?? '').localeCompare(a.lastEdit?.at ?? a.createdAt ?? '')) : [];
  const ACCESS: Record<string, string> = { owner: t('本人建的'), member: t('分享给我的'), link: t('经链接打开过的') };
  return <div className="space-y-3">
    {projects === 'loading' ? <p className={HINT}>{t('正在读取本人在 Aldine 里的项目…')}</p>
      : projects === 'login' ? <Note><p>{t('还没有登录 Aldine。')}<a className={LINK} href={`${ALDINE_BASE}/`} target="_blank" rel="noreferrer">{t('打开 Aldine，用正则登录')}</a>{t('（一键），再回来点')}</p><Button size="sm" className="mt-2" onClick={() => setRound(round + 1)}>{t('重新读取')}</Button></Note>
      : projects === 'timeout' ? <AldineDown onRetry={() => setRound(round + 1)} />
      : !Array.isArray(projects) ? <Note tone="bad"><p>{t('读不到 Aldine 的项目：{0}', { 0: projects.error })}</p><Button size="sm" className="mt-2" onClick={() => setRound(round + 1)}>{t('重新读取')}</Button></Note>
      : projList.length === 0 ? <p className={HINT}>{t('Aldine 里还没有本人看得到的项目。先在 Aldine 里用「CLAIN arXiv preprint」模板新建项目，或请负责人把项目分享给你。')} <a className={LINK} href={`${ALDINE_BASE}/`} target="_blank" rel="noreferrer">{t('打开 Aldine')}</a></p>
      : <fieldset className="min-w-0" data-aldine-list=""><legend className="mb-2 text-sub font-medium">{t('Aldine 项目（编译 main 分支，取编出的 PDF）')}</legend>
        <div className="max-h-64 overflow-y-auto rounded-lg border px-3 py-1">{projList.map((p) => <RadioLine key={p.id} name="aldine" checked={pick === p.id} onChange={() => setPick(p.id)}>
          <span className="block break-words">{p.name}</span><span className="block text-small text-muted-foreground">{[p.ownerName, p.access ? ACCESS[p.access] : null, p.lastEdit?.at ? t('{0} 改过', { 0: day(p.lastEdit.at) }) : null].filter(Boolean).join(' · ')}</span></RadioLine>)}</div>
      </fieldset>}
    {pick && Array.isArray(projects) && info === 'timeout' && <Note tone="bad"><p>{t('读提交记录时 Aldine 暂时没有响应，请手动勾选有改动的成员，或')}</p><Button size="sm" className="mt-2" onClick={() => setLogRound(logRound + 1)}>{t('重试')}</Button></Note>}
    {pick && Array.isArray(projects) && info !== 'timeout' && <div className={HINT}>
      {info === 'loading' ? t('正在读 Aldine 的提交记录…') : info && 'error' in info ? t('读不到提交记录（{0}），请手动勾选有改动的成员。', { 0: info.error })
        : info ? <>{info.basis === 'hash' ? tn('自上一份阶段稿（版本 {0}）以来，main 上有 {1} 次提交。', { 0: <code key="v">{info.since}</code>, 1: info.commits }) : tn('自本期开始（{0}）以来，main 上有 {1} 次提交。', { 0: info.since, 1: info.commits })}
          {info.commits > 0 ? t('提交人已预先勾在下面，可以改。') : t('没有新提交，有改动的成员请手动勾选。')}
          {info.unmatched.length > 0 && <span className="mt-1 block text-bad">{t('这些提交人对不上研究单元名单，没有勾：{0}。是名单里的人的，请手动勾上；不是的请先加进名单。', { 0: info.unmatched.join(t('、')) })}</span>}
          {info.ambiguous.length > 0 && <span className="mt-1 block text-bad">{t('名单里有同名的，没有勾：{0}。', { 0: info.ambiguous.join(t('、')) })}</span>}</> : null}
      {' '}<a className={LINK} href={aldineProjectPath(pick)} target="_blank" rel="noreferrer">{t('在 Aldine 中打开')}</a></div>}
  </div>;
}
// 两种提交办法的页签
export function SourceTabs({ mode, setMode }: { mode: 'aldine' | 'link'; setMode: (m: 'aldine' | 'link') => void }) {
  return <Segmented value={mode} onChange={setMode} options={[['aldine', t('从 Aldine 选项目')], ['link', t('贴稿件的链接')]]} label={t('提交办法')} />;
}
export const AldineNote = () => <p className={HINT}>{t('提交时正则用你的 Aldine 登录编译 main 分支，把编出的 PDF 存进正则，并记下 main 当前的版本号。之后在 Aldine 里接着改，不影响已提交的这一份；要换成新的，点「修改阶段稿」重新提交。')}</p>;
export const SharedCheck = ({ shared, setShared }: { shared: boolean; setShared: (b: boolean) => void }) =>
  <CheckLine checked={shared} onChange={setShared}>{t('已把这份文档的分享设为「组织内获得链接的人可阅读」（否则别人打不开，没法读稿提质疑）')}</CheckLine>;
// 贴的链接不是飞书文档（也不是 Aldine 项目）的，须上传本期的 PDF（0296）
export const needsPdf = (link: string) => /^https?:\/\//.test(link.trim()) && !feishuExportable(link) && !aldineProjectOfLink(link.trim());
export function PdfUpload({ uploaded, setPdf }: { uploaded: boolean; setPdf: (f: File | undefined) => void }) {
  const [name, setName] = useState<string>(), label = uploaded ? t('本期的 PDF（已上传过，可重新上传替换）') : t('本期的 PDF');
  return <Labeled id="pdf-upload" label={label} hint={UPLOAD_PDF_HINT}><FilePick id="pdf-upload" label={label} accept=".pdf,application/pdf" name={name} onPick={(f) => { setName(f.name); setPdf(f); }} /></Labeled>;
}
// 交贴链接的阶段稿前：要上传的先传，返回上传的编号；本期已上传过、又没选新文件的不再传
export async function pdfFor(link: string, pdf: File | undefined, uploaded: boolean, project: string): Promise<string | null> {
  if (!needsPdf(link)) return null;
  if (pdf) return uploadSnapshotPdf(project, pdf);
  if (uploaded) return null;
  throw new Error(UPLOAD_PDF_HINT);
}

// 上一次怎么交的就默认怎么交：上一份是贴链接的默认贴链接，其余默认从 Aldine
export const defaultMode = (s?: { aldine_project?: string | null } | null): 'aldine' | 'link' => s && !s.aldine_project ? 'link' : 'aldine';

// ---------- 研究单元 ----------
// from：从「更新到 Aldine 最新稿」进来的，直接停在 Aldine
export function SnapshotDialog({ unit, cur, from, told = false, uploaded = false, history, roster, me, period, onClose, onDone }: {
  unit: { id: string; name: string; aldine_main?: string | null }; cur?: Snapshot; from?: 'aldine'; told?: boolean; uploaded?: boolean; history: Snapshot[]; roster: [string, string][]; me: Me; period: string; onClose: () => void; onDone: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const latest = [...history].sort((a, b) => b.seq - a.seq)[0];
  const [mode, setMode] = useState<'aldine' | 'link'>(() => from ?? (!cur && unit.aldine_main ? 'aldine' : defaultMode(cur ?? latest)));
  const [note, setNote] = useState(cur?.note ?? '');
  const [authors, setAuthors] = useState<string[]>(() => cur?.authors.map((a) => a.id) ?? [me.id]);
  const [link, setLink] = useState(cur && !cur.aldine_project ? cur.link : '');
  const [shared, setShared] = useState(false);
  const [pdf, setPdf] = useState<File | undefined>();   // 贴的链接不是飞书文档的，本期的 PDF（0296）
  // 研究单元绑定了 Aldine 项目的只从它交（0370）；没绑定的：本期已从 Aldine 交过的选那一个，再退回上一份阶段稿的项目，交了即绑定
  const [pick, setPick] = useState(unit.aldine_main ?? cur?.aldine_project ?? latest?.aldine_project ?? '');
  const [fromAldine, setFromAldine] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ReactNode>(null);

  // 从 Aldine 交：默认 main 上最新的一次提交（本期的），负责人勾选确认后才编译提交（0621）
  const [head, setHead] = useState<AldineCommit | null>(null);
  const [headOk, setHeadOk] = useState(false);
  const onAuthors = (a: Authors | null) => { setFromAldine(new Set(a?.ids ?? [])); if (a && a.commits > 0) setAuthors(a.ids); setHead(a?.head ?? null); setHeadOk(false); };
  const toggle = (id: string) => setAuthors((a) => a.includes(id) ? a.filter((x) => x !== id) : [...a, id]);
  const dirty = note !== (cur?.note ?? '') || link !== (cur && !cur.aldine_project ? cur.link : '');
  const close = () => { if (busy) return; if (dirty) { setLeaving(true); return; } onClose(); };

  const submit = async () => {
    setErr(null);
    if (note.trim().length > 500) { setErr(t('说明不得超过 500 个字')); return; }
    if (mode === 'link') {
      if (!/^https?:\/\//.test(link.trim())) { setErr(t('请填写稿件的链接')); return; }
      if (!shared) { setErr(t('请先在飞书里把稿件文档的分享设为「组织内获得链接的人可阅读」，再勾选确认')); return; }
      setBusy(t('处理中…'));
      try {
        const up = await pdfFor(link, pdf, uploaded, unit.id);
        await rpc('save_snapshot', { project: unit.id, link: link.trim(), note: note.trim() || null, authors, pdf: up }); onDone(); onClose();
      }
      catch (e) { setErr((e as Error).message); setBusy(null); }
      return;
    }
    if (!pick) { setErr(t('请先选一个 Aldine 项目')); return; }
    if (head && !headOk) { setErr(t('请先勾选确认交的是哪一次提交')); return; }
    if (unit.aldine_main && pick !== unit.aldine_main) { setErr(t('本研究单元绑定的 Aldine 项目是 {0}，只能从这个项目交；要换项目，请负责人先在研究单元主页改绑定', { 0: unit.aldine_main })); return; }
    try {
      const fd = await aldineForm(pick, setBusy, { kind: 'unit', project: unit.id, note: note.trim(), authors: authors.join(',') }, head?.hash ?? null);
      await postForm('/api/snapshot-aldine', fd);
      onDone(); setBusy(null); onClose();
    } catch (e) { setErr(aldineErrText(e, pick)); setBusy(null); }
  };

  const title = t('{0}：{name}', { 0: actName(cur ? 'edit' : 'submit', 'snapshot'), name: unit.name });
  return (
    <>
    <FormSheet open onClose={close} title={title} form="snapshot-form" wide doneLabel={busy ?? (mode === 'aldine' ? t('编译并提交') : cur ? word('edit') : word('submit'))} doneDisabled={!!busy || (mode === 'aldine' && !pick)}
      description={<>{t('{0}。整篇都在，理、据、体、用四问都有回答。勾选本期在稿件里有改动的成员（日常任务按此判定）。{1}不打分。', { 0: explain('snapshot'), 1: word('snapshot') })}{told && <span className="mt-1 block">{t('这份稿报告过。现在改的是下一场用的稿，报告时的那一份原样留着。')}</span>}</>}>
      <form id="snapshot-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SourceTabs mode={mode} setMode={(m) => { setMode(m); setErr(null); }} />
        {mode === 'aldine' ? <><AldinePicker pick={pick} setPick={setPick} history={history} period={period} roster={roster} me={me.id} onAuthors={onAuthors} />
            {pick && head && <HeadConfirm head={head} period={period} ok={headOk} setOk={setHeadOk} />}</>
          : <><Labeled label={t('{0}的链接', { 0: word('draft') })} id="snap-link"><Input id="snap-link" value={link} onChange={(e) => setLink(e.target.value)} required /></Labeled>
            {needsPdf(link) && <PdfUpload uploaded={uploaded} setPdf={setPdf} />}</>}
        <Labeled label={t('本期改了什么（选填）')} id="snap-note"><Textarea id="snap-note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Labeled>
        <fieldset className="min-w-0"><legend className="mb-2 text-sub font-medium">{t('本期有改动的成员')}</legend>
          <div className="max-h-56 overflow-y-auto rounded-lg border px-3 py-1">{roster.map(([id, name]) => <CheckLine key={id} checked={authors.includes(id)} onChange={() => toggle(id)}>
            {name}{mode === 'aldine' && fromAldine.has(id) && <span className="ml-2 text-small text-muted-foreground">{t('Aldine 上有提交')}</span>}</CheckLine>)}</div>
        </fieldset>
        {mode === 'link' ? <SharedCheck shared={shared} setShared={setShared} /> : <AldineNote />}
        {err && <div ref={(e) => e?.scrollIntoView?.({ block: 'nearest' })}><Note tone="bad">{err}</Note></div>}
      </form>
    </FormSheet>
    <ConfirmDialog open={leaving} title={t('放弃填写的内容？')} body={t('还没有提交，关掉后这次填写的内容不保留。')} action={t('放弃填写')} onConfirm={() => { setLeaving(false); onClose(); }} onClose={() => setLeaving(false)} />
    </>
  );
}

// 交哪一次提交：默认 main 上最新的一次；不在本期的写明（交了也不算本期的 Aldine 提交）
function HeadConfirm({ head, period, ok, setOk }: { head: AldineCommit; period: string; ok: boolean; setOk: (b: boolean) => void }) {
  const at = Date.parse(head.date), inPeriod = Number.isFinite(at) && at >= Date.parse(periodStartAt(period));
  const when = Number.isFinite(at) ? new Date(at + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ') : '';
  return <div>
    <p className={HINT}>{inPeriod ? t('默认交本期 main 上最新的一次提交：') : t('本期 main 上还没有提交，最新的一次是上一期的（交了也不算本期的 Aldine 提交）：')}
      <code>{head.hash.slice(0, 7)}</code> {when}{t('（北京时间）')} {head.onBehalfOf || head.author}{head.message ? `：${head.message.split('\n')[0].slice(0, 80)}` : ''}</p>
    <CheckLine checked={ok} onChange={setOk}>{t('确认按这一次提交编译、交阶段稿')}</CheckLine>
  </div>;
}
