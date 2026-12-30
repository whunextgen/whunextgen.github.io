// 经费卡到结清日自动提交结清（0788，反馈 #100117）。只用虚构数据。核对：
// 一、到结清日由定时任务提交，写好余额、在途、去处；确认前钱和状态都不动；中心负责人确认才结清；
// 二、在途没办完、去处定不了的不提交，页面写明原因，办好以后再提交；
// 三、一个结清日只提交一次：等着的、退回的、撤回的、改回未结清的都不重复；改了结清日重新算；等确认时改了结清日，那份作废；
// 四、上线以前到期的不自动提交；只有定时任务能跑；谁能看、谁能确认不变；通知仍走 feishu_outbox。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid ?? '']); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const no = async (what, re, uid, sql, p = []) => { let e = null; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `${what}：应当报错`); assert.match(e.message, re, `${what}：${e.message}`); n++; };
const today = (d) => q("select set_config('app.today', $1, false)", [d]);
const tick = async (d) => { if (d) await today(d); await q("select set_config('app.uid','',false)"); return Number((await one('select card_settle_tick() k')).k); };
const raw = async (sql, p = []) => { await db.exec('set session_replication_role = replica'); await q(sql, p); await db.exec('set session_replication_role = origin'); };
await q("update path_param set value = to_jsonb('2027-01-04'::date) where key = 'card_settle_auto_from'");
await today('2027-01-04');
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'demo-' + name])).id;
const D = await user('虚构中心负责人', 'director'), F = await user('虚构财务', 'finance'), M = await user('虚构成员');
const T = (await one("insert into card_template (code, name) values ('ZT', '虚构模板') returning id")).id, S = (await one("insert into template_subject (template_id, code, name, sort) values ($1, 'E', '虚构业务费', 1) returning id", [T])).id;
const fund = async (name) => (await one("insert into fund_project (name, template_id) values ($1, $2) returning id", [name, T])).id;
const card = async (no, settle, rule = 'recall', o = {}) => { const id = (await one("insert into fund_card (card_no, name, template_id, start_date, cutoff_date, settle_date, end_rule, status, project_id, year) values ($1, $2, $3, $4, $5, $6, $7, 'active', $8, $9) returning id",
  [no, '虚构卡' + no, T, `${o.year ?? 2026}-01-01`, o.cut ?? '2026-12-31', settle, rule, o.fund ?? await fund('虚构项目' + no), o.year ?? 2026])).id;
  await q('insert into budget_line (card_id, subject_id, amount) values ($1, $2, 1000)', [id, S]); return id; };
const open = (c) => q("select * from center_decision where kind = 'card_settle' and ref_id = $1 and status = 'open'", [c]), all = async (c) => (await one("select count(*)::int c from center_decision where kind = 'card_settle' and ref_id = $1", [c])).c;
const state = async (c, u = F) => (await as(u, 'select * from api.card_settle_state where card_id = $1', [c]))[0];
const money = (c) => one('select status, carried_out, recalled, (select count(*)::int from card_settlement where card_id = fund_card.id) s from fund_card where id = $1', [c]);

// ---------- 一、到日自动提交 ----------
const A = await card('A', '2027-01-05');
eq([await tick(), (await state(A)).auto, (await state(A)).missing], [0, 'auto', ['未到结清日 2027-01-05']], '没到日子不提交，页面写会自动提交');
const before = await money(A), box0 = (await one('select count(*)::int c from feishu_outbox')).c;
eq(await tick('2027-01-05'), 1, '到日提交');
const [a1] = await open(A);
eq([a1.proposer_id, a1.title], [null, '结清经费卡：虚构卡A'], '由正则提交');
for (const re of [/结清日：2027-01-05/, /预算：1,000\.00 元/, /决算：0\.00 元/, /在途：无/, /结余：1,000\.00 元，记为回收数/, /由正则自动提交/, /同意即结清/]) ok(re.test(a1.body), `正文写了 ${re}`);
eq(await money(A), before, '确认前钱和状态都不动');
eq((await one('select count(*)::int c from feishu_outbox where user_id = $1', [D])).c, 1, '中心负责人收到一条，走 feishu_outbox'); ok(box0 === 0);
eq([(await state(A)).by_system, (await state(A)).submitted_by_name], [true, null], '页面看得到是正则提交的');
eq([await tick(), await tick('2027-01-06'), await all(A)], [0, 0, 1], '还在等的不重复提交');
const v = (await as(D, 'select proposer_name, can_decide, ref_link from api.center_decision where id = $1', [a1.id]))[0]; eq(v, { proposer_name: null, can_decide: true, ref_link: '/funds/cards/' + A });
eq((await as(M, 'select id from api.center_decision where id = $1', [a1.id])).length + (await as(M, 'select * from api.card_settle_state')).length, 0, '成员照旧看不到');
await no('财务岗不能确认', /由中心负责人决定/, F, 'select decide_center($1, true)', [a1.id]);

// ---------- 二、退回、撤回、确认 ----------
await as(D, "select decide_center($1, false, '虚构：先对账')", [a1.id]);
eq([await tick('2027-01-07'), await tick('2027-01-08'), await all(A)], [0, 0, 1], '退回以后不再自动提交');
eq([(await state(A)).auto, (await state(A)).returned_note], ['sent', '虚构：先对账']);
await as(F, 'select submit_card_settle($1)', [A]); eq((await open(A))[0].proposer_id, F, '财务岗可以手动再提'); await as(F, 'select withdraw_card_settle($1)', [A]);
eq([await tick('2027-01-09'), await all(A)], [0, 2], '撤回以后也不自动提交');
await q("update fund_card set settle_date = '2027-01-12' where id = $1", [A]);
eq([(await state(A)).auto, await tick('2027-01-11'), await tick('2027-01-12')], ['auto', 0, 1], '改了结清日，到新的日子再提交一次');
const a3 = (await open(A))[0]; await as(D, 'select decide_center($1, true)', [a3.id]);
eq([(await money(A)).status, Number((await money(A)).recalled)], ['settled', 1000], '确认以后才结清，结余按正文写的回收');
await as(D, "select reopen_card($1, '虚构：学校还有出账')", [A]); eq([await tick('2027-01-13'), await all(A)], [0, 3], '改回未结清的不自动提交');
// 财务岗先提交、当天被退回的：第二天也不再自动提交
const A2 = await card('A2', '2027-01-13'); const h = (await as(F, 'select submit_card_settle($1) id', [A2]))[0].id; await as(D, "select decide_center($1, false, '虚构')", [h]); eq([await tick('2027-01-14'), await all(A2)], [0, 1]);

// ---------- 三、不自动提交的 ----------
const B = await card('B', '2027-01-14'), P = await card('P', '2027-01-14');
await raw("insert into expense_request (code, card_id, subject_id, expense_type_id, title, amount, eta_date, status, requested_by) values ('ZR1', $1, $2, gen_random_uuid(), '虚构支出', 100, '2027-01-20', 'committed', $3)", [B, S, M]);
await raw("insert into budget_change (card_id, reason, status) values ($1, '虚构变更', 'pending')", [P]).catch(async () => { throw new Error('budget_change 的列变了，请改测试'); });
eq([await tick(), await all(B), await all(P)], [0, 0, 0], '有在途的不提交'); ok(/尚有 1 笔支出未结/.test((await state(B)).missing[0])); ok(/尚有 1 笔预算变更在途/.test((await state(P)).missing[0]));
await raw("update expense_request set status = 'rejected' where card_id = $1", [B]); eq([await tick('2027-01-15'), await all(B)], [1, 1], '办完以后自动提交');
const FC = await fund('虚构结转项目'), C = await card('C', '2027-01-15', 'carry', { fund: FC }), R = await card('R', '2027-01-15', 'return');
eq([await tick(), await all(C), await all(R)], [0, 0, 0], '去处定不了的不提交'); ok(/下一年的经费卡还没开/.test((await state(C)).nowhere)); ok(/停用的「结余上缴」/.test((await state(R)).nowhere));
const N = await card('N', null, 'carry', { fund: FC, year: 2027, cut: '2027-12-31' }); eq([(await state(C)).nowhere, await tick('2027-01-16')], [null, 1], '开了下一年的卡，自动提交');
ok(/结余：1,000\.00 元，结转到 2027 年的「虚构卡N」（N）/.test((await open(C))[0].body), '写明转到哪张卡');
// 等着的时候数变了：更新正文，不多一份、不再通知
const box = (await one('select count(*)::int c from feishu_outbox')).c; await q('update budget_line set amount = 1500 where card_id = $1', [C]);
eq([await tick('2027-01-17'), await all(C), /结余：1,500\.00/.test((await open(C))[0].body), (await one('select count(*)::int c from feishu_outbox')).c], [0, 1, true, box]);
// 等着的时候改了到期处理：旧的一份作废，按新的再提交
await q("update fund_card set end_rule = 'recall' where id = $1", [C]); eq((await open(C)).length, 0, '写的去处已经不对，作废'); eq([await tick('2027-01-18'), /记为回收数/.test((await open(C))[0].body)], [1, true]);
const G = await card('G', '2027-01-18'); await q('update fund_card set granted = 3000, carried_in = 200 where id = $1', [G]); await tick(); ok(/预算：3,200\.00 元[^]*结余：3,200\.00 元，记为回收数/.test((await open(G))[0].body), '下达数没分完的也算进去');
await as(D, 'select decide_center($1, true)', [(await open(G))[0].id]); eq(Number((await money(G)).recalled), 3200, '和实际记的一样');

// ---------- 四、上线以前到期的；谁能跑 ----------
const O = await card('O', '2027-01-03'), Z = await card('Z', null);
eq([await tick('2027-02-01'), await all(O), await all(Z), (await state(O)).auto, (await state(Z)).auto], [0, 0, 0, 'before', null], '旧卡不会一次冒出来；没填结清日的不动');
await as(F, 'select submit_card_settle($1)', [O]); eq((await open(O)).length, 1, '旧卡照旧手动提交');
await no('成员不能跑定时', /permission denied/, M, 'select card_settle_tick()'); await no('财务岗也不能', /permission denied/, F, 'select card_settle_tick()');
ok((await one('select cron_sql_steps() s')).s.includes('card_settle_tick')); eq((await one("select bj_hour from cron_slot where name = 'card_settle_tick'")).bj_hour, 9);
eq((await one("select cron_tick_one('card_settle_tick') r")).r.ok, true, '现有的定时任务能跑');

// ---------- 界面 ----------
const src = (f) => readFileSync(f, 'utf8'), nc = src('web/src/native/finance/NewCard.tsx'), sn = src('web/src/native/finance/SettleNeeds.tsx');
ok(/data-settle-date/.test(nc) && /自动提交结清/.test(nc), '开卡表里结清日单独一块'); ok(/nowhere/.test(sn) && /by_system/.test(sn), '卡页写明卡在哪里、是谁提交的');
console.log(`card-settle-auto：${n} 项断言全部通过`);
