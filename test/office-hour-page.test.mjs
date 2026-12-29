// Office Hour 的页面（0775；web/src/native/tasks/OfficeHour.tsx、MeetPane.tsx）：三种身份各看到什么、读不到日历时怎么写、一小时的写对。数据都是虚构的
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const esbuild = wreq('esbuild'), SRC = path.resolve('web/src');
globalThis.FIX = {};
const api = `export const useViews = (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v]]) => [k, globalThis.FIX[v] ?? []])), error: undefined, reload: () => {} });
export const rpc = () => Promise.resolve(null), rpcRead = rpc, prefetch = () => {}, view = () => Promise.resolve([]), subjectsOf = () => [], list = (v) => v ?? [], readPresence = () => null, personLabel = (x) => String(x?.name ?? '');
export class ApiError extends Error {}
export const logout = rpc, queryClient = {}, viewKey = (v) => [v];`;
const out = await esbuild.build({ stdin: { contents: `export { MeetPane } from './native/tasks/MeetPane'; export * from './native/tasks/OfficeHour'; export { gridCells, mergeSlots } from './pages/hr/SlotGrid'; export { toGrid, fromGrid, WEEK0 } from './meet'; export { renderToStaticMarkup } from 'react-dom/server'; export { createElement } from 'react';`, resolveDir: SRC, loader: 'ts' },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.woff2': 'empty' },
  define: { 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
  plugins: [{ name: 'src', setup(b) {
    b.onResolve({ filter: /^@\// }, (a) => b.resolve('./' + a.path.slice(2), { resolveDir: SRC, kind: a.kind }));
    b.onLoad({ filter: /web\/src\/api\.ts$/ }, () => ({ contents: api, loader: 'ts' }));
  } }] });
const store = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
Object.assign(globalThis, { window: globalThis, localStorage: store, sessionStorage: store, location: { hash: '', search: '', pathname: '/' }, history: { replaceState() {}, state: null }, addEventListener() {}, removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), document: { createTextNode: () => ({}), getElementsByTagName: () => [{ appendChild() {} }], documentElement: { dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, style: {} }, addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, body: {} } });
const mod = { exports: {} }; new Function('require', 'module', 'exports', out.outputFiles[0].text)(wreq, mod, mod.exports);
const { MeetPane, OfficeForm, OfficeMine, renderToStaticMarkup, createElement: h } = mod.exports;
const text = (el) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
let n = 0; const has = (s, ...xs) => { for (const x of xs) { assert.ok(s.includes(x), `缺「${x}」：${s}`); n++; } }, no = (s, ...xs) => { for (const x of xs) { assert.ok(!s.includes(x), `不该有「${x}」：${s}`); n++; } };

const st = { can_book: true, is_host: false, host_name: '虚构负责人', host_place: null, my_place: null, ready: true, minutes: 30, lead_hours: 24, window_days: 14, minutes_ra: 30, minutes_senior: 60, mine: null, cal_ok_at: null, cal_error: null };
const free = ['2027-03-02T02:00:00Z', '2027-03-02T02:30:00Z', '2027-03-04T06:00:00Z'].map((starts_at) => ({ starts_at }));
const office = (o = {}) => ({ data: {}, st, free, units: [], checking: false, check() {}, reload() {}, ...o });
const meet = { id: 'm1', office: true, host_id: 'D', guest_id: 'A', host_name: '虚构负责人', guest_name: '虚构助理', starts_at: '2027-03-02T02:00:00Z', minutes: 60, status: 'booked', unit_code: 'ZZ-01', unit_name: '虚构单元', topic: '讨论引言', draft_url: 'https://example.test/d', meeting_url: 'https://vc.example.test/1', can_move: true, can_rebook: false, title: null, task_due_at: null, cal_state: 'ok', cal_error: null };
const F = (o, move) => text(h(OfficeForm, { office: office(o), move, onDone() {}, onBack() {} }));
// 选时间
let s = F(); has(s, '与虚构负责人，30 分钟', '3-02 周二', '10:00', '10:30', '3-04 周四', '14:00', '讨论什么', '稿子链接', '约这个时间'); no(s, '研究单元');
has(F({ units: [{ id: '00000000-0000-4000-8000-000000000001', code: 'ZZ-01', name: '虚构单元' }] }), '研究单元');
has(F({ st: { ...st, minutes: 60 } }), '60 分钟');
has(F({ st: { ...st, my_place: { city: '伦敦', tz: 'Europe/London' } } }), '伦敦 03/02 02:00');
s = F({ checking: true }); has(s, '正在看虚构负责人的日历'); no(s, '10:00', '讨论什么');
s = F({ st: { ...st, ready: false }, free: [] }); has(s, '现在读不到虚构负责人的日历，暂时不能预约', '再试一次'); no(s, '讨论什么');
has(F({ free: [], st: { ...st, minutes: 60 } }), '14 天内没有 60 分钟的空闲时间');
s = F({}, { ...meet, minutes: 60 }); has(s, '60 分钟', '10:30', '改到这个时间'); no(s, '10:00', '讨论什么');   // 改时间：照原来的长短，不列原来那一格
// 本人这一节
const M = (m) => text(h(OfficeMine, { office: office(), meet: m, onBook() {}, onMove() {}, setAct() {} }));
has(M(), '每次 30 分钟', '提前 24 小时以上，最远 14 天', '预约时间'); s = M(meet); has(s, '每次 60 分钟', '讨论引言', 'ZZ-01 虚构单元', '稿子', '视频会议', '已写入日历', '改时间', '取消');
has(M({ ...meet, cal_state: 'queued' }), '还没写入日历，会自动再试'); no(M({ ...meet, can_move: false }), '改时间');
// 整栏
const pane = (me, fix) => { globalThis.FIX = { dmeet_setting: [{ on: false, window_days: 7, minutes: 30, rebook_days: 3 }], office_free: free, ...fix }; return text(h(MeetPane, { me })); };
s = pane({ id: 'A', role: 'member' }, { office_state: [{ ...st, mine: 'm1' }], dmeet: [meet, { ...meet, id: 'm0', status: 'cancelled', close_note: '临时有会', can_move: false }] });
has(s, 'Office Hour', '讨论引言', '本人的面谈', '临时有会'); no(s, '可预约时段', '飞书日历');
s = pane({ id: 'P', role: 'member' }, { office_state: [{ ...st, can_book: false, minutes: null }], dmeet: [] }); has(s, '没有约好的面谈。主线任务逾期时'); no(s, 'Office Hour');
const slot = [{ id: 's1', host_id: 'D', dow: 2, start_min: 600, end_min: 720 }], ds = { ...st, can_book: false, is_host: true, minutes: null };
s = pane({ id: 'D', role: 'director' }, { office_state: [ds], dmeet: [{ ...meet, can_move: false, cal_state: 'queued', cal_error: '飞书返回 1：x' }], dmeet_slot: slot });
has(s, '约好的', '虚构助理', '讨论引言', '60 分钟', '日历没写成：飞书返回 1：x', 'RA 30 分钟，Researcher 和 Rising Star 60 分钟', '10:00–12:00', '正在读'); no(s, '看主线任务');
// 逾期面谈的行照旧
s = pane({ id: 'D', role: 'director' }, { office_state: [ds], dmeet: [{ ...meet, office: false, topic: null, unit_code: null, title: '虚构主线任务', task_due_at: '2027-03-01T02:00:00Z', cal_state: null }], dmeet_slot: slot }); has(s, '虚构主线任务', '截止'); no(s, '没有研究单元');
// 设时段的方格到 24:00；最后两格存下来是 22:00–24:00，读回来还是这一段
{ const m = mod.exports, late = m.gridCells(m.WEEK0, 7, 16).slice(14).map((r) => r[1]);
  assert.equal(m.gridCells(m.WEEK0, 7).length, 14, '招聘的方格不变');
  const saved = m.fromGrid(m.mergeSlots(late));
  assert.deepEqual(saved, [{ dow: 2, start: 1320, end: 1440 }]);
  assert.deepEqual(m.fromGrid(m.toGrid(saved.map((x) => ({ id: 'x', host_id: 'h', dow: x.dow, start_min: x.start, end_min: x.end })))), saved); }
console.log(`office-hour-page: ${n} 项通过`);
