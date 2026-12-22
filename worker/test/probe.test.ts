// 外部探测（议题 #272）：/health 连续两次失败时给协助群发飞书消息，恢复后再发一条。
// 不连数据库，HTTP 和 KV 都用假的，时间自己给。只用虚构数据
import { createHmac } from 'node:crypto';
import { judgeHealth, checksLine, decide, alertText, feishuSign, postWebhook, probeTick, loadState, bjTime,
  DEFAULT_PROBE_URL, PROBE_STATE_KEY, type ProbeState, type ProbeKV } from '../src/probe.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };

// ---------- 看回包 ----------
ok(judgeHealth(200, { ok: true, db: true }).healthy, '200 且 ok、db 都为 true 才算通');
ok(!judgeHealth(200, { ok: false, db: true }).healthy, 'ok=false 不算通');
{ const o = judgeHealth(200, { ok: true, db: false });
  ok(!o.healthy && o.detail.includes('db=false'), 'db=false 算失败', o.detail); }
{ const o = judgeHealth(503, { ok: false, db: false, nas: true, aldine: false, cron: { fresh: false } });
  ok(!o.healthy && o.detail === '返回 503', '503 算失败', o.detail);
  const line = checksLine(o.body);
  ok(line === 'db：不通 · 定时任务：不新鲜 · NAS：通 · Aldine：不通', '列出各项检查', line); }
ok(!judgeHealth(200, '不是对象' as unknown).healthy && judgeHealth(200, 'x').detail.includes('不是 JSON'), '正文不是 JSON 算失败');
ok(!judgeHealth(200, [1, 2] as unknown).healthy, '正文是数组算失败');
ok(!judgeHealth(200, { ok: true, db: true, feishu: false }).healthy, 'feishu=false：正则发不出消息，算失败');
ok(judgeHealth(200, { ok: true, db: true, feishu: true }).healthy && judgeHealth(200, { ok: true, db: true, feishu: null }).healthy, '飞书正常或没有这一项的算通');
{ const st: ProbeState = { fails: 2, since: 0, alertedAt: 0 };
  const t = alertText('down', { healthy: false, status: 503, body: { ok: false, db: true, nas: true, aldine: false, cron: { fresh: true } }, detail: '返回 503' }, 'https://demo.test/health', 0, st);
  ok(t.startsWith('【正则外部探测】中台能打开，但Aldine 不通') && !t.includes('NAS 断电'), '库通时写明是哪一项', t); }
ok(checksLine(null) === '', '没有正文时不出检查行');

// ---------- 两次才提醒 ----------
const T0 = Date.UTC(2026, 11, 11, 7, 20);   // 北京时间 12-11 15:20
{ const a = decide(null, false, T0);
  ok(a.action === 'none' && a.state.fails === 1 && a.state.since === T0 && a.state.alertedAt === null, '第一次失败：只记下，不提醒', JSON.stringify(a)); }
{ const b = decide({ fails: 1, since: T0, alertedAt: null }, false, T0 + 120e3);
  ok(b.action === 'down' && b.state.fails === 2 && b.state.since === T0 && b.state.alertedAt === T0 + 120e3, '连续两次失败：提醒', JSON.stringify(b)); }
{ const c = decide({ fails: 2, since: T0, alertedAt: T0 }, false, T0 + 3600e3);
  ok(c.action === 'none' && c.state.alertedAt === T0, '6 小时内不重复提醒', JSON.stringify(c)); }
{ const d = decide({ fails: 2, since: T0, alertedAt: T0 }, false, T0 + 6 * 3600e3);
  ok(d.action === 'down' && d.state.alertedAt === T0 + 6 * 3600e3, '满 6 小时再提醒一次', JSON.stringify(d)); }
{ const e = decide({ fails: 3, since: T0, alertedAt: T0 }, true, T0 + 7200e3);
  ok(e.action === 'recover' && e.state.fails === 0 && e.state.alertedAt === null && e.state.since === null, '恢复时发一条并清零', JSON.stringify(e)); }
ok(decide({ fails: 1, since: T0, alertedAt: null }, true, T0 + 60e3).action === 'none', '还没提醒就恢复的不发消息');

// ---------- 消息 ----------
{ const obs = { healthy: false, status: 503, body: { ok: false, db: false, nas: true, aldine: true, cron: { fresh: true } }, detail: '返回 503' };
  const t = alertText('down', obs, 'https://demo.test/health', T0, { fails: 2, since: T0 - 120e3, alertedAt: T0 });
  ok(t.startsWith('【正则外部探测】中台连不上') && t.includes('时间：12-11 15:20') && t.includes('https://demo.test/health 返回 503')
    && t.includes('db：不通') && t.includes('连续 2 次失败') && t.includes('从 12-11 15:18 起') && t.includes('6 小时内不再重复提醒'), '连不上的消息', t); }
{ const obs = { healthy: true, status: 200, body: { ok: true, db: true }, detail: '返回 200' };
  const t = alertText('recover', obs, 'https://demo.test/health', T0, { fails: 4, since: T0 - 900e3, alertedAt: T0 - 600e3 });
  ok(t.startsWith('【正则外部探测】中台已恢复') && t.includes('共连续失败 4 次') && t.includes('上次提醒在 12-11 15:10'), '恢复的消息', t); }
ok(bjTime(Date.UTC(2026, 11, 31, 16, 5)) === '01-01 00:05', '跨月的北京时间', bjTime(Date.UTC(2026, 11, 31, 16, 5)));

// ---------- 发飞书 ----------
{ const s = await feishuSign(1700000000, 'demo-secret');
  const want = createHmac('sha256', `1700000000\ndemo-secret`).update('').digest('base64');
  ok(s === want, '签名和飞书的算法一致', s); }
{ let sent: any = null;
  const go = (async (u: any, init?: any) => { sent = { url: String(u), body: JSON.parse(String(init?.body)) }; return new Response(JSON.stringify({ code: 0, msg: 'success' }), { status: 200 }); }) as unknown as typeof fetch;
  await postWebhook({ FEISHU_WEBHOOK: 'https://hook.test/demo', FEISHU_WEBHOOK_SECRET: 'demo-secret' }, '示例消息', go, 1700000000000);
  ok(sent?.url === 'https://hook.test/demo' && sent.body.msg_type === 'text' && sent.body.content.text === '示例消息'
    && sent.body.timestamp === '1700000000' && typeof sent.body.sign === 'string' && sent.body.sign.length > 20, '带签名的机器人消息', JSON.stringify(sent)); }
{ let sent: any = null;
  const go = (async (_u: any, init?: any) => { sent = JSON.parse(String(init?.body)); return new Response(JSON.stringify({ StatusCode: 0 }), { status: 200 }); }) as unknown as typeof fetch;
  await postWebhook({ FEISHU_WEBHOOK: 'https://hook.test/demo' }, '示例消息', go);
  ok(sent && !('sign' in sent) && !('timestamp' in sent), '没开签名时不带签名字段', JSON.stringify(sent)); }
{ let e = '';
  try { await postWebhook({}, 'x', (async () => new Response('{}')) as unknown as typeof fetch); } catch (x) { e = (x as Error).message; }
  ok(/FEISHU_WEBHOOK/.test(e), '没配 webhook 时报错', e); }
{ let e = '';
  try { await postWebhook({ FEISHU_WEBHOOK: 'https://hook.test/demo' }, 'x', (async () => new Response(JSON.stringify({ code: 19021, msg: 'sign match fail' }), { status: 200 })) as unknown as typeof fetch); } catch (x) { e = (x as Error).message; }
  ok(/19021/.test(e), '机器人回错误码算没发出去', e); }

// ---------- 一次探测：假的 KV 和 HTTP ----------
const HOOK = 'https://hook.test/demo';
function fakeKv(init?: string) {
  const map = new Map<string, string>(); if (init) map.set(PROBE_STATE_KEY, init);
  const puts: { value: string; options?: { expirationTtl?: number } }[] = [];
  const kv: ProbeKV & { map: Map<string, string>; puts: typeof puts } = {
    map, puts,
    get: async (k) => map.get(k) ?? null,
    put: async (k, v, options) => { map.set(k, v); puts.push({ value: v, options }); },
  };
  return kv;
}
// 探测地址和机器人分开回：health 是给 /health 的，hook 记下发出去的正文
function fakeFetch(health: () => Response | Promise<Response>, hooks: any[] = [], hookRes: () => Response = () => new Response(JSON.stringify({ code: 0 }), { status: 200 })) {
  return (async (u: any, init?: any) => {
    if (String(u) === HOOK) { hooks.push(JSON.parse(String(init?.body ?? '{}'))); return hookRes(); }
    return health();
  }) as unknown as typeof fetch;
}
const res503 = () => new Response(JSON.stringify({ ok: false, db: false, nas: true, aldine: true, cron: { fresh: true } }), { status: 503 });
const res200 = () => new Response(JSON.stringify({ ok: true, db: true, nas: true, aldine: true, cron: { fresh: true } }), { status: 200 });

{ const kv = fakeKv(), hooks: any[] = [];
  const env = { PROBE_URL: 'https://demo.test/health', FEISHU_WEBHOOK: HOOK, STATE: kv };
  const go = fakeFetch(res503, hooks);
  const first = await probeTick(env, { fetch: go, now: T0 });
  ok(first.action === 'none' && first.fails === 1 && hooks.length === 0, '第一次 503：还不发', JSON.stringify(first));
  const second = await probeTick(env, { fetch: go, now: T0 + 120e3 });
  ok(second.action === 'down' && second.sent && hooks.length === 1 && /中台连不上/.test(hooks[0].content.text), '第二次 503：发到群里', JSON.stringify(second));
  ok(/返回 503/.test(hooks[0].content.text) && /db：不通/.test(hooks[0].content.text), '消息里写了状态和 db');
  const third = await probeTick(env, { fetch: go, now: T0 + 3600e3 });
  ok(third.action === 'none' && hooks.length === 1, '一直不通时不刷屏', JSON.stringify(third));
  const rec = await probeTick(env, { fetch: fakeFetch(res200, hooks), now: T0 + 7200e3 });
  ok(rec.action === 'recover' && rec.sent && hooks.length === 2 && /已恢复/.test(hooks[1].content.text), '恢复后发一条', JSON.stringify(rec));
  const again = await probeTick(env, { fetch: fakeFetch(res200, hooks), now: T0 + 7260e3 });
  ok(again.action === 'none' && hooks.length === 2, '恢复后不再发', JSON.stringify(again));
  const st = JSON.parse(kv.map.get(PROBE_STATE_KEY)!);
  ok(st.fails === 0 && st.alertedAt === null && st.lastHealthy === true && kv.puts.every((p) => p.options?.expirationTtl && p.options.expirationTtl > 0), '正常时清零，状态带过期时间', JSON.stringify(st)); }

// 一直正常：一小时只存一次，不耗 KV 的写入额度
{ const kv = fakeKv();
  for (let i = 0; i < 31; i++) await probeTick({ FEISHU_WEBHOOK: HOOK, STATE: kv }, { fetch: fakeFetch(res200), now: T0 + i * 120e3 });
  ok(kv.puts.length === 2, '一小时 31 次探测只写两次', String(kv.puts.length)); }
// db=false 但回 200：也算失败
{ const kv = fakeKv(), hooks: any[] = [];
  const env = { PROBE_URL: 'https://demo.test/health', FEISHU_WEBHOOK: HOOK, STATE: kv };
  const go = fakeFetch(() => new Response(JSON.stringify({ ok: true, db: false }), { status: 200 }), hooks);
  await probeTick(env, { fetch: go, now: T0 });
  const r = await probeTick(env, { fetch: go, now: T0 + 120e3 });
  ok(r.action === 'down' && r.sent && /db=false/.test(hooks[0].content.text), '200 但 db=false 也提醒', JSON.stringify(r)); }

// 连不上、超时、不是 JSON：都按失败
{ const kv = fakeKv(), hooks: any[] = [];
  const env = { FEISHU_WEBHOOK: HOOK, STATE: kv };
  const broken = fakeFetch(() => { throw new Error('connection refused'); }, hooks);
  await probeTick(env, { fetch: broken, now: T0 });
  const r = await probeTick(env, { fetch: broken, now: T0 + 120e3 });
  ok(r.action === 'down' && /connection refused/.test(hooks[0].content.text), '连不上也提醒', JSON.stringify(r));
  ok(hooks[0].content.text.includes(DEFAULT_PROBE_URL), '没设 PROBE_URL 时探默认地址', hooks[0].content.text); }
{ const kv = fakeKv(), hooks: any[] = [];
  const env = { FEISHU_WEBHOOK: HOOK, STATE: kv };
  const html = fakeFetch(() => new Response('<html>bad gateway</html>', { status: 502 }), hooks);
  await probeTick(env, { fetch: html, now: T0 });
  await probeTick(env, { fetch: html, now: T0 + 120e3 });
  ok(/返回 502/.test(hooks[0].content.text), '502 也提醒', hooks[0].content.text); }

// 没配 webhook：记下失败次数，等配好了下一轮补发（不假装已经提醒过）
{ const kv = fakeKv(), hooks: any[] = [];
  const go = fakeFetch(res503, hooks);
  const env = { FEISHU_WEBHOOK: '', STATE: kv };
  await probeTick(env, { fetch: go, now: T0 });
  const r = await probeTick(env, { fetch: go, now: T0 + 120e3 });
  ok(r.action === 'down' && !r.sent && /FEISHU_WEBHOOK/.test(r.error ?? '') && hooks.length === 0, '没配 webhook 时记下没发出去', JSON.stringify(r));
  const st = JSON.parse(kv.map.get(PROBE_STATE_KEY)!);
  ok(st.fails === 2 && st.alertedAt === null, '没发出去就不记「已提醒」', JSON.stringify(st));
  const ok2 = await probeTick({ ...env, FEISHU_WEBHOOK: HOOK }, { fetch: go, now: T0 + 180e3 });
  ok(ok2.action === 'down' && ok2.sent && hooks.length === 1, '配好后下一轮补发', JSON.stringify(ok2)); }
// 机器人拒收：照样不记「已提醒」，下一轮再试
{ const kv = fakeKv(), hooks: any[] = [];
  const go = fakeFetch(res503, hooks, () => new Response(JSON.stringify({ code: 19021, msg: 'sign match fail' }), { status: 200 }));
  const env = { FEISHU_WEBHOOK: HOOK, STATE: kv };
  await probeTick(env, { fetch: go, now: T0 });
  const r = await probeTick(env, { fetch: go, now: T0 + 120e3 });
  ok(r.action === 'down' && !r.sent && r.error !== null, '机器人拒收时记下原因', JSON.stringify(r));
  ok(JSON.parse(kv.map.get(PROBE_STATE_KEY)!).alertedAt === null, '拒收不记「已提醒」'); }
// 没绑定 KV：直接报错，不静悄悄什么都不做
{ let e = '';
  try { await probeTick({ FEISHU_WEBHOOK: HOOK }, { fetch: fakeFetch(res503), now: T0 }); } catch (x) { e = (x as Error).message; }
  ok(/STATE/.test(e), '没绑定 KV 时报错', e); }
// 状态坏了当成没有
ok((await loadState({ get: async () => '{坏掉的', put: async () => {} })) === null, '状态不是 JSON 时从头算');
ok((await loadState({ get: async () => { throw new Error('kv down'); }, put: async () => {} })) === null, 'KV 读不出来时从头算');

console.log(bad ? `probe: ${bad}/${n} failed` : `probe: all passed (${n})`);
if (bad) process.exit(1);
