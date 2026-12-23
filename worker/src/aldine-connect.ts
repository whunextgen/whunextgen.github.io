// 成员的 Aldine 授权（0710，中心负责人 2026-12-23 定）：成员在正则点一次「连接 Aldine」，正则加密保存他的令牌，
// 供 MCP 里的 aldine_ 写作工具和 aldine-sync 用。
//
// 怎么授权：走 Aldine 自己的 OAuth（授权码、PKCE、state）。浏览器转到 Aldine 的同意页，由成员亲自点同意；
//   正则在服务器一侧从不替他点同意，没有他点过的授权码也换不到令牌。回来以后核对三样：state 对得上、还是同一个登录的人、
//   令牌的 Aldine 账号就是他经正则单点登录的那个账号（两边按 Aldine 账号编号比）。有一样不对就把拿到的令牌作废。
// 怎么存：access、refresh 都用 VAULT_KEY 加密（与密钥同一套），库里只有密文；明文只在一次请求的内存里，不返回、不记日志。
// 怎么续：访问令牌 24 小时；刷新令牌 30 天、只能用一次，用过换新。两路同时拿同一个去换，Aldine 会把整次授权作废，
//   所以换新前先在库里占住（aldine_connection_lock），没占到的等占住的那一路换好。30 天没有用过的须重新连接。
// 怎么断：删掉库里的行，刷新令牌进 aldine_revoke，随即到 Aldine 作废（作废它即作废这次授权的全部令牌），没通的定时再试。
// 范围：Aldine 的 OAuth 只有一个范围 projects，能选的只是哪些项目（成员在同意页上选）；不能限定只读，也不能排除删除。
//   删项目、删批注由正则不并入那两个工具来挡（aldine-tools.ts）。
import { AldineError, AldineSession, type Fetcher } from './aldine-agent.ts';
import { AldineTimeout, withTimeout } from '../../web/src/aldine-core.ts';

export type ConnRun = (uid: string | null, text: string, params: unknown[]) => Promise<any[]>;
export type ConnDeps = {
  run: ConnRun; svc: Fetcher; site: string;
  seal: (owner: string, plain: string) => Promise<string>;
  unseal: (owner: string, cipher: string) => Promise<string>;
  now?: () => number; sleep?: (ms: number) => Promise<void>;
};
export const CONNECT_CALLBACK = '/auth/aldine/callback';
export const CONNECT_COOKIE = 'fp_aldine';
export const CONNECT_TTL = 600;
const CLIENT_NAME = 'CLAIN 正则';
const OAUTH_MS = 15_000, EARLY_MS = 5 * 60_000, REFRESH_DAYS = 30, WAIT_MS = 20_000;
const ACCESS_RE = /^aldn_[A-Za-z0-9_-]{16,200}$/, REFRESH_RE = /^aldr_[A-Za-z0-9_-]{16,200}$/;
const ownerOf = (uid: string) => `aldine_connection:${uid}`;
const nowOf = (d: ConnDeps) => (d.now ?? Date.now)();

// 没有可用的授权：none 没连接过，error 要重新连接
export class AldineNotConnected extends Error {
  state: 'none' | 'error';
  constructor(state: 'none' | 'error') { super(state === 'none' ? '还没有连接 Aldine' : 'Aldine 的授权已失效'); this.name = 'AldineNotConnected'; this.state = state; }
}
// 给成员看的授权失败原因
export class ConnectRefused extends Error { constructor(m: string) { super(m); this.name = 'ConnectRefused'; } }

type OAuthReply = { status: number; body: any };
async function call(d: ConnDeps, path: string, init: { method?: string; headers?: Record<string, string>; body?: string }): Promise<OAuthReply> {
  return withTimeout(async (signal) => {
    let r: Response;
    try { r = await d.svc.fetch(AldineSession.request(d.site, path, { ...init, signal })); }
    catch { if (signal.aborted) throw new AldineTimeout(); throw new AldineError('连不上 Aldine'); }
    return { status: r.status, body: await r.json().catch(() => null) };
  }, OAUTH_MS);
}
const form = (d: ConnDeps, path: string, p: Record<string, string>) =>
  call(d, path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(p).toString() });
const redirectUri = (d: ConnDeps) => `${d.site}${CONNECT_CALLBACK}`;
const revoke = async (d: ConnDeps, token: string) => (await form(d, '/oauth/revoke', { token })).status === 200;

// ---------- 授权 ----------
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
const challenge = async (v: string) => b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))));

// 客户端编号：登记过的先问 Aldine 还认不认（太久没用的会被它清掉），不认就重新登记
async function clientId(d: ConnDeps, params: (id: string) => URLSearchParams): Promise<string> {
  const [row] = await d.run(null, 'select public.aldine_client_get() as id', []);
  if (row?.id) {
    const r = await call(d, `/api/oauth/client?${params(row.id)}`, {});
    if (r.status === 200) return row.id;
    if (!['invalid_client', 'invalid_redirect_uri'].includes(r.body?.error)) throw new AldineError(`Aldine 的授权接口返回 ${r.status}`, r.status);
  }
  const r = await call(d, '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    client_name: CLIENT_NAME, redirect_uris: [redirectUri(d)], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }) });
  if (r.status === 403) throw new ConnectRefused('Aldine 没有开放应用登记，请联系中心负责人');
  const id = r.body?.client_id;
  if (r.status !== 201 || typeof id !== 'string' || !id) throw new AldineError(`Aldine 登记应用返回 ${r.status}`, r.status);
  await d.run(null, 'select public.aldine_client_set($1::text)', [id]);
  return id;
}

// 开始：返回 Aldine 同意页的地址，和要放进 Cookie 的一段密文（发起人、state、PKCE 原文，10 分钟内有效）
export async function connectStart(d: ConnDeps, uid: string): Promise<{ location: string; cookie: string }> {
  const state = random(), verifier = random(), ch = await challenge(verifier);
  const params = (id: string) => new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirectUri(d), scope: 'projects', state, code_challenge: ch, code_challenge_method: 'S256' });
  const id = await clientId(d, params);
  return { location: `${d.site}/nas/aldine/oauth/authorize?${params(id)}`,
    cookie: await d.seal('aldine_connect', JSON.stringify({ uid, state, verifier, id, exp: nowOf(d) + CONNECT_TTL * 1000 })) };
}

// 回来：都对上了才存。ssoAccount 返回这个人经正则单点登录的 Aldine 账号编号
export async function connectFinish(d: ConnDeps, uid: string | null, cookie: string | undefined, q: URLSearchParams, ssoAccount: (uid: string) => Promise<string | null>): Promise<void> {
  const c = cookie ? await d.unseal('aldine_connect', cookie).then((x) => JSON.parse(x)).catch(() => null) : null;
  if (!c || c.exp < nowOf(d) || !q.get('state') || q.get('state') !== c.state) throw new ConnectRefused('授权状态无效或已过期，请重新点「连接 Aldine」');
  if (!uid || uid !== c.uid) throw new ConnectRefused('发起授权的不是现在登录的人，请重新点「连接 Aldine」');
  if (q.get('iss') && q.get('iss') !== `${d.site}/nas/aldine`) throw new ConnectRefused('授权不是 Aldine 发来的，没有连接');
  if (q.get('error')) throw new ConnectRefused(q.get('error') === 'access_denied' ? '你在 Aldine 上没有同意，没有连接' : 'Aldine 没有给出授权，请重新点「连接 Aldine」');
  const code = q.get('code');
  if (!code) throw new ConnectRefused('Aldine 没有给出授权，请重新点「连接 Aldine」');
  // 同一次回调只办一次（刷新页面、几乎同时到的两次）
  const [first] = await d.run(null, 'select public.aldine_state_use($1::text) as ok', [await challenge(c.state)]);
  if (!first?.ok) throw new ConnectRefused('这次授权已经用过了。没有显示已连接的，请重新点「连接 Aldine」');
  const t = await form(d, '/oauth/token', { grant_type: 'authorization_code', code, client_id: c.id, redirect_uri: redirectUri(d), code_verifier: c.verifier });
  const tok = tokens(t, nowOf(d));
  if (!tok) throw new ConnectRefused('Aldine 没有给出令牌，请重新点「连接 Aldine」');
  try {
    const me = await call(d, '/api/auth/me', { headers: { authorization: `Bearer ${tok.access}` } });
    const got = me.status === 200 && typeof me.body?.user?.id === 'string' ? me.body.user.id as string : null;
    const own = await ssoAccount(uid);
    if (!got || !own) throw new ConnectRefused('读不到 Aldine 账号，没有连接，请稍后再试');
    if (got !== own) throw new ConnectRefused('Aldine 上登录的是另一个账号，没有连接。请在 Aldine 退出，用正则登录后再点「连接 Aldine」');
    const aad = ownerOf(uid);
    await d.run(null, 'select public.aldine_connection_set($1::text::uuid, $2::text, $3::text, $4::text, $5::text, $6::text::timestamptz, $7::text::timestamptz)',
      [uid, got, c.id, await d.seal(aad, tok.access), await d.seal(aad, tok.refresh), tok.accessExp, tok.refreshExp]);
  } catch (e) { await revoke(d, tok.refresh).catch(() => false); throw e; }
}

function tokens(r: OAuthReply, now: number): { access: string; refresh: string; accessExp: string; refreshExp: string } | null {
  const a = r.body?.access_token, f = r.body?.refresh_token;
  if (r.status !== 200 || !ACCESS_RE.test(a ?? '') || !REFRESH_RE.test(f ?? '')) return null;
  const secs = Number(r.body.expires_in);
  return { access: a, refresh: f, accessExp: new Date(now + (secs > 0 ? secs : 3600) * 1000).toISOString(), refreshExp: new Date(now + REFRESH_DAYS * 86400_000).toISOString() };
}

// ---------- 取用 ----------
// 成员的 Aldine 令牌只从这里取。refused 是 Aldine 刚退回来的那一版：换新了再给
export async function aldineTokenFor(d: ConnDeps, uid: string, refused?: number): Promise<{ token: string; version: number }> {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const own = ownerOf(uid);
  // 解不开的（换过 VAULT_KEY）按失效说，请他重新连接；不删密文，口令改回来仍能用
  const open = (c: string) => d.unseal(own, c).catch(() => { throw new AldineNotConnected('error'); });
  for (let waited = 0; ; waited += 400) {
    const [g] = await d.run(null, 'select * from public.aldine_connection_get($1::text::uuid)', [uid]);
    if (!g) throw new AldineNotConnected('none');
    if (g.status !== 'active') throw new AldineNotConnected('error');
    const version = Number(g.version), left = new Date(g.access_expires_at).getTime() - nowOf(d);
    const usable = left > 0 && (refused === undefined || version > refused);
    if (usable && left > EARLY_MS) return { token: await open(g.access_cipher), version };
    const fail = (error: string, dead: boolean) => d.run(null, 'select public.aldine_connection_failed($1::text::uuid, $2::int, $3::text, $4::boolean)', [uid, version, error, dead]);
    if (new Date(g.refresh_expires_at).getTime() <= nowOf(d)) { await fail('超过 30 天没有使用，授权已到期', true); throw new AldineNotConnected('error'); }
    const [l] = await d.run(null, 'select public.aldine_connection_lock($1::text::uuid, $2::int) as ok', [uid, version]);
    if (l?.ok) {
      const refresh = await open(g.refresh_cipher);
      let r: OAuthReply;
      try { r = await form(d, '/oauth/token', { grant_type: 'refresh_token', refresh_token: refresh, client_id: g.client_id }); }
      catch (e) {
        await fail('换新令牌时 Aldine 没有响应', false);
        if (usable) return { token: await open(g.access_cipher), version };
        throw e;
      }
      const tok = tokens(r, nowOf(d));
      if (tok) {
        const [s] = await d.run(null, 'select public.aldine_connection_refreshed($1::text::uuid, $2::int, $3::text, $4::text, $5::text::timestamptz, $6::text::timestamptz) as ok',
          [uid, version, await d.seal(own, tok.access), await d.seal(own, tok.refresh), tok.accessExp, tok.refreshExp]);
        if (s?.ok) return { token: tok.access, version: version + 1 };
        // 换新期间断开了、停用了：新拿到的也作废
        await revoke(d, tok.refresh).catch(() => false);
        throw new AldineNotConnected('none');
      }
      const dead = r.status >= 400 && r.status < 500 && ['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(r.body?.error);
      await fail(dead ? 'Aldine 不再承认这次授权' : `换新令牌时 Aldine 返回 ${r.status}`, dead);
      if (dead) throw new AldineNotConnected('error');
      if (usable) return { token: await open(g.access_cipher), version };
      throw new AldineError(`换新令牌时 Aldine 返回 ${r.status}`, r.status);
    }
    // 另一路正在换：旧的还能用就先用，否则等它换好
    if (usable) return { token: await open(g.access_cipher), version };
    if (waited >= WAIT_MS) throw new AldineTimeout();
    await sleep(400);
  }
}

// ---------- 作废 ----------
export async function aldineRevokePending(d: ConnDeps, uid: string | null = null): Promise<number> {
  let n = 0;
  for (const r of await d.run(null, 'select * from public.aldine_revoke_take($1::text::uuid)', [uid])) {
    try {
      const token = await d.unseal(ownerOf(r.user_id), r.cipher).catch(() => null);   // 解不开的（换过 VAULT_KEY）作废不了，不再留
      if (token === null || await revoke(d, token)) { await d.run(null, 'select public.aldine_revoke_done($1::text::bigint)', [String(r.id)]); n++; }
    } catch { /* 下一轮再试 */ }
  }
  return n;
}

// ---------- 以成员的授权发请求 ----------
// 给 AldineMcp 用（aldine-sync）：带 Bearer。被退回 401 的换新后重发一次——401 即没有执行
export class AldineBearer {
  private d: ConnDeps; private uid: string;
  constructor(d: ConnDeps, uid: string) { this.d = d; this.uid = uid; }
  async raw(path: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeout?: number } = {}): Promise<Response> {
    const go = (token: string) => withTimeout(async (signal) => {
      try {
        const r = await this.d.svc.fetch(AldineSession.request(this.d.site, path, { method: init.method, body: init.body, signal, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` } }));
        const text = await r.text();
        return new Response(text || null, { status: r.status, headers: r.headers });   // 读完正文再放手，到时能中断
      } catch { if (signal.aborted) throw new AldineTimeout(); throw new AldineError('与 Aldine 的连接断了'); }
    }, init.timeout ?? 60_000);
    let t = await aldineTokenFor(this.d, this.uid);
    let r = await go(t.token);
    if (r.status === 401) { t = await aldineTokenFor(this.d, this.uid, t.version); r = await go(t.token); }
    return r;
  }
}
