// 正则自建服务入口（中心 NAS 上的 Docker 容器）：一个 Node 进程（Hono）同时提供
//   一、接口：/api/*、/api/batch、/auth/*、/oidc/*、/mcp、/feishu/*、/github/*、/nas/*、/public/*、/health —— 原样交给 worker/src/index.ts（与 Cloudflare 上同一份业务代码）；
//   二、前端：web/dist，非接口路径一律回 index.html；
//   三、定时任务：每 5 分钟调一次 scheduled()（CRON=on 才开）。
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import core, { nasWsUser } from '../../worker/src/index.ts';
import { ctx, drain, loadConfig } from './platform.ts';
import { fixCookies, resolveOrigin, rewriteRequest } from './origin.ts';
import { staticSite } from './static.ts';
import { startCron } from './cron.ts';
import { demoLogin } from './demo.ts';
import { wsUpgrade } from './ws.ts';

// 交给业务代码的路径（与 wrangler.toml 的 run_worker_first 一致）
export const API_PATH = /^\/(api|auth|oidc|mcp|feishu|github|nas|public|health|\.well-known)(\/|$)/;

export function createApp(cfg = loadConfig()) {
  const app = new Hono();
  const site = staticSite(cfg.dist);
  // 演示登录要读账号表（app_api 读不到），用单独的连接 DEMO_DB_URL（本机演示库的超级用户）
  const demo = cfg.demo && process.env.DEMO_DB_URL ? demoLogin(process.env.DEMO_DB_URL, cfg.env.SESSION_SECRET) : null;

  // 存活探针：不连库（容器健康检查用；连库的检查是 /health）
  app.get('/_live', (c) => c.text('ok'));
  // 文本类压缩（公网那段 Cloudflare 自己会压；内网直连时由这里压）
  app.use('*', compress({ threshold: 2048 }));

  app.all('*', async (c) => {
    const raw = c.req.raw;
    const o = resolveOrigin(raw, { proxySecret: cfg.proxySecret, lanOrigins: cfg.lanOrigins });
    if (!o) return c.text('地址不对：请用中心公布的地址打开正则', 421);
    const req = rewriteRequest(raw, o);
    const path = new URL(req.url).pathname;
    if (demo && (path === '/demo' || path.startsWith('/demo/'))) {
      const r = await demo(req, o.secure);
      if (r) return r;
    }
    if (API_PATH.test(path)) {
      const res = await core.fetch(req, cfg.env, ctx);
      return fixCookies(res, o);
    }
    return site(path, req.method, req.headers.get('accept-encoding') ?? '');
  });
  return app;
}

// 直接运行时启动（测试里 import 不启动）
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('/server.mjs')) {
  const cfg = loadConfig();
  const app = createApp(cfg);
  const server = serve({ fetch: app.fetch, port: cfg.port, hostname: cfg.host }, (i) =>
    console.log(`正则服务已启动：http://${cfg.host}:${i.port}（定时任务${cfg.cron ? '开' : '关'}${cfg.demo ? '，演示登录开' : ''}）`));
  // Aldine 编辑器的实时连接（WebSocket）：见 ws.ts
  server.on('upgrade', wsUpgrade({ aldine: process.env.ALDINE_URL ?? 'http://127.0.0.1:8090', proxySecret: cfg.proxySecret, lanOrigins: cfg.lanOrigins, allowed: (r) => nasWsUser(r, cfg.env) }));
  const cron = cfg.cron ? startCron(() => core.scheduled({}, cfg.env)) : null;
  const stop = async (sig: string) => {
    console.log(`收到 ${sig}，停止接新请求`);
    cron?.stop();
    server.close();
    await drain();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}
