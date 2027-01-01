// 所有请求都走这里。接口与页面同源，登录态在 HttpOnly Cookie 里，页面拿不到也不需要拿。
import { useCallback, useRef } from 'react';
import { QueryClient, queryOptions, useQueries } from '@tanstack/react-query';
import { t } from './i18n';
import { freshMs, rpcScope, viewDomain } from './tags';
import { isRef, refClear, refRows, refStale } from './refdata';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// 首屏的几个请求在 index.html 里就发出去了（vite.config.ts firstLoad），不等脚本下完；这里第一次要同一份时直接接过来，用一次就作废，过了 20 秒的不用
type Early = Record<string, { at: number; res: Promise<Response> } | undefined>;
function early(path: string, init?: RequestInit): Promise<Response> | null {
  const all = typeof window === 'undefined' ? undefined : (window as { __early?: Early }).__early;
  const key = path + (init?.body ?? ''), hit = all?.[key];
  if (!hit) return null;
  delete all![key];
  return Date.now() - hit.at < 20_000 ? hit.res : null;
}

// 财务页首屏的视图也在 index.html 里成批发出去了（window.__earlyViews，每批是 [视图, 筛选] 的清单）。页面第一次要其中一张时接过来，一张用一次；
// 没取成、过了 20 秒、本窗口已有写操作的不用，照常到服务器读（出错、登录失效也由这一次照常报）
type EarlyBatch = { at: number; q: [string, Record<string, string>?][]; res: Promise<Response>; rows?: Promise<({ rows: unknown[]; truncated?: boolean } | { error: string })[]> };
const oneKey = (name: string, filter: Record<string, string> = {}) => JSON.stringify([name, Object.entries(filter).sort(([a], [b]) => (a < b ? -1 : 1))]);
const earlyBatches = () => (typeof window === 'undefined' ? undefined : (window as { __earlyViews?: EarlyBatch[] }).__earlyViews);
const dropEarly = () => { if (earlyBatches()) (window as { __earlyViews?: EarlyBatch[] }).__earlyViews = []; };
function earlyRows(name: string, filter: Record<string, string>): Promise<unknown> | null {
  const key = oneKey(name, filter);
  for (const b of earlyBatches() ?? []) {
    const i = b.q.findIndex((x) => x && oneKey(x[0], x[1]) === key);
    if (i < 0) continue;
    delete b.q[i];
    if (Date.now() - b.at > 20_000) return null;
    b.rows ??= b.res.then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
    return b.rows.then((all) => { const r = all[i]; if (!r || !('rows' in r)) throw new Error('early');
      return r.truncated ? send(`/api/v/${name}?${new URLSearchParams({ ...filter, _all: '1' })}`) : r.rows; });
  }
  return null;
}

async function send(path: string, init?: RequestInit) {
  let r: Response;
  try { r = await (early(path, init)?.catch(() => null) ?? null) ?? await fetch(path, { credentials: 'same-origin', ...init }); }
  catch { throw new ApiError(0, t('连接中断，请确认本地服务运行后刷新核对，再重新办理。')); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, body?.error ?? t('请求失败（{status}）', { status: r.status }));
  const cap = r.headers.get('x-truncated');
  if (cap) {
    // 汇总页读大表（0540）：被截断的视图带 _all=1 再取一次全量；仍超出上限的才在页面底部提示
    const name = path.match(/^\/api\/v\/([a-z_]+)/)?.[1];
    if (name && !/[?&]_all=1/.test(path)) return send(path + (path.includes('?') ? '&' : '?') + '_all=1', init);
    noteTruncated(name ?? path, cap);
  }
  return body;
}

// 视图一次最多给 2000 行，超出的接口会标出来（0-7）；页面随即带 _all=1 取全量（上限 20000 行），仍超出的才在页面底部提示
const truncatedViews = new Set<string>();
function noteTruncated(view: string, cap: string | number = 2000) {
  if (typeof document === 'undefined') return;
  truncatedViews.add(view);
  let box = document.getElementById('zz-truncated');
  if (!box) {
    box = document.createElement('div');
    box.id = 'zz-truncated';
    box.className = 'truncated-note';
    box.setAttribute('role', 'status');
    box.onclick = () => box?.remove();
    document.body.appendChild(box);
  }
  box.textContent = t('数据较多，以下内容只显示了前 {cap} 行：{views}。请用页面上的筛选缩小范围（点此关闭）', { cap, views: [...truncatedViews].join('、') });
}

const LISTS: Record<string, string[]> = { me: ['perms', 'scoped'], role: ['perms'] };
const shape = (name: string, rows: unknown) =>
  LISTS[name] && Array.isArray(rows) ? rows.map((r: Record<string, unknown>) => ({ ...r, ...Object.fromEntries(LISTS[name].map((k) => [k, list(r[k])])) })) : rows;

// 同一时刻发出的视图请求合成一次 /api/batch：一页十几张视图原来是十几次请求，现在通常一次。
// me 单独请求，会话续期靠它；只有一张的也走原来的接口
type Pending = { name: string; filter: Record<string, string>; ok: (rows: unknown) => void; fail: (e: unknown) => void };
let queue: Pending[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
function flush() {
  const all = queue; queue = []; timer = null;
  for (let i = 0; i < all.length; i += 40) {
    const part = all.slice(i, i + 40);
    if (part.length === 1) {
      const p = part[0];
      send(`/api/v/${p.name}${Object.keys(p.filter).length ? '?' + new URLSearchParams(p.filter) : ''}`).then(p.ok, p.fail);
      continue;
    }
    send(`/api/batch?q=${encodeURIComponent(JSON.stringify(part.map((p) => [p.name, p.filter])))}`)
      .then((res: ({ rows: unknown[] } | { error: string })[]) => part.forEach((p, k) => {
        const r = res[k];
        if (r && 'rows' in r) {
          if ((r as { truncated?: boolean }).truncated) {
            const f = new URLSearchParams(p.filter); f.set('_all', '1');
            send(`/api/v/${p.name}?${f}`).then(p.ok, p.fail);
          } else p.ok(r.rows);
        }
        else p.fail(new ApiError(500, (r as { error?: string })?.error ?? t('服务器错误')));
      }), (e) => part.forEach((p) => p.fail(e)));
  }
}
const queued = (name: string, filter: Record<string, string>) =>
  new Promise((ok, fail) => { queue.push({ name, filter, ok, fail }); if (!timer) timer = setTimeout(flush, 0); });
const rowsOf = (name: string, filter: Record<string, string>) => earlyRows(name, filter)?.catch(() => queued(name, filter)) ?? queued(name, filter);
const fetchRows = (name: string, filter: Record<string, string>): Promise<unknown> =>
  isRef(name) && Object.keys(filter).length === 0 ? refRows(name, () => queued(name, filter), (path) => early(path))
    : name === 'me' ? send(`/api/v/me${Object.keys(filter).length ? '?' + new URLSearchParams(filter) : ''}`) : rowsOf(name, filter);

// ---------- 页面数据缓存（12-14 起；NAS 版改由 TanStack Query 管） ----------
// 按「视图 + 筛选条件」记一份（查询键 ['view', 视图, 筛选]）。新鲜期内再读直接用，不再到库里取；过了新鲜期的先显示旧的，同时在后台重取。
// 同一份正在取的不重复发；同一时刻发出的照旧合成一次 /api/batch（见上面 queued）。
// 写操作只清掉相关的几类（见 tags.ts），认不出的写操作照旧全部清掉；别的窗口里的写操作经 BroadcastChannel 同样清掉。
// 清掉的意思：没有页面在用的直接丢掉（正在取的结果也不再记）；页面上正在显示的标为过期，由页面自己 reload 重取（不替页面多取一遍，减轻数据库负担）。
// 参考数据（选人名单、科目、规则参数等）另由 refdata.ts 按数据版本整包取、存在浏览器里，见 isRef
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 10 * 60_000 } } });
type Filter = Record<string, string>;
export const viewKey = (name: string, filter: Filter = {}) => ['view', name, filter] as const;
// 页面里直接用 useQuery(viewQuery(...)) 的，与 useViews、view() 共用同一份缓存
export const viewQuery = <T,>(name: string, filter: Filter = {}) => queryOptions({
  queryKey: viewKey(name, filter),
  queryFn: () => fetchRows(name, filter).then((rows) => shape(name, rows) as T[]),
  staleTime: freshMs(name),
});
function load(name: string, filter: Filter, force = false): Promise<unknown> {
  return queryClient.fetchQuery({ ...viewQuery(name, filter), staleTime: force ? 0 : freshMs(name) });
}
// 写操作之后：scope 为空的清掉全部；否则清掉这几类和没有归类的视图。参考数据另按数据版本核对
let channel: BroadcastChannel | null = null;
try { channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('fp-cache'); } catch { channel = null; }
function invalidateLocal(scope: string[] | null) {
  dropEarly();
  const hit = (v: unknown) => { if (!scope) return true; const d = viewDomain(String(v)); return d === 'other' || scope.includes(d); };
  for (const q of queryClient.getQueryCache().findAll({ queryKey: ['view'] })) {
    if (!hit(q.queryKey[1])) continue;
    if (q.getObserversCount() === 0) queryClient.getQueryCache().remove(q);
    else q.invalidate();
  }
  if (!scope || scope.some((d) => d !== 'meeting')) refStale();   // 会议现场的写操作不碰参考数据
}
export function invalidate(scope: string[] | null) {
  invalidateLocal(scope);
  try { channel?.postMessage({ scope }); } catch { /* 别的窗口收不到就算了 */ }
}
if (channel) channel.onmessage = (ev: MessageEvent) => invalidateLocal((ev.data as { scope: string[] | null })?.scope ?? null);
// 退出时：内存里的、浏览器里存的参考数据都清掉
export function clearAll() { dropEarly(); queryClient.clear(); queue = []; refClear(); }

// 预取：页面一开始取数时，把稍后才渲染的组件要的数据一并放进同一批，读取时直接用（导航栏和卡片可以共用）
export function prefetch(specs: [string, Record<string, string>?][]) {
  for (const [name, filter = {}] of specs) load(name, filter).catch(() => {});
}
// fresh：不用缓存，到服务器取（轮询用）
export const view = <T,>(name: string, filter: Record<string, string> = {}, opts?: { fresh?: boolean }): Promise<T[]> =>
  load(name, filter, !!opts?.fresh) as Promise<T[]>;

export const rpc = (fn: string, args: Record<string, unknown>, signal?: AbortSignal) =>
  send(`/api/rpc/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args), signal })
    .finally(() => invalidate(rpcScope(fn))).then((b) => b.result);
// 只读的函数（如填写时查名字）：不清页面缓存
export const rpcRead = (fn: string, args: Record<string, unknown>) =>
  send(`/api/rpc/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) }).then((b) => b.result);
// 研究单元命名规矩（0654）：名字不合规的研究单元（中心负责人看全部，负责人看本人的）
export interface UnitNameIssue { unit_id: string; code: string; name: string; unit_status: string; thesis: boolean; owner_id: string | null; owner_name: string | null;
  topic_id: string | null; topic_name: string | null; problems: string[]; warnings: string[]; due: string; renamed_at: string | null }

// 密钥单独走这两个接口：保存时由服务端加密，取用时记一条取用记录；页面不缓存明文
const post = (path: string, body: unknown) => send(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).finally(() => invalidate(null)).then((b) => b.result);
// 登录即签到（0619）：当天（北京时间）第一次打开正则调一次，记一条在线标记、取连续天数。结果按人记在浏览器里，当天不再调；
// 「开会时打开正则算签到」打开着的（meeting_on），每次打开都调。不清页面缓存（只写在线标记）；算了会议签到的清会议一类，发了币的清其余
export interface Presence { day: string; first: boolean; streak: number; coins: number | string; meeting_on: boolean; meeting: string | null; login_days?: number; login_cap?: number }
const presenceKey = (uid: string) => `fp_presence_${uid}`;
export function readPresence(uid: string): Presence | null {
  try { const v = JSON.parse(localStorage.getItem(presenceKey(uid)) ?? 'null') as Presence | null; return v && typeof v.streak === 'number' ? v : null; } catch { return null; }
}
export async function markPresence(uid: string, bjToday: string): Promise<Presence> {
  const had = readPresence(uid);
  if (had && had.day === bjToday && !had.meeting_on) return { ...had, first: false, meeting: null };
  const b = await send('/api/rpc/mark_presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const p = b.result as Presence;
  if (p.meeting) invalidate(['meeting']);
  if (Number(p.coins ?? 0) > 0) invalidate(['other']);
  try { localStorage.setItem(presenceKey(uid), JSON.stringify({ ...p, meeting: null })); } catch { /* 存不了就算了，下次打开再调 */ }
  return p;
}

// 密钥归属：账号共用、发给个人、研究单元（研究单元的 API key，名单内共用）
export type SecretKind = 'resource' | 'allocation' | 'unit';
export const secretSet = (kind: SecretKind, id: string, secret: string): Promise<string | null> => post('/api/secret/set', { kind, id, secret });
export const secretGet = (kind: SecretKind, id: string): Promise<string> => post('/api/secret/get', { kind, id });
// 测试会（0256）：中心负责人建一场、删日程
export const grantTestCreate = (): Promise<string | null> => post('/api/grant-test/create', {});
export const grantTestDelete = (id: string): Promise<string | null> => post('/api/grant-test/delete', { id });

// 断开本人的 Aldine 连接（0710）
export const aldineDisconnect = (): Promise<null> => post('/api/aldine/disconnect', {});
// 断开 GreatRouter（0807）：revoked 是平台有没有确认作废
export const greatrouterDisconnect = (): Promise<{ revoked: boolean }> => post('/api/greatrouter/disconnect', {});

// 会议幻灯（0266）：报告材料、快照 PDF 的短时下载链接；上传报告材料（原样传文件）
export const getResult = <T,>(path: string): Promise<T> => send(path, { cache: 'no-store' }).then((b) => b.result as T);
export const uploadFile = (path: string, file: Blob): Promise<{ kind: string; convert_later: boolean }> =>
  send(path, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file }).finally(() => invalidate(null)).then((b) => b.result);

// 组内宣传的附件（0786）：先传，返回编号；申请提交后用 set_promotion_files 挂上。写作材料 draft 不对外，宣传材料 send 跟在通知后面发群
export type PromoKind = 'draft' | 'send';
export const uploadPromotionFile = (kind: PromoKind, file: File): Promise<string> =>
  send(`/api/promotion-file?${new URLSearchParams({ kind, name: file.name })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file }).then((b) => (b.result as { id: string }).id);

// 表单上传（文件连同几个字段，如从 Aldine 提交阶段稿）
export const postForm = (path: string, form: FormData): Promise<unknown> => send(path, { method: 'POST', body: form }).finally(() => invalidate(null)).then((b) => b.result);
// 阶段稿不是飞书文档的（例如 Overleaf），交阶段稿时先上传本期的 PDF（0296），拿到编号随阶段稿一起交。
// 可导出的飞书文档：新版文档、旧版文档、知识库页面（与接口层 parseFeishuDoc、数据库 feishu_exportable 同一判断）
export const UPLOAD_PDF_HINT = t('不是飞书文档，请上传 PDF（Overleaf 的稿件：在 Overleaf 项目页点 Download PDF，下载后上传）');
export const feishuExportable =(link: string) => ['docx', 'docs', 'doc', 'wiki'].includes(String(link).match(/\/(docx|docs|doc|wiki|sheets|base|mindnotes|file|slides)\/[A-Za-z0-9]{8,}/)?.[1] ?? '');
export const uploadSnapshotPdf = (project: string, file: File): Promise<string> =>
  send(`/api/snapshot-upload?${new URLSearchParams({ project, name: file.name })}`, { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: file })
    .finally(() => invalidate(null)).then((b) => (b.result as { id: string }).id);

// 研究单元申请的附件（0787）：先传，拿到编号随申请一起交
export interface UnitFile { id: string; name: string; kind: string; size: number }
export const uploadUnitFile = (file: File): Promise<UnitFile> =>
  send(`/api/unit-file?${new URLSearchParams({ name: file.name })}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file }).then((b) => b.result as UnitFile);

// 接口目录：全部视图和操作的名称、列和参数，只有结构，不含数据
export interface ApiMeta { tools: { name: string; description: string; params: { name: string; required: boolean }[] }[]; views: { view: string; columns: string[] }[]; actions: { action: string; params: string[] }[] }
export const apiMeta = (): Promise<ApiMeta> => send('/api/meta');
// 访问令牌：明文由服务端生成，只在这一次返回
export const createToken = (name: string, write: boolean, days: number, scope='full'): Promise<string> => post('/api/token/create', { name, write, days, scope });

// 本人点了退出的，这个窗口里不再自动登录；缓存和浏览器里存的参考数据一并清掉
export const logout = () => { try { sessionStorage.setItem('fp_out', '1'); } catch { /* 存不了就算了 */ } clearAll(); return send('/auth/logout', { method: 'POST' }); };

// 一次取多张视图（各页的取数都经这里，背后是 TanStack Query）。缓存里都有的先显示，过了新鲜期的在后台重取。
// reload 用于写操作之后刷新：到服务器重取（参考数据除外，按数据版本核对）；reload(['a','b']) 只重取这几项（轮询只取会变的）。
// 第二个参数 key 是旧写法留下的，查询键已含视图和筛选条件，不再需要
export function useViews<T extends Record<string, unknown[]>>(spec: { [K in keyof T]: [string, Record<string, string>?] }, _key = '') {
  const names = Object.keys(spec) as (keyof T & string)[];
  const res = useQueries({ queries: names.map((k) => viewQuery(spec[k][0], spec[k][1] ?? {})) });
  const rows = res.map((r) => r.data);
  const memo = useRef<{ rows: unknown[]; data?: T }>({ rows: [] });
  if (rows.length !== memo.current.rows.length || rows.some((x, i) => x !== memo.current.rows[i])) {
    memo.current = { rows, data: rows.every((x) => x !== undefined) ? Object.fromEntries(names.map((k, i) => [k, rows[i]])) as T : undefined };
  }
  const data = memo.current.data;
  const error = data ? undefined : (res.find((r) => r.error)?.error as ApiError | undefined);
  const live = useRef(res); live.current = res;
  const reload = useCallback((only?: unknown) => {
    const pick = Array.isArray(only) ? only.map(String) : null;
    names.forEach((k, i) => { if (!pick || pick.includes(k)) live.current[i]?.refetch({ cancelRefetch: false }); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names.join()]);
  return { data, error, reload };
}

// ---------- 视图的行 ----------
export type Role = 'finance' | 'director' | 'leader' | 'member';
export type Kind = 'teacher' | 'postdoc' | 'phd' | 'master' | 'ra' | 'ri' | 'visitor';
// 数组列万一回来是 {a,b} 这样的字符串，也还原成数组
export const list = (v: unknown): string[] => Array.isArray(v) ? v : typeof v === 'string' && v.length > 2 && v[0] === '{' ? v.slice(1, -1).split(',').map((x) => x.replace(/^"|"$/g, '')) : [];
// 今天能不能领公共设备，按参与方式由库里算（0738）
export type DeviceState = 'ok' | 'online' | 'blank' | 'left';
export interface Me { id: string; name: string; role: Role; kind?: Kind | null; school_role?: string | null; perms: string[]; scoped: string[]; scholar_url?: string | null; rank_label?: string | null; avatar_url?: string | null; has_salary?: boolean; device_state?: DeviceState }
export interface Perm { code: string; name: string; grp: string; scope: 'global' | 'project' | 'card'; sort: number }
export interface RoleDef { id: string; code: string | null; name: string; note: string | null; builtin: boolean; locked: boolean; implicit: boolean; sort: number; perms: string[]; holders: number }
export interface RoleGrant { id: string; user_id: string; user_name: string; role_id: string; role_name: string; project_id: string | null; project_name: string | null;
  card_id: string | null; card_name: string | null; from_date: string; to_date: string | null; note: string | null; granted_by_name: string | null; granted_at: string;
  revoked_at: string | null; revoked_by_name: string | null; state: 'active' | 'upcoming' | 'expired' | 'revoked' }
export interface RbacLog { id: number; at: string; actor_name: string | null; action: string; user_name: string | null; summary: string }
export interface Card {
  card_id: string; card_no: string; name: string; status: 'active' | 'settled';
  start_date: string; cutoff_date: string; settle_date: string | null; end_rule: 'recall' | 'carry';
  orig: string; adj: string; cur: string; commit: string; actual: string; avail: string;
  template_id: string; template_name: string; locked: boolean; owner_id: string | null; rule_note: string | null;
  school_balance: string | null; school_frozen: string | null; school_available: string | null; school_synced_at: string | null;
  fund_kind: 'vertical' | 'fiscal' | 'horizontal' | null; received: string | null; priority: number | null;
  total_amount: string | null; period_start: string | null; period_end: string | null;
  project_id: string; year: number; applied: string | null; carried_in: string; recalled: string | null; carried_out: string | null;
  granted: string | null;   // 下达数，直接填写的；没填时按各科目明细合计算
  assigned: string;         // 已分到各学校科目的合计；填了下达数时 cur 是下达数连同结转，assigned 可能小于 cur
  pooled: boolean;          // 只控总额，不按科目控制
  income: string; ledger_actual: string; stray_n: number; stray_amount: string; school_recalled: string;   // 按明细核对用：收入合计、明细账里的支出合计、明细账之外的已入账支出
}
export interface CardIncome { id: string; card_id: string; posted_on: string; voucher_no: string | null; title: string; amount: string; school_code: string | null; school_name: string | null }
export interface CardSchoolSubject { card_id: string; subject_id: string; school_name: string; school_code: string | null; n: number; amount: string }
// 项目：额度和期限在这里；每年下来的经费是它下面当年的一张经费卡
// 第 04 步整年核算（0640）：还差几个课题、几行没放好，API 充值哪几个季度不对，待核算、已核算几个课题，有没有支出
export interface BudgetAccountYear { year: number; stage: string; topics: number; lines: number; api: string[]; todo: number; done: number; used: boolean; can_complete: boolean; can_reopen: boolean;
  version?: number; held?: number; held_open?: number; held_reason?: string | null }   // 第几版、学校驳回待重放几行、其中没放好的、原因（0641）
export interface BudgetPlan { year: number; published: boolean; plan_at: string | null; plan_by_name: string | null; total: string | null; modules: string | null; tiers: string }
export interface BudgetSource { year: number; fund_project_id: string; amount: string; note: string | null }
// 预算方案直接给某课题确定的金额（如中心公共开支）：name、code 是课题的名称和编号
export interface BudgetModule { id: string; year: number; name: string; code: string; amount: string; note: string | null; project_id: string; used: string; owner_name: string | null }
export interface ModuleTopic { year: number; project_id: string; name: string; amount: string }
export interface BudgetTier { id: string; year: number; name: string; amount: string; slots: number; labor_ratio: string | null; limits: { category_id: string; ratio: number | string }[]; sort: number; picked: number; decided: number }
export interface TierPick { year: number; project_id: string; project_name: string; owner_name: string | null; tier_id: string; reason: string | null; picked_at: string;
  decided_tier_id: string | null; decide_note: string | null; decided_at: string | null; total: string; drafts: number; violation: string | null; meeting_on: string | null; decided_by_name: string | null; kind: 'new' | 'renew'; rejected: boolean; units: number }
export interface ProjectTag { id: string; morningstar: boolean; proposed: boolean }
// 课题的预算按研究单元分列的执行：project_id 为研究单元，或课题本身（记在课题名下的）
export interface UnitExec { year: number; topic_id: string; project_id: string; n: number; used: string; actual: string }
// 课题预算执行按研究单元分列（0302）：unit_id 为空的是课题自身。committed 未入账（含待确认），coin 已入账里兑成名义币的部分。按年度、课题加总与 line_exec 一致
export interface TopicUnitExec { year: number; topic_id: string; unit_id: string | null; unit_code: string | null; unit_name: string | null; n: number; used: string; actual: string; committed: string; pending: string; coin: string }
// 研究单元申请：提交后由中心负责人决定，parent_ok_at 是送交决定的时间。会议、纪要、否决期几列是以前经会议成立的留下的
export interface UnitApply { id: string; code: string; name: string; parent_id: string; parent_code: string; parent_name: string; owner_id: string | null; owner_name: string | null;
  apply_note: string | null; meeting_on: string | null; minutes_on: string | null; applied_at: string; return_note: string | null; checked_by_name: string | null; checked_at: string | null;
  proposed: boolean; veto_until: string | null; member_names: string | null; member_ids: string | null; mine: boolean;
  parent_ok_at: string | null; parent_ok_by_name: string | null; parent_owner_name: string | null; can_ok: boolean;
  thesis: boolean; name_problems: string[]; returns: { at: string | null; by: string | null; note: string | null }[]; files: UnitFile[] }   // returns：以前各次退回，现在这一次在 return_note（0778）；files：附件（0787）
// 历次双周表（只读；双周表已取消，0783）
export type BwStage = 'idea' | 'abstract' | 'first_figure' | 'results_table' | 'full_draft' | 'submitted';
export interface BiweeklyReport { id: string; project_id: string; unit_code: string; unit_name: string; topic_id: string | null; topic_code: string | null; topic_name: string | null; leader_name: string | null;
  period_start: string; period_end: string; stage: BwStage; question: string; done: string; changed_judgment: string; issues: string | null; division: string; next_plan: string;
  submitted_by_name: string | null; submitted_at: string; updated_by_name: string | null; updated_at: string }
export interface FundProject { id: string; name: string; source: 'school' | 'national' | 'provincial' | 'enterprise' | 'other' | null; fund_kind: 'vertical' | 'fiscal' | 'horizontal' | null;
  owner_id: string | null; owner_name: string | null; quota: string | null; period_start: string | null; period_end: string | null; template_id: string; template_name: string;
  end_rule: 'recall' | 'carry'; note: string | null; status: 'active' | 'closed'; granted: string; recalled: string; cards: number;
  auto: boolean; close_rule: 'none' | 'return'; returned: string | null;
  school_no?: string | null; returned_on?: string | null }   // 0354 学校项目编号；0353 结余已上缴的日期   // close_rule：项目结束处理；returned：结题时记下的上缴数；auto：由经费卡自动生成的占位，还不是正式的项目
export interface Cell { card_id: string; subject_id: string; subject_code: string; subject_name: string; sort: number;
  orig: string; adj: string; cur: string; commit: string; actual: string; avail: string }
export interface Node { node_id: string; card_id: string; node_date: string; ratio: string; consequence: string; need: string; forecast: string }
export interface Cap { card_id: string; cap_id: string; name: string; max_ratio: string; used: string; max_amount: string }
export interface CardPick { id: string; card_no: string; name: string; template_id: string; start_date: string; cutoff_date: string; status: string; year: number }
// card_id 不为空的是某张经费卡自编的预算科目（按任务书），只用在那张卡上；为空的是模板共用的科目（含学校明细账的科目）
export interface Subject { id: string; template_id: string; code: string; name: string; school_name: string | null; sort: number; card_id: string | null }
// 某张经费卡可选的科目：本卡编了预算科目的只用本卡的，否则用模板的
export function subjectsOf(all: Subject[], card: { id: string; template_id: string } | undefined): Subject[] {
  if (!card) return [];
  const own = all.filter((x) => x.card_id === card.id);
  return (own.length > 0 ? own : all.filter((x) => x.template_id === card.template_id && !x.card_id)).sort((a, b) => a.sort - b.sort);
}
export interface CardSubjectMap { card_id: string; ledger_subject_id: string; ledger_code: string; ledger_name: string; subject_id: string }
export interface ExpenseType { id: string; name: string; required_path: string | null; finance_only?: boolean }
export type ReqStatus = 'pending' | 'committed' | 'at_school' | 'posted' | 'returned' | 'released' | 'rejected';
export interface Req {
  id: string; code: string | null; card_id: string | null; subject_id: string; expense_type_id: string; title: string; amount: string;
  eta_date: string; emergency: boolean; status: ReqStatus; requested_by: string | null; created_at: string;
  path: string | null; stage: number | null; stages: number | null; posted_on: string | null; posted_amount: string | null; voucher_no: string | null;
  morningstar_quota_id: string | null; split_group: string | null; project_id: string | null; budget_line_id: string | null;
  // 待批的申请停在哪一步；空的是老路（公共开支、按卡直接提的），由中心负责人直接批准
  step: 'confirm' | 'director' | 'check' | null; over_amount: string | null; self_confirmed: boolean | null; return_note: string | null;
  project_name: string | null; line_purpose: string | null; requester_name: string | null; confirmed_by_name: string | null; checked_by_name: string | null; can_confirm: boolean;
  school_name?: string | null; school_code?: string | null;
  /** 学校下达登记卡号之前提交的：card_id 为空，记在核算放的项目上 */
  fund_project_id?: string | null; fund_project_name?: string | null;
}
export interface Change { id: string; card_id: string; reason: string; status: 'pending' | 'filed' | 'approved' | 'rejected';
  approved_on: string | null; created_at: string; lines: { subject_id: string; delta: number }[] | null;
  /** 发规办报送单号；驳回原因与驳回方（center 中心负责人 / school 学校）（0581） */
  file_no?: string | null; reject_note?: string | null; reject_kind?: 'center' | 'school' | null }
export interface Rule { card_id: string; expense_type_id: string; ruled_on: string; ruled_by: string | null; note: string | null; verdict: string }
export interface Ruling extends Rule { id: string; source: string | null }
export interface FundEvent { id: string; card_id: string; kind: string; event_date: string; amount: string; todo: string | null; done: boolean; created_at: string }
export interface ReqEvent { id: string; request_id: string; at: string; kind: string; note: string | null }
// 人员档案：独立于账号。status：active 在岗，offroll 非编，left 已离开，pending 待人事确认（已登录、没有档案），ignored 人事已忽略（不是本中心人员等）
export interface Person { id: string; name: string; no: string | null; kind: Kind | 'external' | null; status: 'active' | 'offroll' | 'left' | 'pending' | 'ignored';
  ignore_note?: string | null; ignored_at?: string | null; ignored_by_name?: string | null;
  joined_on: string | null; left_on: string | null; edu: string | null; school: string | null; direction: string | null; mentor: string | null; note: string | null;
  work_mode: 'online' | 'offline' | null;
  user_id: string | null; account_name: string | null; account_active: boolean | null; has_feishu: boolean; has_pay: boolean; updated_at: string;
  units?: { id: string; code: string; name: string; layer: string; joined_on: string }[]; trials?: { id: string; project_id: string; code: string; name: string; end_on: string }[];
  organizes?: { code: string; name: string }[]; away_since?: string | null; term_late?: number | null }
export interface PayType { id: string; name: string; subject_code: string; monthly_cap: string | null }
export interface Staff { id: string; person_id: string; pay_type_id: string; month: string; card_id: string; amount: string; sheet_id: string | null; gap: string | null }
export interface Sheet { id: string; month: string; pay_type_id: string; card_id: string; status: 'draft' | 'submitted' | 'posted'; posted_on: string | null; total: string; note?: string | null }
export interface YearActual { card_id: string; year: number; actual: string }
export interface SettleCheck { card_id: string; open_requests: number; open_changes: number; open_staff: number }
/** 在用的卡缺哪些结清条件、有没有等中心负责人确认的结清（0756）；持经费卡管理或结清权限的人读得到 */
export interface CardSettleState { card_id: string; missing: string[]; decision_id: string | null; submitted_at: string | null; submitted_by_name: string | null; returned_note: string | null;
  nowhere: string | null; auto: 'sent' | 'before' | 'auto' | null; by_system: boolean }
export interface SettleLine { id: string; card_id: string; settled_on: string; subject_id: string; budget: string; actual: string; balance: string }
export interface User { id: string; name: string; role: Role; active: boolean; kind?: Kind | null; device_state?: DeviceState }
export interface Template { id: string; code: string; name: string; locked: boolean; cards: number }
export interface TemplateCap { id: string; template_id: string; name: string; max_ratio: string; subject_ids: string[] }
export interface UserAdmin { id: string; name: string; email: string | null; role: Role; active: boolean; linked: boolean; migrated: boolean; created_at: string; cards: number; requests: number }
export interface Outbox { id: number; created_at: string; user_id: string | null; user_name: string | null; text: string; status: 'queued' | 'sent' | 'failed' | 'expired'; attempts: number; last_error: string | null; sent_at: string | null;
  obj_kind?: string | null; obj_id?: string | null; can_resend?: boolean }
export interface Quota { id: string; leader_id: string; leader_name: string; year: number; amount: string; labor_cap_ratio: string; used: string; actual: string; labor_used: string;
  requests: number; labor_cap: string; quarter: number; due: string; behind: boolean; project_id: string | null }
export interface QuotaPick { id: string; leader_name: string; year: number }
export interface Resource { id: string; kind: 'api' | 'asset'; name: string; ref: string | null; total: string | null; unit: string | null; note: string | null; active: boolean; allocated: string; holders: number;
  provider: string | null; model: string | null; currency: string | null; balance: string | null; balance_on: string | null; category: string | null; spec: string | null;
  unit_price: string | null; bundle: string | null; location: string | null; used: string; asked: string; has_secret: boolean; secret_hint: string | null ; fx_rate?: string | null; fx_on?: string | null ; unit_granted?: string }
export interface Allocation { id: string; resource_id: string; kind: 'api' | 'asset'; resource_name: string; ref: string | null; unit: string | null; user_id: string; user_name: string;
  quota: string | null; from_date: string; to_date: string | null; note: string | null; returned_on: string | null; current: boolean;
  used: string | null; used_on: string | null; asset_no: string | null; location: string | null; request_id: string | null; spec: string | null; model: string | null; provider: string | null;
  has_secret: boolean; secret_hint: string | null; public_device?: boolean; device_off?: Exclude<DeviceState, 'ok'> | null }
export interface ResourcePick { id: string; kind: 'api' | 'asset'; name: string; unit: string | null; category: string | null; spec: string | null; bundle: string | null; provider: string | null; model: string | null;
  unit_price: string | null; left_: string | null; single: boolean }
export type ResReqStatus = 'pending' | 'reviewed' | 'approved' | 'fulfilled' | 'rejected' | 'withdrawn';
export interface ResourceRequest { id: string; kind: 'api' | 'asset'; resource_id: string | null; resource_name: string | null; unit: string | null; project_id: string | null; project_code: string | null; project_name: string | null;
  requested_by: string; requester_name: string; amount: string; period: string | null; purpose: string; usage_note: string | null; urgent: boolean; status: ResReqStatus;
  reviewed_at: string | null; reviewed_by_name: string | null; approved_amount: string | null; decided_at: string | null; decided_by_name: string | null; decide_note: string | null; fulfilled_at: string | null; created_at: string; my_project: boolean;
  budget_line_id: string; line_purpose: string | null; plan_qty: string | null; priority: boolean ; plan_add?: string | null; device_off?: Exclude<DeviceState, 'ok'> | null }
export interface ResourceStock { id: string; resource_id: string; kind: 'api' | 'asset'; resource_name: string; unit: string | null; qty: string; unit_price: string | null; supplier: string | null; note: string | null;
  received_on: string; expense_request_id: string | null; created_by_name: string | null; project_id: string | null; project_name: string | null; line_purpose: string | null ; source?: 'purchase' | 'opening' | 'budget';
  unit_id?: string | null; unit_code?: string | null; unit_name?: string | null; line_item_id?: string | null }
export interface SecretAccess { id: string; owner_kind: SecretKind; owner_id: string; at: string; user_name: string; resource_name: string; holder_name: string | null }
// 实际币换 API 额度（0171）：本季度上限、研究单元的 key、key 的取用记录。额度按 key 所在资源的计价单位（unit），total 是公布的充值额（元）
export interface ApiQuarter { q_start: string; total: string; api_rate: string; api_stock: string | null; bought: string; room: string;
  resource_id: string | null; resource_name: string | null; unit: string; fx_rate: string | null; total_fx: string; cap: string }
export interface UnitApiKey { project_id: string; project_code: string; project_name: string; owner_name: string | null; api_quota: string; api_unit: string | null; last_bought_at: string | null;
  has_key: boolean; key_hint: string | null; key_set_at: string | null; rotate_since: string | null; rotate_who: string | null; can_get: boolean; paused: boolean }
export interface UnitKeyAccess { id: string; project_id: string; at: string; user_name: string | null }
// 资源岗直接操作（0298）：新建或删除研究单元 key 的请求，红皇后对账时执行
// 0390：名义币换得额度后自动登记；op = 'quota' 是按 api_quota 调平台上 key 的额度上限；key_id 是平台上的 key 编号
// 0592：机器人按编号办理；current_key_id 是中台现在登记的那把 key，api_unit、resource_* 是额度的计价单位和所在平台资源
export interface UnitKeyOp { id: string; project_id: string; project_code: string; project_name: string; op: 'create' | 'delete' | 'quota';
  status: 'open' | 'done' | 'failed' | 'cancelled'; key_tail: string | null; note: string | null;
  created_by_name: string | null; created_at: string; done_at: string | null; result: string | null; paused: boolean; key_id?: string | null; api_quota?: string;
  current_key_id?: string | null; api_unit?: string | null; resource_id?: string | null; resource_name?: string | null }
// 0390：集群同步程序、API 对账机器人的心跳
// 研究单元 key 的自动对账（0807）：items 是对不上的单元，keys 是平台上还没有对应单元的 key（只有名字和尾号）
export interface ApiSyncItem { project_id: string; code: string; name: string; kind: 'unmatched' | 'higher' | 'period' | 'unknown' | 'currency' | 'taken' | 'unsaved' | 'raise' | 'create' | 'stop'; limit?: number | null; quota?: number; tail?: string | null; auto?: boolean }   // auto：正则自己会办的，不算对不上
export interface ApiSync { mode: 'off' | 'shadow' | 'on'; state: 'none' | 'active' | 'error'; connected_at: string | null; connected_by_name: string | null; conn_error: string | null;
  last_at: string | null; last_ok: boolean | null; last_mode: 'shadow' | 'on' | null; last_result: string | null; items: ApiSyncItem[]; keys: { id: string; name: string; tail: string | null; limit: number | null; used: number | null }[];
  shadow_at: string | null; shadow_open: number | null; balance: string | null; balance_on: string | null; balance_unit: string | null; can_act: boolean }
// GPU 集群的自动同步（0809）：plan 是准备做的，done 是做过的，items 是对不上的；kind 的说法在 pages/ClusterSync.tsx
export interface ClusterSyncRow { kind: string; code: string | null; name: string | null; user?: string | null; a?: number | null; b?: number | null; note?: string | null; at?: string }
export interface ClusterSync { mode: 'off' | 'shadow' | 'on'; auto_open: boolean; seen_at: string | null; local_write: boolean | null; last_at: string | null; last_ok: boolean | null; last_mode: 'shadow' | 'on' | null;
  counts: { nodes?: number; units?: number; users?: number }; errors: string[]; shadow_at: string | null; shadow_open: number | null; plan: ClusterSyncRow[]; items: ClusterSyncRow[]; done: ClusterSyncRow[];
  requests: { id: string; user_name: string; username: string; created_at: string; approved_at: string | null; approved_by_name: string | null }[];
  tokens: { id: string; tail: string; expires_at: string; last_used_at: string | null }[]; can_act: boolean; can_open: boolean }
export interface SyncHeartbeat { name: 'cluster' | 'apikey'; label: string; last_at: string; note: string | null; by_name: string | null; stale: boolean }
// 0391：已批准、待分发的申领（入库后可一键分发）；库存不足时预填的支出草稿
export interface ResourceWaiting { id: string; resource_id: string; resource_name: string; kind: 'api' | 'asset'; unit: string | null; requested_by: string; requester_name: string | null;
  project_id: string | null; project_code: string | null; amount: string; purpose: string; decided_at: string | null; priority: boolean; free: string | null; purchasing: boolean; device_off?: Exclude<DeviceState, 'ok'> | null }
export interface ExpenseDraft { id: string; budget_line_id: string; line_purpose: string | null; project_id: string | null; project_code: string | null; project_name: string | null;
  resource_id: string | null; resource_name: string | null; unit: string | null; qty: string; amount: string | null; title: string; request_id: string | null; task_id: string | null;
  status: 'open' | 'used' | 'dropped'; expense_request_id: string | null; close_note: string | null; created_at: string; closed_at: string | null }
// 实际币换 API 额度（0171）：一笔兑换。quota 按资源的计价单位，coins 是扣的名义币；kind = 'grant' 是直接加的
export interface ApiGrant { id: string; project_id: string; project_code: string; project_name: string; quota: string; coins: string; rate: string; q_start: string;
  bought_by_name: string | null; bought_at: string; resource_id: string; resource_name: string; unit: string | null; fx_rate: string | null;
  kind: 'buy' | 'grant'; note: string | null }
// 集群（0190、0250）：节点盘点、研究单元的 QOS 与卡时、集群用户名和开户申请
export interface ClusterNode { name: string; partitions: string[] | string; gpu_model: string | null; gpus: number; state: string; usable: boolean; reported_at: string }
export interface ClusterQuota { project_id: string; project_code: string; project_name: string; granted_hours: string; used_hours: string; left_hours: string; expired_hours: string; next_expiry: string | null;
  members: { user_id: string; name: string; owner: boolean; cluster_user: string | null }[]; last_ack: { hours: string; ok: boolean; note: string | null; at: string } | null;
  qos: string; gpu_cap: number; cluster_users: string[] | string; topic_id: string | null }
export interface ClusterUsage { project_id: string; project_code: string; project_name: string; period_start: string; hours: string; reported_at: string }
export interface ClusterTopic { topic_id: string; topic_code: string; topic_name: string; units: number; granted_hours: string; used_hours: string; left_hours: string; expired_hours: string }
export interface ClusterAccount { user_id: string; user_name: string; username: string; status: 'pending' | 'ok' | 'bad'; note: string | null; set_at: string; checked_at: string | null; source: 'self' | 'auto' | 'request' | 'admin' }
export interface ClusterRequest { id: string; user_id: string; user_name: string | null; username: string; status: 'open' | 'done' | 'failed' | 'cancelled'; note: string | null; created_at: string; done_at: string | null }
export interface PettyCash { id: string; requested_by: string; requester_name: string; amount: string; purpose: string; status: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'settled';
  decided_at: string | null; decided_by_name: string | null; decide_note: string | null; spent: string | null; settled_on: string | null; settle_note: string | null; expense_request_id: string | null; created_at: string;
  project_id: string; project_code: string | null; project_name: string | null; budget_line_id: string; line_purpose: string | null }
export interface LegacyMsSub { id: string; leader_name: string; file_name: string | null; submitted_at: string | null; total: string | null; approved: string | null; pending: string | null; rejected: string | null; status: string; comment: string | null }
export interface LegacyMsItem { id: string; submission_id: string; leader_name: string; serial: string | null; expense_type: string | null; parent_category: string | null; quantity: string | null; unit_amount: string | null;
  requested: string | null; approved: string | null; note: string | null; comment: string | null; status: string; card_name: string | null; subject_name: string | null; row_no: string }
export interface LegacyAdjust { id: string; card_id: string; subject_name: string; previous: string | null; amount: string | null; reason: string | null; version: string | null; adjusted_at: string | null }
export interface LegacyResReq { id: string; applicant: string; kind: string | null; resource: string | null; project: string | null; purpose: string | null; usage: string | null; amount: string | null; period: string | null; status: string | null; applied_at: string | null; comment: string | null }
export interface LegacyLedger { id: string; user_name: string; resource: string | null; project: string | null; period: string | null; total: string | null; used: string | null; remaining: string | null; valid_to: string | null }
export interface LegacySource { source: string; name: string; n: number }
export interface LegacyRecon { step: number; sort: number; key: string; source: string | null; label: string; old_n: number; old_amt: string | null; in_n: number | null; in_amt: string | null;
  new_n: number | null; new_amt: string | null; place: string | null; note: string | null; ok: boolean | null; all_n: number }
export interface LegacyRecord { source: string; record_id: string; status: string | null; data: Record<string, unknown> | null }
export interface Emergency { year: number; per_request: string; per_year: string; used: string }

// ---------- 年度预算 ----------
export type BudgetStage = 'declare' | 'summary' | 'approved' | 'applied' | 'granted' | 'fixed' | 'issued' | 'closed';
export interface Project { id: string; code: string; name: string; kind: 'project' | 'public'; owner_id: string | null; owner_name: string | null; active: boolean; mine: boolean; labor_cap_ratio: string | null;
  layer: 'big' | 'paper'; parent_id: string | null; parent_code: string | null; parent_name: string | null; parent_owner_id: string | null; seen: boolean;
  member: boolean; can_roster: boolean; can_recall: boolean; members: number; direct_members: number; owner_scholar_url?: string | null;
  // 研究单元的基本项（0300）；课题的这几项为空
  unit_status: UnitStatus | null; recruiting: boolean | null; aldine_main: string | null; repo_url: string | null; target_venue: string | null; can_edit_basics: boolean; can_manage_unit: boolean;
  target_due: string | null;
  hosts_units: boolean }   // 公共课题可以挂研究单元（0776）；普通课题不看这一列
export type UnitStatus = 'applying' | 'active' | 'ended';
// 研究目录（0301 api.research_unit）：一行一个研究单元，不带预算数字。视图里的双周表、停滞三列已停用，恒为固定值，这里不列；最近里程碑目前是最近一轮投稿
export interface ResearchUnit { id: string; code: string; name: string; topic_id: string | null; topic_code: string | null; topic_name: string | null; owner_id: string | null; owner_name: string | null;
  unit_status: UnitStatus; recruiting: boolean; aldine_main: string | null; period_start: string; snapshot_id: string | null; snapshot_in: boolean;
  milestone_venue: string | null; milestone_cycle: string | null; milestone_status: string | null; milestone_relation: string | null; mine: boolean;
  milestone_kind: MilestoneKind | null; milestone_on: string | null;
  // 投稿的状态就是研究单元的状态（0802）：页头、目录、「研究」、首页、总览和 MCP 读同一份。rounds 是在办的每一轮，页头用第一条
  stage: UnitStage; stage_name: string; stage_who: 'applicant' | 'centre' | 'venue' | null; stage_venue: string | null; stage_due: string | null; stage_note: string | null; rounds: UnitRound[] }
export type RoundStage = 'fill' | 'decide' | 'reviewer' | 'sponsor' | 'number' | 'check' | 'checking' | 'unsent' | 'review';
export type UnitStage = RoundStage | 'writing' | 'accepted' | 'applying' | 'ended';
export interface UnitRound { reg: string | null; sub: string | null; stage: RoundStage; name: string; who: 'applicant' | 'centre' | 'venue'; venue: string; title: string; due: string | null }
// 里程碑与成果（0303）：研究单元迭代时间线上的点；成果由录用、发表生成，一篇一条
export type MilestoneKind = 'kickoff' | 'draft' | 'submit' | 'review' | 'reject' | 'withdraw' | 'accept' | 'publish';
export interface Milestone { id: string; project_id: string; code: string; name: string; unit_status: UnitStatus; topic_id: string | null; topic_code: string | null; topic_name: string | null;
  kind: MilestoneKind; kind_label: string; on_date: string | null; sort_on: string; kind_ord: number; period_start: string | null; venue: string | null; cycle: string | null;
  relation: 'self' | 'prior'; desk: boolean; submission_id: string | null; submission_title: string | null; submission_status: string | null; submission_number: number | null; forum: string | null;
  snapshot_id: string | null; snapshot_seq: number | null; note: string | null; source: 'manual' | 'auto' | 'backfill'; created_by_name: string | null; created_at: string; achievement_id: string | null; can_edit: boolean }
export interface Achievement { id: string; project_id: string; code: string; name: string; topic_id: string | null; topic_code: string | null; topic_name: string | null;
  title: string; venue: string | null; year: number | null; link: string | null; doi: string | null; other_authors: string | null; author_ids: unknown; author_names: string | null;
  accept_id: string | null; accept_on: string | null; publish_id: string | null; publish_on: string | null; status: 'accepted' | 'published' | 'withdrawn'; submission_id: string | null;
  created_by_name: string | null; created_at: string; updated_at: string; can_edit: boolean; can_post: boolean;
  // 0373：撤销录用的成果标为已撤回（不删）；从 Aldine 交的录用稿；对应的成果等级
  withdrawn_at?: string | null; withdrawn_note?: string | null; final_aldine_project?: string | null; final_commit?: string | null; final_at?: string | null; outcome_id?: string | null }
// 名单挂在人员档案上（0305）：user_id 是档案对应的账号，没登录过的为空；user_name 即档案姓名
export interface ProjectMember { id: string; project_id: string; user_id: string | null; user_name: string; joined_on: string; left_on: string | null; added_by_name: string | null; holding: number; scholar_url?: string | null; rank_label?: string | null;
  person_id: string; person_name: string; linked: boolean }
// 课题成员连同下属有效研究单元（0652）：每个课题每人一行；direct 为在直属名单里，units 为来自哪些研究单元
export interface TopicMemberEffective { topic_id: string; key: string; person_id: string | null; user_id: string | null; person_name: string; rank_label: string | null; linked: boolean;
  direct: boolean; joined_on: string | null; units: { id: string; code: string; name: string; owner: boolean }[] }
export interface PeoplePick { id: string; name: string; rank?: string | null }
// 选人（名单、组织者）：在岗、非编的人员档案，含还没登录过的（linked 为 false）
export interface PersonPick { id: string; name: string; rank: string | null; rank_label: string | null; kind: string | null; user_id: string | null; linked: boolean }
export const personLabel = (p: PersonPick) => p.linked ? p.name : `${p.name}${t('（未登录）')}`;
// 统一待办（0342）：api.my_todo，本人的全部待办；tag、tone、go 来自 todo_kind
export interface MyTodo { kind: string; tag: string; tone: string; go: string; sort: number; obj_kind: string | null; obj_id: string | null; title: string; link: string; since: string | null; due: string | null }
// 对象的动态（0340）：api.object_events
export interface ObjectEvent { id: number; at: string; obj_kind: string; obj_id: string | null; event: string; from_state: string | null; to_state: string | null; actor_id: string | null; actor_name: string | null; data: Record<string, unknown> }
export interface Task { id: string; title: string; detail: string | null; assignee_id: string | null; assignee_name: string | null; due_date: string | null; card_id: string | null; card_name: string | null;
  status: TaskStatus; created_by: string; creator_name: string | null; created_at: string; closed_by_name: string | null; closed_at: string | null; close_note: string | null;
  steps: number; steps_done: number; mine: boolean; can_manage: boolean;
  // 财务人事会议的交办事项（0324）：来源会议、负责人填的进度
  session_id?: string | null; progress?: string | null; progress_at?: string | null;
  // 任务对象（0402）：类型决定要不要领取、要不要验收；币数在参数打开前不发
  type?: string; type_label?: string | null; coin?: string; claimed_at?: string | null; submitted_at?: string | null; accepted_at?: string | null;
  return_note?: string | null; can_claim?: boolean; can_accept?: boolean }
// 待领取、办理中、待验收、退回、已办结、已撤销
export type TaskStatus = 'unclaimed' | 'open' | 'review' | 'returned' | 'done' | 'cancelled';
export interface TaskType { code: string; label: string; need_claim: boolean; need_accept: boolean; coin: string; sort: number }
export interface RuleParam { key: string; grp: string; label: string; kind: 'number' | 'time' | 'bool' | 'date' | 'list' | 'map'; lo: string | null; hi: string | null; integer: boolean;
  dflt: unknown; value: unknown; note: string | null; sort: number; can_edit: boolean }
export interface Release { id: string; version: string; codename: string | null; commit_sha: string | null; prs: number[]; summary: string | null; deployed_at: string;
  deployed_by_name: string | null; note_status: 'pending' | 'sent' | 'skipped'; note_target: 'assist' | 'group'; note_body: string | null; note_skip_reason: string | null;
  note_at: string | null; pr_list: { number: number; title: string; url: string | null }[]; can_manage: boolean }
export interface TaskStep { id: string; task_id: string; sort: number; text: string; done: boolean; done_by_name: string | null; done_at: string | null; note: string | null }
export interface ProjectCap { year: number; project_id: string; amount: string; used: string }
export interface CapRequest { id: string; year: number; project_id: string; project_name: string; amount: string; reason: string; status: 'pending' | 'approved' | 'rejected';
  requester_name: string | null; decide_note: string | null; created_at: string; decided_at: string | null; cap: string | null; used: string }
export interface BudgetShift { id: string; year: number; project_id: string; project_name: string; from_line: string; from_purpose: string; to_line: string; to_purpose: string;
  amount: string; note: string; status: 'applied' | 'pending' | 'rejected'; requester_name: string | null; decided_by_name: string | null; decide_note: string | null; created_at: string; decided_at: string | null; to_project_id: string | null; to_project_name: string | null }
// 设备记在课题上（project_id），unit_id 是在用的研究单元（0302），可空；can_set_unit：本人是课题负责人（副手）或财务岗
export interface ProjectAsset { id: string; project_id: string; resource_id: string; resource_name: string; unit: string | null; qty: string; unit_price: string | null; received_on: string; line_purpose: string | null; holders: string | null;
  unit_id: string | null; unit_code: string | null; unit_name: string | null; can_set_unit: boolean;
  // api.topic_asset（0313）多出的几项
  topic_id?: string; spec?: string | null; supplier?: string | null; line_item_id?: string | null; year?: number | null }
// 劳务行经工资表发放（0315，api.labor_line / api.labor_entry）：只给看全部工资的人和这一行的课题负责人看
export interface LaborLine { id: string; year: number; project_id: string; topic_code: string; topic_name: string; topic_kind: string; purpose: string; fixed: string; used: string; rest: string; live: boolean; mine: boolean }
export interface LaborEntry { id: string; month: string; year: number; person_id: string; person_name: string; line_id: string; line_purpose: string; topic_id: string; topic_code: string; topic_name: string;
  amount: string; note: string | null; source: 'topic' | 'salary'; salary_line_id: string | null; status: 'pending' | 'confirmed' | 'returned'; fund_project_name: string; card_no: string | null;
  proposed_by_name: string | null; proposed_at: string; decided_by_name: string | null; decided_at: string | null; decide_note: string | null; sheet_status: string | null; can_decide: boolean; can_withdraw: boolean }
// 05 报学校、06 学校下达（0314，api.school_project / api.school_apply）
export interface SchoolSubject { id: string; name: string }
export interface SchoolProject { year: number; fund_project_id: string; fund_project_name: string; placed: string; cardless?: string; applied: string | null; applied_on: string | null; applied_by_name: string | null; changed: boolean;
  issue_id: string | null; card_id: string | null; card_no: string | null; card_name: string | null; card_created: boolean | null; issued_on: string | null; issued_by_name: string | null; issued: string | null;
  over: { subject_id: string; subject_name: string; placed: string | number; issued: string | number }[] | null;
  unattached: { kind: 'line' | 'api' | 'request'; id: string; label: string; subject_name: string; amount: string | number }[] | null;
  cards: { id: string; card_no: string; name: string; start_date: string; cutoff_date: string; subjects: SchoolSubject[] }[]; new_subjects: SchoolSubject[];
  year_start: string; year_end: string; can_undo: boolean }
export interface SchoolApply { year: number; fund_project_id: string; fund_project_name: string; subject_id: string; subject_name: string; sort: number; placed: string; applied: string | null; issued: string | null }
// 学校驳回或少给（0354，api.school_apply_reject）：05 报学校之后、06 登记下达之前登记；再报学校或登记下达时了结
export interface SchoolReject { id: string; year: number; fund_project_id: string; project_name: string; kind: 'rejected' | 'reduced'; note: string; amount: string | null;
  registered_by_name: string | null; registered_at: string; resolved_at: string | null; resolve_note: string | null; open: boolean;
  scope?: 'project' | 'year' | null; reaccount_n?: number | null }   // 重新核算的范围、第几版核算完成（0641）
// 设备行的资源计划（0313，api.line_item）
export interface LineItem { id: string; line_id: string; year: number; line_project_id: string; topic_id: string; line_purpose: string; sort: number; resource_id: string | null; resource_name: string | null;
  name: string; spec: string | null; qty: string; unit_price: string; amount: string; unit_id: string | null; unit_code: string | null; unit_name: string | null; note: string | null;
  received_qty: string | null; received_at: string | null; status: 'plan' | 'received'; can_edit: boolean }
export interface ProjectAllocation { id: string; project_id: string; resource_id: string; resource_name: string; unit: string | null; user_id: string; user_name: string;
  quota: string | null; used: string | null; used_on: string | null; from_date: string; to_date: string | null; returned_on: string | null; current: boolean }
export interface YearCheck { year: number; resource_id: string; kind: 'api' | 'asset'; resource_name: string; unit: string | null; book_now: string; book: string | null; actual: string | null; diff: string | null;
  note: string | null; checked_by_name: string | null; checked_at: string | null;
  // 0391：差额挂到支出申请或记为报损
  expense_request_id?: string | null; expense_title?: string | null; writeoff?: boolean; settle_note?: string | null; settled_at?: string | null }
/** 报销咨询的提问与答复（0582）：答复同时记入报销要求 */
export interface ReimbAsk { id: string; asked_by: string; asker_name: string | null; topic: string; question: string; status: 'open' | 'answered' | 'withdrawn';
  verdict: 'yes' | 'no' | 'conditional' | null; answer: string | null; card_id: string | null; card_no: string | null; expense_type_id: string | null; type_name: string | null;
  ruling_id: string | null; answered_by_name: string | null; answered_at: string | null; created_at: string; mine: boolean; can_answer: boolean }
export interface RuleLookup { expense_type_id: string; name: string; required_path: string | null; can_yes: boolean; has_cond: boolean; has_no: boolean; disputed: boolean; notes: string | null; ruled_on: string | null }
export interface BudgetCategory { id: string; code: string; name: string; labor: boolean; sort: number; active: boolean; coin?: boolean; asset?: boolean }
// 课题预算兑换实际币（0164）：财务岗每季度公布全中心可兑换总额和兑换比例；兑满即止
export interface CoinQuarter { q_start: string; total: string; rate: string; api_rate: string; gpu_price: string; note: string | null; published_at: string; published_by_name: string | null; exchanged: string; current: boolean; gpu_hours: string | null; api_stock?: string | null; api_fx?: string | null }
// 代币系统：按季度的流量与期末流通量；当前概况
export interface CoinFlow { q_start: string; issued_salary: string; issued_mint: string; issued_budget: string; adjusted: string; spent_compute: string; expired: string; out_person: string; out_unit: string; spent_api?: string; issued_task?: string }
export interface CoinNow { out_person: string; out_unit: string; expiring_90d: string; holders: number; unit_holders: number }
export interface BudgetCoinExchange { id: string; q_start: string; line_id: string; line_purpose: string; topic_id: string; topic_code: string; topic_name: string; unit_id: string; unit_code: string; unit_name: string; amount: string; coins: string; rate: string; by_name: string | null; at: string }
export interface BudgetYear { year: number; due_date: string; stage: BudgetStage; applied_on: string | null; granted_on: string | null; approved_at: string | null; approved_by_name: string | null;
  granted_amount: string | null; fixed_total: string | null; issued_at: string | null; closed_at: string | null }
export interface ProjectBudget { id: string; year: number; project_id: string; status: 'draft' | 'submitted' | 'returned'; return_note: string | null; submitted_at: string | null; submitted_by_name: string | null; issued_at?: string | null }
export interface BudgetLine { id: string; budget_id: string; year: number; project_id: string; category_id: string; purpose: string; q1: string; q2: string; q3: string; q4: string;
  declared: string; applied: string | null; adjust_note: string | null; fixed: string | null;
  resource_id: string | null; resource_name: string | null; resource_kind: 'api' | 'asset' | null; resource_unit: string | null; plan_qty: string | null;
  rejected_at?: string | null; reject_note?: string | null; rejected_by_name?: string | null;   // 第 04 步核算时驳回（0309）
  school_hold?: boolean; hold_note?: string | null }   // 学校驳回后待重放、暂停提新支出（0641）
export interface ResourcePlan { id: string; year: number; project_id: string; project_code: string; project_name: string; category_name: string; purpose: string;
  resource_id: string; resource_name: string; kind: 'api' | 'asset'; unit: string | null; plan_qty: string; asked: string; granted: string; open: boolean; project_kind: 'project' | 'public' }
export interface CategorySubject { category_id: string; subject_id: string }
// 一行预算放到哪个项目·科目上多少（0309）：核算时不挂卡，card_* 为空，到第 06 步下达时再挂
export interface BudgetAlloc { id: string; line_id: string; year: number; project_id: string; card_id: string | null; card_no: string | null; card_name: string | null; end_rule: 'recall' | 'carry' | null; card_end: string | null;
  subject_id: string; subject_name: string; amount: string; used: string; actual: string; fund_project_id: string; fund_project_name: string }
export interface LineExec { id: string; year: number; project_id: string; category_id: string; purpose: string; q1: string; q2: string; q3: string; q4: string;
  fixed: string | null; allocated: string; used: string; actual: string; pending: string; a1: string; a2: string; a3: string; a4: string;
  rejected_at?: string | null; reject_note?: string | null; rejected_by_name?: string | null; school_hold?: boolean; hold_note?: string | null }
/** 驳回行的调整（0311）：课题负责人提交，财务岗或中心负责人审核 */
export interface LineAdjust { id: string; line_id: string; year: number; project_id: string; category_id: string; category_name: string; purpose: string;
  q1: string; q2: string; q3: string; q4: string; amount: string; old_fixed: string | null; note: string; reject_note: string | null;
  status: 'pending' | 'approved' | 'returned'; submitted_at: string; decided_at: string | null; decide_note: string | null;
  submitted_by_name: string | null; decided_by_name: string | null; can_decide: boolean }
/** 算力与模型接口按季度汇成的 API 充值行（0312）：每年四条，应充值 = 没驳回的算力行这一季度的合计 */
export interface ApiPart { id: string; fund_project_id: string; fund_project_name: string; card_id: string | null; card_no: string | null; subject_id: string; subject_name: string; amount: string | number }
export interface ApiRecharge { year: number; q: number; label: string; due: string; placed: string; coin_total: string | null; over: boolean; parts: ApiPart[] }
export interface LinePick { id: string; project_id: string; project_code: string; project_name: string; category_id: string; category_name: string; purpose: string;
  asset?: boolean; items?: { id: string; name: string; spec: string | null; qty: string; received: boolean }[];
  // 0351：剩余（核定数 − 已用）、核算完成时间、当前的拦截原因、放在几张在用的卡上
  remaining?: string; issued_at?: string | null; block?: string | null; cards?: number;
  hold_note?: string | null }   // 0641：学校驳回后待重放，暂停提新支出
export interface BudgetRevision { id: string; line_id: string; year: number; project_id: string; purpose: string; old_amount: string; new_amount: string; note: string | null; revised_by_name: string | null; revised_at: string }
export interface BudgetReview { id: string; year: number; quarter: number; project_id: string; note: string | null; reviewed_by_name: string | null; reviewed_at: string }

// 投稿与评审：挂在研究单元上，按可见范围过滤
export interface Submission { id: string; project_id: string; relation: 'self' | 'prior'; venue: string; cycle: string; forum: string; number: number | null; title: string; submitted_on: string | null;
  status: string; prev_id: string | null; ac_overall: string | null; ac_text: string | null; ac_revisions: string | null; ac_gist: string | null; mean_overall: string | null; keep_reviewers: boolean | null; keep_ac: boolean | null; scale: string; source: 'import' | 'manual'; can_edit: boolean }
export interface SubmissionReview { id: string; submission_id: string; project_id: string; reviewer: string; overall: string | null; soundness: string | null; excitement: string | null; confidence: string | null;
  summary: string | null; strengths: string | null; weaknesses: string | null; comments: string | null }
export interface ReviewPoint { id: string; review_id: string; submission_id: string; project_id: string; ord: number; axis: string; gist: string; quote: string | null; thread_id: string | null }
export interface ReviewSummary { project_id: string; code: string; name: string; owner_name: string | null; relation: 'self' | 'prior'; venue: string; cycle: string; number: number | null; title: string; status: string; scale: string
  rounds: number; judged_rounds: number; judged_cycle: string | null; mean: string | null; reviewers: number | null; prev_mean: string | null; ac_overall: string | null
  li: number | null; ju: number | null; ti: number | null; yong: number | null; threads_open: number; threads: number; keep_reviewers: boolean | null; keep_ac: boolean | null; can_edit: boolean }
export interface ReviewThread { id: string; project_id: string; relation: 'self' | 'prior'; axis: string; label: string; ord: number }
