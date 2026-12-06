import { useEffect, useRef, useState, type ReactNode } from 'react';
import { UPLOAD_PDF_HINT, feishuExportable, postForm, rpc, uploadSnapshotPdf, type Me } from './api';
import { ALDINE_BASE, aldineProjectOfLink, aldineProjectPath, authorsSince, compileOutcome, COMMIT_RE, periodStartAt, previousVersion, safeOutputUrl, type AldineCommit, type AldineCompile } from './aldine-core';
import type { Snapshot } from './iterate';
import { act as actName, explain, word } from './terms-ui';
import { day } from './ui';
import { t, tn } from './i18n';

// 提交阶段稿（研究单元、本人稿件，以及报告申请里的当场提交）：从 Aldine 选项目，或贴稿件的链接。
// 从 Aldine：浏览器用本人的 Aldine 登录（同源 /nas/aldine/，Cookie 只在那条路径下）列出本人看得到的项目、编译 main、取 PDF，
// 交给正则存进云空间（0293、0294）；研究单元按 Aldine 的提交记录预先勾好本期有改动的成员，本人稿件的作者只有本人。
// 正则不保存、也不需要任何 Aldine 的凭据

type AldineProject = { id: string; name: string; ownerName?: string | null; access?: 'owner' | 'member' | 'link'; lastEdit?: { at?: string } | null; createdAt?: string };
class NeedLogin extends Error {}
async function aj<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${ALDINE_BASE}${path}`, { method: init?.method ?? 'GET', credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
      headers: init?.body !== undefined ? { 'content-type': 'application/json' } : undefined, body: init?.body !== undefined ? JSON.stringify(init.body) : undefined });
  } catch { throw new Error(t('连不上 Aldine，请稍后再试')); }
  if (r.type === 'opaqueredirect' || r.status === 401) throw new NeedLogin();
  const body = await r.json().catch(() => null) as (T & { error?: string }) | null;
  if (!r.ok) { const e = new Error(body?.error ? String(body.error) : t('Aldine 返回 {0}', { 0: r.status })) as Error & { status?: number; body?: unknown }; e.status = r.status; e.body = body; throw e; }
  return body as T;
}
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// 编译 main，等它编完：直接等编译的应答；应答断了（经隧道转发，编得久的可能断）或别人正在编的，改为每 3 秒查一次编译状态
async function compileMain(id: string, onTick: (s: number) => void): Promise<AldineCompile> {
  const t0 = Date.now();
  const tick = setInterval(() => onTick(Math.round((Date.now() - t0) / 1000)), 1000);
  try {
    try { return await aj<AldineCompile>(`/api/projects/${id}/compile`, { method: 'POST', body: { branch: 'main' } }); }
    catch (e) {
      if (e instanceof NeedLogin) throw e;
      const st = (e as { status?: number }).status, body = (e as { body?: AldineCompile }).body;
      // 编译额度、正在删除分支等，Aldine 给了说法的直接用
      if (st && st !== 429 && st < 500 && body) return body;
      if (st && st >= 500 && st !== 502 && st !== 504 && st !== 524 && body) return body;
    }
    for (let i = 0; Date.now() - t0 < 5 * 60e3; i++) {
      await sleep(3000);
      const s = await aj<{ running: boolean; result: AldineCompile | null; finishedAt: number | null }>(`/api/projects/${id}/compile-status?branch=main`).catch((e) => { if (e instanceof NeedLogin) throw e; return null; });
      if (s && !s.running && s.result && (s.finishedAt ?? 0) >= t0 - 1000) return s.result;
      // 没在编、也没有这一次的结果（刚才的编译根本没开始，如同时编译的太多）：再编一次
      if (s && !s.running && i >= 2) return aj<AldineCompile>(`/api/projects/${id}/compile`, { method: 'POST', body: { branch: 'main' } });
    }
    throw new Error(t('编译超过 5 分钟还没有结束，请在 Aldine 里看看'));
  } finally { clearInterval(tick); }
}
// 提交记录：从新到旧一页 250 条，翻到上一份的版本号（或早于本期开始）为止，最多 1000 条
async function readLog(id: string, since: { hash?: string | null; at: string }): Promise<AldineCommit[]> {
  const out: AldineCommit[] = [], from = Date.parse(since.at);
  for (let skip = 0; skip < 1000; skip += 250) {
    const page = await aj<AldineCommit[]>(`/api/projects/${id}/log?branch=main&limit=250&skip=${skip}`);
    out.push(...page);
    if (page.length < 250) break;
    if (since.hash ? page.some((c) => c.hash === since.hash) : Date.parse(page[page.length - 1].date) < from) break;
  }
  return out;
}

export type Authors = { commits: number; basis: 'hash' | 'time'; since: string; ids: string[]; unmatched: string[]; ambiguous: string[] };
type Hist = { period_start: string; seq: number; aldine_project?: string | null; aldine_commit?: string | null };

// 编译出错、额度用完、没编出新的：说明给人看
export class CompileFailed extends Error { constructor(public outcome: ReturnType<typeof compileOutcome>) { super('compile'); } }
export function compileFailText(o: ReturnType<typeof compileOutcome>, pick: string): ReactNode {
  if (o.kind === 'quota') return t('Aldine 本月的编译额度用完了，请联系中心负责人。');
  if (o.kind === 'stale') return t('这次编译没有生成新的 PDF。请在 Aldine 里打开项目看一下，再交。');
  if (o.kind !== 'failed') return null;
  const why = o.error === 'timeout' ? t('编译超时') : o.error === 'stopped' ? t('编译被人停下了') : o.error;
  return <>{t('Aldine 编译失败，没有生成 PDF，阶段稿没有提交。')}{why && <> {t('原因：{0}', { 0: why })}</>}
    {o.errors.length > 0 && <ul className="aldine-errs">{o.errors.slice(0, 8).map((e, i) => <li key={i}><code>{e.file ?? 'main.tex'}{e.line ? `:${e.line}` : ''}</code> {e.message}</li>)}</ul>}
    {o.errors.length > 8 && <div>{t('还有 {0} 处报错。', { 0: o.errors.length - 8 })}</div>}
    <div>{t('在 Aldine 里改好、能编出 PDF 后再交。')} <a href={aldineProjectPath(pick)} target="_blank" rel="noreferrer">{t('在 Aldine 中打开')}</a></div></>;
}
// 提交时出的错：编译的、Aldine 登录过期的、其余照原话
export function aldineErrText(e: unknown, pick: string): ReactNode {
  if (e instanceof CompileFailed) return compileFailText(e.outcome, pick);
  if (e instanceof NeedLogin) return <>{t('Aldine 登录已过期。')}<a href={`${ALDINE_BASE}/`} target="_blank" rel="noreferrer">{t('打开 Aldine 重新登录')}</a>{t('，再回来提交。')}</>;
  return (e as Error).message;
}

// 编译 main、取编出的 PDF 和 main 当前的版本号，装进交给正则的表单（研究单元、本人稿件、当场提交共用）
export async function aldineForm(pick: string, setBusy: (s: string) => void, fields: Record<string, string | null | undefined>): Promise<FormData> {
  setBusy(t('正在编译…'));
  const res = await compileMain(pick, (s) => setBusy(t('正在编译… {0} 秒', { 0: s })));
  const o = compileOutcome(res, pick);
  if (o.kind !== 'ok') throw new CompileFailed(o);
  if (!safeOutputUrl(o.pdfUrl, pick)) throw new Error(t('Aldine 给的 PDF 地址不对'));
  setBusy(t('正在取 PDF…'));
  const [pdf, head] = await Promise.all([
    fetch(o.pdfUrl, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store' }).then(async (r) => { if (r.type === 'opaqueredirect' || r.status === 401) throw new NeedLogin(); if (!r.ok) throw new Error(t('取不到编译出的 PDF（{0}）', { 0: r.status })); return r.blob(); }),
    aj<AldineCommit[]>(`/api/projects/${pick}/log?branch=main&limit=1`),
  ]);
  const commit = head[0]?.hash;
  if (!commit || !COMMIT_RE.test(commit)) throw new Error(t('读不到 main 的版本号：项目里还没有提交'));
  if (pdf.size > 50 * 1024 * 1024) throw new Error(t('编译出的 PDF 超过 50MB，正则存不下'));
  setBusy(t('正在存进正则…'));
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v != null && v !== '') fd.append(k, v);
  fd.append('aldine', pick); fd.append('commit', commit);
  fd.append('file', new Blob([pdf], { type: 'application/pdf' }), 'draft.pdf');
  return fd;
}

// 选 Aldine 项目：列出本人看得到的项目；给了名单的（研究单元），按提交记录对出本期有改动的成员，交给 onAuthors 预先勾上
export function AldinePicker({ pick, setPick, history, period, roster, me, onAuthors }: {
  pick: string; setPick: (id: string) => void; history: Hist[]; period: string; roster?: [string, string][] | null; me: string; onAuthors?: (a: Authors | null) => void;
}) {
  const [projects, setProjects] = useState<AldineProject[] | 'loading' | 'login' | { error: string }>('loading');
  const [selfName, setSelfName] = useState<string | null>(null);
  const [info, setInfo] = useState<Authors | 'loading' | { error: string } | null>(null);
  const [round, setRound] = useState(0);
  // 本人看得到的 Aldine 项目；没登录 Aldine 的，请先点开 Aldine 用正则登录
  useEffect(() => {
    let off = false; setProjects('loading');
    Promise.all([aj<AldineProject[]>('/api/projects'), aj<{ user?: { name?: string | null } | null }>('/api/auth/me').catch(() => null)])
      .then(([ps, m]) => { if (off) return; setProjects(ps); setSelfName(m?.user?.name ?? null); if (pick && !ps.some((p) => p.id === pick)) setPick(''); })
      .catch((e) => { if (!off) setProjects(e instanceof NeedLogin ? 'login' : { error: (e as Error).message }); });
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
      const r = authorsSince(log, since, roster, selfName ? { name: selfName, id: me } : null);
      const a: Authors = { commits: r.commits, basis: r.basis, since: r.basis === 'hash' ? prev!.aldine_commit!.slice(0, 7) : day(period), ids: r.ids, unmatched: r.unmatched, ambiguous: r.ambiguous };
      setInfo(a); onAuthors?.(a);
    }).catch((e) => { if (!off) { setInfo(e instanceof NeedLogin ? { error: t('Aldine 登录已过期，请重新打开 Aldine 登录') } : { error: (e as Error).message }); onAuthors?.(null); } });
    return () => { off = true; };
  }, [pick, projects, selfName, !!roster]);   // eslint-disable-line react-hooks/exhaustive-deps

  const projList = Array.isArray(projects) ? [...projects].sort((a, b) => (b.lastEdit?.at ?? b.createdAt ?? '').localeCompare(a.lastEdit?.at ?? a.createdAt ?? '')) : [];
  const ACCESS: Record<string, string> = { owner: t('本人建的'), member: t('分享给我的'), link: t('经链接打开过的') };
  return <div className="aldine-pick">
    {projects === 'loading' ? <p className="hint">{t('正在读取本人在 Aldine 里的项目…')}</p>
      : projects === 'login' ? <p className="hint">{t('还没有登录 Aldine。')}<a href={`${ALDINE_BASE}/`} target="_blank" rel="noreferrer">{t('打开 Aldine，用正则登录')}</a>{t('（一键），再回来点')} <button type="button" className="sm ghost" onClick={() => setRound(round + 1)}>{t('重新读取')}</button></p>
      : !Array.isArray(projects) ? <p className="msg bad">{t('读不到 Aldine 的项目：{0}', { 0: projects.error })} <button type="button" className="sm ghost" onClick={() => setRound(round + 1)}>{t('重新读取')}</button></p>
      : projList.length === 0 ? <p className="hint">{t('Aldine 里还没有本人看得到的项目。先在 Aldine 里用「CLAIN arXiv preprint」模板新建项目，或请负责人把项目分享给你。')} <a href={`${ALDINE_BASE}/`} target="_blank" rel="noreferrer">{t('打开 Aldine')}</a></p>
      : <fieldset className="multi aldine-list"><legend>{t('Aldine 项目（编译 main 分支，取编出的 PDF）')}</legend>
        {projList.map((p) => <label key={p.id} className="field check"><input type="radio" name="aldine" checked={pick === p.id} onChange={() => setPick(p.id)} />
          <span>{p.name}<small className="sub2">{[p.ownerName, p.access ? ACCESS[p.access] : null, p.lastEdit?.at ? t('{0} 改过', { 0: day(p.lastEdit.at) }) : null].filter(Boolean).join(' · ')}</small></span></label>)}
      </fieldset>}
    {pick && Array.isArray(projects) && <p className="hint">
      {info === 'loading' ? t('正在读 Aldine 的提交记录…') : info && 'error' in info ? t('读不到提交记录（{0}），请手动勾选有改动的成员。', { 0: info.error })
        : info ? <>{info.basis === 'hash' ? tn('自上一份阶段稿（版本 {0}）以来，main 上有 {1} 次提交。', { 0: <code key="v">{info.since}</code>, 1: info.commits }) : tn('自本期开始（{0}）以来，main 上有 {1} 次提交。', { 0: info.since, 1: info.commits })}
          {info.commits > 0 ? t('提交人已预先勾在下面，可以改。') : t('没有新提交，有改动的成员请手动勾选。')}
          {info.unmatched.length > 0 && <span className="aldine-warn">{t('这些提交人对不上研究单元名单，没有勾：{0}。是名单里的人的，请手动勾上；不是的请先加进名单。', { 0: info.unmatched.join(t('、')) })}</span>}
          {info.ambiguous.length > 0 && <span className="aldine-warn">{t('名单里有同名的，没有勾：{0}。', { 0: info.ambiguous.join(t('、')) })}</span>}</> : null}
      {' '}<a href={aldineProjectPath(pick)} target="_blank" rel="noreferrer">{t('在 Aldine 中打开')}</a></p>}
  </div>;
}
// 两种提交办法的页签
export function SourceTabs({ mode, setMode }: { mode: 'aldine' | 'link'; setMode: (m: 'aldine' | 'link') => void }) {
  return <div className="tabs" role="tablist" style={{ marginBottom: 12 }}>
    <button type="button" role="tab" aria-pressed={mode === 'aldine'} onClick={() => setMode('aldine')}>{t('从 Aldine 选项目')}</button>
    <button type="button" role="tab" aria-pressed={mode === 'link'} onClick={() => setMode('link')}>{t('贴稿件的链接')}</button>
  </div>;
}
export const AldineNote = () => <p className="hint">{t('提交时正则用你的 Aldine 登录编译 main 分支，把编出的 PDF 存进正则，并记下 main 当前的版本号。之后在 Aldine 里接着改，不影响已提交的这一份；要换成新的，点「修改阶段稿」重新提交。')}</p>;
export const SharedCheck = ({ shared, setShared }: { shared: boolean; setShared: (b: boolean) => void }) =>
  <label className="field check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /><span>{t('已把这份文档的分享设为「组织内获得链接的人可阅读」（否则别人打不开，没法读稿提质疑）')}</span></label>;
// 贴的链接不是飞书文档（也不是 Aldine 项目）的，须上传本期的 PDF（0296）
export const needsPdf = (link: string) => /^https?:\/\//.test(link.trim()) && !feishuExportable(link) && !aldineProjectOfLink(link.trim());
export const PdfUpload = ({ uploaded, setPdf }: { uploaded: boolean; setPdf: (f: File | undefined) => void }) =>
  <label className="field"><span>{uploaded ? t('本期的 PDF（已上传过，可重新上传替换）') : t('本期的 PDF')}</span>
    <input type="file" accept=".pdf,application/pdf" required={!uploaded} onChange={(e) => setPdf(e.target.files?.[0])} /><small className="hint">{UPLOAD_PDF_HINT}</small></label>;
// 交贴链接的阶段稿前：要上传的先传，返回上传的编号；本期已上传过、又没选新文件的不再传
export async function pdfFor(link: string, pdf: File | undefined, uploaded: boolean, project: string, title: string | null): Promise<string | null> {
  if (!needsPdf(link)) return null;
  if (pdf) return uploadSnapshotPdf(project, title, pdf);
  if (uploaded) return null;
  throw new Error(UPLOAD_PDF_HINT);
}

// 上一次怎么交的就默认怎么交：上一份是贴链接的默认贴链接，其余默认从 Aldine
export const defaultMode = (s?: { aldine_project?: string | null } | null): 'aldine' | 'link' => s && !s.aldine_project ? 'link' : 'aldine';

// ---------- 研究单元 ----------
export function SnapshotDialog({ unit, cur, uploaded = false, history, roster, me, period, onClose, onDone }: {
  unit: { id: string; name: string }; cur?: Snapshot; uploaded?: boolean; history: Snapshot[]; roster: [string, string][]; me: Me; period: string; onClose: () => void; onDone: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const latest = [...history].sort((a, b) => b.seq - a.seq)[0];
  const [mode, setMode] = useState<'aldine' | 'link'>(() => defaultMode(cur ?? latest));
  const [note, setNote] = useState(cur?.note ?? '');
  const [authors, setAuthors] = useState<string[]>(() => cur?.authors.map((a) => a.id) ?? [me.id]);
  const [link, setLink] = useState(cur && !cur.aldine_project ? cur.link : '');
  const [shared, setShared] = useState(false);
  const [pdf, setPdf] = useState<File | undefined>();   // 贴的链接不是飞书文档的，本期的 PDF（0296）
  const [pick, setPick] = useState(cur?.aldine_project ?? latest?.aldine_project ?? '');
  const [fromAldine, setFromAldine] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ReactNode>(null);

  const onAuthors = (a: Authors | null) => { setFromAldine(new Set(a?.ids ?? [])); if (a && a.commits > 0) setAuthors(a.ids); };
  const toggle = (id: string) => setAuthors((a) => a.includes(id) ? a.filter((x) => x !== id) : [...a, id]);
  const dirty = note !== (cur?.note ?? '') || link !== (cur && !cur.aldine_project ? cur.link : '');
  const close = () => { if (busy) return; if (dirty && !window.confirm(t('填写的内容还没有提交，确定放弃吗？'))) return; ref.current?.close(); };

  const submit = async () => {
    setErr(null);
    if (note.trim().length > 500) { setErr(t('说明不得超过 500 个字')); return; }
    if (mode === 'link') {
      if (!/^https?:\/\//.test(link.trim())) { setErr(t('请填写稿件的链接')); return; }
      if (!shared) { setErr(t('请先在飞书里把稿件文档的分享设为「组织内获得链接的人可阅读」，再勾选确认')); return; }
      setBusy(t('处理中…'));
      try {
        const up = await pdfFor(link, pdf, uploaded, unit.id, null);
        await rpc('save_snapshot', { project: unit.id, link: link.trim(), note: note.trim() || null, authors, pdf: up }); onDone(); ref.current?.close();
      }
      catch (e) { setErr((e as Error).message); setBusy(null); }
      return;
    }
    if (!pick) { setErr(t('请先选一个 Aldine 项目')); return; }
    try {
      const fd = await aldineForm(pick, setBusy, { kind: 'unit', project: unit.id, note: note.trim(), authors: authors.join(',') });
      await postForm('/api/snapshot-aldine', fd);
      onDone(); setBusy(null); ref.current?.close();
    } catch (e) { setErr(aldineErrText(e, pick)); setBusy(null); }
  };

  const title = t('{0}：{name}', { 0: actName(cur ? 'edit' : 'submit', 'snapshot'), name: unit.name });
  return (
    <dialog ref={ref} className="snap-dialog" onClose={onClose} onCancel={(e) => { e.preventDefault(); close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h3>{title}</h3>
        <div className="hint">{t('{0}。整篇都在，理、据、体、用四问都有回答。勾选本期在稿件里有改动的成员（日常任务按此判定）。{1}不打分。', { 0: explain('snapshot'), 1: word('snapshot') })}</div>
        <SourceTabs mode={mode} setMode={(m) => { setMode(m); setErr(null); }} />
        {mode === 'aldine' ? <AldinePicker pick={pick} setPick={setPick} history={history} period={period} roster={roster} me={me.id} onAuthors={onAuthors} />
          : <><label className="field"><span>{t('{0}的链接', { 0: word('draft') })}</span><input value={link} onChange={(e) => setLink(e.target.value)} required /></label>
            {needsPdf(link) && <PdfUpload uploaded={uploaded} setPdf={setPdf} />}</>}
        <label className="field"><span>{t('本期改了什么（选填）')}</span><textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
        <fieldset className="multi"><legend>{t('本期有改动的成员')}</legend>
          {roster.map(([id, name]) => <label key={id} className="field check"><input type="checkbox" checked={authors.includes(id)} onChange={() => toggle(id)} />
            <span>{name}{mode === 'aldine' && fromAldine.has(id) && <small className="sub2">{t('Aldine 上有提交')}</small>}</span></label>)}
        </fieldset>
        {mode === 'link' ? <SharedCheck shared={shared} setShared={setShared} /> : <AldineNote />}
        {err && <div className="msg bad" role="alert">{err}</div>}
        <div className="actions">
          <button type="button" className="ghost" onClick={close} disabled={!!busy}>{t('取消')}</button>
          <button type="submit" disabled={!!busy || (mode === 'aldine' && !pick)}>{busy ?? (mode === 'aldine' ? t('编译并提交') : cur ? word('edit') : word('submit'))}</button>
        </div>
      </form>
    </dialog>
  );
}

// ---------- 本人稿件（开题稿、综述、方案报告、立场论文等），挂在一个已立项课题之下；作者只有本人 ----------
export function PersonalSnapshotDialog({ topics, cur, uploaded = false, mine, current, me, period, onClose, onDone }: {
  topics: [string, string][]; cur?: Snapshot; uploaded?: boolean; mine: Snapshot[]; current: Snapshot[]; me: Me; period: string; onClose: () => void; onDone: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const latest = [...mine].sort((a, b) => b.period_start.localeCompare(a.period_start) || b.seq - a.seq)[0];
  const [mode, setMode] = useState<'aldine' | 'link'>(() => defaultMode(cur ?? latest));
  const [topic, setTopic] = useState(cur?.project_id ?? '');
  const [title, setTitle] = useState(cur?.title ?? '');
  const [note, setNote] = useState(cur?.note ?? '');
  const [link, setLink] = useState(cur && !cur.aldine_project ? cur.link : '');
  const [shared, setShared] = useState(false);
  const [pdf, setPdf] = useState<File | undefined>();   // 贴的链接不是飞书文档的，本期的 PDF（0296）
  const [pick, setPick] = useState(cur?.aldine_project ?? latest?.aldine_project ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ReactNode>(null);
  const dirty = note !== (cur?.note ?? '') || title !== (cur?.title ?? '') || link !== (cur && !cur.aldine_project ? cur.link : '');
  const close = () => { if (busy) return; if (dirty && !window.confirm(t('填写的内容还没有提交，确定放弃吗？'))) return; ref.current?.close(); };

  const submit = async () => {
    setErr(null);
    if (!topic || !title.trim()) { setErr(t('请选挂在哪个课题之下，并写明是哪一项成果')); return; }
    if (note.trim().length > 500) { setErr(t('说明不得超过 500 个字')); return; }
    if (mode === 'link') {
      if (!/^https?:\/\//.test(link.trim())) { setErr(t('请填写稿件的链接')); return; }
      if (!shared) { setErr(t('请先在飞书里把稿件文档的分享设为「组织内获得链接的人可阅读」，再勾选确认')); return; }
      setBusy(t('处理中…'));
      try {
        const up = await pdfFor(link, pdf, uploaded, topic, title.trim());
        await rpc('save_personal_snapshot', { topic, title: title.trim(), link: link.trim(), note: note.trim() || null, pdf: up }); onDone(); ref.current?.close();
      }
      catch (e) { setErr((e as Error).message); setBusy(null); }
      return;
    }
    if (!pick) { setErr(t('请先选一个 Aldine 项目')); return; }
    try {
      const fd = await aldineForm(pick, setBusy, { kind: 'person', project: topic, title: title.trim(), note: note.trim() });
      await postForm('/api/snapshot-aldine', fd);
      onDone(); setBusy(null); ref.current?.close();
    } catch (e) { setErr(aldineErrText(e, pick)); setBusy(null); }
  };

  const others = current.filter((y) => y.id !== cur?.id);
  const head = cur ? t('{0}：「{title}」', { 0: actName('edit', 'snapshot'), title: cur.title }) : t('{0}（本人{1}）', { 0: actName('submit', 'snapshot'), 1: word('draft') });
  return (
    <dialog ref={ref} className="snap-dialog" onClose={onClose} onCancel={(e) => { e.preventDefault(); close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h3>{head}</h3>
        <div className="hint">{t('本期每个课题之下一份，再交即{0}{1}。回应这份稿件上的{2}同样记{3}。', { 0: word('edit'), 1: others.length ? t('；本期已交 {0}', { 0: others.map((y) => t('「{title}」', { title: y.title })).join('') }) : '', 2: word('query'), 3: word('nominal') })}</div>
        <label className="field"><span>{t('挂在哪个课题之下')}</span><select value={topic} onChange={(e) => setTopic(e.target.value)} required disabled={!!cur}>
          <option value="">{t('请选择')}</option>{topics.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label className="field"><span>{t('哪一项成果（如开题稿、综述、方案报告、立场论文）')}</span><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} required /></label>
        <SourceTabs mode={mode} setMode={(m) => { setMode(m); setErr(null); }} />
        {mode === 'aldine' ? <AldinePicker pick={pick} setPick={setPick} history={mine} period={period} me={me.id} />
          : <><label className="field"><span>{t('{0}的链接', { 0: word('draft') })}</span><input value={link} onChange={(e) => setLink(e.target.value)} required /></label>
            {needsPdf(link) && <PdfUpload uploaded={uploaded} setPdf={setPdf} />}</>}
        <label className="field"><span>{t('本期改了什么（选填）')}</span><textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
        {mode === 'link' ? <SharedCheck shared={shared} setShared={setShared} /> : <AldineNote />}
        {err && <div className="msg bad" role="alert">{err}</div>}
        <div className="actions">
          <button type="button" className="ghost" onClick={close} disabled={!!busy}>{t('取消')}</button>
          <button type="submit" disabled={!!busy || (mode === 'aldine' && !pick)}>{busy ?? (mode === 'aldine' ? t('编译并提交') : cur ? word('edit') : word('submit'))}</button>
        </div>
      </form>
    </dialog>
  );
}
