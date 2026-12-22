// 外部探测（议题 #272）：正则和它的数据库都在中心 NAS 上，外网经 pages.dev → finance-portal-api（nas-proxy）→ 隧道进来。
// NAS 断电断网、隧道断开或库连不上时，正则自己发不出告警。这个小 worker 跑在 Cloudflare 上、不在 NAS 上（见 probe.toml），
// 从成员走的同一个外网地址访问 /health：连续两次失败（503、db=false、或根本连不上）
// 就给协助群发一条飞书消息，恢复后再发一条。它不读数据库，连续失败次数和上次提醒时间存在 KV（STATE）里，
// 消息用协助群的飞书机器人 webhook 发。webhook 和签名密钥由中心负责人用 wrangler secret put 设置。
//
// 判失败的规矩（议题：/health 返回 503 或 db=false 连续两次）：
//   - 只有 200 且正文里 ok 与 db 都为 true 才算通；其余一律算失败，包括超时、不是 JSON、连不上。
//   - feishu=false（正则取不到自己的飞书应用凭证，0685）也算：网站照常，但正则一条飞书消息都发不出去，只能由这里说。
//   - 库是通的、只有某一项不正常（NAS 服务、Aldine、定时任务）时，消息写明是哪一项，不说成「中台连不上」。
//     库不通时 /health 可能不是干脆地回 503，也可能直接超时，这两种都要提醒。
//   - 连续两次才提醒，避免一次抖动就惊动协助群；一直不通时每 6 小时最多再提醒一次。
//   - 恢复时发一条，同时把计数清零。

export const DEFAULT_PROBE_URL = 'https://clain-finance.pages.dev/health';
export const PROBE_STATE_KEY = 'health';
export const ALERT_AFTER = 2;                 // 连续几次失败才提醒
export const ALERT_COOLDOWN_MS = 6 * 3600e3;  // 一直不通时，隔多久再提醒一次
export const PROBE_TIMEOUT_MS = 8000;
const STATE_TTL = 30 * 86400;                 // 探测停了，状态自然过期，不在 KV 里留垃圾
const SAVE_EVERY_MS = 3600e3;                 // 一直正常时一小时存一次：每 2 分钟都存一天要写 720 次，免费档一天只有 1000 次

// KV 里存的东西：连续失败次数、从什么时候起、上次提醒的时间（探针自己看，也给人看）
export interface ProbeState {
  fails: number;
  since: number | null;
  alertedAt: number | null;
  lastAt?: number;
  lastHealthy?: boolean;
  lastDetail?: string;
}

export interface Observation { healthy: boolean; status: number | null; body: unknown; detail: string }

export interface ProbeKV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface ProbeEnv {
  PROBE_URL?: string;                          // 不设时用 DEFAULT_PROBE_URL
  FEISHU_WEBHOOK?: string;                     // 协助群的飞书机器人 webhook（中心负责人设）
  FEISHU_WEBHOOK_SECRET?: string;              // 机器人开了「签名校验」时才有
  STATE?: ProbeKV;                             // 连续失败次数存在这里
}

export interface ProbeDeps { fetch?: typeof fetch; now?: number }

export interface ProbeResult {
  healthy: boolean; detail: string; fails: number;
  action: 'none' | 'down' | 'recover'; sent: boolean; error: string | null;
}

// 北京时间，只到分：12-11 15:20
export const bjTime = (ms: number) => new Date(ms + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');

// 看 /health 的回包：只有 200 且 ok=true、db=true 才算通
export function judgeHealth(status: number, body: unknown): Observation {
  const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (!obj) return { healthy: false, status, body: null, detail: `返回 ${status}，正文不是 JSON` };
  if (status === 200 && obj.ok === true && obj.db === true && obj.feishu === false) return { healthy: false, status, body: obj, detail: '返回 200，feishu=false' };
  if (status === 200 && obj.ok === true && obj.db === true) return { healthy: true, status, body: obj, detail: '返回 200' };
  const detail = status !== 200 ? `返回 ${status}`
    : obj.db !== true ? `返回 ${status}，db=${obj.db === false ? 'false' : '没有'}` : `返回 ${status}，ok=${String(obj.ok)}`;
  return { healthy: false, status, body: obj, detail };
}

// 各项检查的现状：db、定时任务、NAS、Aldine（回包里没有的不写）
export function checksLine(body: unknown): string {
  const b = body && typeof body === 'object' ? (body as Record<string, any>) : null;
  if (!b) return '';
  const tri = (v: unknown) => v === true ? '通' : v === false ? '不通' : '未探测';
  const parts = [`db：${b.db === true ? '通' : b.db === false ? '不通' : '未知'}`];
  if (b.cron && typeof b.cron === 'object') parts.push(`定时任务：${b.cron.fresh === true ? '正常' : '不新鲜'}`);
  if ('nas' in b) parts.push(`NAS：${tri(b.nas)}`);
  if ('aldine' in b) parts.push(`Aldine：${tri(b.aldine)}`);
  if (b.feishu === false) parts.push('飞书凭证：取不到');
  return parts.join(' · ');
}

// 库通、只是某几项不正常的，列出是哪几项；库不通或看不出来的返回空
export function badParts(body: unknown): string[] {
  const b = body && typeof body === 'object' ? (body as Record<string, any>) : null;
  if (!b || b.db !== true) return [];
  return [b.cron && b.cron.fresh !== true ? '定时任务停了' : '', b.nas === false ? 'NAS 服务不通' : '', b.aldine === false ? 'Aldine 不通' : '',
    b.feishu === false ? '取不到飞书应用凭证，正则发不出通知' : ''].filter(Boolean);
}

// 连续失败与提醒的规矩；只看这一次通不通，不碰存储，便于单独测
export function decide(prev: ProbeState | null, healthy: boolean, now: number): { state: ProbeState; action: 'none' | 'down' | 'recover' } {
  const st = prev ?? { fails: 0, since: null, alertedAt: null };
  if (healthy) {
    const alerted = st.alertedAt !== null;
    return { state: { fails: 0, since: null, alertedAt: null }, action: alerted ? 'recover' : 'none' };
  }
  const fails = st.fails + 1;
  const since = st.since ?? now;
  const due = fails >= ALERT_AFTER && (st.alertedAt === null || now - st.alertedAt >= ALERT_COOLDOWN_MS);
  return { state: { fails, since, alertedAt: due ? now : st.alertedAt }, action: due ? 'down' : 'none' };
}

export function alertText(kind: 'down' | 'recover', obs: Observation, url: string, at: number, st: ProbeState): string {
  const parts = badParts(obs.body);
  const lines = [
    kind === 'down' ? parts.length ? `【正则外部探测】中台能打开，但${parts.join('、')}` : '【正则外部探测】中台连不上' : '【正则外部探测】中台已恢复',
    `时间：${bjTime(at)}（北京时间）`,
    `探测：${url} ${obs.detail}`,
  ];
  const c = checksLine(obs.body);
  if (c) lines.push(c);
  if (kind === 'down') {
    lines.push(`连续 ${st.fails} 次失败${st.since ? `，从 ${bjTime(st.since)} 起` : ''}。${parts.length ? '' : '可能是 NAS 断电断网、隧道断开或数据库出了问题；'}恢复后会再通知，${ALERT_COOLDOWN_MS / 3600e3} 小时内不再重复提醒。`);
  } else {
    lines.push(`自 ${bjTime(st.since ?? at)} 起不通，共连续失败 ${st.fails} 次${st.alertedAt ? `，上次提醒在 ${bjTime(st.alertedAt)}` : ''}。`);
  }
  return lines.join('\n');
}

// 飞书群机器人的签名：以「时间戳\n密钥」为密钥，对空串做 HMAC-SHA256，再 base64
export async function feishuSign(timestamp: number, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${timestamp}\n${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new Uint8Array(0)));
  let s = '';
  for (const b of sig) s += String.fromCharCode(b);
  return btoa(s);
}

export async function postWebhook(env: ProbeEnv, text: string, go: typeof fetch = fetch, now = Date.now()): Promise<void> {
  if (!env.FEISHU_WEBHOOK) throw new Error('未配置 FEISHU_WEBHOOK，告警没发出去');
  const payload: Record<string, unknown> = { msg_type: 'text', content: { text } };
  if (env.FEISHU_WEBHOOK_SECRET) {
    const ts = Math.floor(now / 1000);
    payload.timestamp = String(ts);
    payload.sign = await feishuSign(ts, env.FEISHU_WEBHOOK_SECRET);
  }
  const res = await go(env.FEISHU_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload) });
  const raw = await res.text().catch(() => '');
  let j: any = null;
  try { j = raw ? JSON.parse(raw) : null; } catch { j = null; }
  const code = j?.code ?? j?.StatusCode;
  if (!res.ok || (j && Number(code ?? 0) !== 0)) {
    throw new Error(`飞书机器人返回 ${res.status}${code !== undefined ? `（${code}）` : ''}：${String(j?.msg ?? j?.StatusMessage ?? raw).slice(0, 120)}`);
  }
}

// 有回应的才算数；超时的、连不上的按失败计
async function observe(url: string, go: typeof fetch): Promise<Observation> {
  let res: Response;
  try {
    res = await Promise.race([go(url, { headers: { accept: 'application/json' } }),
      new Promise<never>((_, no) => setTimeout(() => no(new Error(`${PROBE_TIMEOUT_MS / 1000} 秒没有回应`)), PROBE_TIMEOUT_MS))]);
  } catch (e) {
    return { healthy: false, status: null, body: null, detail: `连不上：${String((e as any)?.message ?? e).slice(0, 120)}` };
  }
  const raw = await res.text().catch(() => '');
  let body: unknown = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
  return judgeHealth(res.status, body);
}

export async function loadState(kv: ProbeKV): Promise<ProbeState | null> {
  const raw = await kv.get(PROBE_STATE_KEY).catch(() => null);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    const n = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : null;
    return { fails: Math.max(0, Math.trunc(Number(s?.fails) || 0)), since: n(s?.since), alertedAt: n(s?.alertedAt),
      lastAt: n(s?.lastAt) ?? undefined, lastHealthy: typeof s?.lastHealthy === 'boolean' ? s.lastHealthy : undefined,
      lastDetail: typeof s?.lastDetail === 'string' ? s.lastDetail : undefined };
  } catch { return null; }
}

// 一次探测：读状态 → 看 /health → 该提醒就发 → 存状态。发不出去的不记「已提醒」，下一轮再试
export async function probeTick(env: ProbeEnv, deps: ProbeDeps = {}): Promise<ProbeResult> {
  if (!env.STATE) throw new Error('外部探测没有绑定 STATE（KV），连续失败次数没处存');
  const go = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now();
  const url = (env.PROBE_URL ?? '').trim() || DEFAULT_PROBE_URL;
  const prev = await loadState(env.STATE);
  const obs = await observe(url, go);
  const plan = decide(prev, obs.healthy, now);
  let sent = false, error: string | null = null;
  if (plan.action !== 'none') {
    const shown = plan.action === 'recover' ? (prev ?? plan.state) : plan.state;
    try { await postWebhook(env, alertText(plan.action, obs, url, now, shown), go, now); sent = true; }
    catch (e) { error = String((e as any)?.message ?? e).slice(0, 200); }
  }
  let next = plan.state;
  if (plan.action !== 'none' && !sent) next = plan.action === 'recover' ? (prev ?? plan.state) : { ...plan.state, alertedAt: prev?.alertedAt ?? null };
  next = { ...next, lastAt: now, lastHealthy: obs.healthy, lastDetail: obs.detail.slice(0, 200) };
  // 状态没变的（一直正常）一小时存一次，其余当场存
  const same = !!prev && prev.fails === next.fails && prev.alertedAt === next.alertedAt && prev.lastHealthy === next.lastHealthy;
  if (!same || now - (prev?.lastAt ?? 0) >= SAVE_EVERY_MS) await env.STATE.put(PROBE_STATE_KEY, JSON.stringify(next), { expirationTtl: STATE_TTL });
  return { healthy: obs.healthy, detail: obs.detail, fails: next.fails, action: plan.action, sent, error };
}

export default {
  async scheduled(_evt: ScheduledEvent, env: ProbeEnv, _ctx: ExecutionContext): Promise<void> {
    const r = await probeTick(env).catch((e) => { console.error('外部探测没跑成', e); return null; });
    if (r) console.log('外部探测', JSON.stringify(r));
  },
  // 看一眼最近的探测结果；探测只在定时任务里跑，网页上不触发（免得谁都能让群里收到消息）
  async fetch(_req: Request, env: ProbeEnv): Promise<Response> {
    const state = env.STATE ? await loadState(env.STATE).catch(() => null) : null;
    const body = { probe: 'finance-portal-probe', url: (env.PROBE_URL ?? '').trim() || DEFAULT_PROBE_URL, state,
      note: '只按定时任务探测；连续两次失败时给协助群发消息' };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  },
};
