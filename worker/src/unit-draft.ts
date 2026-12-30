// 研究单元页的稿子（1.20.38）：打开研究单元页就看得到它绑定的 Aldine 项目里最近一次排出的 PDF，不论看的人自己有没有这个项目的权限。
// 谁能看：能打开这个研究单元页的登录成员（读 api.project，同一条可见规则）。项目编号只从库里取，不收浏览器给的。
// 以谁的身份读：研究单元负责人，账号须在用（与每天读一次的 aldine_watch_list 同一规则），走已有的单点登录，办完退出。
// 怎么读：Aldine 的 /mcp 不认登录会话（见 aldine-sync），get_pdf_url 用不了；同样的内容从网页用的三个只读接口取：
//   GET compile-status  最近一次排版的 PDF 地址和时间（Aldine 重启过的，新版另给 lastPdf）
//   GET log?limit=1     main 上最近一次提交的时间
//   GET output          PDF 本身
// 只读，不编译。PDF 进与会议文件同一块内存；多人同时打开只登录一次，读到的情况留 60 秒。
// 会话、PDF 地址不返回、不记日志：出错只记错误的种类和状态码。
import { AldineError, AldineTooLarge, type AldineSession } from './aldine-agent.ts';
import { ALDINE_BASE, ALDINE_PROJECT_RE, safeOutputUrl, withTimeout, type AldineCommit, type AldineCompile } from '../../web/src/aldine-core.ts';

// ok 有稿；unbound 没绑定；never 没排过版；failed 最近一次没排出 PDF；busy 正在排；down 没有响应；large 超过上限；no_access 负责人已离开或打不开这个项目
export type DraftState = 'ok' | 'unbound' | 'never' | 'failed' | 'busy' | 'down' | 'large' | 'no_access';
type Info = { state: DraftState; typeset_at: string | null; commit_at: string | null; v: string | null };
type Loaded = { info: Info; pdf?: ArrayBuffer };
type Unit = { id: string; layer: string; owner_id: string | null; aldine_main: string | null };
export type DraftDeps = {
  run: (uid: string | null, sql: string, params: unknown[]) => Promise<any[]>;
  login: <T>(uid: string, fn: (s: AldineSession) => Promise<T>) => Promise<T>;
  memory: { get(k: string): ArrayBuffer | undefined; set(k: string, v: ArrayBuffer): boolean };
  gate: <T>(run: () => Promise<T>) => Promise<T>;   // 同时最多登录、读几个单元
  max: number; now?: () => number; wait?: number;
};
export const DRAFT_KEEP_MS = 60_000, DRAFT_RETRY_MS = 5_000, DRAFT_WAIT_MS = 60_000, DRAFT_PDF_MS = 60_000;

type Status = { running?: boolean; finishedAt?: number | null; result?: AldineCompile | null; lastPdf?: { pdfUrl?: string | null; compileId?: number | null } | null };
// Aldine 给 PDF 地址带的 t 是那次排版的时刻（毫秒）；不像时刻的不用
const stamp = (v: unknown): number | null => { const n = Number(v); return Number.isFinite(n) && n > 1.6e12 && n < 4e12 ? n : null; };
const stampOf = (url: string) => stamp(new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('t'));
const outputUrl = (project: string, path: string) => `${ALDINE_BASE}/api/projects/${project}/output?branch=main&path=${encodeURIComponent(path)}`;
// 最近一次排版留下的 PDF 和时间。最近一次没排成的，Aldine 给的是上一次的 PDF（pdfStale），时间只认地址里的，不拿没成的那次的
export function pickOutput(st: Status | null, project: string): { url: string; at: number | null } | 'failed' | null {
  const r = st?.result;
  if (r) {
    const url = r.pdfUrl ?? (r.pdf ? outputUrl(project, r.pdf) : null);
    return !url || r.pdfTruncated ? 'failed' : { url, at: stampOf(url) ?? (r.pdfStale ? null : stamp(st?.finishedAt)) };
  }
  const l = st?.lastPdf;
  return l?.pdfUrl ? { url: l.pdfUrl, at: stamp(l.compileId) ?? stampOf(l.pdfUrl) } : null;
}
// 主文件排出的 PDF 放在哪（Aldine 的 outputPdfRel）：paper/main.tex → paper/.aldine-out/main.pdf
export function outputPath(rootFile: unknown): string | null {
  if (typeof rootFile !== 'string' || !/\.tex$/i.test(rootFile) || rootFile.startsWith('/') || rootFile.split('/').includes('..')) return null;
  const i = rootFile.lastIndexOf('/') + 1;
  return `${rootFile.slice(0, i)}.aldine-out/${rootFile.slice(i).replace(/\.tex$/i, '')}.pdf`;
}
// 整份的 PDF：正在写、写到一半的没有结尾
const latin = (b: Uint8Array) => String.fromCharCode(...b);
const wholePdf = (b: Uint8Array) => latin(b.subarray(0, 5)) === '%PDF-' && latin(b.subarray(-1024)).includes('%%EOF');
const none = (state: DraftState): Info => ({ state, typeset_at: null, commit_at: null, v: null });
const iso = (ms: number | null) => ms === null || !Number.isFinite(ms) ? null : new Date(ms).toISOString();
const keyOf = (project: string, v: string) => `aldine-draft:${project}:${v}`;

async function read(d: DraftDeps, s: AldineSession, project: string): Promise<Loaded> {
  const get = <T>(path: string) => s.json<T>(`/api/projects/${project}${path}`);
  let st: Status | null;
  try { st = await get<Status>('/compile-status?branch=main'); }
  catch (e) { if (e instanceof AldineError && [403, 404, 410].includes(e.status)) return { info: none('no_access') }; throw e; }
  const found = pickOutput(st, project);
  if (found === 'failed') return { info: none(st?.running ? 'busy' : 'failed') };
  let out = found;
  // Aldine 重启过、记不得上一次的（1.29 以前的不给 lastPdf）：按主文件的名字找留在盘上的那一份
  if (!out) {
    const path = outputPath((await get<{ rootFile?: string }>('')).rootFile);
    if (!path) return { info: none('never') };
    out = { url: outputUrl(project, path), at: null };
  }
  if (!safeOutputUrl(out.url, project)) throw new AldineError('Aldine 给的 PDF 地址不对', 502);
  const head = await get<AldineCommit[]>('/log?branch=main&limit=1').catch(() => null);
  const info: Info = { state: 'ok', typeset_at: iso(out.at), commit_at: iso(Date.parse(String((Array.isArray(head) ? head[0]?.date : null) ?? ''))), v: out.at?.toString(36) ?? null };
  const kept = info.v ? d.memory.get(keyOf(project, info.v)) : undefined;
  if (kept) return { info, pdf: kept };
  let b: Uint8Array;
  try { b = await s.bytes(out.url, d.max, DRAFT_PDF_MS); }
  catch (e) {
    if (e instanceof AldineTooLarge) return { info: { ...info, state: 'large', v: null } };
    if (e instanceof AldineError && e.status === 404) return { info: none(st?.running ? 'busy' : found ? 'failed' : 'never') };
    throw e;
  }
  if (!wholePdf(b)) return { info: none(st?.running ? 'busy' : 'failed') };
  const pdf = b.buffer.byteLength === b.byteLength ? b.buffer as ArrayBuffer : b.slice().buffer as ArrayBuffer;
  // 不知道哪次排的，按内容认
  info.v ??= [...new Uint8Array(await crypto.subtle.digest('SHA-256', pdf)).subarray(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('');
  d.memory.set(keyOf(project, info.v), pdf);
  return { info, pdf };
}

export function unitDrafts(d: DraftDeps) {
  const now = d.now ?? Date.now;
  const recent = new Map<string, { until: number; info: Info }>(), inflight = new Map<string, Promise<Loaded>>();
  async function load(u: Unit, needPdf: boolean): Promise<Loaded> {
    const project = u.aldine_main, owner = u.owner_id;
    if (!project || !ALDINE_PROJECT_RE.test(project)) return { info: none('unbound') };
    const key = `${u.id}|${project}|${owner}`, hit = recent.get(key);
    if (hit && hit.until > now()) {
      if (!needPdf || hit.info.state !== 'ok') return { info: hit.info };
      const pdf = d.memory.get(keyOf(project, hit.info.v!));
      if (pdf) return { info: hit.info, pdf };
    }
    let p = inflight.get(key);
    if (!p) {
      p = d.gate(async () => {
        // 负责人的账号须在用：停用、离开的不再以他的身份登录
        const active = owner ? (await d.run(owner, 'select active from public.oidc_profile()', []))[0]?.active === true : false;
        return active ? d.login(owner!, (s) => read(d, s, project)) : { info: none('no_access') };
      }).catch((e): Loaded => { console.error('读研究单元的 Aldine 稿子', e?.name, e?.status ?? ''); return { info: none('down') }; })
        .then((r) => {
          if (recent.size > 500) recent.clear();
          recent.set(key, { until: now() + (r.info.state === 'down' || r.info.state === 'busy' ? DRAFT_RETRY_MS : DRAFT_KEEP_MS), info: r.info });
          return r;
        }).finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    // 等太久的先回没有响应；那一次接着读完，留给下一次
    return withTimeout(() => p!, d.wait ?? DRAFT_WAIT_MS).catch(() => ({ info: none('down') }));
  }
  // uid 是看的人；打不开这个研究单元的返回 null
  return async (uid: string, unit: string, needPdf = false): Promise<Loaded | null> => {
    const [u] = await d.run(uid, 'select id, layer, owner_id, aldine_main from api.project where id = $1::text::uuid', [unit]) as Unit[];
    return u?.layer === 'paper' ? load(u, needPdf) : null;
  };
}
