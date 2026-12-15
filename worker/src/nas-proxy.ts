// 切换到 NAS 之后的公网入口：clain-finance.pages.dev → pages/site/_worker.js →（服务绑定）→ 本 Worker →（Workers VPC 服务，经隧道）→ NAS 上的正则服务。
// 只转发，不碰数据库、不跑定时任务（定时任务在 NAS 上的服务里）。部署：npx wrangler deploy -c wrangler.nas-proxy.toml（见 docs/nas-deploy.md）
// 请求的地址不改：转给 NAS 时带上原来的主机名和协议（X-Forwarded-Host / -Proto），NAS 上的服务凭 PROXY_SECRET 才信这两个头，
// 登录回调、来源校验、OIDC 和 Cookie 都按 clain-finance.pages.dev 算，与现在一样。
export interface ProxyEnv {
  ZHENGZE: { fetch(req: Request): Promise<Response> };   // VPC 服务：NAS 本机的正则服务端口
  PROXY_SECRET: string;                                  // 与 NAS 上 secrets.env 的 PROXY_SECRET 相同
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

export default {
  async fetch(req: Request, env: ProxyEnv): Promise<Response> {
    if (!env.PROXY_SECRET) return new Response('转发口令没有设置', { status: 500 });
    try {
      const res = await env.ZHENGZE.fetch(forward(req, env));
      if (DOWN.has(res.status) && (req.headers.get('accept') ?? '').includes('text/html')) return downPage(`隧道返回 ${res.status}`);
      return res;
    } catch (e) {
      const accept = req.headers.get('accept') ?? '';
      if (accept.includes('text/html')) return downPage('连不上隧道');
      return new Response(JSON.stringify({ error: '正则服务器暂时连不上，请稍后再试' }), { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }
  },
};
