// 会议（src/native/meet/model.ts、src/native/meet/deck.tsx）：列表分组、页序、翻页、倒计时、本人发言的稿子。只用虚构数据
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = await build({ entryPoints: [at('../src/native/meet/model.ts')], bundle: true, write: false, format: 'esm', platform: 'neutral' });
const { groupMeets, slidesOf, turn, timerAt, leftMs, normPos, mySpeak, reportsOf, clock } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);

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

const keys = slidesOf([rep('a'), rep('b')]);
test('页序只有签到页、每份的稿子和讨论', () => assert.deepEqual(keys, ['signin', 'pages:a', 'queries:a', 'pages:b', 'queries:b']));
test('下一页：稿子翻完到讨论，再到下一份；最后停住', () => {
  let p = { key: 'signin' }; const seen = [];
  for (let i = 0; i < 9; i++) { p = turn(keys, p, 1, p.key.startsWith('pages:') || p.key === 'signin' ? 2 : null); seen.push(p.key + (p.page ? `#${p.page}` : '')); }
  assert.deepEqual(seen, ['pages:a#1', 'pages:a#2', 'queries:a', 'pages:b#1', 'pages:b#2', 'queries:b', 'queries:b', 'queries:b', 'queries:b']);
});
test('上一页：从讨论回到这份稿子离开时的那一页；没有文件的稿子只占一页', () => {
  assert.deepEqual(turn(keys, { key: 'queries:a' }, -1, null, { a: 7 }), { key: 'pages:a', page: 7 });
  assert.deepEqual(turn(keys, { key: 'pages:a', page: 1 }, 1, null), { key: 'queries:a' });
  assert.deepEqual(turn(keys, { key: 'signin' }, -1, null), { key: 'signin' });
});
test('旧幻灯留下的位置换到对应的新页', () => {
  assert.equal(normPos({ key: 'agenda' }).key, 'signin'); assert.equal(normPos({ key: 'title:a' }).key, 'pages:a');
  assert.equal(normPos({ key: 'pick:a:x' }).key, 'queries:a'); assert.deepEqual(normPos({ key: 'pages:a', page: 3 }), { key: 'pages:a', page: 3 });
});
test('倒计时：报告、讨论分开算，回头看不重算，到点只变负数', () => {
  const t1 = timerAt(null, 'pages:a', 1000), t2 = timerAt(t1, 'queries:a', 61000);
  assert.deepEqual(t2, { pitch: 'a', at: 1000, talk: 61000 });
  assert.equal(timerAt(t2, 'pages:a', 90000), t2); assert.equal(timerAt(t2, 'queries:a', 90000), t2); assert.equal(timerAt(t2, 'signin', 90000), t2);
  assert.equal(leftMs(t2, 'queries:a', rep('a'), 61000), 360000); assert.equal(leftMs(t2, 'queries:a', rep('a'), 61000 + 420000), -60000);
  assert.equal(leftMs(t2, 'pages:b', rep('b'), 61000), null); assert.equal(leftMs(t2, 'queries:a', rep('a', { discuss: 0 }), 61000), null);
  assert.equal(clock(-60000), '1:00');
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
