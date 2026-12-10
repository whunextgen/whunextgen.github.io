// 联席会议名单（0287）：表决权按名单判断，不再按成长主线身份；名单为空时沿用身份规则；中心助理和中心负责人调整名单，变动留记录；
// 名单内的人提案、附议、投票并计入过半数，名单外的 Researcher 签到算列席、不能投票。只用虚构人员
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const fails = (uid, sql, p, re) => assert.rejects(() => call(uid, sql, p), re);
const user = async (name, rank, extra = {}) => {
  const id = (await q('insert into app_user(name,role,feishu_union_id,active) values($1,$2,$3,$4) returning id', [name, extra.role ?? 'member', `on_council_${name}`, extra.active ?? true]))[0].id;
  if (rank) await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const D = await user('虚构主任', null, { role: 'director' });
const A = await user('虚构助理', 'assistant');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='assistant'", [A]);
const R1 = await user('虚构研究员甲', 'researcher'), R2 = await user('虚构研究员乙', 'rising_star'), X = await user('虚构研究员丙', 'researcher');
const P1 = await user('虚构博士甲', 'intern'), P2 = await user('虚构博士乙', 'assistant'), P3 = await user('虚构博士后', 'intern');
const Z = await user('虚构停用', 'researcher', { active: false });
const info = (uid) => call(uid, 'select electorate, am_voter, by_roster from api.council_info').then((r) => r[0]);
const enabled = (uid) => call(uid, 'select roster_enabled from api.council_info').then((r) => r[0].roster_enabled);
const ADD = 'select council_member_add($1, $2)', DEL = 'select council_member_remove($1, $2)', ON = 'select council_roster_enable($1)';
const SUBMIT = "select submit_motion($1, 'other', '虚构提案正文', null, '{}', $2) v";

// 名单为空：沿用身份规则（Researcher、Rising Star、PI）；名单先录入、再启用
assert.deepEqual(await info(R1), { electorate: 3, am_voter: true, by_roster: false }); n++;
assert.equal((await info(P1)).am_voter, false); n++;
assert.equal(await enabled(R1), false); n++;
const M0 = await val(X, SUBMIT, ['虚构议题零', false]);
assert.ok(M0); n++;

// 非助理不能改名单、不能启用；原因必填；停用账号、重复加入不行；名单空着不能启用
for (const u of [R1, P1, X]) { await fails(u, ADD, [P1, '虚构原因'], (e) => e.code === '42501'); n++; }
for (const u of [R1, P1]) { await fails(u, ON, [true], (e) => e.code === '42501'); n++; }
await fails(A, ON, [true], /名单里还没有人/); n++;
await fails(A, ADD, [P1, ' '], /写明加入的原因/); n++;
await fails(A, ADD, [Z, '虚构原因'], /在用的中台账号/); n++;
for (const u of [P1, P2, P3]) await call(A, ADD, [u, '虚构：博士研究生、博士后']);
await call(D, ADD, [R1, '虚构：中心负责人补录']);
await fails(A, ADD, [P1, '虚构原因'], /已在联席会议名单里/); n++;

// 逐个录入期间不生效，仍按身份；启用后才只按名单
assert.equal(await enabled(P1), false); n++;
assert.deepEqual(await info(P1), { electorate: 3, am_voter: false, by_roster: false }); n++;
await call(A, ON, [true]);
assert.equal(await enabled(P1), true); n++;
assert.deepEqual(await info(P1), { electorate: 4, am_voter: true, by_roster: true }); n++;
assert.equal((await info(X)).am_voter, false); n++;
assert.equal((await info(R2)).am_voter, false); n++;

// 移出：留记录，保留历史；非助理不能移出
await fails(P1, DEL, [R1, '虚构原因'], (e) => e.code === '42501'); n++;
await fails(A, DEL, [R1, ''], /写明移出的原因/); n++;
await call(A, DEL, [R1, '虚构：已毕业']);
await fails(A, DEL, [R1, '虚构原因'], /不在联席会议名单里/); n++;
assert.equal((await info(P1)).electorate, 3); n++;
assert.equal((await info(R1)).am_voter, false); n++;
const roster = await call(X, 'select name, added_by_name, add_reason, removed_at, removed_by_name, remove_reason from api.council_roster order by added_at, name');
assert.equal(roster.length, 4); n++;   // 所有人可见，移出的仍在
const r1 = roster.find((r) => r.name === '虚构研究员甲');
assert.deepEqual([r1.added_by_name, r1.add_reason, r1.removed_by_name, r1.remove_reason, !!r1.removed_at], ['虚构主任', '虚构：中心负责人补录', '虚构助理', '虚构：已毕业', true]); n++;
assert.equal(roster.filter((r) => !r.removed_at).length, 3); n++;
// 再加入另起一条，旧的那条不动
await call(A, ADD, [R1, '虚构：返回中心']);
assert.equal((await q('select count(*)::int c from council_member where user_id = $1', [R1]))[0].c, 2); n++;
await call(A, DEL, [R1, '虚构：再次离开']);
assert.equal((await q("select count(*)::int c from audit_log where entity = 'council_member' and actor = $1", [A]))[0].c, 6); n++;   // 助理加入 3 人、移出、再加入、再移出，共 6 次

// 提案、附议：名单内的可以，名单外的 Researcher 不行
await fails(X, SUBMIT, ['虚构议题', false], /有表决权的成员、中心负责人和代表可以提案/); n++;
const M1 = await val(P1, SUBMIT, ['虚构议题一', false]);
await fails(X, 'select second_motion($1)', [M1], /有表决权的成员附议/); n++;
assert.equal((await call(P2, 'select can_second from api.council_motion where id = $1', [M1]))[0].can_second, true); n++;
assert.equal((await call(X, 'select can_second from api.council_motion where id = $1', [M1]))[0].can_second, false); n++;
await call(P2, 'select second_motion($1)', [M1]);
await q("update motion set created_at = now() - interval '4 days' where id = $1", [M1]);

// 会上表决：名单外的签到算列席，不计入出席的有表决权成员
const C = await val(D, "select open_meeting('council') v");
const present = (u) => q("insert into attend(event_id,user_id,status) values($1,$2,'present') on conflict (event_id,user_id) do update set status='present'", [C, u]);
await present(X); await present(R2); await present(P1);
let cm = (await call(D, 'select electorate, present_voters, observers, observer_names from api.council_meeting where id = $1', [C]))[0];
assert.deepEqual([cm.electorate, cm.present_voters, cm.observers, [...cm.observer_names].sort()], [3, 1, 2, ['虚构研究员丙', '虚构研究员乙'].sort()]); n++;
assert.equal((await call(P3, 'select observer_names from api.council_meeting where id = $1', [C]))[0].observer_names, null); n++;   // 名字只给开会的人看
await fails(D, 'select open_vote($1, $2)', [M1, C], /不足半数.*出席 1 人，共 3 人/); n++;
await present(P2);
assert.equal((await call(P1, 'select present_voters from api.council_meeting where id = $1', [C]))[0].present_voters, 2); n++;
await call(D, 'select open_vote($1, $2)', [M1, C]);
await fails(A, ON, [false], /有议题正在表决/); n++;   // 表决中途不能停用或启用名单，免得换 electorate
assert.equal(await enabled(A), true); n++;
await fails(X, "select cast_vote($1, 'yes')", [M1], /有表决权的成员投票/); n++;
assert.equal((await call(X, 'select can_vote from api.council_motion where id = $1', [M1]))[0].can_vote, false); n++;
await call(P1, "select cast_vote($1, 'yes')", [M1]);
await call(P2, "select cast_vote($1, 'yes')", [M1]);
assert.equal(await val(D, 'select close_vote($1) v', [M1]), 'passed'); n++;
assert.equal((await q('select eligible from motion where id = $1', [M1]))[0].eligible, 3); n++;

// 会外表决：只通知名单内的；投票不过名单人数半数的无效
const M2 = await val(P1, SUBMIT, ['虚构紧急议题', true]);
await call(P3, 'select second_motion($1)', [M2]);
await q('delete from feishu_outbox');
await call(A, 'select open_online_vote($1, 48)', [M2]);
const told = (await q("select user_id from feishu_outbox where payload->>'text' like '%会外表决%'")).map((r) => r.user_id).sort();
assert.deepEqual(told, [P1, P2, P3].sort()); n++;
await fails(R2, "select cast_vote($1, 'yes')", [M2], /有表决权的成员投票/); n++;
await call(P2, "select cast_vote($1, 'yes')", [M2]);
await q("update motion set vote_until = now() - interval '1 minute' where id = $1", [M2]);
await q("select set_config('app.uid','',false)"); await q('select council_tick()');
const m2 = (await q('select status, note from motion where id = $1', [M2]))[0];
assert.equal(m2.status, 'failed'); assert.match(m2.note, /投票 1 人，不足有表决权成员（3 人）的半数/); n++;

// 名单移空：开关还开着，但一个人都没有，暂按身份判断；页面上要提示，不能静默退回
for (const u of [P1, P2, P3]) await call(D, DEL, [u, '虚构：测试移空']);
assert.deepEqual(await info(X), { electorate: 3, am_voter: true, by_roster: false }); n++;
assert.equal((await info(P1)).am_voter, false); n++;
assert.equal(await enabled(X), true); n++;   // 启用状态保留，页面据此提示「已启用但名单里没有人」
assert.match(readFileSync('web/src/council.tsx', 'utf8'), /名单已启用，但名单里没有人/); n++;
// 启用着再加人，不必再点启用，立刻按名单
await call(A, ADD, [P1, '虚构：重新加入']);
assert.deepEqual(await info(P1), { electorate: 1, am_voter: true, by_roster: true }); n++;
// 停用后回到身份规则，名单和记录保留
await call(A, ON, [false]);
assert.deepEqual(await info(X), { electorate: 3, am_voter: true, by_roster: false }); n++;
assert.equal(await enabled(X), false); n++;

console.log(`council-roster: ${n} passed`);
