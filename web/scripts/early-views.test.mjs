// 首屏成批提前取的视图，页面读数据时怎么接过来（src/api.ts earlyRows）：用一次、出错照常重读、写操作之后作废。只用虚构数据
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/api.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], conditions: ['import'], define: { 'process.env.NODE_ENV': '"production"' } });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let n = 0; const opened = [];
afterEach(() => { for (const a of opened.splice(0)) a.clearAll(); });   // 缓存的到期计时器不清掉，进程不退出
// 每次重新载入一份 api.ts；calls 是真正发出去的请求
async function open(batches, reply) {
  const calls = [];
  globalThis.BroadcastChannel = undefined;
  globalThis.window = { __earlyViews: batches };
  globalThis.fetch = async (u) => { calls.push(decodeURIComponent(String(u))); return reply(String(u)); };
  const api = await import(`data:text/javascript;base64,${Buffer.from(`${out.outputFiles[0].text}\n//${++n}`).toString('base64')}`);
  opened.push(api);
  return { api, calls };
}
const batch = (q, res, at = Date.now()) => ({ at, q, res: Promise.resolve(res) });
const late = () => json([{ id: 'late' }]);

test('接过来用，不再发请求；筛选的键次序不影响；第二次重取照常到服务器', async () => {
  const { api, calls } = await open([batch([['card', {}], ['object_events', { obj_kind: 'x', obj_id: '1' }]], json([{ rows: [{ id: 'a' }] }, { rows: [{ id: 'b' }] }]))], late);
  assert.deepEqual(await api.view('card'), [{ id: 'a' }]);
  assert.deepEqual(await api.view('object_events', { obj_id: '1', obj_kind: 'x' }), [{ id: 'b' }]);
  assert.equal(calls.length, 0);
  assert.deepEqual(await api.view('card', {}, { fresh: true }), [{ id: 'late' }]);
  assert.deepEqual(calls, ['/api/v/card']);
});
test('筛选不同的不接；没取成、其中一张出错、过了 20 秒的照常读', async () => {
  const a = await open([batch([['card', { card_id: '1' }]], json([{ rows: [{ id: 'one' }] }]))], late);
  assert.deepEqual(await a.api.view('card'), [{ id: 'late' }]);
  for (const b of [batch([['card', {}]], json({}, 502)), batch([['card', {}]], json([{ error: '服务器错误' }])), batch([['card', {}]], json([{ rows: [] }]), Date.now() - 21_000), null]) {
    const r = await open([b ?? { at: Date.now(), q: [['card', {}]], res: Promise.reject(new TypeError('断网')) }], late);
    assert.deepEqual(await r.api.view('card'), [{ id: 'late' }]); assert.equal(r.calls.length, 1);
  }
});
test('登录失效时报的还是 401', async () => {
  const { api } = await open([batch([['card', {}]], json({ error: '未登录' }, 401))], () => json({ error: '未登录' }, 401));
  await assert.rejects(api.view('card'), (e) => e.status === 401 && e.message === '未登录');
});
test('只给了前一部分的，直接取全量', async () => {
  const { api, calls } = await open([batch([['request', { kind: 'x' }]], json([{ rows: [{ id: 'a' }], truncated: true }]))], () => json([{ id: 'a' }, { id: 'b' }]));
  assert.equal((await api.view('request', { kind: 'x' })).length, 2);
  assert.deepEqual(calls, ['/api/v/request?kind=x&_all=1']);
});
test('本窗口有写操作之后，没用掉的作废', async () => {
  const { api } = await open([batch([['card', {}]], json([{ rows: [{ id: 'old' }] }]))], late);
  api.invalidate(['finance']);
  assert.deepEqual(await api.view('card'), [{ id: 'late' }]);
});
