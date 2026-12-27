// 首屏提前取（scripts/first-load.mjs）与按需载入：node --test scripts/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { PAGES, boot, closure, finTable } from './first-load.mjs';
import { FIN_ROUTES, SHELL, finReads, yearNow } from '../src/native/finance/reads.ts';
import { REF_VIEWS } from '../src/refdata.ts';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const FIN = finTable(FIN_ROUTES, SHELL, [...REF_VIEWS], () => [0]);
const run = (pathname, hash = '', store = {}) => {
  const calls = [], links = [];
  const ctx = { addEventListener() {}, localStorage: { getItem: (k) => store[k] ?? null }, location: { pathname, hash }, window: {}, Date, URLSearchParams, fetch: (u, o) => { calls.push([u, o.body]); return Promise.resolve(); }, document: { documentElement: { dataset: {} }, createElement: () => ({}), head: { appendChild: (l) => links.push(l.href) } } };
  vm.runInNewContext(`(${boot})(["a.js","b.css"],{"/people":[0,1],"/people/*":[1]},${JSON.stringify(FIN)})`, ctx);
  const batches = Array.from(ctx.window.__earlyViews ?? [], (b) => JSON.parse(JSON.stringify(b.q)));
  return { calls, links, batches, views: batches.flat().map(([n, f]) => JSON.stringify([n, f])) };
};

test('打开名单：脚本、本人信息、名单同时取；请求参数与页面自己发的逐字相同', () => {
  const r = run('/people');
  assert.deepEqual(r.links, ['/a.js', '/b.css']);
  assert.deepEqual(r.calls.map((c) => c[0]), ['/api/v/me', '/api/rpc/people_list']);
  const all = src('native/people/reads.ts').match(/ALL_PEOPLE = (\{.*\});/)[1];
  assert.equal(r.calls[1][1], JSON.stringify(vm.runInNewContext(`(${all})`)));
  assert.deepEqual(run('/', '#/people?show=left').calls, r.calls);
});
test('打开一个人；编号不像编号的不提前取', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  assert.deepEqual(run(`/people/${id}/leave`).calls.slice(1), [['/api/rpc/person_card', JSON.stringify({ id })], ['/api/rpc/people_actions', JSON.stringify({ kind: 'person', id })]]);
  assert.equal(run('/people/me').calls.length, 1);
});
test('公开表单不取任何东西', () => assert.equal(run('/hr-form/x').calls.length + run('/hr-personal/x').calls.length, 0));
test('分包连同静态引入一起算，环不死循环', () => {
  const b = { a: { imports: ['b'], viteMetadata: { importedCss: new Set(['c.css']) } }, b: { imports: ['a'] } };
  assert.deepEqual([...closure(b, 'a')], ['a', 'c.css', 'b']);
});
test('页面总目录不静态引入任何页面；提前取的页面都在', () => {
  assert.ok(!/^import .* from '\.\/.*Page'/m.test(src('native/registry.tsx')));
  for (const f of Object.values(PAGES)) assert.ok(existsSync(new URL(`../src/${f}`, import.meta.url)), f);
});

// ---------- 财务各页（src/native/finance/reads.ts）----------
const UUID = '00000000-0000-4000-8000-000000000001', plain = (list) => list.map(([n, f]) => JSON.stringify([n, f ?? {}])), refs = (list) => list.filter(([n, f]) => !f && REF_VIEWS.includes(n));
const PATHS = ['/s-finance', '/budget-year', '/budget-year/2033', ...['01', '02', '03', '04', '05', '06', '07', '08', 'settings'].map((s) => `/budget-year/2033/${s}`),
  '/requests', '/requests/new', `/requests/${UUID}`, `/req/${UUID}`, '/requests/petty', `/petty/${UUID}`, '/requests/school', '/requests/school/procure', '/requests/ask',
  '/resource', '/resource/cluster', '/resource/api', '/resource/pool', '/resource/stock', `/resource/stock/${UUID}`, `/res/${UUID}`,
  '/funds', `/funds/${UUID}`, `/fund/${UUID}`, '/funds/cards', `/funds/cards/${UUID}`, `/card/${UUID}`, '/funds/ledger', '/funds/settle', '/staff', '/staff/salary', '/finmeet', '/topic/P-T1/budget', '/topic/P-T1/budget/2033'];
test('财务各页都有清单；首屏那一段取的与指到链接时预取的是同一份，一张只取一遍', () => {
  for (const p of PATHS) {
    const want = finReads(p), r = run(p);
    assert.ok(want, p);
    const all = [...want.first, ...want.more];
    assert.deepEqual([...r.views].sort(), [...new Set(plain([...all.filter((s) => !refs([s]).length), ...SHELL]))].sort(), p);
    assert.equal(r.calls.some(([u]) => u.startsWith('/api/ref')), refs(all).length > 0, p);
    assert.ok(r.batches.length === 2 && r.batches.every((b) => b.length > 0 && b.length <= 40), `${p} 一批不超过 40 张（接口上限）`);
    assert.ok(r.calls.length <= 4, `${p} 同时不超过四个请求`);
  }
  assert.deepEqual(run('/', '#/funds/cards?x=1').views, run('/funds/cards/').views);
});
test('别的地址不取财务的视图；公开表单什么都不取', () => {
  for (const p of ['/', '/people', '/topic/P-T1', '/topic/P-T1/spend', '/tasks', '/hr-form/x']) assert.equal(run(p).batches.length, 0, p);
});
test('没写年度的取中心年度（北京时间 11 月起算下一年）；没写哪一步的按上次落在的那一步', () => {
  assert.equal(yearNow(Date.parse('2026-10-31T15:59:00Z')), '2026'); assert.equal(yearNow(Date.parse('2026-10-31T16:01:00Z')), '2027');
  assert.ok(run('/budget-year').views.includes(JSON.stringify(['budget_account_year', { year: yearNow() }])));
  assert.deepEqual(run('/budget-year', '', { fp_budget_at: '2033/04' }).views, run('/budget-year/2033/04').views);
  assert.deepEqual(run('/budget-year', '', { fp_budget_at: 'x&y' }).views, run('/budget-year').views);
});
test('参考数据带上本机的版本号', () => {
  const ref = (s) => run('/requests', '', s).calls.map((c) => c[0]).find((u) => u.startsWith('/api/ref'));
  assert.equal(ref({}), '/api/ref?'); assert.equal(ref({ fp_ref_ver: 'abc' }), '/api/ref?have=abc');
});
test('清单里的每张视图都在那一页的源文件里读，有没有筛选也一致（不一致就会取两遍）', () => {
  for (const r of FIN_ROUTES) {
    const code = r.files.map(src).join('\n');
    for (const [n, f] of [...r.first, ...(r.more ?? [])]) {
      const ok = f ? new RegExp(`\\['${n}', (f\\]|\\{ ?(${Object.keys(f)[0]})\\b)`).test(code) : code.includes(`['${n}']`) || code.includes(`>('${n}')`);
      assert.ok(ok, `${r.at}：${n}${f ? ` ${Object.keys(f)}` : ''}`);
    }
  }
});
test('各栏按需载入：外框不静态引入任何一栏；清单里的第一个文件就是那一栏载入的', () => {
  const frame = src('native/finance/ItemPage.tsx'), tabs = src('native/finance/tabs.tsx');
  assert.ok(!/merged|\.\.\/\.\.\/pages\/|from '\.\/(Requests|School|Funds|Cards|Library|ResOne|Salary)'/.test(frame));
  assert.ok(!/^import .* from '(\.\.\/\.\.\/pages|\.\/[A-Z]|\.\.\/requests)/m.test(tabs));
  for (const r of FIN_ROUTES.filter((x) => !/s-finance|budget-year|finmeet|topic/.test(x.at))) {
    const name = r.files[0].replace(/\.tsx$/, '').replace('native/finance/', './').replace('native/requests/', '../requests/').replace(/^pages\//, '../../pages/');
    assert.ok(tabs.includes(`import('${name}')`), name);
  }
});
