// 财务岗提交结清，中心负责人确认（0756，财务流程表缺口 3）。只用虚构数据。核对：
// 一、缺哪些条件一条条写出来，提交和直接结清都拦；二、提交后进「决定」，不多一条待办；财务岗可以撤回，中心负责人可以退回并写理由；
// 三、同意时再查一遍条件；同意即结清；中心负责人直接结清的，等着的申请随之办结；财务岗自己不能结清；正则不自动结清。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const no = async (what, re, uid, sql, p = []) => { let e = null; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `${what}：应当报错`); assert.match(e.message, re, `${what}：${e.message}`); n++; };
await q("select set_config('app.today', '2026-12-27', false)");
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'ou_' + name])).id;
const D = await user('虚构中心负责人', 'director'), F = await user('虚构财务', 'finance'), M = await user('虚构成员');
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')"), S = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'E', '虚构业务费', 1)", [T]);
const P = await ins("insert into fund_project (name, template_id, status) values ('虚构项目', $1, 'active')", [T]);
const card = async (no, settle) => { const c = await ins("insert into fund_card (card_no, name, template_id, start_date, cutoff_date, settle_date, end_rule, status, project_id, year) values ($1, $2, $3, '2026-01-01', '2026-12-31', $4, 'recall', 'active', $5, 2026)", [no, '虚构卡' + no, T, settle, P]); await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,10000)', [c, S]); return c; };
const C1 = await card('ZK-1', '2026-12-20'), C2 = await card('ZK-2', null), C3 = await card('ZK-3', '2027-01-31'), C4 = await card('ZK-4', '2026-12-21');
const req = (c, st) => ins("insert into expense_request (code, fund_project_id, card_id, subject_id, expense_type_id, title, amount, eta_date, status, requested_by) values ($1, $2, $3, $4, gen_random_uuid(), '虚构支出', 100, '2026-12-20', $5, $6)", ['ZR' + Math.random(), P, c, S, st, M]);
const R = await req(C1, 'committed');
await db.exec('set session_replication_role = origin');
const state = async (c, u = F) => (await as(u, 'select * from api.card_settle_state where card_id = $1', [c]))[0], st = async (c) => (await one('select status from fund_card where id = $1', [c])).status;
const todo = async (u) => (await q("select kind, obj_id from todo_src_a_settle where user_id = $1 union all select kind, obj_id from todo_src_d_director_decide where user_id = $1", [u]));
const raw = async (sql, p = []) => { await db.exec('set session_replication_role = replica'); await q(sql, p); await db.exec('set session_replication_role = origin'); };

// 一、缺的条件
eq((await state(C1)).missing, ['尚有 1 笔支出未结，先入账或作废'], '有未结支出'); ok(/还没有填结清日/.test((await state(C2)).missing[0]), '没填结清日'); eq((await state(C3)).missing, ['未到结清日 2027-01-31'], '没到日子'); eq((await state(C4)).missing, [], '条件都满足');
eq(await state(C1, M), undefined, '成员读不到'); await no('提交时拦', /还不能提交结清：尚有 1 笔支出未结/, F, 'select submit_card_settle($1)', [C1]); await no('直接结清也拦', /还不能结清：尚有 1 笔支出未结/, D, 'select settle_card($1)', [C1]);
await no('成员不能提交', /无权|权限/, M, 'select submit_card_settle($1)', [C4]); await no('财务岗不能自己结清', /无权|权限/, F, 'select settle_card($1)', [C4]);

// 二、提交、撤回、退回
eq((await todo(D)).filter((x) => x.obj_id === C4).map((x) => x.kind), ['card_settle'], '没提交时是原来的「可结清」');
const d1 = (await as(F, "select submit_card_settle($1, '虚构说明') id", [C4]))[0].id; eq((await todo(D)).filter((x) => x.obj_id === C4 || x.obj_id === d1).map((x) => x.kind), ['director_decide'], '提交后只剩「决定」里的一条');
eq((await todo(F)).length, 0, '财务岗没有多出待办'); await no('不能重复提交', /等中心负责人确认/, F, 'select submit_card_settle($1)', [C4]); eq((await state(C4)).submitted_by_name, '虚构财务', '页面看得到谁提交的');
const v = (await as(F, 'select kind_label, ref_link, mine, can_decide from api.center_decision where id = $1', [d1]))[0]; eq(v, { kind_label: '经费卡结清', ref_link: '/funds/cards/' + C4, mine: true, can_decide: false }, '财务岗看得到，不能决定');
await no('财务岗不能同意', /由中心负责人决定/, F, 'select decide_center($1, true)', [d1]); await as(F, 'select withdraw_card_settle($1)', [C4]); eq([(await one('select status from center_decision where id = $1', [d1])).status, await st(C4)], ['withdrawn', 'active'], '撤回后卡还在用'); await no('没有可撤的', /没有在等确认/, F, 'select withdraw_card_settle($1)', [C4]);
const d2 = (await as(F, 'select submit_card_settle($1) id', [C4]))[0].id; await no('退回要写理由', /请写明退回的理由/, D, 'select decide_center($1, false)', [d2]); await as(D, "select decide_center($1, false, '虚构：先核对学校余额')", [d2]);
eq([(await state(C4)).returned_note, (await state(C4)).decision_id, await st(C4)], ['虚构：先核对学校余额', null, 'active'], '退回后写着理由，可以再提');

// 三、同意时再查；同意即结清
const d3 = (await as(F, 'select submit_card_settle($1) id', [C4]))[0].id; eq((await state(C4)).returned_note, null, '再提交后不再显示旧理由');
await raw("update expense_request set card_id = $1 where id = $2", [C4, R]); await no('同意时再查一遍', /还不能结清：尚有 1 笔支出未结/, D, 'select decide_center($1, true)', [d3]); eq([await st(C4), (await one('select status from center_decision where id = $1', [d3])).status], ['active', 'open'], '拦住时什么都没变');
await raw("update expense_request set status = 'rejected' where id = $1", [R]); await as(D, "select decide_center($1, true, '虚构同意')", [d3]); eq(await st(C4), 'settled', '同意即结清');
const x = await one('select status, note, decided_by from center_decision where id = $1', [d3]); eq(x, { status: 'approved', note: '虚构同意', decided_by: D }, '决定记下了'); eq((await one('select confirmed_by from card_settlement where card_id = $1', [C4])).confirmed_by, D, '结清记录写中心负责人');
// 直接结清：等着的申请一并办结
const d4 = (await as(F, 'select submit_card_settle($1) id', [C1]))[0].id; await as(D, 'select settle_card($1)', [C1]); eq([await st(C1), (await one('select status from center_decision where id = $1', [d4])).status], ['settled', 'approved'], '中心负责人直接结清仍然可以，申请随之办结'); eq((await todo(D)).length, 0, '不留待办');
await as(D, "select reopen_card($1, '虚构原因')", [C1]); ok((await as(F, 'select submit_card_settle($1) id', [C1]))[0].id, '改回未结清后可以再提交');
eq((await q("select count(*)::int c from pg_proc p where p.prosrc ~ 'settle_card\\(' and p.proname not in ('decide_center', 'settle_card')"))[0].c, 0, '没有别的地方会自动结清');

// 界面与 Worker
const src = (f) => readFileSync(f, 'utf8'), w = src('worker/src/index.ts'), ui = src('web/src/native/finance/Cards.tsx');
ok(w.includes('submit_card_settle:') && w.includes('withdraw_card_settle:') && w.includes("'card_settle_state'"), 'Worker 登记了'); ok(ui.includes("rpc('submit_card_settle'") && ui.includes("rpc('withdraw_card_settle'"), '卡页和结清页有提交、撤回'); ok(src('web/src/native/decide/DecidePage.tsx').includes("case 'card_settle'"), '决定页写明同意会怎样');
console.log(`card-settle-request：${n} 项断言全部通过`);
