// 自建服务的平台层：对外地址、Cookie、页面兜底、本机转发、公网转发 Worker 到服务的整条路、定时任务不叠跑。不连数据库。
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveOrigin, rewriteRequest, fixCookies } from '../src/origin.ts';
import { staticSite } from '../src/static.ts';
import { httpFetcher, loadConfig } from '../src/platform.ts';
import { startCron } from '../src/cron.ts';
import { createApp } from '../src/main.ts';
import proxy, { relay, RELAY } from '../../worker/src/nas-proxy.ts';
import { grFetch } from '../../worker/src/api-sync.ts';
import net from 'node:net';
import { wsUpgrade } from '../src/ws.ts';

let n = 0;
const t = async (name: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log('ok', name); };
const SECRET = 'test-proxy-secret-not-real';

await t('公网：口令对上才信 X-Forwarded-Host', () => {
  const h = { 'x-zhengze-proxy': SECRET, 'x-forwarded-host': 'clain-finance.pages.dev', 'x-forwarded-proto': 'https', host: '127.0.0.1:8787' };
  assert.deepEqual(resolveOrigin(new Request('http://127.0.0.1:8787/x', { headers: h }), { proxySecret: SECRET, lanOrigins: ['http://10.0.0.5:8787'] }),
    { origin: 'https://clain-finance.pages.dev', secure: true, via: 'proxy' });
  // 口令不对：按 Host 算，本机放行
  const bad = resolveOrigin(new Request('http://127.0.0.1:8787/x', { headers: { ...h, 'x-zhengze-proxy': 'wrong' } }), { proxySecret: SECRET, lanOrigins: ['http://10.0.0.5:8787'] });
  assert.equal(bad?.origin, 'http://127.0.0.1:8787');
  assert.equal(bad?.via, 'lan');
});
await t('中转 GreatRouter：口令、地址、方法、请求头都收紧，正则那边的地址换得对', async () => {
  const seen: { url: string; init: any }[] = [], out = async (url: string, init: any) => { seen.push({ url, init }); return new Response('{"ok":1}', { status: 201, headers: { 'content-type': 'application/json', 'set-cookie': 'a=1' } }); };
  const at = `https://zhengze.example${RELAY}`, ask = (p: string, init: any = {}, key = SECRET) => relay(new Request(at + p, { ...init, headers: { 'x-zhengze-relay': key, ...init.headers } }), SECRET, out);
  assert.equal((await ask('/api/v1/keys', {}, 'wrong')).status, 404);
  assert.equal((await relay(new Request(`${at}/api/v1/keys`), SECRET, out)).status, 404);
  assert.equal((await relay(new Request(`${at}/api/v1/keys`, { headers: { 'x-zhengze-relay': '' } }), '', out)).status, 404);
  for (const p of ['/', '/api/mcp', '/api/mcp/oauth/authorize', '/login', '/api/v1/../admin', '/api/v1/%2e%2e/admin', '//evil.example/api/v1/keys']) assert.equal((await ask(p)).status, 403, p);
  assert.equal((await ask('/api/v1/keys', { method: 'DELETE' })).status, 403);
  assert.equal(seen.length, 0);
  // 经 grFetch 发出去，再由中转收下：到平台的地址、正文、请求头
  const go = grFetch({ url: at, secret: SECRET }, (u, i) => relay(new Request(u, { ...i, headers: { ...(i.headers as any), cookie: 's=1', 'x-other': '1' } }), SECRET, out));
  const r = await go('https://www.greatrouter.com/api/v1/keys/k%201/limit?x=1', { method: 'PUT', headers: { authorization: 'Bearer fake', 'content-type': 'application/json' }, body: '{"a":1}' });
  assert.equal(r.status, 201); assert.equal(r.headers.get('set-cookie'), null); assert.equal(await r.text(), '{"ok":1}');
  assert.equal(seen[0].url, 'https://www.greatrouter.com/api/v1/keys/k%201/limit?x=1');
  assert.deepEqual([...seen[0].init.headers.keys()].sort(), ['authorization', 'content-type']);
  assert.equal(new TextDecoder().decode(seen[0].init.body), '{"a":1}');
  assert.equal((await relay(new Request(`${at}/api/v1/keys`, { headers: { 'x-zhengze-relay': SECRET } }), SECRET, async () => { throw new Error('x'); })).status, 504);
  // 别的网址不带口令；没有中转的直连
  let h: any = null; await grFetch({ url: at, secret: SECRET }, async (u, i) => { h = [u, i]; return new Response(''); })('https://www.greatrouter.com.evil.example/', { headers: {} });
  assert.deepEqual(h, ['https://www.greatrouter.com.evil.example/', { headers: {} }]);
  // 公网入口认得这条路，不转给 NAS
  let nas = 0; const env = { PROXY_SECRET: SECRET, ZHENGZE: { fetch: async () => { nas++; return new Response(''); } } };
  assert.equal((await proxy.fetch(new Request(`${at}/api/v1/keys`), env)).status, 404); assert.equal(nas, 0);
  const base = { ZHENGZE_DB_URL: 'postgres://x', SESSION_SECRET: 's' } as any;
  assert.deepEqual((loadConfig({ ...base, PROXY_SECRET: SECRET }).env as any).GR_RELAY, { url: `https://clain-finance.pages.dev${RELAY}`, secret: SECRET });
  assert.equal((loadConfig(base).env as any).GR_RELAY, undefined); assert.equal((loadConfig({ ...base, PROXY_SECRET: SECRET, GR_RELAY: 'off' }).env as any).GR_RELAY, undefined);
});
await t('内网：按名单', () => {
  const o = { proxySecret: SECRET, lanOrigins: ['http://10.0.0.5:8787'] };
  assert.equal(resolveOrigin(new Request('http://10.0.0.5:8787/', { headers: { host: '10.0.0.5:8787' } }), o)?.origin, 'http://10.0.0.5:8787');
  assert.equal(resolveOrigin(new Request('http://10.0.0.5:8787/', { headers: { host: 'evil.example:8787' } }), o), null);
  assert.equal(resolveOrigin(new Request('http://x/', { headers: { host: 'evil.example' } }), { lanOrigins: [] })?.origin, 'http://evil.example');
});
await t('改写请求：换成对外地址，去掉口令', () => {
  const r = rewriteRequest(new Request('http://127.0.0.1:8787/api/v/me?a=1', { headers: { 'x-zhengze-proxy': SECRET } }), { origin: 'https://clain-finance.pages.dev', secure: true, via: 'proxy' });
  assert.equal(r.url, 'https://clain-finance.pages.dev/api/v/me?a=1');
  assert.equal(r.headers.get('x-zhengze-proxy'), null);
});
await t('内网 http 下 Cookie 去掉 Secure，公网照原样', () => {
  const h = new Headers(); h.append('set-cookie', 'fp_session=a; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=10'); h.append('set-cookie', 'fp_to=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
  const lan = fixCookies(new Response(null, { headers: h }), { origin: 'http://10.0.0.5:8787', secure: false, via: 'lan' });
  assert.deepEqual(lan.headers.getSetCookie(), ['fp_session=a; Path=/; HttpOnly; SameSite=Lax; Max-Age=10', 'fp_to=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0']);
  const pub = fixCookies(new Response(null, { headers: h }), { origin: 'https://clain-finance.pages.dev', secure: true, via: 'proxy' });
  assert.equal(pub.headers.getSetCookie()[0].includes('Secure'), true);
});

const dist = mkdtempSync(path.join(tmpdir(), 'zz-dist-'));
writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>正则</title>');
mkdirSync(path.join(dist, 'assets')); writeFileSync(path.join(dist, 'assets', 'a-123.js'), 'console.log(1)');
writeFileSync(path.join(dist, 'manifest.webmanifest'), '{}');
await t('页面：文件原样给，前端路由回 index.html，缺的分包 404', async () => {
  const site = staticSite(dist);
  const a = await site('/assets/a-123.js', 'GET');
  assert.equal(a.status, 200); assert.match(a.headers.get('cache-control')!, /immutable/);
  const r = await site('/unit/mine/biweekly', 'GET');
  assert.equal(r.status, 200); assert.match(await r.text(), /正则/); assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal((await site('/assets/old-999.js', 'GET')).status, 404);
  assert.doesNotMatch(await (await site('/../../../../etc/passwd', 'GET')).text(), /root:/);
  assert.equal((await site('/manifest.webmanifest', 'GET')).headers.get('content-type'), 'application/manifest+json; charset=utf-8');
});

// 假的 Aldine：回显 Host、方法、请求体，发两个 Cookie
const seen: { host?: string; body?: string; cookie?: string }[] = [];
const aldine = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
    seen.push({ host: req.headers.host, body: b, cookie: req.headers.cookie });
    res.setHeader('set-cookie', ['aldine_session=x; Path=/', 'aldine_oauth_state=y; Path=/']);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ path: req.url, method: req.method }));
  });
});
await new Promise<void>((ok) => aldine.listen(0, '127.0.0.1', ok));
const aport = (aldine.address() as any).port;
await t('脚本只压一次：解开与原文相同，不收 gzip 的照给原文', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs'); const { gunzipSync } = await import('node:zlib'); const os = await import('node:os');
  const d = mkdtempSync(os.tmpdir() + '/zz-'); mkdirSync(d + '/assets'); writeFileSync(d + '/index.html', 'x'); writeFileSync(d + '/assets/a.js', 'const a = 1;'.repeat(500));
  const { staticSite } = await import('../src/static.ts'); const go = staticSite(d);
  const [one, two] = await Promise.all([go('/assets/a.js', 'GET', 'br, gzip'), go('/assets/a.js', 'GET', 'gzip')]);
  for (const r of [one, two]) { assert.equal(r.headers.get('content-encoding'), 'gzip'); assert.match(r.headers.get('cache-control')!, /immutable/); assert.equal(gunzipSync(Buffer.from(await r.arrayBuffer())).toString(), 'const a = 1;'.repeat(500)); }
  for (const enc of ['', 'gzip;q=0', 'br']) { const r = await go('/assets/a.js', 'GET', enc); assert.equal(r.headers.get('content-encoding'), null); assert.equal((await r.text()).length, 6000); }
  assert.equal((await go('/people', 'GET', 'gzip')).headers.get('content-encoding'), null);
});
await t('本机转发：保留 Host、路径、请求体，多个 Set-Cookie 原样', async () => {
  const f = httpFetcher(`http://127.0.0.1:${aport}`);
  const res = await f.fetch(new Request('http://clain-finance.pages.dev/nas/aldine/api/x?y=1', { method: 'POST', body: 'hello', headers: { connection: 'keep-alive' } }));
  assert.deepEqual(await res.json(), { path: '/nas/aldine/api/x?y=1', method: 'POST' });
  assert.equal(res.headers.getSetCookie().length, 2);
  assert.equal(seen.at(-1)!.host, 'clain-finance.pages.dev');
  assert.equal(seen.at(-1)!.body, 'hello');
});

// 整条路：转发 Worker → 服务（Hono）→ 业务代码。不连库的几个接口：OIDC 发现文档、飞书登录入口
const cfg = loadConfig({ ZHENGZE_DB_URL: 'postgres://nobody@127.0.0.1:1/none', SESSION_SECRET: 'test-session-secret-not-real', PROXY_SECRET: SECRET,
  LAN_ORIGINS: 'http://10.0.0.5:8787', SITE_ORIGIN: 'https://clain-finance.pages.dev', FEISHU_APP_ID: 'test_app', ALDINE_URL: `http://127.0.0.1:${aport}`, NAS_TEST_URL: 'off', WEB_DIST: dist } as any);
const app = createApp(cfg);
const vpc = { fetch: async (r: Request) => app.fetch(new Request(r.url.replace(/^http:\/\/[^/]+/, 'http://127.0.0.1:8787'), r)) };
await t('公网经转发 Worker：登录回调地址按对外地址算', async () => {
  const res = await proxy.fetch(new Request('https://clain-finance.pages.dev/auth/feishu/login?to=/unit/mine'), { ZHENGZE: vpc, PROXY_SECRET: SECRET });
  assert.equal(res.status, 302);
  assert.match(decodeURIComponent(res.headers.get('location')!), /redirect_uri=https:\/\/clain-finance\.pages\.dev\/auth\/feishu\/callback/);
  assert.ok(res.headers.getSetCookie().every((c) => /Secure/.test(c)));
});
await t('内网直连：登录回调用内网地址，Cookie 不带 Secure', async () => {
  const res = await app.fetch(new Request('http://10.0.0.5:8787/auth/feishu/login', { headers: { host: '10.0.0.5:8787' } }));
  assert.equal(res.status, 302);
  assert.match(decodeURIComponent(res.headers.get('location')!), /redirect_uri=http:\/\/10\.0\.0\.5:8787\/auth\/feishu\/callback/);
  assert.ok(res.headers.getSetCookie().length > 0 && res.headers.getSetCookie().every((c) => !/Secure/.test(c)));
});
await t('OIDC：issuer 是对外地址，Aldine 回调也认内网地址', async () => {
  const res = await app.fetch(new Request('http://10.0.0.5:8787/oidc/.well-known/openid-configuration', { headers: { host: '10.0.0.5:8787' } }));
  const d = await res.json() as any;
  assert.equal(d.issuer, 'https://clain-finance.pages.dev/oidc');
  const { OIDC_CLIENTS } = await import('../../worker/src/index.ts');
  assert.deepEqual(OIDC_CLIENTS.aldine.redirectUris, ['https://clain-finance.pages.dev/nas/aldine/api/auth/oauth/oidc/callback', 'http://10.0.0.5:8787/nas/aldine/api/auth/oauth/oidc/callback']);
});
await t('名单外的 Host 拒绝；页面路径回 index.html', async () => {
  assert.equal((await app.fetch(new Request('http://x/', { headers: { host: 'evil.example' } }))).status, 421);
  const r = await app.fetch(new Request('http://10.0.0.5:8787/account', { headers: { host: '10.0.0.5:8787' } }));
  assert.match(await r.text(), /正则/);
});
await t('转发 Worker：服务连不上时给提示页', async () => {
  const res = await proxy.fetch(new Request('https://clain-finance.pages.dev/', { headers: { accept: 'text/html' } }), { ZHENGZE: { fetch: () => Promise.reject(new Error('down')) }, PROXY_SECRET: SECRET });
  assert.equal(res.status, 503); assert.match(await res.text(), /正则暂时打不开/);
});
await t('定时任务：上一轮没跑完不叠着跑', async () => {
  let runs = 0, release!: () => void;
  const quiet = { log() {}, warn() {}, error() {} } as any;
  const c = startCron(() => { runs++; return new Promise<void>((ok) => { release = ok; }); }, 60_000, quiet);
  const first = c.runNow(); await c.runNow();
  assert.equal(runs, 1);
  release(); await first; c.stop();
});

await t('WebSocket：/nas/aldine 下登录了才接到 Aldine，正则 Cookie 和转发口令不带过去', async () => {
  // 假 Aldine：收到升级请求回 101，记下请求头，之后原样回显
  let seen = '';
  const fake = net.createServer((s) => {
    let buf = '';
    const onData = (d: Buffer) => {
      buf += d.toString('latin1');
      const i = buf.indexOf('\r\n\r\n'); if (i < 0) return;
      seen = buf.slice(0, i); s.off('data', onData);
      s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
      const rest = buf.slice(i + 4); if (rest) s.write(rest);
      s.on('data', (x) => s.write(x));
    };
    s.on('data', onData);
  });
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', ok));
  const fport = (fake.address() as net.AddressInfo).port;
  const srv = http.createServer((_q, r) => r.end());
  srv.on('upgrade', wsUpgrade({ aldine: `http://127.0.0.1:${fport}`, proxySecret: SECRET, lanOrigins: [], allowed: async (r) => (r.headers.get('cookie') ?? '').includes('fp_session=good') }));
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const port = (srv.address() as net.AddressInfo).port;
  const talk = (p: string, cookie: string, extra = '') => new Promise<string>((ok) => {
    const c = net.connect(port, '127.0.0.1', () => c.write(`GET ${p} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Zhengze-Proxy: ${SECRET}\r\nX-Forwarded-Host: clain-finance.pages.dev\r\nCookie: ${cookie}\r\n\r\n${extra}`));
    let got = ''; c.on('data', (d) => { got += d; if (got.includes('ping') || /^HTTP\/1.1 [45]/.test(got)) { c.destroy(); ok(got); } });
    c.on('close', () => ok(got)); setTimeout(() => { c.destroy(); ok(got); }, 2000);
  });
  assert.match(await talk('/nas/aldine/ws', 'fp_session=bad'), /^HTTP\/1.1 401/);
  assert.match(await talk('/api/x', 'fp_session=good'), /^HTTP\/1.1 404/);
  const ok = await talk('/nas/aldine/ws/p1', 'fp_session=good; aldine_sid=abc', 'ping');
  assert.match(ok, /^HTTP\/1.1 101/); assert.match(ok, /ping/);
  assert.match(seen, /^GET \/nas\/aldine\/ws\/p1 HTTP\/1.1/);
  assert.match(seen, /Host: clain-finance\.pages\.dev/);
  assert.match(seen, /Cookie: aldine_sid=abc/);
  assert.doesNotMatch(seen, /fp_session|x-zhengze-proxy|X-Zhengze-Proxy/i);
  srv.close(); fake.close();
});
await t('转发 Worker：脚本和页面外壳在边上留一份，接口不留；刷新到 NAS 取；缓存出错照常取', async () => {
  const { edge } = await import('../../worker/src/nas-proxy.ts');
  const kept = new Map<string, Response>(); let hits = 0;
  const cache = { match: async (k: string) => kept.get(k)?.clone(), put: async (k: string, r: Response) => { kept.set(k, r); } };
  const load = (h: Record<string, string>, body = 'x', status = 200) => async () => { hits++; return new Response(body, { status, headers: h }); };
  const long = { 'cache-control': 'public, max-age=31536000, immutable' }, html = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' };
  const get = (p: string, l: () => Promise<Response>, init?: RequestInit) => edge(new Request('https://x.test' + p, init), l, undefined, cache);
  const page = { headers: { accept: 'text/html' } };
  await get('/assets/a-1.js', load(long)); assert.equal(await (await get('/assets/a-1.js', load(long))).text(), 'x'); assert.equal(hits, 1);
  await get('/api/v/me', load(html), page); await get('/auth/feishu/login', load(html), page); await get('/nas/aldine', load(html), page); await get('/assets/b.js', load({}, 'x', 404)); await get('/assets/c.js', load({ ...long, 'set-cookie': 'a=1' }));
  await get('/people', load(html, 'x', 503), page); await get('/people', load({ ...html, 'set-cookie': 'a=1' }), page);
  assert.deepEqual([...kept.keys()], ['https://x.test/assets/a-1.js']);
  await get('/people', load(html, '旧'), page); hits = 0;
  const again = await get('/people/1/leave?x=1', load(html, '新'), page);
  assert.equal(await again.text(), '旧'); assert.equal(again.headers.get('cache-control'), 'no-cache'); assert.equal(hits, 0);
  assert.equal(await (await get('/people', load(html, '新'), { headers: { accept: 'text/html', 'cache-control': 'max-age=0' } })).text(), '新');
  assert.equal(await (await get('/', load(html, '更新'), page)).text(), '新');
  const bad = { match: async () => { throw new Error('x'); }, put: async () => { throw new Error('x'); } };
  for (const p of ['/assets/d.js', '/people']) assert.equal((await edge(new Request('https://x.test' + p, page), load({ ...long, ...html }), undefined, bad)).status, 200);
});
aldine.close();
console.log(`server: ${n} 项通过`);
process.exit(0);

