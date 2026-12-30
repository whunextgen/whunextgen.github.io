// 会议（src/native/meet/model.ts、src/native/meet/deck.tsx）：列表分组、页序、翻页、倒计时、本人发言的稿子。只用虚构数据
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const load = async (p) => { const out = await build({ entryPoints: [at(p)], bundle: true, write: false, format: 'esm', platform: 'neutral' }); return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`); };
const { groupMeets, slidesOf, turn, timerAt, leftMs, normPos, mySpeak, reportsOf, clock, pitchNow, missed, keepZoom, updateState } = await load('../src/native/meet/model.ts');
const { MAX_ZOOM, fitScale, scaleOf, viewAt, zoomAt, wideView, topOf, stepZoom, scrollOf, cleanView } = await load('../src/native/meet/zoom.ts');
const { latestWriter, keepTrying, same } = await load('../src/native/meet/sync.ts');

const row = (id, starts_at, state = 'next', kind = 'seminar') => ({ id, starts_at, state, kind });
const rep = (id, o = {}) => ({ pitch_id: id, status: 'accepted', talk: 10, discuss: 6, speakers: [], ...o });

test('列表：今天按北京时间算，正在开的总在今天，以往倒着排', () => {
  const g = groupMeets([row('later', '2027-01-13T17:00:00Z'), row('tonight', '2027-01-12T13:00:00Z'), row('early', '2027-01-11T17:00:00Z'), row('over', '2027-01-10T17:00:00Z', 'live'),
    row('p1', '2027-01-05T09:00:00Z', 'past'), row('p2', '2027-01-08T09:00:00Z', 'past'), row('off', '2027-01-09T09:00:00Z', 'cancelled'), row('off2', '2027-01-15T09:00:00Z', 'cancelled')], '2027-01-12');
  assert.deepEqual(g.today.map((x) => x.id), ['over', 'early', 'tonight']);   // 17:00Z 是北京次日 1 点
  assert.deepEqual(g.next.map((x) => x.id), ['later', 'off2']);
  assert.deepEqual(g.past.map((x) => x.id), ['p2', 'p1']);
});
test('列表：按类别筛选', () => {
  const g = groupMeets([row('a', '2027-01-12T13:00:00Z'), row('b', '2027-01-12T14:00:00Z', 'next', 'lecture')], '2027-01-12', 'lecture');
  assert.deepEqual(g.today.map((x) => x.id), ['b']);
});

const who = (...xs) => xs.map((id) => ({ id, name: `虚构${id}` }));
const R2 = [rep('a', { speakers: who('u1', 'u2', 'u3') }), rep('b')], brief = (p) => p.key + (p.page ? `#${p.page}` : '') + (p.speaker ? `@${p.speaker.id}` : '');
const pagesOf = (p) => (p.key.startsWith('pages:') ? 2 : null);
test('页序只有签到页、每份的稿子和讨论', () => assert.deepEqual(slidesOf(R2), ['signin', 'pages:a', 'queries:a', 'pages:b', 'queries:b']));
test('下一页：稿子翻完，发言的人一个一个来，再到下一份；没有人发言的讨论只占一页；上一页原路退回', () => {
  let p = { key: 'signin' }; const seen = [], last = {};
  for (let i = 0; i < 11; i++) { p = turn(R2, p, 1, pagesOf(p), last); if (p.page) last[p.key.slice(6)] = p.page; seen.push(brief(p)); }
  assert.deepEqual(seen, ['pages:a#1', 'pages:a#2', 'queries:a@u1', 'queries:a@u2', 'queries:a@u3', 'pages:b#1', 'pages:b#2', 'queries:b', 'queries:b', 'queries:b', 'queries:b']);
  const back = []; for (let i = 0; i < 9; i++) { p = turn(R2, p, -1, pagesOf(p), last); back.push(brief(p)); }
  assert.deepEqual(back, ['pages:b#2', 'pages:b#1', 'queries:a@u3', 'queries:a@u2', 'queries:a@u1', 'pages:a#2', 'pages:a#1', 'signin', 'signin']);
});
test('上一页：从讨论回到这份稿子离开时的那一页；没有文件的稿子只占一页', () => {
  assert.equal(brief(turn(R2, { key: 'queries:b' }, -1, null, { b: 7 })), 'pages:b#7');
  assert.equal(brief(turn(R2, { key: 'pages:b', page: 1 }, 1, null)), 'queries:b');
  assert.deepEqual(turn(R2, { key: 'signin' }, -1, null), { key: 'signin' });
});
test('位置记的是人：晚到的排在最后，不影响正在说的；名单里没有这个人了，接着他后面那位', () => {
  const at = { key: 'queries:a', speaker: { id: 'u2', name: '虚构u2', n: 1 } }, go = (xs, d) => brief(turn([rep('a', { speakers: who(...xs) }), rep('b')], at, d, null, { a: 1 }));
  assert.equal(go(['u1', 'u2', 'u3', 'u9'], 1), 'queries:a@u3'); assert.equal(go(['u0', 'u1', 'u2', 'u3'], 1), 'queries:a@u3'); assert.equal(go(['u0', 'u1', 'u2', 'u3'], -1), 'queries:a@u1');
  assert.equal(go(['u1', 'u3'], 1), 'queries:a@u3'); assert.equal(go(['u1', 'u3'], -1), 'queries:a@u1'); assert.equal(go(['u1'], 1), 'pages:b#1');
  const end = { key: 'queries:a', speaker: { id: 'u3', name: '虚构u3', n: 2 } }; assert.equal(brief(turn([rep('a', { speakers: who('u1', 'u2', 'u3', 'u9') }), rep('b')], end, 1, null)), 'queries:a@u9');
  assert.equal(brief(turn(R2, { key: 'queries:a' }, 1, null)), 'queries:a@u1', '还没请人的从第一位开始');
});
test('旧幻灯留下的位置换到对应的新页', () => {
  assert.equal(normPos({ key: 'agenda' }).key, 'signin'); assert.equal(normPos({ key: 'title:a' }).key, 'pages:a');
  assert.equal(normPos({ key: 'pick:a:x' }).key, 'queries:a'); assert.deepEqual(normPos({ key: 'pages:a', page: 3 }), { key: 'pages:a', page: 3 });
});
test('倒计时：报告算一次，讨论每换一个人重新算；回头看不重算，到点只变负数', () => {
  const at = (id, n = 0) => ({ key: 'queries:a', speaker: { id, name: id, n } }), a = rep('a', { speakers: who('u1', 'u2', 'u3') }), pg = { key: 'pages:a', page: 1 };
  const t1 = timerAt(null, pg, 1000), t2 = timerAt(t1, at('u1'), 61000), t3 = timerAt(t2, at('u2', 1), 200000);
  assert.deepEqual(t2, { pitch: 'a', at: 1000, talk: 61000, who: 'u1' }); assert.deepEqual(t3, { pitch: 'a', at: 1000, talk: 200000, who: 'u2' });
  assert.equal(timerAt(t2, pg, 90000), t2); assert.equal(timerAt(t2, at('u1'), 90000), t2); assert.equal(timerAt(t2, { key: 'signin' }, 90000), t2);
  assert.equal(leftMs(t2, at('u1'), a, 61000), 120000); assert.equal(leftMs(t3, at('u2', 1), a, 200000), 120000, '换人从每人的分钟数重新算'); assert.equal(leftMs(t3, at('u2', 1), a, 200000 + 180000), -60000);
  assert.equal(leftMs(t3, at('u1'), a, 200000), null, '自己翻到别人那里不显示'); assert.equal(leftMs(t2, { key: 'pages:b' }, rep('b'), 61000), null); assert.equal(leftMs(timerAt(null, { key: 'queries:b' }, 1), { key: 'queries:b' }, rep('b', { discuss: 0 }), 1), null);
  assert.equal(clock(-60000), '1:00');
});
test('翻过去了还没发言的：只列前面几份里的，停在签到页按最近翻过的算', () => {
  const xs = [rep('a', { speakers: [{ id: 'u1', name: '甲', spoke: true }, { id: 'u2', name: '乙', spoke: false }] }), rep('b', { speakers: who('u3') })], no = new Set(), ids = (now, id, said = no) => missed(xs, now, id, said).map((s) => s.id);
  assert.equal(pitchNow({ key: 'signin', timer: { pitch: 'b', at: 1 } }), 'b'); assert.equal(pitchNow({ key: 'queries:a' }), 'a'); assert.equal(pitchNow(null), undefined);
  assert.deepEqual(ids('b', 'a'), ['u2']); assert.deepEqual(ids('b', 'a', new Set(['u2'])), []); assert.deepEqual(ids('a', 'a'), []); assert.deepEqual(ids('a', 'b'), []); assert.deepEqual(ids(undefined, 'a'), []);
});
test('本人发言的稿子：先看 my_speak，没有的从名单里找；没接收的不算', () => {
  const agenda = [rep('a', { status: 'pending', speakers: [{ id: 'u', name: '虚构甲' }] }), rep('b', { speakers: [{ id: 'u', name: '虚构甲' }] }), rep('c')];
  assert.equal(mySpeak({ agenda, my_speak: 'c' }, 'u').pitch_id, 'c'); assert.equal(mySpeak({ agenda, my_speak: { pitch_id: 'c' } }, 'u').pitch_id, 'c');
  assert.equal(mySpeak({ agenda, my_speak: null }, 'u').pitch_id, 'b'); assert.equal(mySpeak({ agenda, my_speak: null }, 'v'), undefined);
  assert.deepEqual(reportsOf({ agenda }).map((x) => x.pitch_id), ['b', 'c']);
});
test('幻灯：只有人点了才翻，计时器只更新钟点；没有散会、写质疑、举手、点到', () => {
  const s = readFileSync(at('../src/native/meet/deck.tsx'), 'utf8');
  assert.equal(s.split('setInterval(').length - 1, 1); assert.match(s, /setInterval\(\(\) => set\(Date\.now\(\)\), 1000\)/);
  assert.equal(s.split("rpc('deck_set'").length - 1, 1);
  assert.doesNotMatch(s, /end_meeting|close_pitch|submit_query_draft|hand_set|call_mark|draft_/);
});

// ---------- 放大缩小 ----------
const A4 = { w: 600, h: 850 }, HOST = { w: 1000, h: 600 }, PHONE = { w: 320, h: 330 }, TALL = { w: 300, h: 700 }, near = (a, b, e = 0.002) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
// 一块窗口里看得到这一页的哪一块：[左, 上, 右, 下]
const seen = (box, page, v, drive) => { const s = scaleOf(box, page, v, drive), [l, t] = scrollOf(page, s, box, v && viewAt(box, page, s / fitScale(box, page), v.x, v.y)), pw = page.w * s, ph = page.h * s;
  return [Math.min(l, Math.max(0, pw - box.w)) / pw, Math.min(t, Math.max(0, ph - box.h)) / ph, Math.min(1, (l + box.w) / pw), Math.min(1, (t + box.h) / ph)]; };
test('放大：跟着的人屏幕不一样大，也看得到主持人看到的那一整块；同样大的分毫不差', () => {
  for (const host of [HOST, PHONE, TALL]) for (const z of [1.2, 2, 3.4, 5]) for (const [x, y] of [[0, 0], [0.5, 0.5], [0.7, 0.3], [1, 1]]) {
    const v = viewAt(host, A4, z, x, y), a = seen(host, A4, v, true);
    const twin = seen(host, A4, v, false); a.forEach((n, i) => near(n, twin[i]));
    for (const box of [HOST, PHONE, TALL, { w: 1900, h: 1000 }]) { const b = seen(box, A4, v, false); assert.ok(b[0] <= a[0] + 0.002 && b[1] <= a[1] + 0.002 && b[2] >= a[2] - 0.002 && b[3] >= a[3] - 0.002, JSON.stringify({ host, box, z, x, y, a, b })); }
  }
});
test('放大：鼠标下面的字不动，靠边的不露出纸外；缩到头是整页', () => {
  const v = zoomAt(HOST, A4, viewAt(HOST, A4, 3, 0.5, 0.5), 4, 300, 200), k0 = fitScale(HOST, A4) * 3, k1 = fitScale(HOST, A4) * 4;
  near(0.5 + (300 - 500) / (A4.w * k0), v.x + (300 - 500) / (A4.w * k1)); near(0.5 + (200 - 300) / (A4.h * k0), v.y + (200 - 300) / (A4.h * k1));
  const c = viewAt(HOST, A4, 2, 0, 1); assert.equal(c.x, 0.5, '整宽都看得到，左右居中'); near(c.y, 1 - c.h / 2);
  assert.equal(zoomAt(HOST, A4, v, 1), undefined); assert.equal(zoomAt(HOST, A4, undefined, 99).z, MAX_ZOOM); assert.equal(viewAt(HOST, A4, 1, 0.5, 0.5), undefined);
  assert.deepEqual([stepZoom(1, 1), stepZoom(1.3, 1), stepZoom(1.3, -1), stepZoom(1, -1), stepZoom(5, 1)], [1.25, 1.5, 1.25, 1, 5]);
});
test('适应宽度：从页首看起；换了窗口大小，倍数按整页算不变，适应宽度的照样占满', () => {
  const v = wideView(HOST, A4); near(scaleOf(HOST, A4, v, true) * A4.w, HOST.w); near(v.y, v.h / 2); near(scaleOf({ w: 1900, h: 900 }, A4, v, true) * A4.w, 1900);
  const u = viewAt(HOST, A4, 2, 0.5, 0.5); near(scaleOf(PHONE, A4, u, true) / fitScale(PHONE, A4), 2);
  assert.equal(wideView(HOST, { w: 1000, h: 300 }), undefined, '本来就占满宽的');
});
test('位置：同一份里翻页留着倍数、从页首看起，换一份回到整页；旧位置和不对的数当整页；写得下 2000 字', () => {
  const view = viewAt(HOST, A4, 2.5, 0.6, 0.9), p = { key: 'pages:a', page: 2, view };
  assert.deepEqual(keepZoom(p, { key: 'pages:a', page: 3 }), { key: 'pages:a', page: 3, view: topOf(view) }); near(topOf(view).y, view.h / 2); assert.equal(topOf(view).x, view.x);
  for (const to of [{ key: 'pages:b', page: 1 }, { key: 'queries:a' }]) assert.equal(keepZoom(p, to), to);
  assert.deepEqual(normPos(p), p); assert.deepEqual(normPos({ key: 'pages:a', page: 3 }), { key: 'pages:a', page: 3 }); assert.deepEqual(normPos({ key: 'fin:cards', page: 1 }), { key: 'fin:cards', page: 1 });
  for (const bad of [null, 'x', { z: 2 }, { ...view, w: 0 }, { ...view, x: -1 }, { ...view, z: 1 }, { ...view, h: '1' }]) assert.equal(normPos({ ...p, view: bad }).view, undefined);
  assert.equal(cleanView({ ...view, z: 99 }).z, MAX_ZOOM);
  const id = '00000000-0000-0000-0000-000000000000'; assert.ok(JSON.stringify({ key: `pages:${id}`, page: 5000, view: { ...view, wide: true }, timer: { pitch: id, at: 1e13, talk: 1e13, who: id } }).length < 500);
});

// ---------- 写位置、取稿子 ----------
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
test('写位置：一次一个，连着翻只发最后一个；没写完时读到的不算数', async (c) => {
  c.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent = [], open = [], fails = []; const w = latestWriter({ send: (v) => { sent.push(v); return new Promise((ok, no) => open.push({ ok, no })); }, fail: (e) => fails.push(e) });
  const m0 = w.mark(); assert.notEqual(m0, null);
  w.put(1); w.put(2); w.put(3); assert.deepEqual(sent, [1]); assert.equal(w.mark(), null);
  open[0].ok(); await settle(); assert.deepEqual(sent, [1, 3]); open[1].ok(); await settle(); assert.notEqual(w.mark(), null); assert.notEqual(w.mark(), m0, '开始读以后翻过的，读到的作废'); assert.deepEqual(fails, []);
});
test('写位置：放大、拖动每 0.3 秒最多一次，停下来的那一次一定发；翻页不等', async (c) => {
  c.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent = [], w = latestWriter({ send: async (v) => { sent.push(v); }, fail: () => {} });
  for (let i = 1; i <= 60; i++) { w.put(i, true); await settle(); c.mock.timers.tick(16); await settle(); }   // 约 1 秒的拖动
  assert.ok(sent.length >= 3 && sent.length <= 5, String(sent.length)); c.mock.timers.tick(300); await settle(); assert.equal(sent.at(-1), 60); assert.notEqual(w.mark(), null);
  w.put('拖', true); await settle(); w.put('拖2', true); w.put('翻页'); await settle(); assert.equal(sent.at(-1), '翻页');
  w.put('走之前', true); await settle(); assert.notEqual(sent.at(-1), '走之前'); w.flush(); await settle(); assert.equal(sent.at(-1), '走之前');
});
test('写位置：没写成再写一次，还不成才报；已经翻到别处的不重写旧的', async (c) => {
  c.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let bad = 1; const sent = [], fails = [], w = latestWriter({ send: async (v) => { sent.push(v); if (bad-- > 0) throw new Error('断了'); }, fail: (e) => fails.push(e.message) });
  const pass = async () => { await settle(); c.mock.timers.tick(600); await settle(); };
  w.put('a'); await pass(); assert.deepEqual([sent, fails], [['a', 'a'], []]);
  bad = 2; w.put('b'); await pass(); assert.deepEqual([sent.slice(2), fails], [['b', 'b'], ['断了']]); assert.notEqual(w.mark(), null);
  bad = 1; w.put('c'); await settle(); w.put('d'); await pass(); assert.deepEqual([sent.slice(4), fails.length], [['c', 'd'], 1]);
});
test('取稿子：没取成的隔 3、8、20 秒再取，取到就停；离开这一页不再取', async (c) => {
  c.mock.timers.enable({ apis: ['setTimeout'] });
  const go = async (ok) => { let n = 0; const got = [], stop = keepTrying(async () => ++n, (x) => x < ok, (x, again) => got.push([x, again])); await settle(); return { got, stop, n: () => n }; };
  const a = await go(99); assert.deepEqual(a.got, [[1, true]]);
  for (const [ms, n] of [[2999, 1], [1, 2], [7999, 2], [1, 3], [19999, 3], [1, 4], [60000, 4]]) { c.mock.timers.tick(ms); await settle(); assert.equal(a.n(), n); }
  assert.deepEqual(a.got.at(-1), [4, false], '取了四次还不成，不再说「正在再取」');
  const b = await go(2); c.mock.timers.tick(3000); await settle(); assert.deepEqual(b.got, [[1, true], [2, false]]); c.mock.timers.tick(60000); await settle(); assert.equal(b.n(), 2);
  const d = await go(99); d.stop(); c.mock.timers.tick(60000); await settle(); assert.equal(d.n(), 1);
});
test('读回来的位置和自己写的是不是同一个：不看键的先后', () => { assert.ok(same({ a: 1, b: { c: 2, d: [1, 2] } }, { b: { d: [1, 2], c: 2 }, a: 1 })); assert.ok(!same({ a: 1 }, { a: 2 })); assert.ok(!same(null, { a: 1 })); });
test('会前换新稿：能交这一期阶段稿的人才有；开着的会上用着、放的是幻灯、以前一期的写明原因', () => {
  const s = { can_edit: true, in_meeting: false, period_start: '2026-12-21', owner_id: 'a', authors: [{ id: 'b' }] }, o = { me: 'a', period: '2026-12-21', slides: false };
  assert.equal(updateState(s, o), 'ok'); assert.equal(updateState({ ...s, in_meeting: true }, o), 'busy'); assert.equal(updateState(s, { ...o, slides: true }), 'slides'); assert.equal(updateState(undefined, o), null);
  assert.equal(updateState({ ...s, can_edit: false }, { ...o, me: 'host' }), null, '主持人没有');
  const old = { ...s, can_edit: false, period_start: '2026-12-07' };
  assert.deepEqual(['a', 'b', 'host'].map((me) => updateState(old, { ...o, me })), ['old', 'old', null]);
});
