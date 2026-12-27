// 0760 几笔一起入账：能办的照常入，没办成的逐笔写明原因；状态、额度、权限的规矩不变；原来的整批入账照旧。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(), dir = new URL('../supabase/migrations/', import.meta.url), FILE = '0760_post_voucher_each.sql';
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) await db.exec(read(f));
await db.exec(read(FILE));   // 重跑不出错
eq(read(FILE).split('\n').filter((l) => /^\s*(begin;|commit;|rollback;|end;|start transaction;|\\)/i.test(l)), [], '迁移里没有事务语句和反斜杠命令');
const q = async (s, a) => (await db.query(s, a)).rows, one = async (s, a) => (await q(s, a))[0];
const as = async (u, s, a) => { await q("select set_config('app.uid', $1, false), set_config('app.role_cache', '', false), set_config('app.perm_cache', '', false)", [u]); await db.exec('set role app_api'); try { return await q(s, a); } finally { await db.exec('reset role'); } };
const no = async (re, m, ...x) => { let e; try { await as(...x); } catch (v) { e = v; } assert.ok(e, `${m}：应当不让`); assert.match(e.message, re, m); n++; };
await q("select set_config('app.today', '2026-12-27', false)");
const user = async (name, role) => (await one('insert into app_user(name, role) values ($1, $2) returning id', [name, role])).id;
const F = await user('虚构财务', 'finance'), M = await user('虚构成员', 'member');

await db.exec('set session_replication_role = replica');
const ins = async (t, o) => { const k = Object.keys(o); return (await one(`insert into ${t} (${k.join()}) values (${k.map((_, i) => `$${i + 1}`).join()}) returning id`, Object.values(o))).id; };
const T = await ins('card_template', { code: 'ZT', name: '虚构模板' }), S = await ins('template_subject', { template_id: T, code: 'E', name: '虚构业务费', sort: 1 });
const P = await ins('fund_project', { name: '虚构项目', template_id: T, quota: 100000, source: 'school', end_rule: 'recall', status: 'active' });
const card = (no) => ins('fund_card', { card_no: no, name: `虚构卡 ${no}`, template_id: T, project_id: P, year: 2026, start_date: '2026-01-01', cutoff_date: '2027-06-30', end_rule: 'recall', status: 'active' });
const C1 = await card('ZC-1'), C2 = await card('ZC-2');
const TY = await ins('expense_type', { name: '虚构耗材费' });
const req = (title, card_id, amount, status = 'at_school') => ins('expense_request', { title, card_id, amount, status, subject_id: S, expense_type_id: TY, eta_date: '2026-12-30', requested_by: M });
const A = await req('虚构甲', C1, 100), B = await req('虚构乙', C2, 200), X = await req('虚构丙', C1, 300, 'committed'), Y = await req('虚构丁', C2, 400), Z = await req('虚构戊', C1, 50);
await db.exec('set session_replication_role = origin');

const call = 'select post_voucher_each($1) v', row = (id, amount, voucher_no = null, posted_on = '2026-12-20') => ({ id, amount, voucher_no, posted_on });
const run = async (rows) => (await as(F, call, [JSON.stringify(rows)]))[0].v;
const st = async (id) => one('select r.status, v.voucher_no, v.amount::float8 as amount, v.posted_on::text as posted_on from expense_request r left join voucher v on v.request_id = r.id where r.id = $1', [id]);

const r = await run([row(A, 100, ' ZPZ-1 '), row(X, 300, 'ZPZ-2'), row(B, 190.5, ''), row(Y, 0, 'ZPZ-3'), row(Z, 99999999, 'ZPZ-4')]);
eq(r.ok.sort(), [A, B].sort(), '能办的两笔照常入');
const why = Object.fromEntries(r.bad.map((x) => [x.id, x.why]));
eq(why[X], '该申请不在学校审核中', '状态不对的写明原因'); eq(why[Y], '入账金额须大于 0', '金额没填对'); eq(why[Z], '入账金额超出可用额度', '额度照旧由后台判断'); eq(r.bad.length, 3, '三笔没办成');
eq(await st(A), { status: 'posted', voucher_no: 'ZPZ-1', amount: 100, posted_on: '2026-12-20' }, '凭证号去空格'); eq(await st(B), { status: 'posted', voucher_no: null, amount: 190.5, posted_on: '2026-12-20' }, '凭证号可以不填');
for (const [id, s] of [[X, 'committed'], [Y, 'at_school'], [Z, 'at_school']]) eq(await st(id), { status: s, voucher_no: null, amount: null, posted_on: null }, '没办成的原样不动');
eq((await one("select count(*)::int as n from request_event where kind = 'post' and request_id = any($1)", [[A, B, X, Y, Z]])).n, 2, '经办记录只记办成的');

const NONE = '00000000-0000-4000-8000-000000000000';
const r2 = await run([row(Y, 400, 'ZPZ-5', null), row(Z, 'abc'), row(A, 100), row(NONE, 1), row('没有的', 1)]);
eq(r2.ok, [], '一笔都不成也不报错');
eq(Object.fromEntries(r2.bad.map((x) => [x.id, x.why])), { [Y]: '没填入账日期', [Z]: '日期或金额写得不对', [A]: '该申请不在学校审核中', [NONE]: '申请不存在', 没有的: '申请不存在' }, '逐笔的原因');

await no(/无待入账单据/, '空的', F, call, ['[]']);
await no(/同一张单据写了两行/, '重复', F, call, [JSON.stringify([row(Y, 1), row(Y, 2)])]);
await no(/最多入账 200 笔/, '上限', F, call, [JSON.stringify(Array.from({ length: 201 }, (_, i) => row(String(i), 1)))]);
await no(/权限|无权|财务/, '成员不能入账', M, call, [JSON.stringify([row(Y, 400)])]); await no(/权限|无权|财务/, '原来的整批入账也一样', M, 'select post_vouchers($1)', [JSON.stringify([row(Y, 400)])]);
await no(/第 1 行（虚构丁）/, '原来的整批入账照旧：一笔不成都不入', F, 'select post_vouchers($1)', [JSON.stringify([row(Y, 0), row(Z, 50)])]);
eq((await run([row(Y, 400, 'ZPZ-5'), row(Z, 50, 'ZPZ-6')])).ok.length, 2, '改对了再入');
eq(await q("select perm from rbac_fn where fn = 'post_voucher_each'"), await q("select perm from rbac_fn where fn = 'post_vouchers'"), '权限同原来的批量入账');
const w = readFileSync(new URL('../worker/src/index.ts', import.meta.url), 'utf8'); assert.match(w, /\n {2}post_voucher_each: \[\['rows', 'jsonb'\]\],/); n++;
console.log(`post-voucher-each：${n} 项断言全部通过`);
