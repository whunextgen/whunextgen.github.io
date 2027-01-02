// 平台层：把 Cloudflare 上的几样东西（Hyperdrive、VPC 服务绑定、环境变量绑定、waitUntil）换成 Node 上的等价物，
// 业务代码（worker/src）照旧只认 Env 接口，不知道自己跑在哪里。
import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { DEFAULT_SITE, type Env } from '../../worker/src/index.ts';
import { RELAY } from '../../worker/src/nas-proxy.ts';

export type Fetcher = { fetch(req: Request): Promise<Response> };

// 逐跳头不往下转（Node 的 http 客户端自己管连接）
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-authenticate']);

// 本机 HTTP 服务（NAS 上的 Aldine 8090、测试页 8088）：路径、查询、Host 头原样转过去，和经隧道时 NAS 那头看到的一样。
// 用 node:http 而不用 fetch：要保留原来的 Host 头，响应里多个 Set-Cookie 也要一个个原样带回
export function httpFetcher(base: string): Fetcher {
  const b = new URL(base);
  const mod = b.protocol === 'https:' ? https : http;
  return {
    fetch(req: Request): Promise<Response> {
      const u = new URL(req.url);
      const headers: Record<string, string> = {};
      req.headers.forEach((v, k) => { if (!HOP.has(k) && k !== 'set-cookie') headers[k] = v; });
      headers.host = u.host;
      return new Promise<Response>((resolve, reject) => {
        const out = mod.request({ protocol: b.protocol, hostname: b.hostname, port: b.port || (b.protocol === 'https:' ? 443 : 80), method: req.method,
          path: `${u.pathname}${u.search}`, headers, signal: req.signal }, (res) => {
          const h = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (v === undefined || HOP.has(k)) continue;
            if (Array.isArray(v)) for (const x of v) h.append(k, x); else h.set(k, String(v));
          }
          const status = res.statusCode ?? 502;
          const empty = req.method === 'HEAD' || status === 204 || status === 304;
          if (empty) res.resume();
          resolve(new Response(empty ? null : (Readable.toWeb(res) as ReadableStream), { status, statusText: res.statusMessage, headers: h }));
        });
        out.on('error', reject);
        if (req.body && req.method !== 'GET' && req.method !== 'HEAD') Readable.fromWeb(req.body as any).on('error', (e) => out.destroy(e)).pipe(out);
        else out.end();
      });
    },
  };
}

// 不必等的收尾（Workers 的 ctx.waitUntil）：进程内照常跑完；记下还没跑完的，退出前等一会儿
const pending = new Set<Promise<unknown>>();
export const ctx = {
  waitUntil(p: Promise<unknown>) {
    const q = p.catch((e) => console.error('后台收尾出错', e));
    pending.add(q); q.finally(() => pending.delete(q));
  },
};
export async function drain(ms = 10_000) {
  await Promise.race([Promise.allSettled([...pending]), new Promise((ok) => setTimeout(ok, ms))]);
}

// 读配置：X 或 X_FILE（Docker secrets 习惯：值放文件里，环境变量只写文件路径）
export function readVar(src: NodeJS.ProcessEnv, name: string): string | undefined {
  const file = src[`${name}_FILE`];
  if (file) { try { return readFileSync(file, 'utf8').trim(); } catch { throw new Error(`读不到 ${name}_FILE 指向的文件`); } }
  const v = src[name];
  return v === undefined || v === '' ? undefined : v;
}

// 业务代码认的环境变量（见 worker/src/index.ts 的 Env）：原样从进程环境读
const PASS = ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET', 'GITHUB_ISSUE_TOKEN', 'GITHUB_ISSUE_REPO', 'GITHUB_NEWS_TOKEN', 'GITHUB_NEWS_REPO',
  'ANTHROPIC_API_KEY', 'FEISHU_APP_ID', 'FEISHU_APP_SECRET', 'NOTICE_ORIGIN', 'CARD_ACTIONS', 'FEISHU_VERIFICATION_TOKEN', 'NOTICE_CHAT_ID',
  'FEISHU_BOT_APP_ID', 'FEISHU_BOT_APP_SECRET', 'FEISHU_TENANT_KEY', 'SESSION_SECRET', 'APP_ORIGIN', 'HR_PRIVATE_KEY', 'FEISHU_GRANT_SCOPES', 'VAULT_KEY',
  'FEISHU_NOTIFY', 'ASSIST_CHAT_ID', 'GITHUB_WEBHOOK_SECRET', 'SITE_ORIGIN', 'FEISHU_ENCRYPT_KEY', 'CONTACT_SYNC', 'LAN_ORIGINS', 'PG_POOL_MAX'] as const;

export type Config = {
  env: Env;
  port: number; host: string;
  dist: string;                 // 前端构建产物目录
  proxySecret?: string;         // 公网入口（Cloudflare 上的转发 Worker）带来的口令；对上了才信它给的 X-Forwarded-Host
  lanOrigins: string[];         // 内网直接访问允许的地址；空表示不限
  cron: boolean;                // 定时任务：on 才跑。切换前务必关着，避免和线上 Worker 重复发通知
  demo: boolean;                // 本机演示登录（/demo 选虚构账号）；只用于截图和本地核对，NAS 上不要开
};

export function loadConfig(src: NodeJS.ProcessEnv = process.env): Config {
  const env: Record<string, unknown> = {};
  for (const k of PASS) { const v = readVar(src, k); if (v !== undefined) env[k] = v; }
  const db = readVar(src, 'ZHENGZE_DB_URL');
  if (!db) throw new Error('请设置 ZHENGZE_DB_URL（或 ZHENGZE_DB_URL_FILE）');
  env.PG_POOL_URL = db;
  if (!env.SESSION_SECRET) throw new Error('请设置 SESSION_SECRET（或 SESSION_SECRET_FILE）');
  // NAS 上的服务：默认本机端口（app 容器用 host 网络）；写 off 表示不接
  const aldine = src.ALDINE_URL ?? 'http://127.0.0.1:8090';
  const nas = src.NAS_TEST_URL ?? 'http://127.0.0.1:8088';
  if (aldine !== 'off') env.ALDINE = httpFetcher(aldine);
  if (nas !== 'off') env.NAS = httpFetcher(nas);
  // 对 GreatRouter 的请求经公网入口的转发 Worker 走（NAS 直连不通）；GR_RELAY 写 off 表示直连
  const secret = readVar(src, 'PROXY_SECRET'), relay = src.GR_RELAY ?? `${String(env.SITE_ORIGIN ?? DEFAULT_SITE).replace(/\/$/, '')}${RELAY}`;
  if (secret && relay !== 'off') env.GR_RELAY = { url: relay, secret };
  const lanOrigins = (src.LAN_ORIGINS ?? '').split(',').map((x) => x.trim().replace(/\/$/, '')).filter(Boolean);
  return {
    env: env as unknown as Env,
    port: Number(src.PORT) || 8787,
    host: src.HOST || '0.0.0.0',
    dist: src.WEB_DIST || new URL('../../web/dist', import.meta.url).pathname,
    proxySecret: readVar(src, 'PROXY_SECRET'),
    lanOrigins,
    cron: src.CRON === 'on',
    demo: src.DEMO_LOGIN === '1',
  };
}
