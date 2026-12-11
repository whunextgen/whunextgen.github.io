// 联动第二轮 h 线（0440–0442）：「做了，但不告诉人」的格子改成写事件、订阅规则里的处理函数去通知。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0; const today = '2026-12-10';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
let seq = 0;
const user = async (name, role = 'member', rank = null) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testlinkh${String(++seq).padStart(4, '0')}`])).id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',coalesce($3,'assistant'))", [name, id, rank]);
  return id;
};
const texts = async (uid) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1 order by id", [uid])).map((r) => r.t ?? '');
const got = async (uid, re) => (await texts(uid)).some((t) => re.test(t));
const evs = async (kind, id, ev) => Number((await one('select count(*) c from object_event where obj_kind = $1 and obj_id is not distinct from $2 and event = $3', [kind, id, ev])).c);
const grant = async (uid, perm) => {
  const r = (await one('select role_id from rbac_role_perm where perm = $1 limit 1', [perm])).role_id;
  await q("insert into rbac_grant(user_id, role_id, from_date) values($1,$2,'2026-01-01') returning id", [uid, r]);
};
await q("select set_config('app.today', $1, false)", [today]);

const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director');
const O = await user('虚构课题负责人'), O2 = await user('虚构课题负责人乙'), M = await user('虚构成员', 'member', 'intern');
const M2 = await user('虚构成员乙', 'member', 'intern'), X = await user('虚构队员');
const R1 = await user('虚构考核人甲', 'member', 'researcher'), R2 = await user('虚构考核人乙', 'member', 'researcher');
const HR = await user('虚构人事'), RES = await user('虚构资源'), SEC = await user('虚构秘书');
await grant(HR, 'people.manage'); await grant(HR, 'hr.manage'); await grant(RES, 'resource.manage'); await grant(SEC, 'budget.evaluate');

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const P1 = await ins("insert into project (code, name, owner_id, layer, active, proposed, kind) values ('ZH1', '虚构课题一', $1, 'big', true, false, 'project')", [O]);
const P2 = await ins("insert into project (code, name, owner_id, layer, active, proposed, kind) values ('ZH2', '虚构课题二', $1, 'big', false, false, 'project')", [O2]);
const U = await ins("insert into project (code, name, owner_id, layer, parent_id, active, proposed, kind, recruiting) values ('ZH1-01', '虚构单元', $1, 'paper', $2, true, false, 'project', false)", [O, P1]);
await ins("insert into project (code, name, owner_id, layer, parent_id, active, proposed, kind, recruiting) values ('ZH2-01', '虚构单元乙', $1, 'paper', $2, true, false, 'project', false)", [M, P2]);
await q("insert into project_member(project_id, user_id, person_id, joined_on) values ($1, $2, (select id from person where user_id = $2), '2026-11-01')", [U, M]);
const T = await ins("insert into card_template (code, name) values ('ZHT', '虚构模板')");
const SUB = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'E', '虚构设备费', 1)", [T]);
const FA = await ins("insert into fund_project (name, template_id, status, end_rule, owner_id) values ('虚构项目甲', $1, 'active', 'carry', $2)", [T, O]);
const FB = await ins("insert into fund_project (name, template_id, status, end_rule, owner_id) values ('虚构项目乙', $1, 'active', 'carry', $2)", [T, O2]);
const KA = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule, owner_id) values ('ZKA', '虚构卡', $1, $2, 2027, '2026-11-01', '2027-12-31', 'carry', $3)", [T, FA, O]);
const ET = await ins("insert into expense_type (name) values ('虚构类型')");
const req = (status, title) => ins("insert into expense_request (title, amount, requested_by, card_id, expense_type_id, status, subject_id, eta_date) values ($1, 1200, $2, $3, $4, $5, $6, '2027-05-01')", [title, M, KA, ET, status, SUB]);
const RQ1 = await req('pending', '虚构在途采购');
const RQ2 = await req('posted', '虚构已入账');
const CE = await ins("insert into budget_category (code, name, asset) values ('ZHE', '虚构设备类', true)");
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
const B1 = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P1]);
const L1 = await ins("insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed, rejected_at, reject_note) values ($1, $2, '虚构服务器', 1000, 0, 0, 0, 1000, now(), '虚构驳回')", [B1, CE]);
const PETTY = await ins("insert into petty_cash (requested_by, project_id, budget_line_id, amount, purpose, status) values ($1, $2, $3, 300, '虚构备用金', 'pending')", [M, P1, L1]);
await db.exec('set session_replication_role = origin');

// ---------- 一、经费 ----------
// 启动新年度：各课题负责人收到申报开始和截止日；改截止日再通知
await call(F, "select open_budget_year(2028, '2027-11-30')");
ok(await evs('budget_year', null, 'opened') === 1, '启动新年度写事件');
ok(await got(O, /2028 年度预算开始申报，截止 2027-11-30/), '课题负责人收到申报开始和截止日');
ok(!(await got(O2, /2028 年度预算开始申报/)), '停用的课题不通知');
await call(F, "select open_budget_year(2028, '2027-12-15')");
ok(await got(O, /截止日改为 2027-12-15（原为 2027-11-30）/), '改截止日通知');

// 申报期提交课题预算：财务岗知悉
await db.exec('set session_replication_role = replica');
const B28 = await ins("insert into project_budget (year, project_id, status) values (2028, $1, 'draft')", [P1]);
await q("insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4) values ($1, $2, '虚构工作站', 1000, 0, 0, 0)", [B28, CE]);
await db.exec('set session_replication_role = origin');
await call(O, "select set_project_budget(2028, $1, 'submit')", [P1]);
ok(await evs('topic', P1, 'budget_submitted') === 1, '提交预算写事件');
ok(await got(F, /课题「虚构课题一」提交了 2028 年度预算（申报期内已提交 1 个课题/), '财务岗收到提交进度');

// 撤销驳回
await call(F, 'select unreject_line($1)', [L1]);
ok(await got(O, /预算行「虚构服务器」的驳回已撤销/), '撤销驳回通知课题负责人');

// 直接设上限
await call(D, 'select set_project_cap(2027, $1, 5000)', [P1]);
ok(await got(O, /课题「虚构课题一」2027 年度预算上限设为 5,000.00 元/), '设上限通知课题负责人');
await call(D, 'select set_project_cap(2027, $1, null)', [P1]);
ok(await got(O, /上限已取消（原为 5,000.00 元）/), '取消上限也通知');

// 设备行资源计划：资源管理岗知悉
await call(O, `select save_line_items($1, '[{"name":"虚构GPU服务器","qty":1,"unit_price":800}]'::jsonb)`, [L1]);
ok(await got(RES, /设备行「虚构服务器」的资源计划有更新：1 项，合计 800.00 元/), '资源管理岗收到资源计划');

// 改卡归属：新旧项目负责人
await call(F, 'select move_card($1, $2)', [KA, FB]);
ok(await got(O, /经费卡 ZKA（2027 年度）已从项目「虚构项目甲」改归项目「虚构项目乙」/) && await got(O2, /已从项目「虚构项目甲」改归/), '新旧项目负责人都收到');

// 截止日提前：在途支出的申请人
await q("update fund_card set cutoff_date = '2027-06-30' where id = $1", [KA]);
ok(await got(M, /经费卡 ZKA 的截止日从 2027-12-31 提前到 2027-06-30.*「虚构在途采购」/), '在途支出的申请人收到截止日提前');
ok(!(await got(M, /截止日.*虚构已入账/)), '已入账的不算在途');

// 经费项目：新建、修改、换负责人
const FC = (await call(F, "select save_fund_project(null, '虚构项目丙', 'school', 'vertical', $1, 100000, null, null, $2, 'carry') v", [O, T]))[0].v;
ok(await got(O, /新建了经费项目「虚构项目丙」，由你负责，额度 100,000.00 元/), '新建项目通知负责人');
await call(F, "select save_fund_project($1, '虚构项目丙改', 'school', 'vertical', $2, 100000, null, null, $3, 'carry')", [FC, O, T]);
ok(await got(O, /经费项目「虚构项目丙改」信息有修改（原名「虚构项目丙」）/), '修改项目通知负责人');
await call(F, "select save_fund_project($1, '虚构项目丙改', 'school', 'vertical', $2, 100000, null, null, $3, 'carry')", [FC, O2, T]);
ok(await got(O2, /经费项目「虚构项目丙改」改由你负责/) && await got(O, /改由虚构课题负责人乙负责，你不再是负责人/), '换负责人通知新旧负责人');

// 撤回备用金：中心负责人知悉
await call(M, "select decide_petty_cash($1, 'withdraw')", [PETTY]);
ok(await got(D, /虚构成员 撤回了备用金申请（300(\.00)? 元：虚构备用金）/), '撤回备用金告诉中心负责人');

// 学校答复不可报：在途的同类申请人
await call(F, "select add_ruling($1, $2, '2026-12-09', '虚构学校财务', 'no', '虚构：不予报销')", [KA, ET]);
ok(await got(M, /学校答复：经费卡 ZKA 上的「虚构类型」不可报（虚构：不予报销）。你在途的同类支出 「虚构在途采购」/), '不可报通知在途的同类申请人');

// 冲销：写「已冲销」和原因
await call(F, "select void_posted($1, '虚构：与学校明细账某笔重复')", [RQ2]);
ok(await got(M, /^已冲销：.*原因：虚构：与学校明细账某笔重复/), '冲销写明已冲销和原因');
ok(!(await got(M, /已释放，该申请作废/)), '不再说已释放');
// 明细账里没有的已入账作废：同样写「已冲销」
await db.exec('set session_replication_role = replica');
await q("insert into expense_request (title, amount, requested_by, card_id, expense_type_id, status, subject_id, eta_date, school_name) values ('虚构明细账有', 10, $1, $2, $3, 'posted', $4, '2027-05-01', '虚构科目')", [M2, KA, ET, SUB]);
await q("insert into expense_request (title, amount, requested_by, card_id, expense_type_id, status, subject_id, eta_date) values ('虚构明细账无', 20, $1, $2, $3, 'posted', $4, '2027-05-01')", [M2, KA, ET, SUB]);
await db.exec('set session_replication_role = origin');
await call(F, 'select void_stray_posted($1)', [KA]);
ok(await got(M2, /^已冲销：.*学校明细账里没有这一笔/), '明细账里没有的作废写已冲销和原因');

// ---------- 二、研究与人事 ----------
// 收回授权
const G = (await one("select g.id from rbac_grant g where g.user_id = $1 and g.revoked_at is null limit 1", [RES])).id;
await call(D, "select revoke_grant($1, '虚构：换岗')", [G]);
ok(await got(RES, /岗位授权「.+」已由虚构中心负责人收回。说明：虚构：换岗/), '收回授权通知本人');

// 认领考核人：申请人知道；两人齐了两名考核人知道；撤回告诉考核人
const PM = (await one('select id from person where user_id = $1', [M])).id;
await db.exec('set session_replication_role = replica');
const AS = await ins("insert into assessment (person_id, kind, period_start, status) values ($1, 'ra', '2026-11-23', 'applied')", [PM]);
await db.exec('set session_replication_role = origin');
await call(R1, 'select join_examiner($1, true)', [AS]);
ok(await got(M, /虚构考核人甲 认领为你的考核人（1\/2）/), '申请人收到认领');
await call(R2, 'select join_examiner($1, true)', [AS]);
ok(await got(M, /（2\/2）。两名考核人已齐/), '两人齐了告诉申请人');
ok(await got(R1, /两名考核人已齐（.*虚构考核人.*），请商量后由一人布置小任务/) && await got(R2, /两名考核人已齐/), '两名考核人都收到布置提示');
await call(M, 'select withdraw_assessment($1)', [AS]);
ok(await got(R1, /虚构成员 撤回了.*申请，你不用再考核/) && await got(R2, /你不用再考核/), '撤回考核通知考核人');

// 质疑：记入、再次提出、移出队伍
await db.exec('set session_replication_role = replica');
const S = await ins("insert into snapshot (project_id, period_start, seq, link, submitted_by) values ($1, '2026-11-23', 1, 'https://demo.feishu.cn/docx/DemoLinkH01', $2)", [U, O]);
const PT = await ins("insert into snapshot_pitch (snapshot_id, seminar, status) values ($1, 'cog', 'accepted')", [S]);
await db.exec('set session_replication_role = origin');
const Q1 = await ins("insert into query (project_id, pitch_id, period_start, axis, body, raised_by, recorded_by) values ($1, $2, '2026-11-23', 'ju', '虚构：数据从哪里来', $3, $4)", [U, PT, M, SEC]);
ok(await got(O, /研究单元「虚构单元」记入一条新质疑（据：虚构：数据从哪里来），提出人 虚构成员/), '记入质疑通知单元负责人');
ok(await got(M, /你在研究单元「虚构单元」提出的质疑已记入/), '提出人收到已记入');
await q("insert into query_member (query_id, user_id, from_period, added_by) values ($1, $2, '2026-12-07', $3)", [Q1, X, O]);
await ins("insert into query (project_id, pitch_id, period_start, axis, body, raised_by, recorded_by, parent_id, status) values ($1, $2, '2026-12-07', 'ju', '虚构：还是没说清', $3, $4, $5, 'again')", [U, PT, M, SEC, Q1]);
ok(await got(X, /有一条质疑被再次提出/) && await got(O, /有一条质疑被再次提出/), '再次提出通知负责人和队员');
await call(O, 'select remove_query_member($1, $2)', [Q1, X]);
ok(await got(X, /你已移出研究单元「虚构单元」的质疑小队/), '移出队伍通知本人');

// 改成果作者
await db.exec('set session_replication_role = replica');
const AC = await ins("insert into achievement (project_id, title, created_by) values ($1, '虚构论文', $2)", [U, O]);
await db.exec('set session_replication_role = origin');
await call(O, "select achievement_save($1, '虚构论文', null, 2026, null, null, $2::uuid[], null)", [AC, `{${M}}`]);
ok(await got(M, /成果「虚构论文」（研究单元「虚构单元」）把你加为作者/), '被加入的作者收到');
await call(O, "select achievement_save($1, '虚构论文', null, 2026, null, null, '{}'::uuid[], null)", [AC]);
ok(await got(M, /的作者里已没有你/), '被移出的作者收到');
const before = await evs('achievement', AC, 'authors_changed');
await call(O, "select achievement_save($1, '虚构论文改', null, 2026, null, null, '{}'::uuid[], null)", [AC]);
eq(await evs('achievement', AC, 'authors_changed'), before, '作者没变不写事件');

// 撤回加入申请：人事岗
await db.exec('set session_replication_role = replica');
const AD = await ins("insert into admission (year, name, kind, intro, recommender, status) values (2026, '虚构候选人', 'ri', '虚构介绍', $1, 'pending')", [M]);
await db.exec('set session_replication_role = origin');
await call(M, 'select withdraw_admission($1)', [AD]);
ok(await got(HR, /加入申请已撤回：虚构成员 撤回了推荐 虚构候选人/), '撤回加入申请告诉人事岗');

// 撤回研究单元申请：课题负责人
await db.exec('set session_replication_role = replica');
const UA = await ins("insert into project (code, name, owner_id, layer, parent_id, active, proposed, kind, applied_at, recruiting) values ('ZH1-09', '虚构申请单元', $1, 'paper', $2, true, true, 'project', now(), false)", [M, P1]);
await db.exec('set session_replication_role = origin');
await call(M, 'select withdraw_unit($1)', [UA]);
ok(await got(O, /研究单元申请已撤回：「虚构申请单元」（虚构成员 申请，挂在课题「虚构课题一」下）/), '撤回研究单元申请通知课题负责人');

// 平行投稿报备：撤回告诉受理人；挂的投稿点被删告诉提交人
await db.exec('set session_replication_role = replica');
const MS = await ins("insert into milestone (project_id, kind, on_date) values ($1, 'submit', '2026-11-20')", [U]);
const PR = await one("insert into parallel_report (user_id, project_name, partner, uses_center, corr, authors, milestone_id) values ($1, '虚构合作', '虚构单位', false, false, '虚构作者', $2) returning id, seq", [M, MS]);
await db.exec('set session_replication_role = origin');
await q('delete from milestone where id = $1', [MS]);
ok(await got(M, new RegExp(`平行投稿报备第 ${PR.seq} 号（虚构合作）原来挂的投稿点已删除`)), '投稿点被删告诉提交人');
await call(M, 'select withdraw_parallel_report($1)', [PR.seq]);
ok(await got(SEC, new RegExp(`平行投稿报备第 ${PR.seq} 号（虚构合作，虚构成员 提交）已由本人撤回`)) && await got(D, /已由本人撤回/), '撤回报备告诉受理人');

// 撤回立项申请：秘书岗
await db.exec('set session_replication_role = replica');
const TI = await ins("insert into budget_tier (year, name, amount, slots) values (2028, '虚构一档', 50000, 3)");
const NP = await ins("insert into project (code, name, owner_id, layer, active, proposed, kind) values ('ZH9', '虚构新课题', $1, 'big', true, true, 'project')", [O]);
await q("insert into tier_pick (year, project_id, tier_id, kind) values (2028, $1, $2, 'new')", [NP, TI]);
await db.exec('set session_replication_role = origin');
await call(O, 'select withdraw_proposal(2028, $1)', [NP]);
ok(await got(SEC, /立项申请已撤回：2028 年度新课题「虚构新课题」/), '撤回立项申请告诉秘书岗');

// 评定完成：逐个课题通知
await db.exec('set session_replication_role = replica');
await q("insert into budget_year (year, due_date, stage, plan_at) values (2029, '2028-11-15', 'declare', now())");
await q('insert into budget_source (year, fund_project_id, amount) values (2029, $1, 100000)', [FA]);
const T29 = await ins("insert into budget_tier (year, name, amount, slots) values (2029, '虚构二九档', 50000, 3)");
const NQ = await ins("insert into project (code, name, owner_id, layer, active, proposed, kind) values ('ZH8', '虚构落选课题', $1, 'big', true, true, 'project')", [O2]);
await q("insert into tier_pick (year, project_id, tier_id, kind, decided_tier_id) values (2029, $1, $2, 'renew', $2)", [P1, T29]);
await q("insert into tier_pick (year, project_id, tier_id, kind, rejected, decide_note) values (2029, $1, $2, 'new', true, '虚构：方向重复')", [NQ, T29]);
await db.exec('set session_replication_role = origin');
await call(D, 'select settle_tiers(2029)');
ok(await got(O, /2029 年度预算评定完成：课题「虚构课题一」评为「虚构二九档」，上限 50,000.00 元/), '评定结果通知课题负责人');
ok(await got(O2, /课题「虚构落选课题」未获立项.*说明：虚构：方向重复/), '未获立项也通知');

// 手工启用课题：负责人和下属单元负责人
await q("select set_config('app.uid', $1, false)", [F]);
await q('update project set active = true where id = $1', [P2]);
await q("select set_config('app.uid', '', false)");
ok(await got(O2, /课题「虚构课题二」已由虚构财务启用/) && await got(M, /你的研究单元所属课题「虚构课题二」已启用/), '启用课题通知负责人和下属单元负责人');

// 主线：自动认定通知本人；本级全部完成提示可申请考核
const tasks = (await q("select code, verify from path_task where rank = 'intern' order by seq")).map((r) => r);
const auto = tasks.find((t) => t.verify === 'auto');
if (auto) {
  await q("insert into path_done (person_id, task_code, done_on, note) values ($1, $2, '2026-12-10', '中台自动')", [PM, auto.code]);
  await as(null, () => q('select event_queue_tick()'));
  ok(await got(M, /主线任务已认定：「.+」按中台记录自动认定完成/), '自动认定通知本人');
}
for (const t of tasks) await q("insert into path_done (person_id, task_code, done_on, note, confirmed_by) values ($1, $2, '2026-12-10', '虚构', $3) on conflict do nothing", [PM, t.code, HR]);
await as(null, () => q('select event_queue_tick()'));
ok(await got(M, /本级主线任务已全部完成，可以申请/), '本级全部完成提示可申请考核');
eq((await texts(M)).filter((t) => /本级主线任务已全部完成/.test(t)).length, 1, '只提示一次');

// 确认入职材料：记 hr_event
await db.exec('set session_replication_role = replica');
const ON = await ins("insert into hr_onboarding (application_id, person_id, owner_id, stage) values (gen_random_uuid(), $1, $2, 'contract')", [PM, HR]);
await db.exec('set session_replication_role = origin');
await call(HR, "select hr_onboarding_confirm_materials($1, 'signed', 'signed', true, 0)", [ON]);
ok((await one("select count(*)::int c from hr_event where object_kind = 'onboarding' and object_id = $1 and action = 'materials_confirmed'", [ON])).c === 1, '确认入职材料记 hr_event');
ok(await evs('onboarding', ON, 'materials_confirmed') === 1, '确认入职材料写事件');

// 新论文登记撤回：已发出的群卡片改为已撤回
await db.exec('set session_replication_role = replica');
const OB = await ins("insert into feishu_outbox (target, payload, status) values ('group', '{\"text\":\"虚构卡片\"}'::jsonb, 'sent')");
const PP = await ins("insert into paper_post (user_id, hf_id, brief, status, outbox_id, title, amount, days) values ($1, '2612.09999', '虚构', 'open', $2, '虚构新论文', 1, 3)", [M, OB]);
await db.exec('set session_replication_role = origin');
await q("update paper_post set status = 'withdrawn' where id = $1", [PP]);
const edit = await one("select payload from feishu_outbox where payload->>'edit_of' = $1", [String(OB)]);
ok(edit && /已撤回/.test(edit.payload.text) && edit.payload.card.tag === '已撤回', '群卡片改为已撤回');

// 阶段稿文档读不到：提交人
await q("insert into snapshot_pdf (snapshot_id, link) values ($1, 'https://demo.feishu.cn/docx/DemoLinkH01') on conflict (snapshot_id) do nothing", [S]);
await q('update snapshot_pdf set perm_denied = true where snapshot_id = $1', [S]);
ok(await got(O, /飞书文档正则读不到，导不出 PDF。请把文档的分享设为「组织内获得链接的人可阅读」/), '文档读不到告诉提交人');

// 反馈转议题连续失败：也告诉提交人
await db.exec('set session_replication_role = replica');
const FBK = await ins("insert into feedback (user_id, page, body) values ($1, 'home', '虚构反馈')", [M2]);
await db.exec('set session_replication_role = origin');
await q("select emit_event('feedback', $1, 'issue_failed', null, null, '{}'::jsonb)", [FBK]);
ok(await got(M2, /反馈暂时没能转成 GitHub 议题，反馈本身已收下/), '转议题失败告诉提交人');

// ---------- 三、联席会议与投票 ----------
// 会上开始表决：联席群通报（没选联席群时私信有表决权的成员）
await db.exec('set session_replication_role = replica');
const MO = await ins("insert into motion (category, title, body, proposer_id, status, threshold, ballot) values ('other', '虚构议题', '虚构内容', $1, 'seconded', 'majority', 'open')", [R1]);
await db.exec('set session_replication_role = origin');
await q("update motion set status = 'voting', online = false where id = $1", [MO]);
ok(await got(R2, /联席会议上开始表决：第 \d+ 号「虚构议题」/), '会上开始表决通报');
await q("update motion set status = 'seconded' where id = $1", [MO]);
await q("update motion set status = 'voting', online = true, vote_until = now() + interval '1 day' where id = $1", [MO]);
eq((await texts(R2)).filter((t) => /联席会议上开始表决/.test(t)).length, 1, '在线表决不走这一条');

// 学期代表推选：当选人即时知道；每天至多在联席群公布一次
await call(M, 'select vote_council_rep($1)', [M2]);
ok(await got(M2, /联席会议列席代表推选：你目前得票最多（1 票）/), '当选人收到');
await as(null, () => q('select h_tick()'));
ok(await got(R1, /列席代表推选结果：.*列席代表是 虚构成员乙（1 票）/), '联席群公布代表');
await as(null, () => q('select h_tick()'));
eq((await texts(R1)).filter((t) => /列席代表推选结果/.test(t)).length, 1, '同一天不重复公布');

// 投票截止：全员群公布一次
const before2 = Number((await one("select count(*) c from feishu_outbox where target = 'group' and payload->>'text' like '征名投票已截止%'")).c);
eq(before2, 0, '上线前已截止的投票不补发');
await q("update name_poll set closes_at = now() - interval '1 minute'");
await as(null, () => q('select h_tick()'));
await as(null, () => q('select h_tick()'));
eq(Number((await one("select count(*) c from feishu_outbox where target = 'group' and payload->>'text' like '征名投票已截止%'")).c), 1, '征名截止在全员群公布一次');

// 订阅规则都登记了
const rules = (await q("select handler from event_rule where handler like 'h\\_%' and active")).map((r) => r.handler);
ok(rules.length >= 30, `h 线订阅规则 ${rules.length} 条`);

console.log(`link-h: ${n} passed`);
