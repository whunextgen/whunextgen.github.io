// 正则 → Aldine 的同步（研究线 c，迁移 0372）：数据库排队（aldine_op），这里每轮取出来，以研究单元负责人的身份办：
//   create_project 按中心模板建项目（以研究单元命名），建成后数据库绑定、再排共享；
//   share_add / share_remove 改项目的分享名单（按邮箱）；
//   comment_add 把研讨会质疑写成批注并指派给负责人；
// 另读回已写的批注：有回复、已解决的告诉数据库（aldine_comment_sync）。
//
// 怎么办：调 Aldine 自己的 MCP 接口（/nas/aldine/mcp，JSON-RPC tools/call），用 create_project、add_comment、assign_comment、
// list_comments、project_structure、read_file。用的是负责人本人在正则点过「连接 Aldine」后存下的授权（aldine-connect.ts，0710）。
// 2026-12-23 中心负责人改定：原来「正则不替成员取、存令牌，只带登录会话」不再适用（/mcp 从来不认登录会话）。
// 负责人没连接的，数据库留着排队并提示他一次（aldine_op_take），不记失败；连接后下一轮接着办。
// 建项目、写批注没有等到 Aldine 回话的不自动重发（可能已经办成，重发会多出一份），记为失败，请负责人核对。
// 共享：Aldine 没有共享的 MCP 工具，正则已用的 HTTP 接口里也没有。取一次 tools/list（缓存），有名字像共享、成员的工具就用；
// 没有的（负责人没连接的也一样）记为终态失败，数据库通知负责人带直达链接手动办，并留待办。Aldine 一侧不改。
import { AldineError, type AldineSession } from './aldine-agent.ts';
import { AldineNotConnected } from './aldine-connect.ts';
import { AldineTimeout, aldineProjectPath } from '../../web/src/aldine-core.ts';

export type SyncRun = (uid: string | null, text: string, params: unknown[]) => Promise<any[]>;
export type Login = <T>(uid: string, fn: (s: AldineSession) => Promise<T>) => Promise<T>;   // aldine-watch 用
// 能向 Aldine 发请求的：aldine-watch 用登录会话（AldineSession），这里用成员的授权（AldineBearer）
export type AldineRaw = { raw(path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<Response> };

export const MCP_PATH = '/mcp';
export const FALLBACK_QUOTE = '\\begin{document}';
const MIN_QUOTE = 8;

type Op = { id: number; kind: string; unit_id: string; unit_name: string; aldine: string | null; act_as: string | null; owner_name: string | null;
  user_id: string | null; user_name: string | null; email: string | null; query_id: string | null; body: string | null; payload: Record<string, any> };
type Comment = { id: string; resolved: boolean; replies: { author: string | null; body: string | null }[] };
export type McpTool = { name: string; description?: string; inputSchema?: { properties?: Record<string, any>; required?: string[] } };

// 工具报错（isError）：带上原文，模板不认时原文里就是可用模板的清单
export class McpToolError extends AldineError {
  constructor(tool: string, text: string) { super(`Aldine 的 ${tool} 没有办成：${text}`.slice(0, 1000), 422, text); this.name = 'McpToolError'; }
}

// ---------- MCP 客户端 ----------
export class SessionRefused extends AldineError {
  constructor() { super('Aldine 接口不接受登录会话', 403); this.name = 'SessionRefused'; }
}
// 回的是 JSON 还是 SSE（text/event-stream）都认；SSE 取 id 对得上的那条
async function rpcBody(r: Response, id: number): Promise<any> {
  const text = await r.text();
  if (/event-stream/.test(r.headers.get('content-type') ?? '')) {
    for (const line of text.split('\n')) {
      if (!line.startsWith('data:')) continue;
      try { const m = JSON.parse(line.slice(5).trim()); if (m?.id === id) return m; } catch { /* 跳过 */ }
    }
    return null;
  }
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}
const toolText = (res: any) => (res?.content ?? []).filter((c: any) => c?.type === 'text').map((c: any) => String(c.text ?? '')).join('\n');
// 工具结果：structuredContent 优先；否则把 text 拼起来，能解析成 JSON 的解析
export function toolValue(res: any): unknown {
  if (res?.structuredContent !== undefined) return res.structuredContent;
  const text = toolText(res);
  try { return JSON.parse(text); } catch { return text; }
}

export class AldineMcp {
  private s: AldineRaw; private sid: string | null = null; private n = 0; private ready = false;
  constructor(s: AldineRaw) { this.s = s; }
  private post(msg: Record<string, unknown>): Promise<Response> {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    if (this.sid) headers['mcp-session-id'] = this.sid;
    return this.s.raw(MCP_PATH, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...msg }) });
  }
  private async send(method: string, params: Record<string, unknown>, notify = false): Promise<any> {
    const id = notify ? 0 : ++this.n;
    const msg = notify ? { method, params } : { id, method, params };
    const r = await this.post(msg);
    if (r.status === 401 || r.status === 403) { await r.text().catch(() => null); throw new SessionRefused(); }
    if (!r.ok) throw new AldineError(`Aldine 的 MCP 接口返回 ${r.status}`, r.status);
    const sid = r.headers.get('mcp-session-id'); if (sid) this.sid = sid;
    if (notify) { await r.text().catch(() => null); return null; }
    const m = await rpcBody(r, id);
    if (!m) throw new AldineError('Aldine 的 MCP 接口没有给出结果', 502);
    if (m.error) throw new AldineError(`Aldine 的 MCP 接口：${String(m.error.message ?? '出错').slice(0, 300)}`, m.error.code === -32601 ? 404 : 502);
    return m.result;
  }
  private async init() {
    await this.send('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'zhengze-sync', version: '1' } });
    await this.send('notifications/initialized', {}, true);
    this.ready = true;
  }
  async open() { if (!this.ready) await this.init(); }
  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.open();
    const res = await this.send('tools/call', { name, arguments: args });
    if (res?.isError) throw new McpToolError(name, toolText(res) || JSON.stringify(res));
    return toolValue(res);
  }
  async tools(): Promise<McpTool[]> {
    await this.open();
    const res = await this.send('tools/list', {});
    return Array.isArray(res?.tools) ? res.tools : [];
  }
}

// ---------- 各项办理 ----------
const errOf = (e: unknown): { msg: string; final: boolean } => {
  if (e instanceof AldineTimeout) return { msg: 'Aldine 暂时没有响应', final: false };
  if (e instanceof McpToolError) return { msg: e.message, final: true };
  if (e instanceof AldineError) return { msg: e.message.slice(0, 400), final: e.status === 404 || e.status === 405 || e.status === 403 };
  return { msg: String((e as Error)?.message ?? e).slice(0, 300), final: false };
};
const pick = (v: any, ...keys: string[]): string | null => { for (const k of keys) { const x = v?.[k]; if (typeof x === 'string' && x) return x; } return null; };
const asText = (v: unknown) => typeof v === 'string' ? v : pick(v, 'content', 'text', 'body') ?? '';

// 批注挂在哪一句：主文件 \begin{document} 后第一行够长的正文（不是注释、版式命令）；在文件里出现几次的带上第几次；
// 找不到的退回 \begin{document}
export function anchorQuote(tex: string): { quote: string; occurrence?: number } {
  const i = tex.indexOf(FALLBACK_QUOTE);
  if (i < 0) return { quote: FALLBACK_QUOTE };
  let off = i + FALLBACK_QUOTE.length;
  for (const raw of tex.slice(off).split('\n')) {
    const line = raw.trim();
    const start = off + raw.indexOf(line);
    off += raw.length + 1;
    if (line.length < MIN_QUOTE || line.startsWith('%') || /^\\(maketitle|begin|end|label|input|include|vspace|newpage|clearpage|tableofcontents)\b/.test(line)) continue;
    const q = line.length > 160 ? line.slice(0, 160) : line;
    const total = tex.split(q).length - 1;
    if (total <= 1) return { quote: q };
    return { quote: q, occurrence: tex.slice(0, start).split(q).length };
  }
  return { quote: FALLBACK_QUOTE };
}

async function anchorFor(m: AldineMcp, project: string): Promise<{ path: string; quote: string; occurrence?: number }> {
  let path = 'main.tex';
  try {
    const st = await m.call('project_structure', { project }) as any;
    const files: string[] = Array.isArray(st?.files) ? st.files.map((f: any) => typeof f === 'string' ? f : f?.path).filter(Boolean) : [];
    path = pick(st, 'rootFile', 'root', 'mainFile', 'main') ?? files.find((f) => /\.tex$/.test(f)) ?? path;
  } catch { /* 用默认 */ }
  try { return { path, ...anchorQuote(asText(await m.call('read_file', { project, path }))) }; }
  catch { return { path, quote: FALLBACK_QUOTE }; }
}

// 共享：tools/list 里名字像共享、成员的工具（每个 isolate 取一次）
let shareToolCache: Promise<McpTool | null> | null = null;
export const resetShareToolCache = () => { shareToolCache = null; };
export function findShareTool(tools: McpTool[]): McpTool | null {
  return tools.find((t) => /share|collaborat|invite|member|access/i.test(t.name) && !/^(list|get)_/.test(t.name)) ?? null;
}
export function shareArgs(t: McpTool, project: string, email: string, add: boolean): Record<string, unknown> | null {
  const props = t.inputSchema?.properties ?? {};
  const who = ['email', 'emails', 'user', 'who', 'person', 'collaborator', 'collaborators'].find((k) => k in props);
  if (!who) return null;
  const a: Record<string, unknown> = { project, [who]: props[who]?.type === 'array' ? [email] : email };
  if ('action' in props) a.action = add ? 'add' : 'remove';
  else if ('remove' in props) a.remove = !add;
  else if (!add) return null;   // 说不清怎么移出的不猜
  if (add && 'role' in props) a.role = 'edit';
  return a;
}

async function doOp(m: AldineMcp, o: Op, site: string): Promise<Record<string, unknown>> {
  try { return await doOpInner(m, o, site); }
  catch (e) {
    if (!(e instanceof SessionRefused)) throw e;
    const where = o.aldine ? `${site}${aldineProjectPath(o.aldine)}` : `${site}/nas/aldine/`;
    throw new AldineError(`Aldine 没有接受这次授权，请打开 ${where} 手动办${o.email ? `（${o.email}）` : ''}`, 403);
  }
}
// 会留下东西的写入：没等到回话的说不准办没办成，不再自动重发
async function write(m: AldineMcp, name: string, args: Record<string, unknown>): Promise<unknown> {
  await m.open();
  try { return await m.call(name, args); }
  catch (e) {
    if (e instanceof AldineTimeout || (e instanceof AldineError && !(e instanceof McpToolError) && (e.status === 0 || e.status >= 500)))
      throw new AldineError('Aldine 没有回话，可能已经办成，请先到 Aldine 核对', 403);
    throw e;
  }
}
async function doOpInner(m: AldineMcp, o: Op, site: string): Promise<Record<string, unknown>> {
  if (o.kind === 'create_project') {
    const r = await write(m, 'create_project', { name: o.payload.name ?? o.unit_name, ...(o.payload.template ? { template: o.payload.template } : {}) }) as any;
    const id = pick(r, 'id', 'projectId', 'project_id') ?? pick(r?.project, 'id') ?? (typeof r === 'string' ? (/\b(?:id|project)\W+([a-z0-9]{4,20})\b/i.exec(r)?.[1] ?? null) : null);
    if (!id) throw new AldineError('Aldine 没有给出项目编号，可能已经建成，请先到 Aldine 核对', 403);
    return { id, contentVersion: r?.contentVersion ?? null };
  }
  if (!o.aldine) throw new AldineError('研究单元还没有绑定 Aldine 项目', 409);
  const link = `${site}${aldineProjectPath(o.aldine)}`;
  if (o.kind === 'share_add' || o.kind === 'share_remove') {
    const add = o.kind === 'share_add';
    if (!o.email) throw new AldineError(`${o.user_name ?? '该成员'}在正则没有登记邮箱，请打开 ${link} 手动${add ? '分享' : '移出'}`, 404);
    const tool = await (shareToolCache ??= m.tools().then(findShareTool).catch((e) => { shareToolCache = null; if (e instanceof SessionRefused) throw e; return null; }));
    const args = tool ? shareArgs(tool, o.aldine, o.email, add) : null;
    if (!tool || !args) throw new AldineError(`Aldine 没有可自动${add ? '分享' : '移出'}的接口，请打开 ${link} 在分享设置里${add ? '加入' : '移出'} ${o.email}`, 404);
    await m.call(tool.name, args);
    return { via: tool.name };
  }
  if (o.kind === 'comment_add') {
    const at = await anchorFor(m, o.aldine);
    const c = await write(m, 'add_comment', { project: o.aldine, path: at.path, quote: at.quote, ...(at.occurrence ? { occurrence: at.occurrence } : {}), body: o.body ?? '' }) as any;
    const cid = pick(c, 'id', 'comment_id', 'commentId') ?? pick(c?.comment, 'id') ?? (typeof c === 'string' ? (/\b(?:id|comment)\W+([A-Za-z0-9_-]{4,})/i.exec(c)?.[1] ?? null) : null);
    // 引文对不上（刚好有人改了那一句）：没有写进去，下一轮重新定位
    if (!cid && typeof c?.error === 'string') throw new AldineError(`Aldine 没有写进批注：${c.error}`, 409);
    if (!cid) throw new AldineError('Aldine 没有给出批注编号，可能已经写进去，请先到 Aldine 核对', 403);
    // 用的是负责人的授权，指派给 me 即负责人本人
    let assigned: string | null = null;
    try { await m.call('assign_comment', { project: o.aldine, comment_id: cid, to: 'me' }); assigned = o.owner_name; } catch { /* 指派不上不影响批注 */ }
    return { comment_id: cid, assigned, path: at.path, quote: at.quote };
  }
  throw new AldineError(`不认识的同步：${o.kind}`, 400);
}

export function parseComments(v: unknown): Comment[] {
  const list: any[] = Array.isArray(v) ? v : Array.isArray((v as any)?.comments) ? (v as any).comments : [];
  return list.map((c) => ({ id: String(c?.id ?? c?.comment_id ?? ''), resolved: !!(c?.resolved || c?.status === 'resolved' || c?.resolvedAt),
    replies: (Array.isArray(c?.replies) ? c.replies : []).map((r: any) => ({ author: pick(r, 'author', 'authorName', 'by', 'name'), body: pick(r, 'body', 'text') })) }));
}

// 一轮：按负责人分组，connect 给出以他的授权发请求的一头。site 是正则的对外地址（拼直达链接）
export async function aldineSync(run: SyncRun, connect: (uid: string) => AldineRaw, site: string, limit = 20): Promise<{ done: number; failed: number; polled: number }> {
  const ops = (await run(null, 'select * from public.aldine_op_take($1::int)', [limit])) as Op[];
  let done = 0, failed = 0, polled = 0;
  const by = new Map<string, Op[]>();
  for (const o of ops) { if (!o.act_as) continue; by.set(o.act_as, [...(by.get(o.act_as) ?? []), o]); }
  const report = (o: Op, ok: boolean, result: unknown, err: { msg: string; final: boolean } | null) =>
    run(null, 'select public.aldine_op_done($1::bigint, $2::boolean, $3::jsonb, $4::text, $5::boolean)', [o.id, ok, result == null ? null : JSON.stringify(result), err?.msg ?? null, err?.final ?? false]);
  for (const [uid, list] of by) {
    const m = new AldineMcp(connect(uid));
    for (const o of list) {
      try { await report(o, true, await doOp(m, o, site), null); done++; }
      catch (e) {
        if (e instanceof AldineNotConnected) continue;   // 授权刚失效：留在排队里，下一轮数据库标为等授权并提示
        await report(o, false, null, errOf(e)); failed++;
      }
    }
  }
  // 读回批注（list_comments）
  const watch = (await run(null, 'select * from public.aldine_comment_watch()', [])) as { query_id: string; aldine: string; comment_id: string; act_as: string }[];
  const groups = new Map<string, typeof watch>();
  for (const w of watch) { const k = `${w.act_as}|${w.aldine}`; groups.set(k, [...(groups.get(k) ?? []), w]); }
  for (const [k, list] of groups) {
    const [uid, aldine] = k.split('|');
    try {
      const byId = new Map(parseComments(await new AldineMcp(connect(uid)).call('list_comments', { project: aldine })).map((c) => [c.id, c]));
      for (const w of list) {
        const c = byId.get(w.comment_id);
        if (!c) continue;
        const last = c.replies[c.replies.length - 1];
        await run(null, 'select public.aldine_comment_sync($1::uuid, $2::boolean, $3::int, $4::text, $5::text)', [w.query_id, c.resolved, c.replies.length, last?.body ?? null, last?.author ?? null]);
        polled++;
      }
    } catch { /* 下一轮再读 */ }
  }
  return { done, failed, polled };
}
