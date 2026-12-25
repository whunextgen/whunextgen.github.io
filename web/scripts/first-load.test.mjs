// 首屏提前取（scripts/first-load.mjs）与按需载入：node --test scripts/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { PAGES, boot, closure } from './first-load.mjs';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const run = (pathname, hash = '') => {
  const calls = [], links = [];
  const ctx = { addEventListener() {}, localStorage: { getItem: () => null }, location: { pathname, hash }, window: {}, Date, fetch: (u, o) => { calls.push([u, o.body]); return Promise.resolve(); }, document: { documentElement: { dataset: {} }, createElement: () => ({}), head: { appendChild: (l) => links.push(l.href) } } };
  vm.runInNewContext(`(${boot})(["a.js","b.css"],{"/people":[0,1],"/people/*":[1]})`, ctx);
  return { calls, links, keys: Object.keys(ctx.window.__early ?? {}) };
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
