// 前端能做的前端做（12-14）：页面数据缓存的归类、参考数据包。只用虚构数据。
//   一、参考数据包里的视图，登录的人看到的都一样（中心负责人、普通成员读出来逐行相同），没登录的读不到；
//   二、页面和接口层的参考视图名单一致；
//   三、接口层的参考数据包：内存里有的不重读，fresh 重读，版本号随内容变；
//   四、写操作的归类：认不出的清掉全部，人事、经费、会议现场各清各的。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

let n = 0;
const W = await import('../worker/src/index.ts');
const tags = await import('../web/src/tags.ts');

// ---------- 二、名单一致 ----------
const webRef = readFileSync('web/src/refdata.ts', 'utf8').match(/export const REF_VIEWS = \[([^\]]+)\]/)[1].match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1));
assert.deepEqual(webRef, [...W.REF_VIEWS], '页面和接口层的参考视图名单一致'); n++;
assert.ok(!W.REF_VIEWS.some((v) => v.startsWith('arrange_')), '「人员 › 安排」只有中心负责人能读，不能进全员共用的参考数据包'); n++;
for (const v of W.REF_VIEWS) assert.ok(W.VIEWS.has(v), `参考视图 ${v} 在接口目录里`);
n++;

// ---------- 一、参考视图人人一样 ----------
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const D = (await one("insert into app_user(name,role,feishu_open_id) values('虚构主任','director','demo-open-ref-d') returning id")).id;
const M = (await one("insert into app_user(name,role,feishu_open_id) values('虚构成员','member','demo-open-ref-m') returning id")).id;
await q("insert into person(name, status, user_id) values ('虚构主任','active',$1), ('虚构成员','active',$2), ('虚构未登录','active',null)", [D, M]);
const readAs = async (uid) => {
  await q("select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)", [uid]);
  const out = {};
  for (const v of W.REF_VIEWS) out[v] = await q(`select * from api.${v} order by 1`);
  return out;
};
const asD = await readAs(D), asM = await readAs(M), asNone = await readAs('');
for (const v of W.REF_VIEWS) {
  assert.deepEqual(asM[v], asD[v], `api.${v}：中心负责人和普通成员读出来一样`);
  assert.equal(asNone[v].length, 0, `api.${v}：没登录的读不到`);
}
assert.ok(asM.people_pick.length >= 2 && asM.person_pick.length >= 3, '夹具里的人读得到'); n++;
// 视图定义里不按读的人区分（只有 app_role() is not null）
for (const v of W.REF_VIEWS) {
  const d = (await one('select pg_get_viewdef($1::regclass, true) d', [`api.${v}`])).d.replace(/app_role\(\) IS NOT NULL/g, '');
  assert.ok(!/app_uid\(\)|has_perm|app_role\(\)|can_[a-z_]+\(|is_on_|is_organizer|current_setting/.test(d), `api.${v} 不按读的人区分`);
}
n++;

// ---------- 三、接口层的参考数据包 ----------
W.refForget();
let reads = 0, data = { people_pick: [{ id: 'a', name: '虚构甲' }] };
const read = async () => { reads++; return structuredClone(data); };
const p1 = await W.refPack(read, { now: 1000 });
const p2 = await W.refPack(read, { now: 2000 });
assert.equal(reads, 1, '内存里有的不重读'); assert.equal(p2.ver, p1.ver); n++;
const [c1, c2] = await Promise.all([W.refPack(read, { fresh: true }), W.refPack(read, { fresh: true })]);
assert.equal(reads, 2, '同时来的只读一次'); assert.equal(c1.ver, c2.ver); assert.equal(c1.ver, p1.ver, '内容没变，版本号不变'); n++;
data = { people_pick: [{ id: 'a', name: '虚构甲' }, { id: 'b', name: '虚构乙' }] };
const p3 = await W.refPack(read, { fresh: true });
assert.notEqual(p3.ver, p1.ver, '内容变了，版本号变'); n++;
assert.ok(W.refPeek(), '刚读过的在内存里'); W.refForget(); assert.equal(W.refPeek(), null, '写操作之后作废'); n++;
assert.equal(W.refPeek(Date.now() + W.REF_TTL_MS + 1), null, '过了留存期不用'); n++;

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
const api = readFileSync('web/src/api.ts', 'utf8'), refsrc = readFileSync('web/src/refdata.ts', 'utf8'), poll = readFileSync('web/src/poll.ts', 'utf8');
assert.ok(/export const logout = [^\n]*clearAll\(\)/.test(api) && /deleteDatabase/.test(refsrc), '退出时清掉缓存和 IndexedDB'); n++;
assert.ok(/export const rpc = [\s\S]{0,240}invalidate\(rpcScope\(fn\)\)/.test(api), '写操作按归类清缓存'); n++;
assert.ok(/document\.hidden/.test(poll) && /visibilitychange/.test(poll), '轮询在后台暂停、回到页面即取'); n++;
for (const f of ['web/src/native/meet/deck.tsx', 'web/src/live.tsx', 'web/src/native/meet/FinDeck.tsx'])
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
  calls.length = 0;
  const r1 = await A.view('people_pick');
  assert.deepEqual(r1, people); assert.ok(calls.some((c) => c.startsWith('GET /api/ref')), '参考数据走数据包'); n++;
  calls.length = 0;
  people = [...people, { id: 'b', name: '虚构乙' }];
  await A.rpc('hr_talent_action', {});
  const r2 = await A.view('people_pick');
  assert.equal(r2.length, 2, '写过之后核对版本，拿到新的');
  assert.ok(calls.some((c) => /\/api\/ref\?have=1&fresh=1/.test(c)), '写过之后带 fresh=1、带手上的版本号'); n++;
  A.clearAll(); calls.length = 0;
  await A.view('card');
  assert.equal(calls.length, 1, '退出清掉缓存'); n++;
}

console.log(`fe-cache: ${n} 项通过`);
process.exit(0);   // 页面缓存开的 BroadcastChannel 会让进程不退出
