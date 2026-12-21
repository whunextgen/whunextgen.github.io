// 对外地址：同一个服务有两个入口。
//   公网：成员 → clain-finance.pages.dev（Cloudflare）→ 转发 Worker →（Workers VPC 隧道）→ NAS 上本服务。
//         转发 Worker 带上口令 X-Zhengze-Proxy 和原来的地址（X-Forwarded-Host / -Proto），对上口令才信。
//   内网：中心里的人直接开 http://<NAS 内网 IP>:<端口>，按请求的 Host 算。
// 业务代码按 req.url 的 origin 做来源校验、登录回调地址，所以这里先把 req.url 换成成员浏览器里看到的那个地址。
import { timingSafeEqual } from 'node:crypto';

export type Origin = { origin: string; secure: boolean; via: 'proxy' | 'lan' };

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function resolveOrigin(req: Request, opts: { proxySecret?: string; lanOrigins: string[] }): Origin | null {
  const u = new URL(req.url);
  const token = req.headers.get('x-zhengze-proxy');
  if (token && opts.proxySecret && same(token, opts.proxySecret)) {
    const host = req.headers.get('x-forwarded-host') ?? u.host;
    if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return null;
    const proto = req.headers.get('x-forwarded-proto') === 'http' ? 'http' : 'https';
    return { origin: `${proto}://${host}`, secure: proto === 'https', via: 'proxy' };
  }
  const host = req.headers.get('host') ?? u.host;
  if (!/^[a-z0-9.-]+(:\d+)?$|^\[[0-9a-f:]+\](:\d+)?$/i.test(host)) return null;
  const origin = `http://${host}`;
  // 本机（健康检查、容器里自测）总是放行；其余按名单，名单空表示不限
  const local = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host);
  if (!local && opts.lanOrigins.length && !opts.lanOrigins.includes(origin)) return null;
  return { origin, secure: false, via: 'lan' };
}

// 交给业务代码的请求：地址换成对外地址，去掉转发口令（不让业务代码、更不让 NAS 上的服务看到）
export function rewriteRequest(req: Request, o: Origin): Request {
  const u = new URL(req.url);
  const to = new URL(`${u.pathname}${u.search}`, o.origin);
  const h = new Headers(req.headers);
  h.delete('x-zhengze-proxy');
  h.set('host', to.host);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(to, { method: req.method, headers: h, body: hasBody ? req.body : null, redirect: 'manual', signal: req.signal, duplex: 'half' } as RequestInit);
}

// 内网走 http：业务代码发的 Cookie 都带 Secure，浏览器在 http 下不收，这里去掉 Secure（公网仍是 https，照原样）
export function fixCookies(res: Response, o: Origin): Response {
  if (o.secure) return res;
  const list = res.headers.getSetCookie?.() ?? [];
  if (list.length === 0) return res;
  const h = new Headers(res.headers);
  h.delete('set-cookie');
  for (const c of list) h.append('set-cookie', c.replace(/;\s*Secure(?=;|$)/gi, ''));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
