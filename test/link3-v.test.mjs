// 联动修补第三轮 v 线（经费，migration 0580–0583）。只用虚构数据。核对：
// 一、驳回行调整通过 → 待重放（事件 to_state=replay、财务岗待办 v_line_replay），放够了待办消失，课题负责人收到「已放到项目·科目上」；
// 二、已登记学校下达的项目·科目上补放的新放法自动挂卡，记 budget_issue_move，撤销登记时摘下；等卡的支出申请随之挂卡并通知；
// 三、调剂收回：allocation_recalled 事件按卡写收回多少，课题负责人收到；
// 四、预算变更：确认时记报送单号，学校驳回由登记批复的财务岗登记并写原因，通知带驳回方；
// 五、核定数调整申请：api.fixed_change.can_withdraw，申请人撤回；
// 六、报销咨询提问：通知财务岗、进待办，答复记入报销要求并通知提问人，撤回；
// 七、明细账按学校凭证号对上已逐笔入账的一笔，不再新建，重导跳过；
// 八、结转时 API 充值行改挂新卡并通知；
// 九、worker 不再开放 allocate_line / auto_allocate / suggest_allocation，新函数登记在 RPC；页面入口在。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid ?? '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await (uid ? as(uid, () => q(sql, p)) : q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
let seq = 0;
const user = async (name, role = 'member') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testv3_${String(++seq).padStart(4, '0')}`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), O = await user('虚构课题负责人'), M = await user('虚构成员'), CS = await user('虚构财务乙', 'finance');

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')");
const S = {};
for (const [k, code, name, sort] of [['equip', 'E', '设备费', 1], ['mat', 'M', '虚构材料费', 2], ['api', 'A', '虚构接口费', 3]]) S[k] = await ins('insert into template_subject (template_id, code, name, sort) values ($1,$2,$3,$4)', [T, code, name, sort]);
const fp = (name) => ins("insert into fund_project (name, template_id, status, end_rule) values ($1, $2, 'active', 'carry')", [name, T]);
const FA = await fp('虚构项目甲'), FC = await fp('虚构项目丙');
const KA = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KA', '虚构经费卡KA', $1, $2, 2027, '2026-11-01', '2027-12-31', 'carry')", [T, FA]);
for (const s of [S.equip, S.mat, S.api]) await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,0)', [KA, s]);
const CE = await ins("insert into budget_category (code, name) values ('ZE', '虚构设备类')");
const CM = await ins("insert into budget_category (code, name) values ('ZM', '虚构材料类')");
await q('insert into category_subject (category_id, subject_id) values ($1,$2), ($3,$4)', [CE, S.equip, CM, S.mat]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_source (year, fund_project_id, amount) values (2027, $1, 100000), (2027, $2, 100000)', [FA, FC]);
const P1 = await ins("insert into project (code, name, owner_id, layer) values ('ZP1', '虚构课题一', $1, 'big')", [O]);
const B1 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P1]);
const line = (c, purpose, amt) => ins('insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1,$2,$3,$4,0,0,0,$4)', [B1, c, purpose, amt]);
const L1 = await line(CE, '虚构服务器', 10000), L3 = await line(CE, '虚构存储', 2000), LR = await line(CE, '虚构重放行', 3000), LN = await line(CM, '虚构补放行', 1000);
await q('insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ($1,$2,null,$3,10000), ($4,$2,null,$3,2000)', [L1, FA, S.equip, L3]);
const ET = await ins("insert into expense_type (name) values ('虚构会议注册')");
await db.exec('set session_replication_role = origin');

const ev = async (kind, id, event) => (await q('select * from object_event where obj_kind = $1 and obj_id = $2 and event = $3 order by at', [kind, id, event]));
const outbox = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1", [uid])).some((r) => re.test(r.t ?? ''));
const todo = async (view, uid, obj) => Number((await one(`select count(*) v from ${view} where user_id = $1 and obj_id = $2`, [uid, obj])).v);
const place = (parts) => `select place_lines(2027, '${JSON.stringify(parts)}'::jsonb) v`;

// ---------- 一、待重放 ----------
await as(F, () => q("select reject_line($1, '虚构：放不下')", [LR]));
await as(O, () => q("select submit_line_adjust($1, null, null, 2500, 0, 0, 0, '虚构：减一点')", [LR]));
const ADJ = (await one('select id from budget_line_adjust where line_id = $1', [LR])).id;
await as(F, () => q('select decide_line_adjust($1, true)', [ADJ]));
const appr = (await ev('budget_line', LR, 'adjust_approved'))[0];
assert.equal(appr.to_state, 'replay', '调整通过：事件进「待重放」'); n++;
assert.equal(await todo('todo_src_v_line_replay', F, LR), 1, '财务岗待办：待重放'); n++;
assert.equal(Number((await one("select count(*) v from my_todo_all where kind = 'v_line_replay' and user_id = $1", [F])).v), 1, '统一待办里有待重放'); n++;
assert.ok(await outbox(O, /这一行进入待重放/), '课题负责人收到：进入待重放'); n++;
assert.ok((await one("select daily from todo_kind where kind = 'v_line_replay'")).daily, '待重放上每日卡片'); n++;

// ---------- 二、登记学校下达后补放的新放法自动挂卡 ----------
await as(F, () => q("select apply_school(2027, $1, '2026-12-02')", [FA]));
const IA = (await as(F, () => one("select register_school_issue(2027, $1, $2, $3::jsonb, '2026-12-05') v", [FA, KA, JSON.stringify([{ subject_id: S.equip, amount: 15000 }, { subject_id: S.mat, amount: 1000 }])]))).v;
assert.ok(IA, '登记学校下达'); n++;
// 等卡的支出申请：挂在补放行上
await db.exec('set session_replication_role = replica');
const RQ = await ins("insert into expense_request (budget_line_id, fund_project_id, subject_id, expense_type_id, title, amount, eta_date, status, requested_by) values ($1,$2,$3,$4,'虚构耗材',300,'2027-03-01','pending',$5)", [LN, FA, S.mat, ET, M]);
await db.exec('set session_replication_role = origin');
await as(F, () => q(place([{ line_id: LR, fund_project_id: FA, subject_id: S.equip, amount: 2500 }, { line_id: LN, fund_project_id: FA, subject_id: S.mat, amount: 1000 }])));
const cardOf = async (l) => (await one('select card_id from budget_allocation where line_id = $1', [l])).card_id;
assert.equal(await cardOf(LR), KA, '重放的行挂到已登记的卡 KA'); n++;
assert.equal(await cardOf(LN), KA, '补放的新组合（材料费）也挂到 KA'); n++;
assert.equal(await todo('todo_src_v_line_replay', F, LR), 0, '放够了：待重放消失'); n++;
assert.equal((await ev('topic', P1, 'lines_placed')).length, 1, '写 topic.lines_placed 事件'); n++;
assert.ok(await outbox(O, /已放到项目·科目上：.*「虚构重放行」2,500\.00 元（经费卡 KA · 设备费）/), '课题负责人收到放完的通知，带挂上的卡'); n++;
assert.ok(await outbox(O, /「虚构补放行」1,000\.00 元（经费卡 KA · 虚构材料费）/), '补放的新组合也写明挂上的卡'); n++;
assert.equal((await one('select card_id, issue_id from expense_request where id = $1', [RQ])).card_id, KA, '等卡的支出申请随之挂上卡'); n++;
assert.ok(await outbox(M, /支出申请「虚构耗材」已挂上经费卡 KA/), '申请人收到挂卡'); n++;
assert.ok(await outbox(CS, /等着经费卡的支出申请已挂上卡/), '办理支出的另一位财务岗收到（办理人本人不重复收）'); n++;
const moves = Number((await one("select count(*) v from budget_issue_move where issue_id = $1 and kind = 'line' and line_id in ($2, $3)", [IA, LR, LN])).v);
assert.equal(moves, 2, '补挂的放法记进 budget_issue_move'); n++;
// 再保存一次：旧记录去掉、新行补记，不重复
await as(F, () => q(place([{ line_id: LN, fund_project_id: FA, subject_id: S.mat, amount: 1000 }])));
assert.equal(Number((await one("select count(*) v from budget_issue_move m where m.issue_id = $1 and m.line_id = $2", [IA, LN])).v), 1, '重存后挂卡记录仍是一条'); n++;
assert.equal(Number((await one("select count(*) v from budget_issue_move m where not exists (select 1 from budget_allocation a where a.id = m.row_id) and m.kind = 'line'")).v), 0, '没有指向已删放法的记录'); n++;
// 放不下的不挂：KA 材料费只下达 1000，已占满
await db.exec('set session_replication_role = replica');
const LX = await line(CM, '虚构超出行', 500);
await db.exec('set session_replication_role = origin');
await as(F, () => q(place([{ line_id: LX, fund_project_id: FA, subject_id: S.mat, amount: 500 }])));
assert.equal(await cardOf(LX), null, '卡上这一格放不下：不挂，留给预算变更'); n++;
// 撤销登记：补挂的也摘下
await as(F, () => q('select undo_school_issue(2027, $1)', [FA]));
assert.equal(await cardOf(LN), null, '撤销登记：补挂的放法也摘下'); n++;
assert.equal(await cardOf(LR), null, '撤销登记：重放挂上的也摘下'); n++;
// 重新登记，后面用
const IA2 = (await as(F, () => one("select register_school_issue(2027, $1, $2, $3::jsonb, '2026-12-06') v", [FA, KA, JSON.stringify([{ subject_id: S.equip, amount: 15000 }, { subject_id: S.mat, amount: 1000 }])]))).v;
assert.equal(await cardOf(L1), KA, '重新登记后挂回'); n++;

// ---------- 三、调剂收回按卡说清 ----------
await db.exec('set session_replication_role = replica');
const SH = await ins("insert into budget_shift (year, project_id, from_line, to_line, amount, note, status, requested_by) values (2027, $1, $2, $3, 4000, '虚构调剂', 'applied', $4)", [P1, L1, L3, O]);
await db.exec('set session_replication_role = origin');
await q("select set_config('app.uid', $1, false)", [D]);   // 超出比例的由中心负责人批准后执行
await q('select apply_shift($1)', [SH]);
const rc = (await ev('budget_line', L1, 'allocation_recalled'))[0];
assert.ok(rc && rc.data.items[0].card_no === 'KA' && Number(rc.data.items[0].amount) === 4000, '收回事件按卡记 KA 收回 4000'); n++;
assert.ok(await outbox(O, /预算调剂后，已放的预算收回 4,000\.00 元：经费卡 KA · 设备费 收回 4,000\.00 元/), '课题负责人收到哪张卡收回多少'); n++;

// ---------- 四、预算变更：报送单号、学校驳回 ----------
await db.exec('set session_replication_role = replica');
const CH = await ins("insert into budget_change (card_id, reason, status, requested_by) values ($1, '虚构：设备改材料', 'pending', $2)", [KA, F]);
const CH2 = await ins("insert into budget_change (card_id, reason, status, requested_by) values ($1, '虚构：第二笔', 'pending', $2)", [KA, F]);
await db.exec('set session_replication_role = origin');
await raises('待确认的只由中心负责人驳回', /./, F, "select reject_change($1, '虚构')", [CH2]);
await raises('驳回要写原因', /请写明驳回原因/, D, 'select reject_change($1, null)', [CH2]);
await as(D, () => q("select reject_change($1, '虚构：不必要')", [CH2]));
assert.equal((await one('select reject_kind from budget_change where id = $1', [CH2])).reject_kind, 'center', '中心负责人驳回'); n++;
assert.ok(await outbox(F, /预算变更被中心负责人驳回：虚构：不必要/), '发起人收到驳回方和原因'); n++;
await as(D, () => q("select confirm_change($1, 'FG-0001')", [CH]));
assert.equal((await one('select file_no from budget_change where id = $1', [CH])).file_no, 'FG-0001', '确认时记报送单号'); n++;
assert.ok(await outbox(F, /报送单号 FG-0001/), '财务岗的待批复通知带单号'); n++;
await as(F, () => q("select set_change_file_no($1, 'FG-0002')", [CH]));
assert.equal((await as(F, () => one('select file_no from api.budget_change where id = $1', [CH]))).file_no, 'FG-0002', '财务岗可更正单号，api 可见'); n++;
await raises('成员不能登记学校驳回', /./, M, "select reject_change($1, '虚构')", [CH]);
await as(F, () => q("select reject_change($1, '虚构：发规办不同意')", [CH]));
const chr = await one('select status, reject_kind, reject_note from budget_change where id = $1', [CH]);
assert.deepEqual(chr, { status: 'rejected', reject_kind: 'school', reject_note: '虚构：发规办不同意' }, '财务岗登记学校驳回'); n++;
assert.ok(await outbox(D, /预算变更被学校驳回/), '学校驳回通知中心负责人'); n++;

// ---------- 五、核定数调整申请撤回 ----------
await db.exec('set session_replication_role = replica');
const FX = await ins("insert into fixed_change (line_id, year, project_id, amount_from, amount_to, reason, requested_by) values ($1, 2027, $2, 2000, 2500, '虚构：加一点', $3)", [L3, P1, O]);
await db.exec('set session_replication_role = origin');
assert.equal((await as(O, () => one('select can_withdraw from api.fixed_change where id = $1', [FX]))).can_withdraw, true, '申请人可撤回'); n++;
assert.equal((await as(M, () => one('select can_withdraw from api.fixed_change where id = $1', [FX]))).can_withdraw, false, '旁人不能撤回'); n++;
await as(O, () => q('select withdraw_fixed_change($1)', [FX]));
assert.equal((await one('select status from fixed_change where id = $1', [FX])).status, 'withdrawn', '撤回了'); n++;

// ---------- 六、报销咨询提问 ----------
await raises('要写问题', /请写明要问的情况/, M, "select ask_reimb('虚构会议注册', ' ')");
const AQ = (await as(M, () => one("select ask_reimb('虚构会议注册', '虚构：线上会议的注册费能不能报') v"))).v;
assert.equal((await ev('reimb_ask', AQ, 'asked')).length, 1, '提问写事件'); n++;
assert.ok(await outbox(F, /报销咨询：虚构成员 问「虚构会议注册」/), '财务岗收到提问'); n++;
assert.equal(await todo('todo_src_v_reimb_ask', F, AQ), 1, '财务岗待办：报销咨询'); n++;
assert.equal((await as(M, () => q('select * from api.reimb_ask'))).length, 1, '提问人看得到自己的'); n++;
assert.equal((await as(O, () => q('select * from api.reimb_ask'))).length, 0, '旁人看不到'); n++;
assert.equal((await as(F, () => one('select can_answer from api.reimb_ask where id = $1', [AQ]))).can_answer, true, '财务岗可答复'); n++;
await raises('成员不能答复', /./, O, "select answer_reimb_ask($1, 'yes', '虚构', $2, $3)", [AQ, KA, ET]);
await raises('答复要选卡和类型', /请选经费卡和支出类型/, F, "select answer_reimb_ask($1, 'yes', '虚构', null, null)", [AQ]);
await as(F, () => q("select answer_reimb_ask($1, 'yes', '虚构：附会议通知即可', $2, $3, null, null)", [AQ, KA, ET]));
const ans = await one('select status, ruling_id from reimb_ask where id = $1', [AQ]);
assert.equal(ans.status, 'answered', '已答复'); n++;
assert.equal((await one('select source, verdict from reimb_ruling where id = $1', [ans.ruling_id])).source, '成员咨询', '答复记入报销要求'); n++;
assert.equal((await as(M, () => one('select can_yes from api.rule_lookup where expense_type_id = $1', [ET]))).can_yes, true, '报销咨询页随即能查到可报销'); n++;
assert.ok(await outbox(M, /你问的「虚构会议注册」财务岗已答复：可报销/), '提问人收到答复'); n++;
assert.equal(await todo('todo_src_v_reimb_ask', F, AQ), 0, '答复后待办消失'); n++;
const AQ2 = (await as(M, () => one("select ask_reimb('虚构云服务器', '虚构：按月付费能报吗') v"))).v;
await raises('旁人不能撤回', /只能撤回本人/, O, 'select withdraw_reimb_ask($1)', [AQ2]);
await as(M, () => q('select withdraw_reimb_ask($1)', [AQ2]));
assert.equal((await one('select status from reimb_ask where id = $1', [AQ2])).status, 'withdrawn', '提问人撤回'); n++;

// ---------- 七、明细账按凭证号配对 ----------
await db.exec('set session_replication_role = replica');
const RP = await ins("insert into expense_request (card_id, subject_id, expense_type_id, title, amount, eta_date, status, requested_by) values ($1,$2,$3,'虚构已入账',300,'2027-01-10','posted',$4)", [KA, S.equip, ET, M]);
await q("insert into voucher (request_id, voucher_no, posted_on, amount) values ($1, 'PZ-001', '2027-01-10', 300)", [RP]);
await db.exec('set session_replication_role = origin');
const rows = JSON.stringify([{ posted_on: '2027-01-12', amount: 300, title: '虚构明细账摘要', voucher_no: 'PZ-001' }]);
const r1 = (await as(F, () => one('select import_ledger($1, $2::jsonb, null, null, null) v', [KA, rows]))).v;
assert.deepEqual([r1.matched, r1.added], [1, 0], '按凭证号对上已入账的一笔，不新建'); n++;
assert.equal((await one('select ledger_title from voucher where request_id = $1', [RP])).ledger_title, '虚构明细账摘要', '补记明细账摘要'); n++;
const r2 = (await as(F, () => one('select import_ledger($1, $2::jsonb, null, null, null) v', [KA, rows]))).v;
assert.deepEqual([r2.matched, r2.added, r2.skipped], [0, 0, 1], '重导跳过'); n++;

// ---------- 八、结转时 API 充值行改挂新卡 ----------
await db.exec('set session_replication_role = replica');
const KO = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, settle_date, end_rule) values ('KO', '虚构旧卡', $1, $2, 2027, '2026-01-01', '2026-11-30', '2026-12-01', 'carry')", [T, FC]);
const KN = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule, carry_from) values ('KN', '虚构新卡', $1, $2, 2028, '2026-12-01', '2027-12-31', 'carry', $3)", [T, FC, KO]);
await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,1000)', [KO, S.api]);
await q('insert into budget_api_place (year, q, fund_project_id, card_id, subject_id, amount) values (2027, 4, $1, $2, $3, 300)', [FC, KO, S.api]);
await db.exec('set session_replication_role = origin');
await as(D, () => q('select settle_card($1)', [KO]));
assert.equal((await one('select card_id from budget_api_place where year = 2027 and q = 4 and fund_project_id = $1', [FC])).card_id, KN, 'API 充值行改挂到新卡'); n++;
const st = (await ev('fund_card', KO, 'settled'))[0];
assert.equal(st.data.api_moved.length, 1, 'settled 事件带 api_moved'); n++;
assert.ok(await outbox(F, /API 充值行 1 条（合计 300\.00 元）随结余改挂到经费卡 KN/), '持 card.manage 的人收到'); n++;

// ---------- 九、worker 与页面 ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
for (const fn of ['allocate_line', 'auto_allocate', 'suggest_allocation']) { assert.ok(!new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 不再经 /api 开放`); n++; }
for (const fn of ['ask_reimb', 'withdraw_reimb_ask', 'answer_reimb_ask', 'set_change_file_no', 'withdraw_fixed_change', 'place_lines']) { assert.ok(new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 在 RPC 里`); n++; }
assert.ok(/confirm_change: \[\['id', 'uuid'\], \['file_no', 'text'\]\]/.test(worker) && /reject_change: \[\['id', 'uuid'\], \['note', 'text'\]\]/.test(worker), '确认、驳回变更的参数'); n++;
assert.ok(worker.includes("'reimb_ask'"), 'api.reimb_ask 在 VIEWS 里（MCP 可读）'); n++;
const ask = readFileSync('web/src/native/requests/Ask.tsx', 'utf8'), card = readFileSync('web/src/pages/Card.tsx', 'utf8'), rev = readFileSync('web/src/pages/Review.tsx', 'utf8'), acc = readFileSync('web/src/pages/Account.tsx', 'utf8');
assert.ok(ask.includes("rpc('ask_reimb'") && ask.includes("rpc('answer_reimb_ask'") && ask.includes("rpc('withdraw_reimb_ask'"), '报销咨询页：提问、答复、撤回'); n++;
assert.ok(card.includes("rpc('set_change_file_no'") && card.includes("t('学校驳回')"), '经费卡页：报送单号、学校驳回'); n++;
assert.ok(rev.includes('<LineChange') && readFileSync('web/src/pages/LineChange.tsx', 'utf8').includes("rpc('withdraw_fixed_change'"), '课题页预算一栏：撤回调整申请'); n++;
assert.ok(acc.includes("t('待重放')"), '核算表标待重放'); n++;
for (const f of ['supabase/migrations/0580_v_budget_place.sql', 'supabase/migrations/0581_v_change_fixed.sql', 'supabase/migrations/0582_v_reimb_ask.sql', 'supabase/migrations/0583_v_ledger_carry.sql']) {
  assert.ok(!/请假|缺席|补看/.test(readFileSync(f, 'utf8')), `${f} 不用请假、缺席、补看`); n++;
}

console.log(`link3-v：${n} 项断言全部通过`);
