// 人员页面的几处判断（web/src/native/people）：不连数据库，只用虚构数据。核对：
// 一、「现在」一行空的不占位；二、筛选同一样里是「或」、不同样之间是「并且」，没填的不算进任何一种；
// 三、登记新人只传填了的；更正只传改了的几格，没有改动不提交；就地改和批量改只传改了的几格和打开时看到的值，存好只换这几个人。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const ts = createRequire(new URL('../web/package.json', import.meta.url))('typescript');
const t = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const calls = [], stub = new Proxy({}, { get: (_, k) => (k === '__esModule' ? true : () => null) });
const known = { '../../i18n': { t }, '../../base': { day: (d) => String(d).slice(0, 10), PERSON: {} }, '../../api': { queryClient: { getQueryData: () => undefined, setQueryData() {} }, rpc: async (fn, a) => { calls.push([fn, a]); return fn === 'people_edit' ? { rows: [], failed: [], same: [], changed: 1 } : 'id'; }, rpcRead: async () => null, viewQuery: () => ({}) }, '../kit': { notify: { ok() {} } }, '../../bridge': { go() {} } };
const load = (f, more = {}) => {
  const js = ts.transpileModule(readFileSync(`web/src/native/people/${f}.tsx`, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)((m) => more[m] ?? known[m] ?? stub, module, module.exports);
  return module.exports;
};
const data = load('data'), { matches } = load('Filter', { './data': data }), act = load('personActs', { './data': data }), edit = load('edit', { './data': data, './reads': { ALL_PEOPLE: {}, readQuery: () => ({ queryKey: ['x'] }) } });

const none = { org: null, dept: null, role: null, mentor: null, campus: null, mode: null, city: null, load: null, roster: null, visiting: null };
eq(data.nowLine({ ...none, campus: 'out', mode: 'online', load: 'part', city: '上海', roster: 'on' }), '校外 · 线上 · 兼职 · 上海');
eq(data.nowLine({ ...none, city: '上海', roster: 'off', visiting: true }), '上海', '空的不占位');
eq(data.nowLine(none), '');
eq(data.during({ start_on: null, end_on: '2026-08-31' }), '起始日不详 至 2026-08-31');
eq(data.during({ start_on: '2999-01-01', end_on: null }), '2999-01-01 起', '还没到的不写「至今」');

const a = { ...none, campus: 'out', mode: 'online', load: 'part' };
eq([matches(a, []), matches(a, ['out', 'online', 'part']), matches(a, ['out', 'offline']), matches(a, ['offline', 'online', 'out']), matches(none, ['out']), matches(undefined, ['on'])], [true, true, false, true, false, false]);

const who = { id: 'p1', name: '虚构甲' }, val = (x) => Object.fromEntries(x.fields.map((f) => [f.name, f.value ?? '']));
const span = (part, fields, start_on = '2026-01-01', end_on = null) => ({ id: 's1', person_id: 'p1', part, label: '一段', detail: null, start_on, end_on, voided: false, void_note: null, replaces: null, fields: { ...fields, start_on, end_on } });
await act.addPerson({ name: '虚构甲', status: 'active', joined_on: '', org: '虚构大学', visiting: 'false' });
eq(calls.pop(), ['person_register', { fields: { name: '虚构甲', status: 'active', org: '虚构大学' } }], '没填的不传');
const mode = span('mode', { mode: 'offline', city: '武汉', load: 'full' }), term = span('term', { roster: 'on', visiting: null, contract_no: null }, '2026-01-01', '2027-12-31');
const fix = act.fixAct(who, mode);
await assert.rejects(fix.run({ ...val(fix), note: '写错' }), /没有改动/); n++;
await fix.run({ ...val(fix), city: '', note: '写错' });
eq(calls.pop(), ['person_span_fix', { part: 'mode', id: 's1', fields: { city: null }, note: '写错' }], '只传改了的，清空传空');
await fix.run({ ...val(fix), city: '上海', remove: 'true', note: '重复' });
eq(calls.pop()[1].fields, { remove: true });
eq([fix.fields.find((f) => f.name === 'note').required ?? true, act.fixAct(who, term).fields.some((f) => f.name === 'roster')], [true, false], '原因必填；现在的编内非编不在更正里改');
// 名单和个人页共用的改法：只传改了的几格和打开时看到的值；存好只换这几个人，别人不动
const row = (id, x = {}) => ({ ...none, id, name: id, units: [], rank: 'intern', no: null, joined_on: null, left_on: null, direction: null, ...x }), pa = row('a', { role: 'master' }), pb = row('b');
const T = [pa, pb].map(edit.targetOf);
eq([T[0].v.role, T[0].v.visiting, T[1].v.role, T[0].teacher], ['master', 'false', '', false]);
await edit.editPeople({ people: T, part: 'school', to: { role: 'phd', mentor: null }, on: '2026-12-01' });
eq(calls.pop(), ['people_edit', { people: ['a', 'b'], part: 'school', to: { role: 'phd', mentor: null }, was: { a: { role: 'master', mentor: null }, b: { role: null, mentor: null } }, wrong: false, on: '2026-12-01', note: null }]);
await edit.editPeople({ people: [T[1]], part: 'record', to: { edu: '博士' }, wrong: true });
eq(calls.pop()[1].was, { b: {} }, '名单里看不到的格子不带打开时的值');
const list = { rows: [pa, pb], counts: { on: 2 } }, next = edit.putRows(list, { rows: [{ ...pb, role: 'phd' }], counts: { on: 3 } });
eq([next.rows[0] === pa, next.rows[1].role, next.counts.on, edit.putRows(undefined, { rows: [] })], [true, 'phd', 3, undefined]);
eq([edit.BATCH.every((k) => edit.EDITS[k] && !edit.EDITS[k].one), Object.values(edit.EDITS).filter((e) => e.director).map((e) => e.key)], [true, ['rank', 'units', 'report']], '只能一个人改的不进批量；级别和研究单元只有中心负责人');
// 按课题看：课题一层、单元一层；在两个单元的人两处都有，负责人在前，没进单元的在最后
const u = (id, code, topic, owner = false) => ({ id, code, name: `单元${id}`, topic, owner, member: true }), P = (id, ...units) => ({ id, name: id, units });
const gs = data.byTopic([P('甲', u('1', 'P-01-01', '课题一')), P('乙', u('1', 'P-01-01', '课题一', true), u('2', 'P-02-01', '课题二')), P('丙'), P('丁', u('3', 'P-09', null))]);
eq(gs.map((g) => [g.title, !!g.top, g.rows.map((p) => p.id)]), [['课题二', true, []], ['单元2', false, ['乙']], ['课题一', true, []], ['单元1', false, ['甲', '乙']], ['没挂课题', true, []], ['单元3', false, ['丁']], ['没有研究单元', true, ['丙']]]);
eq([gs.find((g) => g.key === '1').mark(P('乙', u('1', 'P-01-01', '课题一', true))), gs.find((g) => g.key === '1').first(P('甲', u('1', 'P-01-01', '课题一')))], ['负责人', false]);
eq(data.byTopic([P('甲', u('1', 'a', '课题一'))]).length, 2, '人人都有单元，就没有最后那一组');
assert.equal(calls.length, 0); n++;
console.log(`people-web：${n} 项通过`);
