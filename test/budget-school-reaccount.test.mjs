// 学校驳回或少给之后重新核算（0641，济民 2026-12-16 定：范围由财务岗当场选）。只用虚构数据。核对：
// 一、只重放这个项目：放在这个项目上的行退回待重放、只这几行暂停提新支出（拦截原因 school_hold，支出申请的预算行列表里标暂停），
//     其他行照常；年度不回退；课题负责人收到哪几行暂停、为什么；没重放完不能再报学校；待重放的行在已核算完成的课题里也能放、能驳回；
//     放好后核算完成记第 2 版（改了哪些行、原因），又可以提；项目上已不放预算的，学校驳回随之了结。
// 二、整年重新核算：有支出时也能撤回整年核算（普通的撤回仍然不行），撤回后不能提新支出，已有的申请不动，完成后恢复；
// 三、少给：登记学校同意的数，这个项目上的行全部退回待重放，放回一部分后第 N 版完成，再报学校了结；
// 四、权限；界面、Worker、指南和手册。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await as(uid, () => q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
const user = async (name, role = 'member', oid = null) => { const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, oid]))[0].id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance', 'ou_fin'), O = await user('虚构课题负责人', 'member', 'ou_owner'), D = await user('虚构中心负责人', 'director', 'ou_dir');

// ---------- 虚构数据：2027 年度评定完成（fixed），三个项目，两个课题，一行算力 ----------
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'E', '虚构业务费', 1)", [T]);
const FA = await ins("insert into fund_project (name, template_id, status) values ('虚构项目甲', $1, 'active')", [T]);
const FB = await ins("insert into fund_project (name, template_id, status) values ('虚构项目乙', $1, 'active')", [T]);
const FC = await ins("insert into fund_project (name, template_id, status) values ('虚构项目丙', $1, 'active')", [T]);
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构材料')");
const CC = await ins("insert into budget_category (code, name, coin) values ('ZC', '虚构算力', true)");
await q('insert into category_subject (category_id, subject_id) values ($1,$3), ($2,$3)', [CE, CC, S]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
for (const fp of [FA, FB, FC]) await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 500000)', [fp]);
const P1 = await ins("insert into project (code, name, owner_id, layer, active) values ('ZP1', '虚构课题一', $1, 'big', true)", [O]);
const P2 = await ins("insert into project (code, name, owner_id, layer, active) values ('ZP2', '虚构课题二', $1, 'big', true)", [O]);
const B1 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P1]);
const B2 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P2]);
const line = (b, c, purpose, fixed) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, fixed) values ($1,$2,$3,$4,$4)', [b, c, purpose, fixed]);
const L1 = await line(B1, CE, '虚构数据', 50000), L1b = await line(B1, CE, '虚构标注', 20000), L2 = await line(B2, CE, '虚构耗材', 30000);
await line(B1, CC, '虚构算力', 1000);
const ET = await ins("insert into expense_type (name) values ('虚构耗材类')");
await db.exec('set session_replication_role = origin');
const parts = (rows) => JSON.stringify(rows.map(([l, fp, amount]) => ({ line_id: l, fund_project_id: fp, subject_id: S, amount })));
const place = (rows) => as(F, () => q('select place_lines(2027, $1::jsonb)', [parts(rows)]));
const placeApi = (fp) => as(F, () => q('select place_api_rows(2027, $1::jsonb)', [JSON.stringify([{ q: 1, fund_project_id: fp, subject_id: S, amount: 1000 }])]));
const state = () => as(F, () => one('select * from api.budget_account_year where year = 2027'));
const live = async (l) => (await one('select line_live($1) v', [l])).v;
const sub = (l, amt = 100) => as(O, () => one(`select submit_line_request($1, $2, '虚构采购', $3, '2027-03-01') v`, [l, ET, amt])).then((r) => r.v);
const outbox = async (uid, re) => (await q('select payload::text t from feishu_outbox where user_id = $1', [uid])).some((r) => re.test(JSON.parse(JSON.stringify(r.t))));
const reject = (fp, kind, note, amount, scope, uid = F) => as(uid, () => one('select register_school_reject(2027, $1, $2, $3, $4, $5) v', [fp, kind, note, amount, scope]));

// 第 1 版：L1 放甲，L1b、L2 放乙，API 充值放乙；核算完成，报学校
await place([[L1, FA, 50000], [L1b, FB, 20000], [L2, FB, 30000]]);
await placeApi(FB);
assert.equal((await as(F, () => one('select account_year_complete(2027, null) v'))).v, 2, '第 1 版：两个课题核算完成'); n++;
let s = await state();
assert.deepEqual([s.version, s.held, s.held_open], [1, 0, 0], '记为第 1 版，没有待重放'); n++;
for (const fp of [FA, FB]) await as(F, () => q("select apply_school(2027, $1, '2026-12-10')", [fp]));
for (const l of [L1, L1b, L2]) { assert.equal(await live(l), true, '核算完成后各行可以提支出'); n++; }

// ---------- 一、只重放这个项目 ----------
await raises('课题负责人不能登记', /无权执行|不能执行/, O, "select register_school_reject(2027, $1, 'rejected', '虚构', null, 'project')", [FB]);
await raises('范围只能两种', /重新核算的范围只能是/, F, "select register_school_reject(2027, $1, 'rejected', '虚构', null, 'all')", [FB]);
const RJ1 = (await reject(FB, 'rejected', '虚构：学校不批这个项目', null, 'project')).v;
assert.deepEqual((await q('select id from project_budget_line where school_hold = $1 order by purpose', [RJ1])).map((r) => r.id).sort(), [L1b, L2].sort(), '放在乙上的两行退回待重放，算力行不在内'); n++;
assert.equal(Number((await one('select count(*) v from budget_allocation where fund_project_id = $1', [FB])).v), 0, '乙上的放法清掉'); n++;
assert.equal(Number((await one('select count(*) v from budget_api_place where fund_project_id = $1', [FB])).v), 0, '乙上的 API 充值也清掉'); n++;
assert.equal((await one('select stage from budget_year where year = 2027')).stage, 'fixed', '年度不回退'); n++;
assert.equal(Number((await one('select count(*) v from project_budget where year = 2027 and issued_at is not null')).v), 2, '各课题的核算完成不撤'); n++;
assert.deepEqual([await live(L1), await live(L1b), await live(L2)], [true, false, false], '只这两行暂停，L1 照常'); n++;
let res = await sub(L1);
assert.equal(res.ok, true, '其他行照常可以提支出'); n++;
const R1 = res.id;
res = await sub(L2);
assert.deepEqual([res.ok, res.code], [false, 'school_hold'], '待重放的行提支出被拦，原因 school_hold'); n++;
assert.match(res.reason, /暂停提新支出.*虚构项目乙.*被学校驳回.*虚构：学校不批这个项目/, '拦截写明原因'); n++;
const pick = await as(O, () => q('select id, block, hold_note from api.line_pick where id = any($1)', [[L1, L2]]));
assert.ok(pick.find((x) => x.id === L2)?.block?.startsWith('暂停：') && pick.find((x) => x.id === L2)?.hold_note, '支出申请的预算行列表：待重放的行标暂停、写原因'); n++;
assert.equal(pick.find((x) => x.id === L1)?.hold_note, null, '其他行不标'); n++;
const ex = await as(O, () => one('select school_hold, hold_note from api.line_exec where id = $1', [L1b]));
assert.ok(ex.school_hold && /第 2 版核算完成时恢复/.test(ex.hold_note), '课题页：待重放的行标暂停，写第几版恢复'); n++;
assert.ok(await outbox(O, /学校驳回。原因：虚构：学校不批这个项目。本课题放在这个项目上的预算行暂停提新支出：「虚构标注」虚构课题一、「虚构耗材」虚构课题二/), '课题负责人收到哪几行暂停、为什么'); n++;
assert.ok(!(await outbox(O, /财务岗调整核算后重新报，涉及本课题的会再通知/)), '不再发笼统的一条'); n++;
assert.ok(await outbox(D, /虚构项目乙.*学校驳回/), '中心负责人照旧收到'); n++;
s = await state();
assert.deepEqual([s.version, s.held, s.held_open, s.can_complete], [1, 2, 2, false], `状态：第 1 版、2 行待重放：${JSON.stringify(s)}`); n++;
assert.match(s.held_reason, /项目「虚构项目乙」学校驳回：虚构：学校不批这个项目/, '待重放的原因'); n++;
await raises('没放好时不能完成', /还差 2 个课题、2 行没放好；其中 2 行学校驳回待重放；第1季度 API 充值还差 1,000.00 没放/, F, 'select account_year_complete(2027, null)');
await raises('没重放完不能再报学校', /学校驳回后还在重新核算.*第 2 版/, F, "select apply_school(2027, $1)", [FB]);
await raises('普通的放法：已核算完成的行，合计要等于核定数', /已核算完成：可以换项目·科目或拆开放，合计须仍是核定数/, F, 'select place_lines(2027, $1::jsonb)', [parts([[L1, FA, 100], [L1b, FA, 20000]])]);
// 核算完成后单行换经费来源（0805）：合计不变就行，已用的那份不能减到已用以下，核算完成不撤
await place([[L1, FA, 40000], [L1, FC, 10000]]);
assert.deepEqual((await q('select amount::float a from budget_allocation where line_id = $1 order by amount', [L1])).map((r) => r.a), [10000, 40000], '一行拆到两个项目'); n++;
await raises('已用的不能挪走', /已使用/, F, 'select place_lines(2027, $1::jsonb)', [parts([[L1, FC, 50000]])]);
await raises('不能多放', /合计须仍是核定数/, F, 'select place_lines(2027, $1::jsonb)', [parts([[L1, FA, 50001]])]);
await raises('课题负责人不能换', /无权|不能执行|权限/, O, 'select place_lines(2027, $1::jsonb)', [parts([[L1, FA, 50000]])]);
assert.equal(Number((await one('select count(*) v from project_budget where year = 2027 and issued_at is not null')).v), 2, '核算完成不撤'); n++;
await place([[L1, FA, 50000]]);
// 改放：L1b 放到甲；L2 驳回给课题负责人商量减额，调整通过后放到丙
await place([[L1b, FA, 20000]]);
await as(F, () => q("select reject_line($1, '虚构：学校驳回后放不下，请减额')", [L2]));
const ADJ = (await as(O, () => one("select submit_line_adjust($1, $2, '虚构耗材', 10000, 0, 0, 0, '虚构：减额') v", [L2, CE]))).v;
await as(F, () => q('select decide_line_adjust($1, true)', [ADJ]));
await place([[L2, FC, 10000]]);
await placeApi(FC);
s = await state();
assert.deepEqual([s.held, s.held_open, s.lines, s.can_complete], [2, 0, 0, true], `待重放的行都放好了，可以完成：${JSON.stringify(s)}`); n++;
assert.equal(await live(L2), false, '完成前仍暂停'); n++;
await as(F, () => q("select account_year_complete(2027, '虚构：第 2 版')"));
const v2 = await one('select * from budget_account_version where year = 2027 and n = 2');
assert.ok(v2 && v2.lines.length === 2 && v2.lines.map((x) => x.purpose).sort().join() === '虚构标注,虚构耗材' && /虚构：学校不批这个项目/.test(v2.reason), '记为第 2 版：改了哪两行、原因'); n++;
assert.deepEqual([await live(L1b), await live(L2)], [true, true], '第 2 版完成后又可以提'); n++;
res = await sub(L2);
assert.equal(res.ok, true, '恢复后提支出照常'); n++;
assert.ok(await outbox(O, /第 2 版核算已完成/), '课题负责人收到恢复的私信'); n++;
const rj1 = await one('select resolved_at, resolve_note, reaccount_n from school_apply_reject where id = $1', [RJ1]);
assert.ok(rj1.resolved_at && rj1.reaccount_n === 2 && /第 2 版核算已把这个项目上的预算全部改放/.test(rj1.resolve_note), '乙上已不放预算：学校驳回随之了结'); n++;
s = await state();
assert.deepEqual([s.version, s.held, s.can_complete], [2, 0, false], '第 2 版完成后没有待重放'); n++;

// ---------- 二、整年重新核算：有支出也能撤回 ----------
await as(F, () => q("select apply_school(2027, $1, '2026-12-12')", [FA]));
await as(F, () => q("select apply_school(2027, $1, '2026-12-12')", [FC]));
s = await state();
assert.ok(s.used && !s.can_reopen, '已有在办的申请：普通的撤回不行'); n++;
await raises('普通的整年撤回仍然不行', /已有支出或在办的申请，不能撤回核算/, F, 'select account_year_reopen(2027)');
const RJ2 = (await reject(FA, 'reduced', '虚构：学校压缩到六万', 60000, 'year', D)).v;
assert.ok(RJ2, '中心负责人也可以登记，有支出时也能整年重新核算'); n++;
assert.equal(Number((await one('select count(*) v from project_budget where year = 2027 and issued_at is not null')).v), 0, '各课题回到待核算'); n++;
assert.deepEqual((await q('select id from project_budget_line where school_hold = $1', [RJ2])).map((r) => r.id).sort(), [L1, L1b].sort(), '甲上的行退回待重放'); n++;
assert.equal(Number((await one('select amount v from budget_allocation where line_id = $1 and fund_project_id = $2', [L1, FA])).v), 100, '已有在办申请的一份留下已用的数'); n++;
assert.equal((await one('select status from expense_request where id = $1', [R1])).status, 'pending', '已经发生的申请不动'); n++;
for (const l of [L1, L2]) { assert.equal(await live(l), false, '整年撤回后各行都不能提新支出'); n++; }
res = await sub(L2);
assert.deepEqual([res.ok, res.code], [false, 'topic_not_issued'], '不在待重放的行：课题未核算完成'); n++;
assert.ok(await outbox(O, /财务岗决定整年重新核算.*已经发生的支出不受影响.*第 3 版核算完成前不能提交新的支出申请/), '课题负责人和成员收到整年重新核算的私信'); n++;
assert.ok(await outbox(O, /学校少给（同意 60,000.00 元）/), '写明学校少给的数'); n++;
s = await state();
assert.deepEqual([s.todo, s.held, s.held_open, s.can_complete, s.can_reopen], [2, 2, 2, false, false], `状态：两个课题待核算，两行待重放：${JSON.stringify(s)}`); n++;
await place([[L1, FA, 50000], [L1b, FB, 20000]]);
s = await state();
assert.ok(s.can_complete && s.held_open === 0, '放好后可以完成'); n++;
assert.equal((await as(F, () => one('select account_year_complete(2027, null) v'))).v, 2, '第 3 版：两个课题一起核算完成'); n++;
assert.deepEqual([await live(L1), await live(L1b), await live(L2)], [true, true, true], '整年重新核算完成后恢复'); n++;
assert.equal((await one('select max(n) v from budget_account_version where year = 2027')).v, 3, '记为第 3 版'); n++;
const rj2 = await one('select resolved_at, reaccount_n from school_apply_reject where id = $1', [RJ2]);
assert.ok(!rj2.resolved_at && rj2.reaccount_n === 3, '甲上还放着预算：等重新报学校'); n++;
await as(F, () => q("select apply_school(2027, $1, '2026-12-15')", [FA]));
assert.ok((await one('select resolved_at from school_apply_reject where id = $1', [RJ2])).resolved_at, '重新报学校后了结'); n++;

// ---------- 三、少给，只重放这个项目 ----------
await as(F, () => q("select apply_school(2027, $1, '2026-12-15')", [FB]));
const RJ3 = (await reject(FB, 'reduced', '虚构：学校只给一万', 10000, null)).v;
assert.equal((await one('select scope, amount::float8 a from school_apply_reject where id = $1', [RJ3])).scope, 'project', '不填范围默认只重放这个项目'); n++;
assert.equal(Number((await one('select amount v from school_apply_reject where id = $1', [RJ3])).v), 10000, '记下学校同意的数'); n++;
assert.deepEqual((await q('select id from project_budget_line where school_hold = $1', [RJ3])).map((r) => r.id), [L1b], '乙上的行全部退回待重放'); n++;
assert.ok(await outbox(O, /学校少给（同意 10,000.00 元）。原因：虚构：学校只给一万。本课题放在这个项目上的预算行暂停提新支出：「虚构标注」/), '课题负责人收到少给的私信'); n++;
assert.equal(await live(L1b), false, '少给：这一行暂停'); n++;
assert.equal(await live(L1), true, '少给：其他行照常'); n++;
await place([[L1b, FB, 10000]]);
await raises('还没放完不能完成', /其中 1 行学校驳回待重放/, F, 'select account_year_complete(2027, null)');
await place([[L1b, FB, 10000], [L1b, FC, 10000]]);
assert.equal((await as(F, () => one('select account_year_complete(2027, null) v'))).v, 0, '第 4 版：没有新课题，只放开待重放的行'); n++;
assert.equal(await live(L1b), true, '少给：第 4 版完成后恢复'); n++;
assert.ok(!(await one('select resolved_at from school_apply_reject where id = $1', [RJ3])).resolved_at, '乙上还放着一万：等重新报学校'); n++;
await as(F, () => q("select apply_school(2027, $1, '2026-12-16')", [FB]));
assert.equal(Number((await one('select sum(amount) v from budget_apply where year = 2027 and fund_project_id = $1', [FB])).v), 10000, '重新报学校按学校同意的数'); n++;
const vs = await as(F, () => q('select n, reason from api.budget_account_version where year = 2027 order by n'));
assert.deepEqual(vs.map((v) => v.n), [1, 2, 3, 4], '四版都可查'); n++;
assert.match(vs[3].reason, /学校少给，只同意 10,000.00 元：虚构：学校只给一万/, '第 4 版写原因'); n++;
assert.equal((await as(O, () => q('select * from api.budget_account_version'))).length, 0, '课题负责人读不到版次表'); n++;

// ---------- 四、界面、Worker、指南和手册 ----------
const school = readFileSync('web/src/pages/SchoolIssue.tsx', 'utf8');
assert.ok(school.includes("t('只重放这个项目") && school.includes("t('整年重新核算") && /rpc\('register_school_reject', \{[^}]*scope/.test(school), '06 登记对话框：单选范围，带 scope'); n++;
const chrome = readFileSync('web/src/native/finance/Budget.tsx', 'utf8');
assert.ok(chrome.includes("t('第 {0} 版核算 · 还差 {1} 行待重放'"), '第 04 步状态行写第几版、还差几行待重放'); n++;
const topic = readFileSync('web/src/native/topic/panes.tsx', 'utf8');
assert.ok(topic.includes('hold_note'), '课题页列出暂停的行和原因'); n++;
const nr = readFileSync('web/src/native/requests/NewRequest.tsx', 'utf8');
assert.ok(nr.includes('hold_note'), '支出申请里待重放的行标暂停'); n++;
const worker = readFileSync('worker/src/index.ts', 'utf8');
assert.ok(/register_school_reject: \[\['year', 'int'\], \['fund_project_id', 'uuid'\], \['kind', 'text'\], \['note', 'text'\], \['amount', 'numeric'\], \['scope', 'text'\]\]/.test(worker), 'Worker：register_school_reject 带 scope'); n++;
assert.ok(worker.includes("'budget_account_version'"), 'Worker：版次视图'); n++;
const guide = readFileSync('web/src/guide.tsx', 'utf8');
assert.ok(guide.includes('只重放这个项目') && guide.includes('整年重新核算') && guide.includes('第 N 版'), '使用指南'); n++;
for (const f of ['docs/manual/finance.md', 'docs/manual/topic-owner.md']) { const m = readFileSync(f, 'utf8'); assert.ok(m.includes('只重放这个项目') && m.includes('整年重新核算'), `${f} 写明两种范围`); n++; }
const en = readFileSync('web/src/i18n-en.ts', 'utf8');
for (const l of ['第 {0} 版核算 · 还差 {1} 行待重放', '重新核算的范围', '整年重新核算？']) { assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l}」`); n++; }

console.log(`budget-school-reaccount：${n} 项断言全部通过`);
