// 正则在服务器一侧以成员本人的身份用 Aldine：给智能体（MCP、带访问令牌的接口）从 Aldine 交阶段稿、读项目和提交记录。
//
// 怎么登录：正则就是 Aldine 的 OIDC 身份提供方。这里照浏览器的路走一遍单点登录，只是不经浏览器：
//   1. 向 Aldine 要登录入口（GET /api/auth/oauth/oidc），拿到它给的授权地址和 state Cookie（PKCE、nonce 都是 Aldine 自己生成的）；
//   2. 正则以身份提供方的身份为令牌持有人签发授权码（与 /oidc/authorize 同一个函数，同样的校验），回调地址只认登记过的那一条；
//   3. 把授权码交给 Aldine 的回调（带上 state Cookie）。Aldine 自己到 /oidc/token 换令牌、验身份令牌，再发它的登录 Cookie；
//   4. 用这个 Cookie 办完本次的事，最后退出登录（Aldine 删掉这个会话）。
// 不新增任何密钥或服务账号；Aldine 的 Cookie 只在本次请求的内存里，不存、不记日志、不返回给调用方。
// 所有请求经 ALDINE 绑定（隧道）直达 NAS，不出公网。
import { ALDINE_BASE, withTimeout, ALDINE_TIMEOUT_MS, AldineTimeout } from '../../web/src/aldine-core.ts';

export type Fetcher = { fetch(req: Request): Promise<Response> };
// 签授权码：拿 Aldine 给的授权地址，返回带授权码的回调地址（由 index.ts 的 OIDC 身份提供方实现）
export type Mint = (authorizeUrl: string) => Promise<string>;

export class AldineError extends Error {
  status: number; body: unknown;
  constructor(message: string, status = 0, body: unknown = null) { super(message); this.name = 'AldineError'; this.status = status; this.body = body; }
}

// 文件超过上限，没有读完
export class AldineTooLarge extends AldineError { constructor() { super('编译出的 PDF 超过 50MB，正则存不下'); this.name = 'AldineTooLarge'; } }

const STATE_COOKIE = 'aldine_oauth_state', SESSION_COOKIE = 'aldine_session';
// 一个 Set-Cookie 里的名和值；Max-Age=0 的是清掉，不算
export function cookieFrom(res: Response, name: string): string | null {
  const h = res.headers as Headers & { getSetCookie?: () => string[] };
  const all = typeof h.getSetCookie === 'function' ? h.getSetCookie() : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);
  for (const c of all) {
    const [pair, ...attrs] = c.split(';').map((x) => x.trim());
    const i = pair.indexOf('=');
    if (i < 0 || pair.slice(0, i) !== name) continue;
    const v = pair.slice(i + 1);
    if (!v || attrs.some((a) => /^max-age=0$/i.test(a))) continue;
    return v;
  }
  return null;
}

export class AldineSession {
  private closed = false;
  private svc: Fetcher; private site: string; private cookie: string;
  constructor(svc: Fetcher, site: string, cookie: string) { this.svc = svc; this.site = site; this.cookie = cookie; }
  // 发给 Aldine：同对外地址（Aldine 按它算自己的公开地址和回调地址），隧道这一段走 http，与 /nas/ 转发一致
  static request(site: string, path: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal } = {}): Request {
    const u = new URL(site);
    const to = new URL(path.startsWith(ALDINE_BASE) ? path : ALDINE_BASE + path, `http://${u.host}`);
    return new Request(to.toString(), { method: init.method ?? 'GET', redirect: 'manual', signal: init.signal, body: init.body,
      headers: { accept: 'application/json', 'x-forwarded-proto': u.protocol.replace(':', ''), 'x-forwarded-host': u.host, ...(init.headers ?? {}) } });
  }
  private req(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}) {
    if (this.closed) throw new AldineError('Aldine 会话已结束');
    return AldineSession.request(this.site, path, { method: init.method, signal: init.signal, body: init.body === undefined ? undefined : JSON.stringify(init.body),
      headers: { cookie: `${SESSION_COOKIE}=${this.cookie}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) } });
  }
  // JSON 接口：不是 2xx 的报 AldineError（带状态码和 Aldine 的说明）；到时报 AldineTimeout
  async json<T>(path: string, init: { method?: string; body?: unknown; timeout?: number } = {}): Promise<T> {
    return withTimeout(async (signal) => {
      let r: Response;
      try { r = await this.svc.fetch(this.req(path, { ...init, signal })); }
      catch (e) { if (signal.aborted) throw new AldineTimeout(); throw new AldineError('连不上 Aldine，可能隧道或服务没有在运行'); }
      const body = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
      if (r.status === 401 || (r.status >= 300 && r.status < 400)) throw new AldineError('Aldine 登录没有生效', r.status, body);
      if (!r.ok) throw new AldineError(body?.error ? String(body.error).slice(0, 300) : `Aldine 返回 ${r.status}`, r.status, body);
      return body as T;
    }, init.timeout ?? ALDINE_TIMEOUT_MS);
  }
  // 原样发一个请求（带本次登录的 Cookie，可加别的头）：给 Aldine 的 MCP 接口（JSON-RPC、可能回 SSE）、OAuth 授权用。到时报 AldineTimeout
  async raw(path: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeout?: number; cookie?: boolean } = {}): Promise<Response> {
    if (this.closed) throw new AldineError('Aldine 会话已结束');
    return withTimeout(async (signal) => {
      try {
        return await this.svc.fetch(AldineSession.request(this.site, path, { method: init.method, signal, body: init.body,
          headers: { ...(init.cookie === false ? {} : { cookie: `${SESSION_COOKIE}=${this.cookie}` }), ...(init.headers ?? {}) } }));
      } catch { if (signal.aborted) throw new AldineTimeout(); throw new AldineError('连不上 Aldine，可能隧道或服务没有在运行'); }
    }, init.timeout ?? ALDINE_TIMEOUT_MS);
  }
  get origin() { return this.site; }
  // 取文件（编译出的 PDF）：超过 max 的不读完
  async bytes(path: string, max: number, timeout: number): Promise<Uint8Array> {
    return withTimeout(async (signal) => {
      let r: Response;
      try { r = await this.svc.fetch(this.req(path, { signal })); }
      catch { if (signal.aborted) throw new AldineTimeout(); throw new AldineError('连不上 Aldine，可能隧道或服务没有在运行'); }
      if (!r.ok) throw new AldineError(`取不到编译出的 PDF（${r.status}）`, r.status);
      if (Number(r.headers.get('content-length') ?? 0) > max) { await r.body?.cancel().catch(() => null); throw new AldineTooLarge(); }
      // Aldine 不写长度：边收边数，过了上限就断，不先收完
      const parts: Uint8Array[] = [], rd = r.body?.getReader(); let size = 0;
      for (;;) {
        const x = await rd?.read().catch(() => { if (signal.aborted) throw new AldineTimeout(); throw new AldineError('取 PDF 时与 Aldine 的连接断了'); });
        if (!x || x.done) break;
        size += x.value.byteLength;
        if (size > max) { await rd!.cancel().catch(() => null); throw new AldineTooLarge(); }
        parts.push(x.value);
      }
      const b = new Uint8Array(size); let at = 0;
      for (const x of parts) { b.set(x, at); at += x.byteLength; }
      return b;
    }, timeout);
  }
  // 退出：Aldine 删掉这个会话。出错不影响本次结果
  async close(): Promise<void> {
    if (this.closed) return;
    try { await withTimeout((signal) => this.svc.fetch(this.req('/api/auth/logout', { method: 'POST', body: {}, signal })), ALDINE_TIMEOUT_MS); } catch { /* 会话到期自会失效 */ }
    this.closed = true;
  }
}

// 以令牌持有人的身份登录 Aldine。callbackPrefix 是登记过的回调地址（只把授权码交给它）
export async function aldineLogin(svc: Fetcher, site: string, callback: string, mint: Mint): Promise<AldineSession> {
  const go = (path: string, cookie?: string) => withTimeout(async (signal) => {
    try { return await svc.fetch(AldineSession.request(site, path, { signal, headers: cookie ? { cookie } : {} })); }
    catch { if (signal.aborted) throw new AldineTimeout(); throw new AldineError('连不上 Aldine，可能隧道或服务没有在运行'); }
  }, 20_000);
  // 一、登录入口：302 到正则的授权地址，带 state Cookie
  const start = await go('/api/auth/oauth/oidc');
  const authorize = start.headers.get('location'), state = cookieFrom(start, STATE_COOKIE);
  if (start.status < 300 || start.status >= 400 || !authorize || !state) {
    const b = (await start.json().catch(() => null)) as { error?: string } | null;
    throw new AldineError(`Aldine 没有给出正则登录入口${b?.error ? `：${String(b.error).slice(0, 200)}` : `（${start.status}）`}`, start.status);
  }
  // 二、正则签授权码；回调地址只认登记的那一条
  const back = await mint(authorize);
  const bu = new URL(back);
  if (`${bu.origin}${bu.pathname}` !== callback) throw new AldineError('回调地址不对，没有登录 Aldine');
  // 三、交给 Aldine 的回调：它去换令牌、验身份，发登录 Cookie
  const cb = await go(`${bu.pathname}${bu.search}`, `${STATE_COOKIE}=${state}`);
  const sid = cookieFrom(cb, SESSION_COOKIE);
  if (!sid) {
    const b = (await cb.json().catch(() => null)) as { error?: string } | null;
    throw new AldineError(`Aldine 登录没有成功${b?.error ? `：${String(b.error).slice(0, 200)}` : `（${cb.status}）`}`, cb.status);
  }
  return new AldineSession(svc, site, sid);
}

// 登录、办事、退出；办事出错也退出
export async function withAldine<T>(svc: Fetcher, site: string, callback: string, mint: Mint, fn: (s: AldineSession) => Promise<T>): Promise<T> {
  const s = await aldineLogin(svc, site, callback, mint);
  try { return await fn(s); } finally { await s.close(); }
}
