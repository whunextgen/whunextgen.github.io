// 会议（src/native/meet/model.ts、src/native/meet/deck.tsx）：列表分组、页序、翻页、倒计时、本人发言的稿子。只用虚构数据
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = await build({ entryPoints: [at('../src/native/meet/model.ts')], bundle: true, write: false, format: 'esm', platform: 'neutral' });
const { groupMeets, slidesOf, turn, timerAt, leftMs, normPos, mySpeak, reportsOf, clock, pitchNow, missed } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);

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
