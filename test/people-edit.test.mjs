// 0752 一处改、几个人一起改：补空的不另起一段，变了的另记一段，填错了的更正留底，逐个报告，权限不变。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), dir = new URL('../supabase/migrations/', import.meta.url);
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
await db.exec(readFileSync(new URL('0752_people_edit.sql', dir), 'utf8'));   // 重跑不出错
const q = async (s, a) => (await db.query(s, a)).rows, U = (i) => `00000000-0000-4000-8000-00000000000${i}`, [D, D2, HR, M] = [1, 2, 3, 4].map(U);
await db.exec(`insert into app_user(id, name, role) values ('${D}', '虚构负责人', 'director'), ('${D2}', '虚构负责人乙', 'director'), ('${HR}', '虚构秘书', 'member'), ('${M}', '虚构成员', 'member')`);
await db.exec(`insert into rbac_role(code, name) select 'test_people', '虚构人事' where not exists (select 1 from rbac_role where code = 'test_people');
  insert into rbac_role_perm(role_id, perm) select id, x from rbac_role, unnest(array['people.manage','read.people']) x where code = 'test_people';`);
await db.exec(`insert into rbac_grant(user_id, role_id, from_date) select '${HR}', id, '2026-01-01' from rbac_role where code = 'test_people'`);
const as = async (u, s, a) => { await q(`select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)`, [u]); await db.exec('set role app_api'); try { return await q(s, a); } finally { await db.exec('reset role'); } };
const edit = async (u, people, part, to, x = {}) => (await as(u, 'select people_edit($1, $2, $3, $4, $5, $6, $7) r', [people, part, to, x.was ?? {}, x.wrong ?? false, x.on ?? null, x.note ?? null]))[0].r;
const no = async (re, f) => { await assert.rejects(f, (e) => re.test(e.message) || assert.fail(e.message)); n++; };
const reg = async (f) => (await as(D, 'select person_register($1) id', [f]))[0].id;
const segs = (t, p) => q(`select * , start_on::text s, end_on::text e from person_${t} where person_id = $1 order by created_at, start_on nulls first`, [p]);
const today = (await q('select app_today()::text d'))[0].d, yest = (await q('select (app_today() - 1)::text d'))[0].d;
const a = await reg({ name: '虚构甲', joined_on: '2026-10-01', org: '虚构大学', role: 'undergrad' }), b = await reg({ name: '虚构乙', joined_on: '2026-10-01' }), c = await reg({ name: '虚构丙' });

// 补空的：不另起一段，起始日不变；别的格子不动
let r = await edit(HR, [a], 'school', { mentor: '虚构导师' }); eq([r.changed, r.failed, r.rows.length, r.rows[0].mentor], [1, [], 1, '虚构导师']);
let s = (await segs('school', a)).filter((x) => !x.voided_at); eq([s.length, s[0].s, s[0].role, s[0].org], [1, '2026-10-01', 'undergrad', '虚构大学']);
// 变了：旧的止于前一天，新的从那天起，别的格子带过来
r = await edit(HR, [a], 'school', { role: 'master' }, { was: { [a]: { role: 'undergrad' } } }); eq([r.changed, r.rows[0].role], [1, 'master']);
s = (await segs('school', a)).filter((x) => !x.voided_at); eq(s.map((x) => [x.role, x.s, x.e, x.mentor]), [['undergrad', '2026-10-01', yest, '虚构导师'], ['master', today, null, '虚构导师']]);
// 填错了：更正现在这一段，段数不变，原来的留底，原因自动写
r = await edit(HR, [a], 'school', { role: 'phd' }, { wrong: true, was: { [a]: { role: 'master' } } }); eq(r.changed, 1);
s = await segs('school', a); eq([s.filter((x) => !x.voided_at).map((x) => x.role), s.find((x) => x.role === 'master').void_note], [['undergrad', 'phd'], '原来填错了']);
// 刚被别人改过的不改；原来就是这样的不算
r = await edit(D2, [a], 'school', { role: 'postdoc' }, { was: { [a]: { role: 'master' } } }); eq([r.changed, r.failed[0].name], [0, '虚构甲']); assert.match(r.failed[0].why, /「学校身份」刚被别人改成「博士」/); n++;
r = await edit(D2, [a], 'school', { role: 'phd' }, { was: { [a]: { role: 'master' } } }); eq([r.changed, r.failed, r.same.map((x) => x.name)], [0, [], ['虚构甲']]);
// 日期早于现在这一段
r = await edit(HR, [a], 'school', { role: 'staff' }, { on: '2026-10-05' }); assert.match(r.failed[0].why, /现在这一段从 .* 起/); n++;

// 几个人一起：空的补上，有内容的另起一段；一个人不成不影响别人
r = await edit(HR, [a, b, c], 'school', { org: '虚构学院' }, { was: { [a]: { org: '虚构大学' }, [b]: { org: null }, [c]: { org: '早就不是' } } });
eq([r.changed, r.failed.map((x) => x.name), r.rows.map((x) => [x.name, x.org]).sort()], [2, ['虚构丙'], [['虚构丙', null], ['虚构乙', '虚构学院'], ['虚构甲', '虚构学院']].sort()]);
eq((await segs('school', b)).map((x) => x.s), [null], '第一次填，起始日不详');
r = await edit(HR, [b, c], 'mode', { mode: 'online', city: '武汉市', load: 'full' }); eq([r.changed, r.rows.map((x) => x.city)], [2, ['武汉', '武汉']]);
r = await edit(HR, [b], 'mode', { city: '武汉市' }); eq(r.same.length, 1);
r = await edit(HR, [b, c], 'record', { joined: '2026-11-01' }, { was: { [b]: { joined: '2026-10-01' }, [c]: { joined: null } } }); eq([r.changed, r.rows.map((x) => x.joined_on)], [2, ['2026-11-01', '2026-11-01']]);
await no(/姓名和编号只能一个人/, () => edit(HR, [b, c], 'record', { name: '同名' }));
r = await edit(HR, [b], 'record', { name: '虚构乙乙', note: '注' }); eq(r.rows[0].name, '虚构乙乙');
// 聘期：合同编号和止日不带到新的一段；编内非编照旧和状态一起变
r = await edit(HR, [b], 'term', { contract_no: 'X-1', end_on: '2027-12-31' }, { on: '2026-11-01' }); eq(r.failed, []);
r = await edit(HR, [b], 'term', { roster: 'off' }, { was: { [b]: { roster: 'on' } } }); eq([r.failed, r.rows[0].status], [[], 'offroll']);
const t = (await segs('term', b)).filter((x) => !x.voided_at); eq(t.map((x) => [x.roster, x.contract_no, x.s, x.e]).at(-1), ['off', null, today, null]);

// 级别：要依据，只有中心负责人；一个已经是的不影响别人
r = await edit(D, [b, c], 'rank', { rank: 'assistant', basis: '' }); assert.match(r.failed[0].why, /请写明认定的依据/); n++;
r = await edit(D, [b], 'rank', { rank: 'assistant', basis: '虚构依据' }); eq([r.changed, r.rows[0].rank], [1, 'assistant']);
r = await edit(D, [b, c], 'rank', { rank: 'assistant', basis: '虚构依据' }); eq([r.changed, r.same.map((x) => x.name)], [1, ['虚构乙乙']]);
r = await edit(HR, [b], 'rank', { rank: 'intern', basis: 'x' }); eq(r.changed, 0); assert.match(r.failed[0].why, /中心负责人/); n++;
// 研究单元：安排、调动、移出
await db.exec(`insert into project(id, code, name, layer, active) values ('${U(7)}', 'T-1', '虚构课题', 'big', true)`);
await db.exec(`insert into project(id, code, name, layer, parent_id, active, owner_id) values ('${U(8)}', 'T-1-01', '虚构单元一', 'paper', '${U(7)}', true, '${M}'), ('${U(9)}', 'T-1-02', '虚构单元二', 'paper', '${U(7)}', true, '${M}')`);
r = await edit(D, [b, c], 'units', { unit: U(8) }); eq([r.changed, r.rows.map((x) => x.units.map((u) => u.name))], [2, [['虚构单元一'], ['虚构单元一']]]);
r = await edit(D, [b, a], 'units', { unit: U(8) }); eq([r.changed, r.failed.map((x) => x.name)], [1, ['虚构乙乙']]);
r = await edit(D, [b], 'units', { unit: U(9), from: U(8) }); eq(r.rows[0].units.map((u) => u.name), ['虚构单元二']);
r = await edit(D, [b], 'units', { from: U(9) }); eq(r.rows[0].units, []);
r = await edit(HR, [b], 'units', { unit: U(8) }); eq(r.changed, 0);
// 权限与写错的参数
await no(/./, () => edit(M, [b], 'record', { note: 'x' })); await no(/能改的是/, () => edit(HR, [b], 'post', { x: 1 })); await no(/没有「rank」/, () => edit(HR, [b], 'school', { rank: 'pi' })); await no(/没有改动/, () => edit(HR, [b], 'school', {}));
await no(/写法不对/, () => edit(HR, [b], 'record', { joined: '下周' })); await no(/permission denied/, () => as(D, `select person_edit_one('${b}', 'record', '{"note":"x"}', '{}', false, null, null)`));
const { RPC } = await import('../worker/src/index.ts'); eq(RPC.people_edit.length, 7);
eq((await as(HR, 'select people_actions($1, $2) r', ['person', b]))[0].r.actions.find((x) => x.action === 'people_edit').ok, true);
console.log(`people-edit: ${n} 项通过`); await db.close(); process.exit(0);
