// 切换到 NAS 之后的公网入口：clain-finance.pages.dev → pages/site/_worker.js →（服务绑定）→ 本 Worker →（Workers VPC 服务，经隧道）→ NAS 上的正则服务。
// 另替 NAS 转发对 GreatRouter 的请求（见 relay）。
// 只转发，不碰数据库、不跑定时任务（定时任务在 NAS 上的服务里）。部署：npx wrangler deploy -c wrangler.nas-proxy.toml（见 docs/nas-deploy.md）
// 请求的地址不改：转给 NAS 时带上原来的主机名和协议（X-Forwarded-Host / -Proto），NAS 上的服务凭 PROXY_SECRET 才信这两个头，
// 登录回调、来源校验、OIDC 和 Cookie 都按 clain-finance.pages.dev 算，与现在一样。
export interface ProxyEnv {
  ZHENGZE: { fetch(req: Request): Promise<Response> };   // VPC 服务：NAS 本机的正则服务端口
  PROXY_SECRET: string;                                  // 与 NAS 上 secrets.env 的 PROXY_SECRET 相同
}

// 代 NAS 去访问 GreatRouter：NAS 所在的网络连不上它（别的境外站点都通），所以经这里转一道。
// 只认 NAS 带来的转发口令，只通这一个网站上对账要用的几个地址，只带三个请求头；不缓存、不记内容。
export const RELAY = '/_relay/greatrouter';
const GR = 'https://www.greatrouter.com', GR_PATH = /^\/api\/(v1\/[\w./%~-]+|mcp\/oauth\/(register|token|revoke))$/;
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; };
const say = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export async function relay(req: Request, secret: string, go: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i)): Promise<Response> {
  const url = new URL(req.url), path = url.pathname.slice(RELAY.length);
  if (!secret || !same(req.headers.get('x-zhengze-relay') ?? '', secret)) return say(404, '没有这个地址');
  if (!GR_PATH.test(path) || !['GET', 'POST', 'PUT', 'PATCH'].includes(req.method)) return say(403, '中转只通对账要用的地址');
  const h = new Headers();
  for (const k of ['accept', 'content-type', 'authorization']) { const v = req.headers.get(k); if (v) h.set(k, v); }
  try {
    const res = await go(`${GR}${path}${url.search}`, { method: req.method, headers: h, redirect: 'manual', body: req.method === 'GET' ? undefined : await req.arrayBuffer(), signal: AbortSignal.timeout(18_000) });
    return new Response(res.body, { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? 'application/octet-stream', 'cache-control': 'no-store' } });
  } catch { return say(504, '连不上平台'); }
}

const DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 530]);

export function forward(req: Request, env: ProxyEnv): Request {
  const url = new URL(req.url);
  const h = new Headers(req.headers);
  h.set('x-zhengze-proxy', env.PROXY_SECRET);
  h.set('x-forwarded-host', url.host);
  h.set('x-forwarded-proto', url.protocol.replace(':', ''));
  const ip = req.headers.get('cf-connecting-ip');
  if (ip) h.set('x-forwarded-for', ip);
  // 隧道到 NAS 这一段走 http（登记的是 http 端口）
  const to = new URL(url.pathname + url.search, `http://${url.host}`);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(to.toString(), { method: req.method, headers: h, body: hasBody ? req.body : null, redirect: 'manual' });
}

const downPage = (detail: string) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>正则暂时打不开</title>
<body style="font:15px/1.7 system-ui,sans-serif;max-width:560px;margin:12vh auto;padding:0 20px;color:#1d1d1f"><h2 style="color:#b8442a">正则暂时打不开</h2>
<p>正则服务器（中心 NAS）现在连不上，可能在重启或网络中断。请过几分钟再试；在中心内网的，可以直接用内网地址打开。</p>
<p style="color:#888;font-size:13px">${detail}</p></body>`,
  { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '60' } });

// 两样东西在 Cloudflare 边上留一份，不必每人每次都经隧道到 NAS 取（一次来回约 0.7 秒）：
//   一、脚本和样式（/assets/ 下，文件名带内容摘要，内容永远不变）；
//   二、页面外壳 index.html（各地址都是同一份，里面没有任何数据）：先给边上这份，超过 30 秒的同时在后台换新的。
//       发新版后头一次打开可能还是旧外壳；旧脚本已经不在的，页面自己刷新一次（web/scripts/first-load.mjs），刷新一律到 NAS 取。
// 接口、登录、文件下载都不存。缓存的键只用地址，不带任何请求头。缓存出错就照常去 NAS 取
type Ctx = { waitUntil(p: Promise<unknown>): void };
type EdgeCache = { match(k: string): Promise<Response | undefined>; put(k: string, r: Response): Promise<void> };
const SERVER_PATH = /^\/(api|auth|oidc|mcp|feishu|github|nas|public|health|demo|_live|\.well-known)(\/|$)/;   // 与 server/src/main.ts 的 API_PATH 一致，另加探针和演示
const SHELL_FRESH = 30_000;
export async function edge(req: Request, load: () => Promise<Response>, ctx?: Ctx, cache = (globalThis as { caches?: { default?: EdgeCache } }).caches?.default): Promise<Response> {
  const url = new URL(req.url), later = async (p: Promise<unknown>) => { const q = p.catch(() => {}); if (ctx) ctx.waitUntil(q); else await q; };
  if (!cache || req.method !== 'GET' || req.headers.has('range')) return load();
  if (/^\/assets\/[\w.-]+$/.test(url.pathname) && !url.search) {
    const key = `${url.origin}${url.pathname}`;
    const hit = await cache.match(key).catch(() => undefined);
    if (hit) return hit;
    const res = await load();
    if (res.status === 200 && (res.headers.get('cache-control') ?? '').includes('immutable') && !res.headers.has('set-cookie')) await later(cache.put(key, res.clone()));
    return res;
  }
  // 只认浏览器打开页面的请求；带扩展名的是文件，不是页面
  if (SERVER_PATH.test(url.pathname) || /\.[a-z0-9]{1,12}$/i.test(url.pathname) || !(req.headers.get('accept') ?? '').includes('text/html')) return load();
  const key = `${url.origin}/__shell`;
  const fresh = async () => {
    const res = await load();
    if (res.status === 200 && (res.headers.get('content-type') ?? '').startsWith('text/html') && !res.headers.has('set-cookie')) {
      const h = new Headers(res.headers); h.set('cache-control', 'public, max-age=86400'); h.set('x-shell-at', String(Date.now()));
      await later(cache.put(key, new Response(res.clone().body, { status: 200, headers: h })));
    }
    return res;
  };
  if (req.headers.has('cache-control')) return fresh();   // 刷新
  const hit = await cache.match(key).catch(() => undefined);
  if (!hit) return fresh();
  if (Date.now() - Number(hit.headers.get('x-shell-at') ?? 0) > SHELL_FRESH) await later(fresh());
  const h = new Headers(hit.headers); h.set('cache-control', 'no-cache'); h.delete('x-shell-at'); h.delete('age');
  return new Response(hit.body, { status: 200, headers: h });
}

export default {
  async fetch(req: Request, env: ProxyEnv, ctx?: Ctx): Promise<Response> {
    if (!env.PROXY_SECRET) return new Response('转发口令没有设置', { status: 500 });
    if (new URL(req.url).pathname.startsWith(`${RELAY}/`)) return relay(req, env.PROXY_SECRET);
    try {
      const res = await edge(req, () => env.ZHENGZE.fetch(forward(req, env)), ctx);
      if (DOWN.has(res.status) && (req.headers.get('accept') ?? '').includes('text/html')) return downPage(`隧道返回 ${res.status}`);
      return res;
    } catch (e) {
      const accept = req.headers.get('accept') ?? '';
      if (accept.includes('text/html')) return downPage('连不上隧道');
      return new Response(JSON.stringify({ error: '正则服务器暂时连不上，请稍后再试' }), { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }
  },
};
