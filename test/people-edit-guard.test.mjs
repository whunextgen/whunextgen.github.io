// 0751 多人同时改同一个人：不同的格子都留下，同一格不悄悄盖掉。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), dir = new URL('../supabase/migrations/', import.meta.url);
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
for (const f of files) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
await db.exec(readFileSync(new URL('0751_people_edit_guard.sql', dir), 'utf8'));   // 重跑不出错
const q = async (s, a) => (await db.query(s, a)).rows, A = '00000000-0000-4000-8000-000000000001', B = '00000000-0000-4000-8000-000000000002', M = '00000000-0000-4000-8000-000000000003';
await db.exec(`insert into app_user(id, name, role) values ('${A}', '虚构甲', 'director'), ('${B}', '虚构乙', 'director'), ('${M}', '虚构丙', 'member')`);
const as = async (u, s, a) => { await q(`select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)`, [u]); await db.exec('set role app_api'); try { return await q(s, a); } finally { await db.exec('reset role'); } };
const no = async (re, ...x) => { await assert.rejects(() => as(...x), (e) => re.test(e.message) || assert.fail(e.message)); n++; };
const [{ id }] = await as(A, `select person_register('{"name":"虚构新人","joined_on":"2026-10-01","org":"虚构大学","role":"phd","mentor":"旧导师","mode":"online"}') id`);
const edit = 'select person_record_edit($1, $2, $3) id', row = async () => (await q('select name, direction, edu, note, joined_on::text, kind, school, mentor, work_mode, status from person where id = $1', [id]))[0];
const first = await row();
// 甲乙都从同一页打开，各改各的：两样都留下，没碰的不动
await as(A, edit, [id, { direction: '甲填的方向' }, { direction: null }]);
await as(B, edit, [id, { edu: '博士' }, { edu: null }]);
eq(await row(), { ...first, direction: '甲填的方向', edu: '博士' });
// 改同一格：后来的不保存，说清楚现在是什么；值一样的不算冲突；看过再改可以
await no(/「研究方向」刚被别人改成「甲填的方向」，没有保存/, B, edit, [id, { direction: '乙填的方向', note: '乙' }, { direction: null, note: null }]);
eq((await row()).note, null, '拒绝时整单都不保存');
await as(B, edit, [id, { direction: '甲填的方向' }, { direction: null }]);
await as(B, edit, [id, { direction: '乙填的方向' }, { direction: '甲填的方向' }]); eq((await row()).direction, '乙填的方向');
await as(A, edit, [id, { direction: null }, {}]); eq((await row()).direction, null, '不带改之前的值，只改这一格');
await as(A, edit, [id, { joined: '2026-10-08' }, { joined: '2026-10-01' }]); eq((await row()).joined_on, '2026-10-08');
await no(/没有「school」这一项/, A, edit, [id, { school: 'x' }, {}]); await no(/没有改动/, A, edit, [id, {}, {}]); await no(/请填写姓名/, A, edit, [id, { name: '' }, {}]);
await no(/./, M, edit, [id, { note: 'x' }, {}]); eq((await row()).note, null);
// 学校身份：两人都从旧的一段打开，先补了院系，后来的不能把它盖掉
const seg = async (p) => (await q(`select id, dept, mentor, start_on::text s from person_school where person_id = $1 and voided_at is null and end_on is null`, [p]))[0];
const s0 = await seg(id), set = 'select person_span_set($1, $2, $3, $4, null, $5) id', body = { org: '虚构大学', role: 'phd', mentor: '旧导师' };
await as(A, set, ['school', id, s0.id, s0.s, { ...body, dept: '甲补的院系' }]);
await no(/学校身份刚被虚构甲改过，没有保存/, B, set, ['school', id, s0.id, s0.s, { ...body, mentor: '乙改的导师' }]);
const s1 = await seg(id); eq([s1.dept, s1.mentor], ['甲补的院系', '旧导师']);
await as(B, set, ['school', id, s1.id, s1.s, { ...body, dept: s1.dept, mentor: '乙改的导师' }]); eq(((x) => [x.dept, x.mentor])(await seg(id)), ['甲补的院系', '乙改的导师']);
// 第一次填：两人都看到是空的，后来的不能盖掉
const [{ id: e }] = await as(A, `select person_register('{"name":"虚构空白"}') id`);
await as(A, set, ['mode', e, null, null, { mode: 'online' }]); await no(/参与方式刚被虚构甲改过/, B, set, ['mode', e, null, null, { mode: 'offline' }]);
eq((await q('select count(*)::int c from person_mode where person_id = $1 and voided_at is null', [e]))[0].c, 1);
await no(/能换的是/, A, set, ['rank', id, null, null, {}]); await no(/./, M, set, ['mode', e, null, null, { mode: 'online' }]);
// 智能体用同一套
const { RPC } = await import('../worker/src/index.ts'); eq([RPC.person_record_edit?.length, RPC.person_span_set?.length], [3, 6]);
console.log(`people-edit-guard: ${n} 项通过`); await db.close(); process.exit(0);
