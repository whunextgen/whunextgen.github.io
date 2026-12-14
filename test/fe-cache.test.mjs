// 前端能做的前端做（12-14）：页面数据缓存的归类、参考数据包。只用虚构数据。
//   四、写操作的归类：认不出的清掉全部，人事、经费、会议现场各清各的。
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let n = 0;
const tags = await import('../web/src/tags.ts');

// ---------- 四、写操作的归类 ----------
assert.equal(tags.viewDomain('hr_talent'), 'hr');
assert.equal(tags.viewDomain('card'), 'finance');
assert.equal(tags.viewDomain('budget_line'), 'finance');
assert.equal(tags.viewDomain('meeting_pitch'), 'meeting');
assert.equal(tags.viewDomain('my_todo'), 'other', '待办跨类，任何写操作之后都重取');
assert.equal(tags.viewDomain('project'), 'other');
n++;
assert.deepEqual(tags.rpcScope('hr_talent_action'), ['hr']);
assert.deepEqual(tags.rpcScope('submit_expense_request'), ['finance']);
assert.deepEqual(tags.rpcScope('cast_council_vote'), ['meeting']);
assert.equal(tags.rpcScope('set_unit_basics'), null, '认不出的清掉全部');
n++;
assert.equal(tags.freshMs('me'), 0, '本人信息不缓存（会话续期靠它）');
assert.equal(tags.freshMs('meeting_deck'), 0, '会议幻灯位置不缓存');
assert.ok(tags.freshMs('project') > 0);
n++;

// 页面：退出时清掉浏览器里存的参考数据；写操作清缓存；轮询页面在后台不取
const api = readFileSync('web/src/api.ts', 'utf8'), poll = readFileSync('web/src/poll.ts', 'utf8');
assert.ok(/export const logout = [^\n]*clearAll\(\)/.test(api), '退出时清掉缓存'); n++;
assert.ok(/export const rpc = [\s\S]{0,200}invalidate\(rpcScope\(fn\)\)/.test(api), '写操作按归类清缓存'); n++;
assert.ok(/document\.hidden/.test(poll) && /visibilitychange/.test(poll), '轮询在后台暂停、回到页面即取'); n++;
for (const f of ['web/src/deck.tsx', 'web/src/live.tsx', 'web/src/council.tsx', 'web/src/finmeet.tsx'])
  assert.ok(!/setInterval\((reload|tick, 2000)/.test(readFileSync(f, 'utf8')) && /usePoll\(/.test(readFileSync(f, 'utf8')), `${f} 的轮询改用 usePoll`);
n++;

// ---------- 五、页面数据缓存（api.ts 本身，fetch 换成假的） ----------
{
  const { createRequire } = await import('node:module');
  const path = (await import('node:path')).default;
  const { existsSync } = await import('node:fs');
  const wreq = createRequire(new URL('../web/package.json', import.meta.url));
  const ts = wreq('typescript');
  globalThis.document ??= { getElementById: () => null, hidden: false, documentElement: {} };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  globalThis.sessionStorage ??= globalThis.localStorage;
  const calls = [];
  let people = [{ id: 'a', name: '虚构甲' }];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url, 'https://local.invalid');
    calls.push(`${init?.method ?? 'GET'} ${u.pathname}${u.search}`);
    const ok = (b) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => b });
    if (u.pathname === '/api/ref') return ok({ version: String(people.length), data: { people_pick: people } });
    if (u.pathname.startsWith('/api/rpc/')) return ok({ result: 1 });
    if (u.pathname === '/api/batch') return ok(JSON.parse(u.searchParams.get('q')).map(([v]) => ({ rows: [{ v }] })));
    return ok([{ v: u.pathname.split('/').pop() }]);
  };
  const SRC = path.resolve('web/src'), mods = new Map();
  const load = (file) => {
    if (mods.has(file)) return mods.get(file).exports;
    const js = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const module = { exports: {} }; mods.set(file, module);
    const req = (m) => { if (!m.startsWith('.')) return wreq(m); const b = path.resolve(path.dirname(file), m); return load([`${b}.ts`, `${b}.tsx`, b].find((x) => existsSync(x))); };
    new Function('require', 'module', 'exports', js)(req, module, module.exports);
    return module.exports;
  };
  const A = load(path.join(SRC, 'api.ts'));
  const tick = () => new Promise((r) => setTimeout(r, 5));
  await Promise.all([A.view('project'), A.view('project'), A.view('card')]);
  assert.equal(calls.filter((c) => c.includes('/api/batch')).length, 1, '同时读的合成一批');
  assert.ok(calls.at(-1).includes('project') && calls.at(-1).includes('card') && calls.at(-1).split('project').length === 2, '同一张不重复请求'); n++;
  calls.length = 0;
  await A.view('project'); await A.view('card');
  assert.equal(calls.length, 0, '新鲜期内再读不发请求'); n++;
  await A.view('project', {}, { fresh: true }); await tick();
  assert.equal(calls.length, 1, 'fresh 照常到服务器取'); n++;
  calls.length = 0;
  await A.rpc('cast_council_vote', {});
  await A.view('card'); await A.view('project');
  assert.deepEqual(calls.filter((c) => c.startsWith('GET')).map((c) => c.split('?')[0]), ['GET /api/v/project'], '会议现场的写操作不清经费的视图，未归类的照清'); n++;
  calls.length = 0;
  await A.rpc('set_unit_basics', {});
  await A.view('card');
  assert.equal(calls.filter((c) => c.startsWith('GET')).length, 1, '认不出的写操作清掉全部'); n++;
  A.clearAll(); calls.length = 0;
  await A.view('card');
  assert.equal(calls.length, 1, '退出清掉缓存'); n++;
}

console.log(`fe-cache: ${n} 项通过`);
process.exit(0);   // 页面缓存开的 BroadcastChannel 会让进程不退出
