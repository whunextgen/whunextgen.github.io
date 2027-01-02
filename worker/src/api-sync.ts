// 研究单元的 API key 对账（0807）：中台的 key 操作单 ↔ GreatRouter 上的 key。原来由外部程序办，现在由定时任务 apiSync 自己办。
//
// 平台：只用它的账户接口 /api/v1，凭中心负责人在网页上点过同意的 OAuth 授权（授权码、PKCE、动态登记的公开客户端）。
//   令牌用 VAULT_KEY 加密后存库，明文只在一次请求的内存里，不返回、不记日志。刷新令牌用过即换，换新前先在库里占住，换到的先存再用。
// 方式：off 什么都不做；shadow 只读平台，记下会怎么办；on 才动平台、办结操作单、回写余额。
// 规矩：一个单元一把 key，名字 unit-<编号>；上限等于累计额度，只往上自动调，往下要有人在网页上点过；平台没有删除接口，停用就是把上限设成 0.01。
//   认 key 先按平台编号，没有的按尾号，唯一对得上才算，认出来就把编号存下。
// 出错：读可以当场重试两次；写不重试，留到下一轮。新建用操作单号作 operation_id，没收到回话的再试也不会多建。
// 完整的 key 只出现在两处：平台的返回、加密之前的那一行。别处只用尾号，平台报错的话也先去掉长串再记。
import type { ConnRun } from './aldine-connect.ts';

export type ApiDeps = {
  run: ConnRun; fetch: (url: string, init: RequestInit) => Promise<Response>; site: string;
  seal: (owner: string, plain: string) => Promise<string>; unseal: (owner: string, cipher: string) => Promise<string>;
  now?: () => number; sleep?: (ms: number) => Promise<void>; later?: (p: Promise<unknown>) => void;
};
export const GR_BASE = 'https://www.greatrouter.com';
export const GR_CALLBACK = '/auth/greatrouter/callback';
export const GR_COOKIE = 'fp_gr';
export const GR_TTL = 600;
export const STOP_LIMIT = 0.01;
const RESOURCE = `${GR_BASE}/api/mcp`, SCOPE = 'usage:read keys:read keys:create keys:manage';
const OWN = 'api_sync_conn', CALL_MS = 20_000, EARLY_MS = 5 * 60_000, WAIT_MS = 20_000;
const nowOf = (d: ApiDeps) => (d.now ?? Date.now)();
const pause = (d: ApiDeps, ms: number) => d.sleep ? d.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms));

// net：没通或平台出错，可以再试；refused：平台明确不收；auth：授权用不了，要重新连接
export type GrKind = 'net' | 'refused' | 'auth';
export class GrError extends Error {
  kind: GrKind; status: number;
  constructor(kind: GrKind, message: string, status = 0) { super(message); this.name = 'GrError'; this.kind = kind; this.status = status; }
}
// 授权没成。只带代号回页面，文字在 web/src/pages/ApiSync.tsx 对照
export type GrCode = 'state' | 'user' | 'issuer' | 'denied' | 'used' | 'no_token' | 'register' | 'down' | 'not_ready' | 'failed';
export class GrRefused extends Error { code: GrCode; constructor(code: GrCode) { super(code); this.name = 'GrRefused'; this.code = code; } }

// 平台的话要记进结果的，去掉像 key、令牌的长串，只留一小段
export const clean = (s: unknown) => String(s ?? '').replace(/sk-[A-Za-z0-9_-]+/g, 'sk-…').replace(/[A-Za-z0-9_-]{24,}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 120);

// ---------- 发请求 ----------
type Reply = { status: number; body: any };
async function http(d: ApiDeps, method: string, path: string, headers: Record<string, string>, body?: string): Promise<Reply> {
  const tries = method === 'GET' ? 3 : 1;
  for (let i = 1; ; i++) {
    let r: Reply | null = null;
    try {
      const res = await d.fetch(`${GR_BASE}${path}`, { method, redirect: 'manual', body, headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(CALL_MS) });
      const text = await res.text();
      let json: any = null; try { json = JSON.parse(text); } catch { /* 不是 JSON，下面按状态码说 */ }
      r = { status: res.status, body: json };
    } catch { /* 没通、超时 */ }
    if (r && r.status < 500 && r.status !== 429) return r;
    if (i >= tries) throw new GrError('net', r ? `平台返回 ${r.status}` : '连不上平台', r?.status);
    await pause(d, 400 * i);
  }
}
const form = (d: ApiDeps, path: string, p: Record<string, string>) =>
  http(d, 'POST', path, { 'content-type': 'application/x-www-form-urlencoded' }, new URLSearchParams(p).toString());

// 有中转的经中转，只换开头的网址，并带上口令；没有的直连
export const grFetch = (relay?: { url: string; secret: string }, go: ApiDeps['fetch'] = (u, i) => fetch(u, i)): ApiDeps['fetch'] => (url, init) =>
  relay && url.startsWith(`${GR_BASE}/`) ? go(relay.url + url.slice(GR_BASE.length), { ...init, headers: { ...(init.headers as Record<string, string>), 'x-zhengze-relay': relay.secret } }) : go(url, init);

// ---------- 授权 ----------
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
const sha = async (v: string) => b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))));
const redirectUri = (d: ApiDeps) => `${d.site}${GR_CALLBACK}`;

function tokens(r: Reply, now: number): { access: string; refresh: string | null; expires: string } | null {
  const good = (x: unknown): x is string => typeof x === 'string' && x.length >= 8 && x.length <= 4000;
  const a = r.body?.access_token, f = r.body?.refresh_token;
  if (r.status !== 200 || !good(a)) return null;
  const secs = Number(r.body.expires_in);
  return { access: a, refresh: good(f) ? f : null, expires: new Date(now + (secs > 0 ? secs : 3600) * 1000).toISOString() };
}
const revoke = (d: ApiDeps, client: string, token: string): Promise<boolean> =>
  form(d, '/api/mcp/oauth/revoke', { token, client_id: client, token_type_hint: 'refresh_token' }).then((r) => r.status >= 200 && r.status < 300, () => false);

// 开始：登记应用，返回平台同意页的地址，和要放进 Cookie 的一段密文（发起人、state、PKCE 原文，10 分钟内有效）。只在中心负责人点「连接」时来一次
export async function grStart(d: ApiDeps, uid: string): Promise<{ location: string; cookie: string }> {
  const reg = await http(d, 'POST', '/api/mcp/oauth/register', { 'content-type': 'application/json' }, JSON.stringify({
    client_name: 'CLAIN 正则', redirect_uris: [redirectUri(d)], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: SCOPE,
  })).catch(() => { throw new GrRefused('down'); });
  const id = reg.body?.client_id;
  if (reg.status < 200 || reg.status >= 300 || typeof id !== 'string' || !id || id.length > 200) throw new GrRefused('register');
  const state = random(), verifier = random();
  const q = new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirectUri(d), scope: SCOPE, state, code_challenge: await sha(verifier), code_challenge_method: 'S256', resource: RESOURCE });
  return { location: `${GR_BASE}/api/mcp/oauth/authorize?${q}`, cookie: await d.seal('api_sync_connect', JSON.stringify({ uid, state, verifier, id, exp: nowOf(d) + GR_TTL * 1000 })) };
}

// 回来：state 对得上、还是同一个登录的人，才去换令牌；换到的加密存下，换下来的旧授权到平台作废
export async function grFinish(d: ApiDeps, uid: string | null, cookie: string | undefined, q: URLSearchParams): Promise<void> {
  const c = cookie ? await d.unseal('api_sync_connect', cookie).then((x) => JSON.parse(x)).catch(() => null) : null;
  if (!c || c.exp < nowOf(d) || !q.get('state') || q.get('state') !== c.state) throw new GrRefused('state');
  if (!uid || uid !== c.uid) throw new GrRefused('user');
  const iss = q.get('iss');
  if (iss && iss !== GR_BASE && !iss.startsWith(`${GR_BASE}/`)) throw new GrRefused('issuer');
  const code = q.get('code');
  if (q.get('error') || !code) throw new GrRefused('denied');
  const [first] = await d.run(null, 'select public.aldine_state_use($1::text) as ok', [await sha(c.state)]);   // 用过的 state 与 Aldine 的记在一处
  if (!first?.ok) throw new GrRefused('used');
  const r = await form(d, '/api/mcp/oauth/token', { grant_type: 'authorization_code', code, client_id: c.id, redirect_uri: redirectUri(d), code_verifier: c.verifier, resource: RESOURCE })
    .catch(() => { throw new GrRefused('down'); });
  const tok = tokens(r, nowOf(d));
  if (!tok?.refresh) throw new GrRefused('no_token');
  try {
    const [old] = await d.run(null, 'select * from public.api_sync_conn_set($1::text::uuid, $2::text, $3::text, $4::text, $5::text::timestamptz)', [uid, c.id, await d.seal(OWN, tok.access), await d.seal(OWN, tok.refresh), tok.expires]);
    if (old?.cipher) await d.unseal(OWN, old.cipher).then((t) => revoke(d, old.client_id, t)).catch(() => false);
  } catch (e) { await revoke(d, c.id, tok.refresh); throw e; }
}

// 断开：库里先删；返回平台一侧有没有确认作废
export async function grDisconnect(d: ApiDeps, uid: string): Promise<boolean> {
  const [old] = await d.run(uid, 'select * from public.api_sync_drop()', []);
  if (!old?.cipher) return true;
  return d.unseal(OWN, old.cipher).then((t) => revoke(d, old.client_id, t)).catch(() => false);
}

// 取一个能用的访问令牌。refused 是平台刚退回来的那一版：换新了再给
export async function grToken(d: ApiDeps, refused?: number): Promise<{ token: string; version: number }> {
  const gone = () => new GrError('auth', '平台授权已失效，请重新连接');
  const open = (c: string) => d.unseal(OWN, c).catch(() => { throw gone(); });
  for (let waited = 0; ; waited += 400) {
    const [g] = await d.run(null, 'select * from public.api_sync_conn_get()', []);
    if (!g || g.status !== 'active') throw gone();
    const version = Number(g.version), left = new Date(g.access_expires_at).getTime() - nowOf(d);
    const usable = left > 0 && (refused === undefined || version > refused);
    if (usable && left > EARLY_MS) return { token: await open(g.access_cipher), version };
    const [l] = await d.run(null, 'select public.api_sync_conn_lock($1::int) as ok', [version]);
    if (!l?.ok) {   // 另一路正在换：旧的还能用就先用，否则等它换好
      if (usable) return { token: await open(g.access_cipher), version };
      if (waited >= WAIT_MS) throw new GrError('net', '等平台换新令牌超时');
      await pause(d, 400);
      continue;
    }
    const failed = (why: string, dead: boolean) => d.run(null, 'select public.api_sync_conn_failed($1::int, $2::text, $3::boolean)', [version, why, dead]);
    const refresh = await open(g.refresh_cipher);
    // 换新加存库是一件事：平台一换，旧的就作废了，所以先存下再用，来访断开了也要存完
    const job = (async () => {
      let r: Reply;
      try { r = await form(d, '/api/mcp/oauth/token', { grant_type: 'refresh_token', refresh_token: refresh, client_id: g.client_id, resource: RESOURCE }); }
      catch (e) { await failed('换新令牌时平台没有响应', false); throw e; }
      const tok = tokens(r, nowOf(d));
      if (!tok) {
        const dead = r.status === 400 || r.status === 401;
        await failed(dead ? '平台不再承认这次授权' : `换新令牌时平台返回 ${r.status}`, dead);
        throw dead ? gone() : new GrError('net', `换新令牌时平台返回 ${r.status}`, r.status);
      }
      const row = [version, await d.seal(OWN, tok.access), tok.refresh ? await d.seal(OWN, tok.refresh) : null, tok.expires];
      for (let i = 0; ; i++) {
        try {
          const [s] = await d.run(null, 'select public.api_sync_conn_refreshed($1::int, $2::text, $3::text, $4::text::timestamptz) as ok', row);
          if (s?.ok) return { token: tok.access, version: version + 1 };
          break;
        } catch (e) { if (i >= 3) throw e; await pause(d, 300 * 2 ** i); }
      }
      // 上一次其实存进去了、只是没收到回话的，库里已是这一版；否则是这会儿断开或重新连接了，新拿到的作废
      const [cur] = await d.run(null, 'select * from public.api_sync_conn_get()', []);
      if (cur && Number(cur.version) === version + 1 && cur.access_cipher === row[1]) return { token: tok.access, version: version + 1 };
      if (tok.refresh) await revoke(d, g.client_id, tok.refresh);
      throw gone();
    })();
    d.later?.(job.catch(() => null));
    try { return await job; }
    catch (e) { if (usable && e instanceof GrError && e.kind === 'net') return { token: await open(g.access_cipher), version }; throw e; }
  }
}

// ---------- 平台的账户接口 ----------
async function v1(d: ApiDeps, method: string, path: string, body?: unknown): Promise<any> {
  const go = (token: string) => http(d, method, path, { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body === undefined ? undefined : JSON.stringify(body));
  let t = await grToken(d), r = await go(t.token);
  if (r.status === 401) { t = await grToken(d, t.version); r = await go(t.token); }   // 401 就是没有执行，换新后可以重发
  if (r.status === 401) throw new GrError('auth', '平台不认这次授权，请重新连接', 401);
  if (r.status < 200 || r.status >= 300) {
    const b = r.body, why = clean(b?.error_description ?? b?.error?.message ?? (typeof b?.error === 'string' ? b.error : null) ?? b?.message);
    throw new GrError('refused', `平台返回 ${r.status}${why ? `：${why}` : ''}`, r.status);
  }
  if (r.body === null && method === 'GET') throw new GrError('net', '平台返回的不是数据');
  return r.body?.data ?? r.body;
}

// limit：null 是不设上限，undefined 是平台没有给出来
export type GrKey = { id: string; name: string; tail: string | null; limit: number | null | undefined; used: number | null; period: string | null };
const cents = (v: number) => Math.round(v * 100) / 100;
const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const usd = (v: unknown) => { const n = num(v); return n === null ? null : cents(n / 100_000); };
export const tailOf = (s: unknown) => (typeof s === 'string' ? s.trim().match(/([A-Za-z0-9_-]{4})$/)?.[1] ?? null : null);
// 平台文档没有逐项写明字段名，按几种可能的写法认；认不出上限的不动它
export function normalizeKey(k: any): GrKey {
  const has = (n: string) => k?.[n] !== undefined, n = num(k?.max_cost_dollars);
  const limit = has('max_cost_milli_cents') ? usd(k.max_cost_milli_cents) : has('effective_limit_milli_cents') ? usd(k.effective_limit_milli_cents) : has('max_cost_dollars') ? (n === null ? null : cents(n)) : undefined;
  const tail = ['tail', 'key_tail', 'last4', 'last_four', 'masked_key', 'key_hint', 'api_key', 'key'].map((x) => tailOf(k?.[x])).find(Boolean) ?? null;
  const spent = num(k?.total_cost_dollars);
  return { id: String(k?.id ?? k?.key_id ?? ''), name: clean(k?.name ?? k?.key_name), tail, limit, period: k?.budget_period ? String(k.budget_period).slice(0, 20) : null,
    used: usd(k?.budget_used_milli_cents ?? k?.total_cost_milli_cents) ?? (spent === null ? null : cents(spent)) };
}
export async function listKeys(d: ApiDeps): Promise<GrKey[]> {
  const b = await v1(d, 'GET', '/api/v1/keys'), raw = Array.isArray(b) ? b : b?.keys ?? b?.items ?? b?.api_keys;
  if (!Array.isArray(raw)) throw new GrError('net', '平台返回的 key 列表看不懂');
  if (!Array.isArray(b) && (b.has_more === true || b.next_cursor)) throw new GrError('net', '平台的 key 列表没有给全');
  return raw.map(normalizeKey).filter((k) => k.id);
}
const putLimit = (d: ApiDeps, id: string, amount: number) => v1(d, 'PUT', `/api/v1/keys/${encodeURIComponent(id)}/limit`, { max_cost_dollars: amount, budget_period: 'lifetime' });
async function createKey(d: ApiDeps, name: string, amount: number, operation: string): Promise<{ id: string; key: string }> {
  const b = await v1(d, 'POST', '/api/v1/keys', { name, max_cost_dollars: amount, operation_id: operation });
  const inner = b?.key && typeof b.key === 'object' ? b.key : null, id = b?.id ?? b?.key_id ?? inner?.id;
  const key = [b?.api_key, b?.key, inner?.api_key, inner?.key].find((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{16,1000}$/.test(x));
  if (!key || id == null || id === '') throw new GrError('refused', '平台建了 key，但没有给出完整的 key');
  return { id: String(id).slice(0, 120), key };
}

// ---------- 怎么办 ----------
export type Unit = { project_id: string; code: string; name: string; has_key: boolean; hint: string | null; key_id: string | null; quota: number; usd: boolean; paused: boolean };
export type Op = { id: string; project_id: string; code: string; name: string; op: 'create' | 'delete' | 'quota'; key_id: string | null; key_tail: string | null; by_hand: boolean; by_person: boolean; paused: boolean; due: boolean };
// 对不上的一个单元。auto：正则自己会办（试看时列出来，开着时是还没办成的），不算「对不上」
export type ItemKind = 'unmatched' | 'higher' | 'period' | 'unknown' | 'currency' | 'taken' | 'unsaved' | 'raise' | 'create' | 'stop';
export type Item = { project_id: string; code: string; name: string; kind: ItemKind; limit?: number | null; quota?: number; tail?: string | null; auto?: boolean };
type Who = { project_id: string; key_id: string | null; tail: string | null };

// 认 key：先按平台编号；没有的按尾号，平台上唯一、没有归别的单元、也没有别的单元同尾号，才算
export function matchKey(w: Who, keys: GrKey[], claimed: Record<string, string>, others: (string | null)[] = []): { key: GrKey; byTail: boolean } | null {
  const byId = w.key_id ? keys.find((k) => k.id === w.key_id) : undefined;
  if (byId) return { key: byId, byTail: false };
  if (!w.tail || others.includes(w.tail)) return null;
  const hit = keys.filter((k) => k.tail === w.tail);
  return hit.length === 1 && (claimed[hit[0].id] ?? w.project_id) === w.project_id ? { key: hit[0], byTail: true } : null;
}
// 上限怎么动：same 不用动；put 设成累计额度；keep 平台上更高，不自动往下调；period 平台上按周期重置；unknown 看不到上限，不动
export function limitMove(key: GrKey, quota: number, byHand: boolean): 'same' | 'put' | 'keep' | 'period' | 'unknown' {
  if (key.limit === undefined) return 'unknown';
  if (key.limit === quota) return !key.period || key.period === 'lifetime' ? 'same' : byHand ? 'put' : 'period';
  return byHand || (key.limit !== null && key.limit < quota) ? 'put' : 'keep';
}
const unitKeyName = (code: string) => `unit-${code}`;
// 平台上已有这个单元的 key：unit-<编号> 本身，或后面带了别的字
export const sameUnit = (name: string, code: string) => { const a = name.trim().toLowerCase(), b = unitKeyName(code).toLowerCase(); return a === b || a.startsWith(`${b}-`); };
const money = (v: number | null | undefined) => (v === null ? '不限' : v === undefined ? '未知' : `$${v.toFixed(2)}`);

// ---------- 一轮 ----------
type Begin = { mode: 'off' | 'shadow' | 'on'; busy?: boolean; connected?: boolean; units?: Unit[]; claimed?: Record<string, string>; ops?: Op[]; made?: string[]; resource?: { id: string; usd: boolean; due: boolean } | null };
type Call = (sql: string, p?: unknown[]) => Promise<any>;
type End = (ok: boolean, result: string, items?: Item[] | null, keys?: GrKey[] | null, hold?: number | null) => Promise<string>;

export async function apiSync(d: ApiDeps): Promise<string> {
  const one: Call = async (sql, p = []) => { const [r] = await d.run(null, `select public.${sql} as r`, p); return r?.r; };
  const got = await one('api_sync_begin()'), b: Begin = typeof got === 'string' ? JSON.parse(got) : got;
  if (!b || b.mode === 'off') return 'off';
  if (b.busy) return 'busy';
  if (!b.connected) return 'not_connected';
  const end: End = async (ok, result, items = null, keys = null, hold = null) => {
    await one('api_sync_end($1::text, $2::boolean, $3::text, $4::text::jsonb, $5::text::jsonb, $6::int, $7::int)', [b.mode, ok, result, items && JSON.stringify(items),
      keys && JSON.stringify(keys.map(({ id, name, tail, limit, used }) => ({ id, name, tail, limit: limit ?? null, used }))), (items ?? []).filter((x) => !x.auto).length, hold]);
    return result;
  };
  try { return await round(d, b, one, end); }
  catch (e) {
    if (e instanceof GrError && e.kind === 'auth') return end(false, e.message);
    await end(false, '正则这边出错，稍后再试').catch(() => null);
    throw e;
  }
}

async function round(d: ApiDeps, b: Begin, one: Call, end: End): Promise<string> {
  const live = b.mode === 'on', claimed: Record<string, string> = { ...(b.claimed ?? {}) };
  const units = (b.units ?? []).map((u) => ({ ...u, quota: cents(Number(u.quota)) })), unitOf = new Map(units.map((u) => [u.project_id, u]));
  const ops = (b.ops ?? []).filter((o) => o.op === 'delete' || !o.paused), due = ops.filter((o) => o.due);
  const finish = (o: Op, ok: boolean, note: string, quota: number | null = null): Promise<boolean> =>
    one('api_sync_finish($1::text::uuid, $2::boolean, $3::text, $4::text::numeric)', [o.id, ok, note, quota === null ? null : String(quota)]);
  const retry = (o: Op, e: GrError) => one('api_sync_retry($1::text::uuid, $2::text)', [o.id, e.message]);
  const soft = (e: unknown): GrError => { if (e instanceof GrError && e.kind !== 'auth') return e; throw e; };   // 平台的毛病留着再试，其余照抛
  const items: Item[] = [];
  const list = (u: { project_id: string; code: string; name: string }, kind: ItemKind, more: Partial<Item> = {}) => { items.push({ project_id: u.project_id, code: u.code, name: u.name, kind, ...more }); };
  let acted = 0, trouble = '', remark = '';

  let keys: GrKey[];
  try { keys = await listKeys(d); }
  catch (e) {
    const g = soft(e);
    if (live) for (const o of due) await retry(o, g);
    return end(false, `没有读到平台上的 key：${g.message}`);
  }
  if (!keys.length && units.some((u) => u.has_key)) return end(false, '平台返回的 key 列表是空的，这一轮什么都没有办', null, null, 30);
  const find = (w: Who) => matchKey(w, keys, claimed, units.filter((u) => u.has_key && u.project_id !== w.project_id).map((u) => tailOf(u.hint)));

  // 已经建好、加密存着的新 key 登记进中台；登记不进去的留着，下一轮接着办
  const fresh = new Set<string>();   // 这一轮登记过的单元：库里的 key 已变，本轮不再比
  const store = async (pid: string) => {
    fresh.add(pid);
    try { if (await one('api_sync_store($1::text::uuid)', [pid]) === 'stored') acted++; }
    catch (e: any) {
      console.error('登记新 key 没有成功', e?.code ?? e?.name);
      await one('api_sync_store_failed($1::text::uuid)', [pid]).catch(() => null);
      const u = unitOf.get(pid); if (u) list(u, 'unsaved');
      trouble = '有新建的 key 还没有登记进来，下一轮接着办';
    }
  };
  if (live) for (const pid of b.made ?? []) await store(pid);

  const stop = async (o: Op) => {
    if (!o.by_person) { if (live) await finish(o, false, '不是有人发起的停用，没有办'); return; }
    const tail = tailOf(o.key_tail), m = find({ project_id: o.project_id, key_id: o.key_id, tail });
    if (!live) { list(o, m ? 'stop' : 'unmatched', m ? { tail: m.key.tail, auto: true } : { tail }); return; }
    if (m && (claimed[m.key.id] ?? o.project_id) !== o.project_id) { await finish(o, false, '平台上的这把 key 现在归别的研究单元，没有停用'); return; }
    if (!m) { await (o.key_id ? finish(o, true, '平台上已经没有这把 key') : finish(o, false, `平台上认不出是哪一把 key（尾号 ${tail ?? '没有记下'}），请到平台上停用`)); return; }
    if (m.key.limit == null || m.key.limit > STOP_LIMIT) { await putLimit(d, m.key.id, STOP_LIMIT); m.key.limit = STOP_LIMIT; }
    if (await finish(o, true, `已停用：上限设成 $${STOP_LIMIT}，不能再用。key 还留在平台上，可以到平台上删掉`)) acted++;
  };

  const create = async (o: Op, u: Unit) => {
    const mine = keys.filter((k) => sameUnit(k.name, u.code)), name = unitKeyName(u.code);
    if (!live) { list(u, mine.length ? 'taken' : 'create', { quota: u.quota, tail: mine[0]?.tail ?? null, ...(mine.length ? {} : { auto: true }) }); return; }
    if (u.has_key) { await finish(o, false, '这个研究单元在中台已有 key，没有再建'); return; }
    if (u.quota < STOP_LIMIT) { await finish(o, false, '这个研究单元没有额度，没有建'); return; }
    const [c] = await d.run(null, 'select * from public.api_sync_claim($1::text::uuid, $2::text::numeric)', [o.id, String(u.quota)]);
    if (!c) return;
    // 平台上已有这个单元的 key：只有上一次请平台建、没收到回话的，才用原来的编号再问一次
    if (mine.length && (c.fresh || c.old || mine.length > 1 || mine[0].name.toLowerCase() !== name.toLowerCase())) {
      await one('api_sync_unclaim($1::text::uuid)', [u.project_id]);
      await finish(o, false, `平台上已有 ${mine[0].name}（尾号 ${mine[0].tail ?? '未知'}），没有再建。要重建请先在平台上删掉它`);
      return;
    }
    let made: { id: string; key: string };
    try { made = await createKey(d, name, Number(c.amount), c.operation_id); }
    catch (e) {
      if (e instanceof GrError && e.kind === 'refused') {
        await one('api_sync_unclaim($1::text::uuid)', [u.project_id]);
        if (!e.status) { await finish(o, false, `${e.message}。请到平台上查看 ${name}，再在这里保存`); return; }
      }
      throw e;
    }
    const tail = made.key.slice(-4);
    await one('api_sync_made($1::text::uuid, $2::text, $3::text, $4::text)', [u.project_id, made.id, await d.seal(`unit:${u.project_id}`, made.key), `${made.key.slice(0, 3)}…${tail}`]);
    claimed[made.id] = u.project_id;
    await store(u.project_id);
  };

  const quota = async (o: Op, u: Unit) => {
    if (!live) return;   // 试看时下面逐个比对会列出来
    const m = u.has_key ? find({ project_id: u.project_id, key_id: u.key_id, tail: tailOf(u.hint) }) : null;
    if (!m) { await finish(o, false, `平台上认不出这个单元的 key（尾号 ${tailOf(u.hint) ?? '没有记下'}），请在「自动对账」里指定是哪一把`); return; }
    const was = m.key.limit, move = limitMove(m.key, u.quota, o.by_hand);
    if (move === 'unknown') { await finish(o, false, '平台没有给出这把 key 现在的上限，没有改'); return; }
    if (move === 'put') { await putLimit(d, m.key.id, u.quota); m.key.limit = u.quota; m.key.period = 'lifetime'; }
    const text = { put: `上限从 ${money(was)} 改到 ${money(u.quota)}`, same: `上限已是 ${money(u.quota)}`, period: '平台上的上限按周期重置，没有自动改',
      keep: `平台上的上限是 ${money(was)}，高于累计额度 ${money(u.quota)}，没有自动调低` }[move];
    if (await finish(o, true, text, u.quota)) acted++;
  };

  for (const o of due) {
    if (o.op !== 'delete' && fresh.has(o.project_id)) continue;
    const u = unitOf.get(o.project_id);
    try {
      if (o.op === 'delete') await stop(o);
      else if (!u) { if (live) await finish(o, false, '研究单元已停用或没有额度'); }
      else if (!u.usd) { if (live) await finish(o, false, '这个单元的额度不是美元计价，平台的上限只能按美元设，请手工办理'); else if (!u.has_key) list(u, 'currency'); }
      else if (o.op === 'create') await create(o, u);
      else await quota(o, u);
    } catch (e) { const g = soft(e); if (live) await retry(o, g); trouble = g.message; }
  }

  // 逐个比对：按尾号认出来的存下编号，低了的往上调，其余只列出来
  const waiting = new Set(ops.map((o) => o.project_id)), taken = new Set(Object.keys(claimed));
  for (const u of units) {
    if (u.paused || fresh.has(u.project_id)) continue;
    if (!u.has_key) {
      if (live || waiting.has(u.project_id)) continue;
      const had = keys.find((k) => sameUnit(k.name, u.code));
      list(u, !u.usd ? 'currency' : had ? 'taken' : 'create', { quota: u.quota, tail: had?.tail ?? null, ...(u.usd && !had ? { auto: true } : {}) });
      continue;
    }
    const tail = tailOf(u.hint), m = find({ project_id: u.project_id, key_id: u.key_id, tail });
    if (!m) { list(u, 'unmatched', { tail, quota: u.quota }); continue; }
    taken.add(m.key.id);
    if (m.byTail && live) { await one('api_sync_matched($1::text::uuid, $2::text)', [u.project_id, m.key.id]); claimed[m.key.id] = u.project_id; }
    if (!(u.quota > 0)) continue;   // 手工保存的 key，没有换过额度：上限不归这里管
    if (!u.usd) { list(u, 'currency'); continue; }
    const move = limitMove(m.key, u.quota, false), at = { limit: m.key.limit ?? null, quota: u.quota };
    if (move === 'same') continue;
    if (move !== 'put') { list(u, move === 'keep' ? 'higher' : move, at); continue; }
    if (!live || waiting.has(u.project_id)) { list(u, 'raise', { ...at, auto: true }); continue; }   // 有单子在等的由单子办
    try { await putLimit(d, m.key.id, u.quota); acted++; }
    catch (e) { trouble = soft(e).message; list(u, 'raise', { ...at, auto: true }); }
  }

  // 余额一天一次，取不到的过一小时再试，不影响别的
  if (live && b.resource?.usd && b.resource.due) {
    try {
      const r = await v1(d, 'GET', '/api/v1/balance'), v = usd((r?.balance && typeof r.balance === 'object' ? r.balance : r)?.balance_milli_cents);
      if (v !== null && v >= 0) await one('api_sync_balance($1::text::uuid, $2::text::numeric)', [b.resource.id, String(v)]);
      else remark = '平台没有给出余额';
    } catch (e) { trouble ||= `没有读到余额：${soft(e).message}`; }
  }

  const open = items.filter((x) => !x.auto).length;
  return end(!trouble, [`核对了 ${units.filter((u) => u.has_key && !u.paused).length} 把 key`, acted > 0 && `办了 ${acted} 件`, open > 0 ? `${open} 个单元对不上` : '都对得上', trouble, remark].filter(Boolean).join('，'),
    items, keys.filter((k) => !taken.has(k.id)));
}
