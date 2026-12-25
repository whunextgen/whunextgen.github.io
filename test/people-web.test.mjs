// 人员页面的几处判断（web/src/native/people）：不连数据库，只用虚构数据。核对：
// 一、「现在」一行空的不占位；二、筛选同一样里是「或」、不同样之间是「并且」，没填的不算进任何一种；
// 三、登记新人只传填了的；换一段的日期要在现在这段之后；补填不改起止日；更正、修改资料只传改了的几格，没有改动不提交；换一段、补填带上打开时看到的那一段。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const ts = createRequire(new URL('../web/package.json', import.meta.url))('typescript');
const t = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const calls = [], stub = new Proxy({}, { get: (_, k) => (k === '__esModule' ? true : () => null) });
const known = { '../../i18n': { t }, '../../ui': { day: (d) => String(d).slice(0, 10), PERSON: {} }, '../../api': { rpc: async (fn, a) => { calls.push([fn, a]); return 'id'; }, rpcRead: async () => null, viewQuery: () => ({}) }, '../kit': { notify: { ok() {} } }, '../../bridge': { go() {} } };
const load = (f, more = {}) => {
  const js = ts.transpileModule(readFileSync(`web/src/native/people/${f}.tsx`, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)((m) => more[m] ?? known[m] ?? stub, module, module.exports);
  return module.exports;
};
const data = load('data'), { matches } = load('Filter', { './data': data }), act = load('personActs', { './data': data });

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
const mode = span('mode', { mode: 'offline', city: '武汉', load: 'full' }), swap = act.partAct(who, 'mode', mode);
eq([val(swap).city, swap.fields.find((f) => f.name === 'start').required], ['武汉', true], '换一段带出现在的值，起始日必填');
assert.throws(() => swap.run({ ...val(swap), start: '2026-01-01' }), /起始日之后/); n++;
await swap.run({ ...val(swap), start: '2026-09-01', mode: 'online' });
eq(calls.pop(), ['person_span_set', { part: 'mode', person: 'p1', seen: 's1', start: '2026-09-01', end: null, fields: { mode: 'online', load: 'full', city: '武汉' } }]);
const first = act.partAct(who, 'mode'); eq(first.fields[0].required, false, '第一次填，起始日可以空着');
await first.run({ ...val(first), mode: 'online' }); eq(calls.pop()[1].seen, null, '第一次填，没有看到的那一段');
const term = span('term', { roster: 'on', visiting: null, contract_no: null }, '2026-01-01', '2027-12-31'), blank = act.blankAct(who, term);
await blank.run({ ...val(blank), contract_no: 'X-1' });
eq(calls.pop(), ['person_span_set', { part: 'term', person: 'p1', seen: 's1', start: '2026-01-01', end: '2027-12-31', fields: { roster: 'on', contract_no: 'X-1', visiting: false } }], '补填不改起止日');
const fix = act.fixAct(who, mode);
await assert.rejects(fix.run({ ...val(fix), note: '写错' }), /没有改动/); n++;
await fix.run({ ...val(fix), city: '', note: '写错' });
eq(calls.pop(), ['person_span_fix', { part: 'mode', id: 's1', fields: { city: null }, note: '写错' }], '只传改了的，清空传空');
await fix.run({ ...val(fix), city: '上海', remove: 'true', note: '重复' });
eq(calls.pop()[1].fields, { remove: true });
eq([fix.fields.find((f) => f.name === 'note').required ?? true, act.fixAct(who, term).fields.some((f) => f.name === 'roster')], [true, false], '原因必填；现在的编内非编不在更正里改');
const base = { id: 'p1', name: '虚构甲', joined_on: '2026-10-01', direction: null, edu: '硕士' }, rec = data.personFields(base), was = val({ fields: rec });
assert.throws(() => data.saveRecord(base, rec, was), /没有改动/); n++;
await data.saveRecord(base, rec, { ...was, direction: '方向', edu: '' });
eq(calls.pop(), ['person_record_edit', { id: 'p1', to: { edu: null, direction: '方向' }, was: { edu: '硕士', direction: null } }], '修改资料只传改了的，连同打开时看到的值');
assert.equal(calls.length, 0); n++;
console.log(`people-web：${n} 项通过`);
