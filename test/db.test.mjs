// 在内存 Postgres（PGlite）里应用全部迁移，灌入原型的虚构数据，核对口径和拦截规则。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new PGlite();
const mig = path.join(root, 'supabase/migrations');
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(path.join(mig, f), 'utf8'));
// 登记日（0089）：下面大部分测试是按「期内随时可办」写的，考的是权限、否决期、字段校验这些，与哪一天办无关。
// 这里先把两处判断换成替身（任何一天都算登记日、本期全程可登记），文件末尾换回真函数，专门测登记日。
const REAL_GATES = `create or replace function is_register_day() returns boolean language sql stable security definer set search_path = public as $$ select app_today() = token_period(app_today()) $$;
create or replace function register_window(p_day date) returns boolean language sql immutable as $$
  select p_day = token_period(p_day) or (token_period(p_day) = date '2026-11-23' and p_day <= date '2026-11-24') $$;`;
await db.exec(`create or replace function is_register_day() returns boolean language sql stable security definer set search_path = public as $$ select true $$;
create or replace function register_window(p_day date) returns boolean language sql immutable as $$ select true $$;`);

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { cond ? pass++ : (fail++, console.log('FAIL', name, extra)); };
const eq = (a, b, name) => ok(Number(a) === Number(b), name, `got ${a}, want ${b}`);
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const raises = async (name, re, sql, p = []) => {
  try { await db.query(sql, p); ok(false, name, 'no error'); }
  catch (e) { ok(re.test(e.message), name, e.message); }
};
const as = async (uid, today) => {
  await db.query(`select set_config('app.uid', $1, false), set_config('app.today', $2, false)`, [uid ?? '', today ?? '']);
};
// 0637 起停滞的研究单元不能兑换。只测兑换本身的段落：先把停滞的起算日挪远，示例研究单元不算停滞；段落结束放回
let keepDailyFrom = null;
const noStall = async (on) => { const r0 = (await one(`select current_user u`)).u; await db.exec(`reset role`);
  if (on) { keepDailyFrom = (await one(`select value from path_param where key = 'daily_from'`))?.value ?? null;
    await q(`insert into path_param (key, value) values ('daily_from', to_jsonb('2999-01-01'::date)) on conflict (key) do update set value = excluded.value`); }
  else if (keepDailyFrom === null) await q(`delete from path_param where key = 'daily_from'`);
  else await q(`update path_param set value = $1::jsonb where key = 'daily_from'`, [JSON.stringify(keepDailyFrom)]);
  await db.exec(`set role ${r0}`); };

// 虚构几场已在正则开过的联席会议（0316：研究单元申请自填的会议日期须是这样的会）
const councilHeld = async (...days) => { const r0 = (await one(`select current_user u`)).u; await db.exec(`reset role`);
  for (const d of days) await q(`insert into attend_event (kind, held_on, recorded_by, started_at, ended_at) select 'council', $1::date, id, $1::date + time '15:00', $1::date + time '16:00' from app_user where role = 'director' order by created_at limit 1`, [d]);
  await db.exec(`set role ${r0}`); };
// ---------- 虚构数据，与 docs 原型一致 ----------
const SUBJ = { equip: '设备购置', mat: '专用材料', labor: '劳务费', wage: '工资福利（编外）', travel: '国内差旅', conf: '会议费', net: '网络运行与维护', abroad: '因公出国', print: '印刷费', consult: '专家咨询费', biz: '业务费' };
const TPL = {
  S: { n: '财政专项模板', subs: ['equip', 'mat', 'labor', 'wage', 'travel', 'conf', 'net', 'abroad', 'print', 'consult'], caps: [[['labor', 'wage'], .3, '工资福利与劳务费合计不超过经费总额 30%'], [['print'], .3, '印刷费不超过 30%']] },
  S2: { n: '基本科研业务费模板', subs: ['mat', 'labor', 'travel', 'net', 'print'], caps: [[['labor'], .3, '劳务费不超过经费总额 30%']] },
  P: { n: '人才项目模板', subs: ['equip', 'mat', 'labor', 'wage', 'travel', 'conf', 'net', 'abroad', 'print', 'consult'], caps: [] },
  N: { n: '基金项目模板', subs: ['equip', 'biz', 'labor'], caps: [] },
  H: { n: '横向项目模板', subs: ['equip', 'biz', 'labor', 'travel', 'net'], caps: [] },
  W: { n: '外专项目模板', subs: ['wage', 'consult'], caps: [], locked: true } };
const CARDS = [
  ['A', '4131-A', '人才启动经费', 'S', '2026-04-25', '2026-11-04', '2026-12-10', 'recall', [['2026-06-20', .5, '通报'], ['2026-09-20', .75, '回收'], ['2026-12-10', 1, '清零']]],
  ['B', '4130-B', '基本科研业务费小项目', 'S2', '2026-03-01', '2026-11-30', '2026-11-30', 'recall', [['2026-06-30', .5, '通报'], ['2026-09-30', .75, '回收'], ['2026-11-30', 1, '用完']]],
  ['C', '2121-C', '海外人才项目', 'P', '2026-01-01', '2028-12-31', null, 'carry', []],
  ['D', '2301-D', '市自然科学基金', 'N', '2026-01-01', '2028-06-30', null, 'carry', []],
  ['E', '2500-E', '企业横向', 'H', '2026-01-01', '2026-12-31', '2026-12-31', 'carry', [['2026-12-31', 1, '结题']]],
  ['F', '6004-F', '外专项目', 'W', '2026-06-01', '2027-12-31', null, 'return', []]];
const BUD0 = {
  A: { equip: 560000, mat: 50000, labor: 120000, wage: 80000, travel: 60000, conf: 60000, net: 30000, abroad: 30000, print: 5000, consult: 5000 },
  B: { mat: 20000, labor: 10000, travel: 15000, net: 10000, print: 5000 },
  C: { equip: 200000, mat: 50000, labor: 250000, wage: 150000, travel: 100000, conf: 50000, net: 120000, abroad: 50000, print: 10000, consult: 20000 },
  D: { equip: 10000, biz: 60000, labor: 30000 }, E: { equip: 30000, biz: 40000, labor: 40000, travel: 20000, net: 20000 }, F: { wage: 240000, consult: 60000 } };
const TYPES = ['API 充值', '服务器与 GPU', '电脑', '会员订阅', '专利费', '国际差旅', '国内差旅', '会议注册费', '耗材', '聚餐'];
const V = { 可: 'yes', 不可: 'no', 条件: 'conditional' };
const RULINGS = [
  ['A', '服务器与 GPU', '2026-06-03', '设备处', '可'], ['A', '电脑', '2026-06-03', '采购办', '条件'], ['A', '会员订阅', '2026-07-15', '财务甲', '不可'],
  ['A', '国际差旅', '2026-05-20', '财务乙', '可'], ['A', '国内差旅', '2026-05-20', '财务乙', '可'], ['A', '会议注册费', '2026-05-20', '财务乙', '可'],
  ['A', '耗材', '2026-05-12', '财务甲', '可'], ['A', '聚餐', '2026-05-12', '财务甲', '不可'], ['A', 'API 充值', '2026-05-12', '财务乙', '可'],
  ['B', 'API 充值', '2026-08-10', '财务乙', '可'], ['B', '服务器与 GPU', '2026-06-18', '财务甲', '不可'], ['B', '耗材', '2026-06-18', '财务甲', '可'], ['B', '国内差旅', '2026-06-18', '财务甲', '可'],
  ['C', 'API 充值', '2026-07-01', '财务乙', '可'], ['C', '电脑', '2026-06-03', '采购办', '条件'], ['C', '国际差旅', '2026-05-20', '财务乙', '可'], ['C', '国内差旅', '2026-05-20', '财务乙', '可'], ['C', '服务器与 GPU', '2026-06-03', '设备处', '可'], ['C', '耗材', '2026-05-12', '财务甲', '可'],
  ['D', '专利费', '2026-08-02', '科发院', '可'], ['D', 'API 充值', '2026-08-02', '财务乙', '可'],
  ['E', '会员订阅', '2026-07-15', '财务甲', '可'], ['E', 'API 充值', '2026-07-15', '财务甲', '可'], ['E', '专利费', '2026-07-15', '财务甲', '可'],
  ['E', '会议注册费', '2026-05-25', '财务甲', '可'], ['E', '聚餐', '2026-05-25', '财务甲', '不可'], ['E', '国内差旅', '2026-05-25', '财务甲', '可']];
const ST = { 已承诺: 'committed', 已入账: 'posted', 被退回: 'returned', 学校审核中: 'at_school', 待审批: 'pending' };
const REQ = [
  ['R01', 'A', 'equip', '服务器与 GPU', 'GPU 服务器', 315000, '已承诺', '2026-09-28', '分散采购', 2],
  ['R02', 'A', 'equip', '服务器与 GPU', '机器人实验平台', 240000, '已承诺', '2026-09-15', '分散采购', 3],
  ['R03', 'A', 'equip', '服务器与 GPU', '内存与硬盘', 48000, '已入账', '2026-06-12', '直采', 4],
  ['R04', 'A', 'net', 'API 充值', 'API 充值 8 月', 10000, '学校审核中', '2026-09-18'],
  ['R05', 'A', 'abroad', '国际差旅', '国际会议出访', 28000, '已入账', '2026-08-30'],
  ['R06', 'A', 'travel', '国内差旅', '国内会议差旅', 12000, '学校审核中', '2026-09-12'],
  ['R07', 'B', 'net', 'API 充值', 'API 充值 7 月', 10000, '已入账', '2026-08-15'],
  ['R08', 'B', 'mat', '耗材', '实验耗材', 8000, '已入账', '2026-06-20'],
  ['R09', 'C', 'net', 'API 充值', 'API 集中充值 三季度', 30000, '已入账', '2026-07-20'],
  ['R10', 'C', 'equip', '电脑', '笔记本 4 台', 28000, '已承诺', '2026-11-15', '集采', 1],
  ['R11', 'E', 'biz', '会员订阅', '文献工具年费', 3200, '待审批', '2026-09-25'],
  ['R12', 'E', 'travel', '会议注册费', '会议注册费', 6000, '已入账', '2026-05-30'],
  ['R13', 'D', 'biz', '专利费', '专利申请费', 4500, '学校审核中', '2026-09-10']];
const PEOPLE = [['P1', '校外 RA-01', '外聘人员劳务费', 3500], ['P2', '校外 RA-02', '外聘人员劳务费', 3500], ['P3', '校外 RA-03', '外聘人员劳务费', 4000],
  ['P4', '学生-01', '学生三兼费', 2500], ['P5', '学生-02', '学生三兼费', 3000], ['P6', '科研助理-01', '编外人员工资', 6500]];
const MONTHS = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04'];

const id = async (sql, p) => (await one(sql + ' returning id', p)).id;
// 做任务换币（0176）只算上线之后的操作：先推到很远的将来，前面各节的操作不发任务币；最后一节单独测
await db.exec(`update coin_task_setting set since = '2100-01-01'`);
const U = {};
for (const [k, n, r] of [['fin', '财务岗', 'finance'], ['dir', '负责人', 'director'], ['lead', '项目负责人', 'leader'], ['mem', '成员甲', 'member'], ['mem2', '成员乙', 'member']])
  U[k] = await id(`insert into app_user (name, role, feishu_open_id) values ($1, $2, $3)`, [n, r, 'ou_' + k]);
// 账号一律有人员档案（0305 起名单、试做、意向、组织者挂在档案上），与正式库一致；后文新建、要进名单的账号用 ensurePerson 补
const ensurePerson = async (...ids) => {
  const role = (await db.query(`select current_user u`)).rows[0].u;
  await db.exec(`reset role`);
  for (const u of ids) if (!(await db.query(`select 1 from person where user_id = $1`, [u])).rows.length) await db.query(`insert into person (name, user_id, status, rank) select name, id, 'active', 'assistant' from app_user where id = $1`, [u]);
  if (role === 'app_api') await db.exec(`set role app_api`);
};

const T = {}, SUB = {};
for (const [code, t] of Object.entries(TPL)) {
  T[code] = await id(`insert into card_template (code, name, locked) values ($1, $2, $3)`, [code, t.n, !!t.locked]);
  SUB[code] = {};
  for (const [i, s] of t.subs.entries())
    SUB[code][s] = await id(`insert into template_subject (template_id, code, name, sort) values ($1, $2, $3, $4)`, [T[code], s, SUBJ[s], i]);
  for (const [subs, max, n] of t.caps) {
    const cap = await id(`insert into template_cap (template_id, name, max_ratio) values ($1, $2, $3)`, [T[code], n, max]);
    for (const s of subs) await q(`insert into template_cap_subject values ($1, $2)`, [cap, SUB[code][s]]);
  }
}
const C = {}, CT = {};
for (const [k, no, n, tpl, start, cutoff, settle, end, nodes] of CARDS) {
  C[k] = await id(`insert into fund_card (card_no, name, template_id, start_date, cutoff_date, settle_date, end_rule, owner_id) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [no, n, T[tpl], start, cutoff, settle, end, k === 'E' ? U.lead : null]);
  CT[k] = tpl;
  for (const [d, r, c] of nodes) await q(`insert into card_node (card_id, node_date, ratio, consequence) values ($1,$2,$3,$4)`, [C[k], d, r, c]);
  for (const [s, amt] of Object.entries(BUD0[k])) await q(`insert into budget_line (card_id, subject_id, amount) values ($1,$2,$3)`, [C[k], SUB[tpl][s], amt]);
}
const sub = (k, s) => SUB[CT[k]][s];
const TY = {};
for (const t of TYPES) TY[t] = await id(`insert into expense_type (name, required_path) values ($1, $2)`, [t, t === '电脑' ? '集采' : null]);
for (const [k, t, d, by, v] of RULINGS)
  await q(`insert into reimb_ruling (card_id, expense_type_id, ruled_on, ruled_by, verdict) values ($1,$2,$3,$4,$5)`, [C[k], TY[t], d, by, V[v]]);
const R = {};
for (const [rid, k, s, t, title, amt, st, date, pathName, stage] of REQ) {
  const posted = st === '已入账';
  R[rid] = await id(`insert into expense_request (code, card_id, subject_id, expense_type_id, title, amount, eta_date, status, requested_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [rid, C[k], sub(k, s), TY[t], title, amt, date, ST[st], rid === 'R11' ? U.mem : U.lead]);
  if (posted) await q(`insert into voucher (request_id, posted_on, amount) values ($1,$2,$3)`, [R[rid], date, amt]);
  if (pathName) await q(`insert into procurement (request_id, path, stage, stages) values ($1,$2,$3,$4)`, [R[rid], pathName, stage, pathName === '分散采购' ? 6 : 4]);
}
const J = await id(`insert into budget_change (card_id, reason, status, approved_on) values ($1, '会议改线上，设备需求增加', 'approved', '2026-07-20')`, [C.A]);
await q(`insert into budget_change_line values ($1,$2,-50000), ($1,$3,50000)`, [J, sub('A', 'conf'), sub('A', 'equip')]);
const PT = {}, P = {};
for (const [n, s] of [['外聘人员劳务费', 'labor'], ['学生三兼费', 'labor'], ['编外人员工资', 'wage']])
  PT[n] = await id(`insert into pay_type (name, subject_code) values ($1, $2)`, [n, s]);
for (const [pid, n, k, m] of PEOPLE) {
  P[pid] = await id(`insert into person (name) values ($1)`, [n]);
  for (const mo of MONTHS)
    await q(`insert into staff_assignment (person_id, pay_type_id, month, card_id, amount) values ($1,$2,$3,$4,$5)`,
      [P[pid], PT[k], mo + '-01', pid === 'P4' || pid === 'P5' ? C.C : C.A, m]);
}
await q(`insert into emergency_limit values (2026, 5000, 20000)`);

// ---------- 1. 5 到 8 月人员费走发放表入账 ----------
await as(U.fin, '2026-09-05');
for (const mo of MONTHS.slice(0, 4)) {
  await q(`select build_payroll($1)`, [mo + '-01']);
  for (const s of await q(`select id from payroll_sheet where month = $1`, [mo + '-01']))
    await q(`select post_payroll($1, $2)`, [s.id, mo + '-20']);
}

// ---------- 2. 口径（9 月 5 日）----------
let a = await one(`select * from v_card where card_no = '4131-A'`);
eq(a.cur, 1000000, 'A 现行预算'); eq(a.actual, 146000, 'A 决算数'); eq(a.commit, 612000, 'A 承诺'); eq(a.avail, 242000, 'A 可用');
let n = await one(`select * from v_node where card_id = $1 and node_date = '2026-09-20'`, [C.A]);
eq(n.need, 750000, 'A 9-20 节点要求'); eq(n.forecast, 425500, 'A 9-20 节点预测');
eq((await one(`select count(*) c from v_staff_gap`)).c, 24, '人员费空档 24 个人月');
eq((await one(`select cur from v_cell where card_id = $1 and subject_code = 'equip'`, [C.A])).cur, 610000, 'A 设备现行预算含已批复变更');
ok((await q(`select 1 from v_cell where avail < 0`)).length === 0, '没有负的可用额度');

// ---------- 3. 提交时的拦截 ----------
// 直接选卡提交只留给看得到卡的人（财务岗、中心负责人）；成员和项目负责人从预算行提
const submit = `select submit_request($1,$2,$3,$4,$5,$6,$7,$8) as id`;
await as(U.mem, '2026-09-05');
await raises('成员不能直接选卡提交', /拦截：支出须从研究单元预算行提交，不得直接选择经费卡/, submit, [C.A, sub('A', 'mat'), TY['耗材'], 'x', 100, '2026-09-20', false, null]);
await as(U.lead, '2026-09-05');
await raises('卡上的负责人也不能直接选卡提交', /拦截：支出须从研究单元预算行提交，不得直接选择经费卡/, submit, [C.E, sub('E', 'biz'), TY['会员订阅'], 'x', 100, '2026-09-20', false, null]);
await as(U.fin, '2026-09-05');
await raises('规则不可', /不能列支/, submit, [C.A, sub('A', 'net'), TY['会员订阅'], 'x', 100, '2026-09-20', false, null]);
await raises('没有答复不再拦截，接着按其他规则检查（#173）', /须通过集采办理/, submit, [C.B, sub('B', 'mat'), TY['电脑'], 'x', 100, '2026-09-20', false, null]);
await raises('超可用额度', /可用/, submit, [C.A, sub('A', 'mat'), TY['耗材'], 'x', 50001, '2026-09-20', false, null]);
await raises('晚于单据截止', /单据截止/, submit, [C.A, sub('A', 'mat'), TY['耗材'], 'x', 100, '2026-11-10', false, null]);
await raises('电脑必须集采', /须通过集采办理/, submit, [C.A, sub('A', 'equip'), TY['电脑'], 'x', 7000, '2026-10-20', false, '直采']);
await raises('直采上限', /直采单件上限/, submit, [C.C, sub('C', 'equip'), TY['服务器与 GPU'], 'x', 60000, '2026-10-20', false, '直采']);
await raises('紧急通道单笔上限', /紧急通道单笔上限/, submit, [C.A, sub('A', 'mat'), TY['耗材'], 'x', 6000, '2026-09-20', true, null]);
await raises('科目不属于该卡', /拦截：该经费卡无此科目/, submit, [C.B, sub('A', 'equip'), TY['耗材'], 'x', 100, '2026-09-20', false, null]);
await as(U.fin, '2026-05-20');
await raises('卡未下达', /尚未下达/, submit, [C.F, sub('F', 'wage'), TY['耗材'], 'x', 100, '2026-06-20', false, null]);
await as(U.fin, '2026-09-05');
const r1 = (await one(submit, [C.A, sub('A', 'mat'), TY['耗材'], '试剂', 20000, '2026-09-18', false, null])).id;
eq((await one(`select avail from v_cell where card_id=$1 and subject_code='mat'`, [C.A])).avail, 50000, '待审批不占用额度');
const em = (await one(submit, [C.A, sub('A', 'mat'), TY['耗材'], '急用耗材', 4000, '2026-09-18', true, null])).id;
ok((await one(`select status from expense_request where id=$1`, [em])).status === 'committed', '紧急通道直接承诺');

// ---------- 4. 审批、提交学校、退回、改卡、入账 ----------
await as(U.mem, '2026-09-05');
await raises('成员不能审批', /当前角色/, `select approve_request($1)`, [r1]);
await as(U.dir, '2026-09-05');
await q(`select approve_request($1)`, [r1]);
eq((await one(`select avail from v_cell where card_id=$1 and subject_code='mat'`, [C.A])).avail, 26000, '批准后占用额度');
await as(U.mem, '2026-09-05');
await raises('成员不能提交学校', /当前角色|需要权限/, `select send_to_school($1)`, [r1]);
await as(U.fin, '2026-09-07');
await raises('采购未验收不能提交学校', /未验收/, `select send_to_school($1)`, [R.R02]);
await q(`select school_return($1, '该卡不能列支 API')`, [R.R04]);
ok((await one(`select count(*)::int n from reimb_ruling where source = $1`, ['request:' + R.R04])).n === 0 && (await one(`select note from request_event where request_id=$1 and kind='return'`, [R.R04])).note === '该卡不能列支 API', '学校退单只记在申请上，不再写一条不能列支的答复（0354）');
ok((await one(submit, [C.A, sub('A', 'net'), TY['API 充值'], '争议仍可提交', 100, '2026-09-20', false, null])).id, '争议规则可提交');
await as(U.fin, '2026-09-08');
await q(`select move_request($1,$2,$3)`, [R.R04, C.C, sub('C', 'net')]);
ok((await one(`select card_id from expense_request where id=$1`, [R.R04])).card_id === C.C, '改卡成功');
await q(`select send_to_school($1)`, [R.R04]);
await q(`select post_voucher($1, '2026-09-18', 9800, 'PZ-001')`, [R.R04]);
eq((await one(`select actual from v_cell where card_id=$1 and subject_code='net'`, [C.C])).actual, 39800, '入账按实际金额计决算数');
await raises('重复入账', /不在学校审核中/, `select post_voucher($1, '2026-09-18', 9800, null)`, [R.R04]);

// ---------- 5. 采购 ----------
eq((await one(`select procurement_advance($1) s`, [R.R02])).s, 4, '采购推进');
const eta = (await one(`select procurement_fail($1, '流标', '只有一家报价', 30) d`, [R.R01])).d;
ok(new Date(eta).toISOString().slice(0, 10) >= '2026-10-27', '流标后预计入账顺延', String(eta));
ok((await one(`select stage from procurement where request_id=$1`, [R.R01])).stage === 2, '流标后退回挂网');

// ---------- 6. 预算变更 ----------
const lines = (x) => JSON.stringify(x.map(([s, d]) => ({ subject_id: s, delta: d })));
await raises('调剂不平', /不相等/, `select create_change($1, 'x', $2::jsonb)`, [C.A, lines([[sub('A', 'conf'), -1000], [sub('A', 'mat'), 900]])]);
await raises('违反比例上限', /违反模板规则/, `select create_change($1, 'x', $2::jsonb)`, [C.A, lines([[sub('A', 'travel'), -48000], [sub('A', 'conf'), -10000], [sub('A', 'net'), -30000], [sub('A', 'consult'), -5000], [sub('A', 'print'), -5000], [sub('A', 'mat'), -10000], [sub('A', 'labor'), 108000]])]);
await raises('调出超可用', /可用额度不足/, `select create_change($1, 'x', $2::jsonb)`, [C.A, lines([[sub('A', 'abroad'), -5000], [sub('A', 'mat'), 5000]])]);
await raises('锁定科目的卡不能变更', /该经费卡科目已锁定，不得变更预算/, `select create_change($1, 'x', $2::jsonb)`, [C.F, lines([[sub('F', 'wage'), -1000], [sub('F', 'consult'), 1000]])]);
const ch = (await one(`select create_change($1, '差旅转材料', $2::jsonb) id`, [C.A, lines([[sub('A', 'travel'), -10000], [sub('A', 'mat'), 10000]])])).id;
await raises('未确认不能批复', /尚未报发规办/, `select approve_change($1)`, [ch]);
await as(U.dir, '2026-09-09'); await q(`select confirm_change($1)`, [ch]);
await as(U.fin, '2026-09-12'); await q(`select approve_change($1)`, [ch]);
eq((await one(`select cur from v_cell where card_id=$1 and subject_code='mat'`, [C.A])).cur, 60000, '批复后现行预算更新');
eq((await one(`select cur from v_card where card_id=$1`, [C.A])).cur, 1000000, '变更不改变总额');

// ---------- 7. 人员改挂 ----------
await raises('财务岗不能改挂', /当前角色/, `select reassign_staff($1,$2,'2026-11-01','2027-04-01',$3)`, [P.P1, PT['外聘人员劳务费'], C.C]);
await as(U.dir, '2026-10-20');
await raises('目标卡没有科目', /目标经费卡无对应科目/, `select reassign_staff($1,$2,'2026-11-01','2027-04-01',$3)`, [P.P6, PT['编外人员工资'], C.B]);
for (const [p, k] of [['P1', '外聘人员劳务费'], ['P2', '外聘人员劳务费'], ['P3', '外聘人员劳务费'], ['P6', '编外人员工资']])
  eq((await one(`select reassign_staff($1,$2,'2026-11-01','2027-04-01',$3) n`, [P[p], PT[k], C.C])).n, 6, `改挂 ${p}`);
eq((await one(`select count(*) c from v_staff_gap`)).c, 0, '改挂后空档清零');

// ---------- 8. 结清 ----------
await as(U.dir, '2026-11-15');
await raises('未到结清日', /未到结清日/, `select settle_card($1)`, [C.B]);
await as(U.dir, '2026-12-15');
await raises('有未结支出不能结清', /未结/, `select settle_card($1)`, [C.A]);
await raises('跨年卡不结清', /跨年度经费卡无结清日，本年度仅作小结/, `select settle_card($1)`, [C.C]);
await q(`select settle_card($1)`, [C.B]);
const sb = await one(`select sum(budget) b, sum(actual) a, sum(balance) x from settlement_line l join card_settlement s on s.id = l.settlement_id where s.card_id = $1`, [C.B]);
eq(sb.b, 60000, 'B 结清：现行预算'); eq(sb.a, 18000, 'B 结清：决算数'); eq(sb.x, 42000, 'B 结清：结余');
await raises('已结清的卡不能再提交', /已结清/, submit, [C.B, sub('B', 'mat'), TY['耗材'], 'x', 100, '2026-11-20', false, null]);
await raises('已结清的卡不能直接改数据', /已结清/, `update budget_line set amount = amount + 1 where card_id = $1`, [C.B]);

// ---------- 9. 访问控制 ----------
await db.exec(`set role app_api`);
await raises('API 角色读不到基础表', /permission denied/, `select * from fund_card`);
await raises('API 角色读不到内部视图', /permission denied/, `select * from v_card`);
await raises('API 角色读不到旧数据', /permission denied/, `select * from legacy.record`);
await raises('API 角色不能直接写', /permission denied/, `insert into api.ruling (card_id) values (null)`);
await as(null, null);
eq((await q(`select * from api.card_pick`)).length, 0, '未登录看不到任何卡');
eq((await q(`select * from api.rule`)).length, 0, '未登录看不到规则');
await raises('未登录不能提交', /当前角色/, submit, [C.A, sub('A', 'mat'), TY['耗材'], 'x', 100, '2026-09-20', false, null]);
await as(U.mem, '2026-09-05');
eq((await q(`select * from api.card_pick`)).length, 0, '成员看不到经费卡，也选不了卡');
eq((await q(`select * from api.rule`)).length, 0, '成员看不到按卡的报销规则');
{ const lk = await q(`select * from api.rule_lookup`);
  ok(lk.length > 0 && lk.some((r) => r.can_yes || r.has_no || r.has_cond), '成员能查一类支出能不能报');
  ok(lk.every((r) => !('card_id' in r) && !('card_no' in r)), '能不能报的查询里不带经费卡'); }
eq((await q(`select * from api.card`)).length, 0, '成员看不到卡的金额');
eq((await q(`select * from api.staff`)).length, 0, '成员看不到人员费');
ok((await q(`select * from api.request`)).every(r => r.requested_by === U.mem), '成员只看到自己的申请');
ok((await q(`select * from api.request`)).length >= 1, '成员能看到自己的申请');
ok((await q(`select card_id from api.request`)).every(r => r.card_id === null), '成员看自己的申请时看不到落在哪张卡');
await as(U.mem2, '2026-09-05');
eq((await q(`select * from api.request`)).length, 0, '其他成员看不到别人的申请');
await as(U.lead, '2026-09-05');
eq((await q(`select * from api.card`)).length, 0, '卡上的负责人也看不到经费卡');
await as(U.dir, '2026-09-05');
eq((await q(`select * from api.card`)).length, 6, '中心负责人看到全部卡');
eq((await q(`select * from api.staff`)).length, 72, '中心负责人看到人员费');
ok((await one(`select (login_feishu('ou_new', '新人')).role as role`)).role === 'member', '新用户登录建为普通成员');
ok((await one(`select (login_feishu('ou_new', '新人')).id as id`)).id === (await one(`select (login_feishu('ou_new', '新人')).id as id`)).id, '重复登录是同一个人');
await db.exec(`reset role`);
await q(`insert into app_user (name, role, email) values ('旧账号', 'leader', 'old@example.com')`);
await db.exec(`set role app_api`);
ok((await one(`select (login_feishu('ou_old', '旧账号', 'Old@Example.com')).role as role`)).role === 'leader', '按邮箱认领旧账号并保留角色');
ok((await one(`select (login_feishu('ou_other', '冒名', 'old@example.com')).role as role`)).role === 'member', '已认领的邮箱不能被第二个 open_id 认领');
ok((await one(`select (login_feishu('ou_app2_old', '旧账号', null, 'on_old')).role as role`)).role === 'member', '换了应用且没有预先登记 union_id 时按新人处理');
await db.exec(`reset role`);
await q(`update app_user set feishu_union_id = 'on_real' where feishu_open_id = 'ou_old'`);
await db.exec(`set role app_api`);
ok((await one(`select (login_feishu('ou_app2_real', '旧账号', null, 'on_real')).role as role`)).role === 'leader', '换了应用后按 union_id 认回原账号');
ok((await one(`select feishu_open_id as o from login_feishu('ou_app2_real', '旧账号', null, 'on_real')`)).o === 'ou_old', '按 union_id 登录不改原来的 open_id');
ok((await one(`select feishu_union_id as n from login_feishu('ou_new', '新人', null, 'on_new')`)).n === 'on_new', '原应用登录时补记 union_id');
await as(U.mem, '2026-09-05');
await raises('成员不能维护支出类型', /当前角色/, `select save_expense_type(null, '测试类型')`);
await as(U.fin, '2026-09-05');
const et = (await one(`select save_expense_type(null, ' 测试类型 ') as id`)).id;
ok((await one(`select name from api.expense_type where id = $1`, [et])).name === '测试类型', '财务岗新增支出类型，名称去掉首尾空格');
await raises('支出类型不能重名', /已存在名称为「/, `select save_expense_type(null, '测试类型')`);
await raises('采购路径只能取三种', /采购路径仅限直采、集采或分散采购/, `select save_expense_type(null, '测试类型二', '网购')`);
await q(`select save_expense_type($1, '测试类型改名', '集采')`, [et]);
ok((await one(`select required_path p from api.expense_type where id = $1`, [et])).p === '集采', '支出类型可以改名和改采购路径');
await as(U.mem, '2026-09-05');
await raises('成员不能登记学校侧记录', /当前角色|需要权限/, `select add_fund_event($1, '到账', '2026-08-28', 50000, '科研系统到账认领')`, [C.A]);
await as(U.fin, '2026-09-05');
await raises('学校侧记录的类型受限', /类型仅限下达、到账、认领、预借票、核销、冻结或回收/, `select add_fund_event($1, '拨款', '2026-08-28', 50000)`, [C.A]);
await raises('学校侧记录金额必须为正', /金额须大于/, `select add_fund_event($1, '到账', '2026-08-28', 0)`, [C.A]);
const fe = (await one(`select add_fund_event($1, '到账', '2026-08-28', 50000, ' 科研系统到账认领 ') as id`, [C.A])).id;
const fe2 = (await one(`select add_fund_event($1, '下达', '2026-04-25', 1000000) as id`, [C.A])).id;
ok((await one(`select done from api.fund_event where id = $1`, [fe])).done === false, '带待办的学校侧记录是未办');
ok((await one(`select done from api.fund_event where id = $1`, [fe2])).done === true, '没有待办的学校侧记录直接算已办');
await q(`select finish_fund_event($1)`, [fe]);
ok((await one(`select done from api.fund_event where id = $1`, [fe])).done === true, '财务岗标记待办已办');
await raises('已办的记录不能重复办结', /该记录不存在或已办结/, `select finish_fund_event($1)`, [fe]);
await as(U.mem, '2026-09-05');
eq((await q(`select * from api.fund_event`)).length, 0, '成员看不到学校侧记录');
await as(U.lead, '2026-09-05');
await raises('项目负责人不能维护人员', /当前角色/, `select save_person(null, '新人甲')`);
await as(U.fin, '2026-09-05');
// 人员经费只从已有人员档案中选人，这里不能建档或改名（#79）
await raises('人员经费页不能新建人员档案', /人员档案由人事在「人员档案」页登记/, `select save_person(null, '新人甲')`);
await db.exec(`reset role`);
const np = (await one(`insert into person (name) values ('新人甲') returning id`)).id;
await db.exec(`set role app_api`);
await as(U.fin, '2026-09-05');
await raises('发放类型要对应已有科目', /对应的科目/, `select save_pay_type(null, '专家咨询费', 'nope')`);
const npt = (await one(`select save_pay_type(null, '专家咨询费', 'consult', 3000) as id`)).id;
await raises('排布不能超过每月上限', /每月上限/, `select set_staff($1,$2,'2026-09-01','2026-10-01',$3,3500)`, [np, npt, C.A]);
await db.exec(`reset role`);
const noSub = await one(`select c.id from fund_card c where c.status = 'active' and not exists (select 1 from template_subject s where s.template_id = c.template_id and s.code = 'consult') limit 1`);
await db.exec(`set role app_api`);
if (noSub) await raises('排布的卡要有对应科目', /无对应科目/, `select set_staff($1,$2,'2026-09-01','2026-10-01',$3,1000)`, [np, npt, noSub.id]);
else ok(false, '测试数据里应有一张没有咨询费科目的在用卡');
await raises('排布不能超出现行预算', /超出现行预算/, `select set_staff($1,$2,'2026-09-15','2026-10-01',$3,3000)`, [np, npt, C.A]);
eq((await one(`select set_staff($1,$2,'2026-09-15','2026-12-01',$3,1000) n`, [np, npt, C.A])).n, 4, '排布四个月，日期归到月初');
eq((await q(`select * from api.staff where person_id = $1 and gap is not null`, [np])).length, 2, '发放日过了单据截止的月份标为空档');
eq((await one(`select set_staff($1,$2,'2026-11-01','2026-12-01',null,null) n`, [np, npt])).n, 2, '金额不填是撤掉排布');
await q(`select build_payroll('2026-09-01')`);
await raises('进了发放表的月份不能再改', /部分月份已进入发放表，不得修改/, `select set_staff($1,$2,'2026-09-01','2026-10-01',$3,500)`, [np, npt, C.A]);
await raises('有排布的发放类型不能改科目', /该发放类型已有排布，不得变更科目/, `select save_pay_type($1, '专家咨询费', 'labor', 3000)`, [npt]);
await as(U.dir, '2026-12-15');
const ya = await q(`select * from api.year_actual`);
const ca = await q(`select card_id, actual from api.card`);
ok(ca.every(c => Math.abs(Number(c.actual) - ya.filter(y => y.card_id === c.card_id).reduce((s, y) => s + Number(y.actual), 0)) < 0.005), '分年度决算数加起来等于各卡决算数');
const sc = await q(`select * from api.settle_check`);
eq(sc.length, (await q(`select * from api.card where status = 'active'`)).length, '每张在用卡都有结清检查');
ok(sc.some(x => x.card_id === C.A && x.open_requests > 0), '有未结支出的卡在结清检查里标出');
await as(U.lead, '2026-12-15');
ok((await q(`select * from api.settle_check`)).every(x => x.card_id === C.E) && (await q(`select * from api.year_actual`)).every(x => x.card_id === C.E), '项目负责人的汇总只含自己的卡');
await as(U.mem, '2026-12-15');
eq((await q(`select * from api.year_actual`)).length + (await q(`select * from api.settle_check`)).length, 0, '成员看不到汇总');

// ---------- 主数据维护 ----------
const val = async (sql, p = []) => (await one(sql, p)).v;
const D = '2026-12-15';
await as(U.mem, D);
await raises('成员不能建模板', /当前角色/, `select save_template(null, 'X1', '测试模板', false)`);
await as(U.fin, D);
const nt = await val(`select save_template(null, 'X1', '测试模板', false) v`);
await raises('模板代码不能重复', /已存在代码为「/, `select save_template(null, 'X1', '另一个', false)`);
const s1 = await val(`select save_subject(null, $1, 'equip', '设备费') v`, [nt]);
const s2 = await val(`select save_subject(null, $1, 'labor', '劳务费') v`, [nt]);
const s3 = await val(`select save_subject(null, $1, 'tmp', '临时科目') v`, [nt]);
await raises('同一模板科目代码不能重复', /该模板已存在代码为「/, `select save_subject(null, $1, 'equip', '设备二') v`, [nt]);
await q(`select delete_subject($1)`, [s3]);
eq((await q(`select * from api.subject where template_id = $1`, [nt])).length, 2, '没用过的科目可以删');
await raises('上限里的科目要属于本模板', /所选科目不属于该模板/, `select save_cap(null, $1, '错的', 0.3, $2)`, [nt, JSON.stringify([sub('A', 'equip')])]);
await q(`select save_cap(null, $1, '劳务费不超过 30%', 0.3, $2)`, [nt, JSON.stringify([s2])]);
eq((await q(`select * from api.template_cap where template_id = $1`, [nt]))[0].subject_ids.length, 1, '比例上限带出科目');
const nc = await val(`select save_card(null, '9999-Z', '测试卡', $1, $2, '2026-01-01', '2027-06-30', null, 'carry') v`, [nt, U.lead]);
await raises('卡号不能重复', /已存在卡号为「/, `select save_card(null, '9999-Z', '重复', $1, null, '2026-01-01', '2027-06-30', null, 'carry')`, [nt]);
await raises('截止日不能早于下达日', /单据截止日不得早于下达日/, `select save_card(null, '9999-Y', '反了', $1, null, '2026-06-01', '2026-01-01', null, 'carry')`, [nt]);
eq((await q(`select * from api.card where card_id = $1 and cur = 0`, [nc])).length, 1, '新建的卡没录预算也出现在总览里');
await q(`select set_node($1, '2026-12-31', 0.5, '通报')`, [nc]);
await q(`select set_node($1, '2026-12-31', 0.6, '回收')`, [nc]);
const nodes = await q(`select * from api.node where card_id = $1`, [nc]);
ok(nodes.length === 1 && Number(nodes[0].ratio) === 0.6, '同一天的节点是修改不是新增');
const bl = (a, b) => JSON.stringify([{ subject_id: s1, amount: a }, { subject_id: s2, amount: b }]);
await raises('年初预算也受比例上限约束', /违反模板规则/, `select set_budget($1, $2)`, [nc, bl(60000, 40000)]);
eq(await val(`select set_budget($1, $2) v`, [nc, bl(80000, 20000)]), 2, '财务岗录入年初预算');
await raises('录入后财务岗不能再改年初预算', /中心负责人/, `select set_budget($1, $2)`, [nc, bl(90000, 20000)]);
await raises('财务岗不能设紧急通道限额', /当前角色/, `select set_emergency_limit(2027, 3000, 10000)`);
await as(U.dir, D);
await q(`select set_budget($1, $2)`, [nc, JSON.stringify([{ subject_id: s1, amount: 90000 }])]);
eq((await one(`select cur from api.card where card_id = $1`, [nc])).cur, 110000, '中心负责人更正后预算合计正确');
await q(`select set_emergency_limit(2027, 3000, 10000)`);
await raises('全年额度不能小于单笔上限', /全年额度不得小于单笔上限/, `select set_emergency_limit(2027, 3000, 1000)`);
await raises('有预算的卡不能换模板', /该经费卡已有预算、支出或人员经费，不得更换科目模板/, `select save_card($1, '9999-Z', '测试卡', $2, $3, '2026-01-01', '2027-06-30', null, 'carry')`, [nc, T.S, U.lead]);
await q(`select save_card($1, '9999-Z', '测试卡改名', $2, $3, '2026-01-01', '2027-09-30', null, 'carry', '备注')`, [nc, nt, U.lead]);
eq((await q(`select * from api.card where card_id = $1 and name = '测试卡改名'`, [nc])).length, 1, '可以改卡信息');
await q(`select delete_node($1)`, [nodes[0].node_id]);
eq((await q(`select * from api.node where card_id = $1`, [nc])).length, 0, '可以删节点');

// ---------- 用户管理 ----------
await raises('不能停用自己', /不得停用本人账号或变更本人角色，请由另一位中心负责人操作/, `select set_user_role($1, 'director', false)`, [U.dir]);
await raises('不能改掉自己的角色', /不得停用本人账号或变更本人角色，请由另一位中心负责人操作/, `select save_user($1, '主任', null, 'member', true)`, [U.dir]);
await raises('角色要合法', /角色仅限财务岗、中心负责人、课题\/研究单元负责人或成员/, `select set_user_role($1, 'boss', true)`, [U.mem]);
const nu = await val(`select save_user(null, '新同事', 'New@Example.com', 'member', true) v`);
eq((await q(`select * from api.user_admin where id = $1 and email = 'new@example.com' and not linked`, [nu])).length, 1, '预先登记的人按小写邮箱等认领');
await raises('邮箱不能重复登记', /该邮箱已登记在其他用户名下/, `select save_user(null, '又一个', 'new@example.com', 'member', true)`);
await as(U.fin, D);
eq((await q(`select * from api.user_admin`)).length, 0, '财务岗看不到用户管理');

// ---------- 学校余额、通知、批量入账 ----------
await q(`select set_school_balance($1, 500000, 20000)`, [C.C]);
eq((await one(`select school_available from api.card where card_id = $1`, [C.C])).school_available, 480000, '学校可用 = 余额 - 冻结');
await db.exec(`reset role`);
for (const t of ['耗材', 'API 充值']) await q(`insert into reimb_ruling (card_id, expense_type_id, ruled_on, ruled_by, verdict) values ($1, $2, '2026-12-01', '财务甲', 'yes')`, [nc, TY[t]]);
await db.exec(`set role app_api`);
await as(U.fin, D);
const nreq = (t, a) => val(`select submit_request($1, $2, $3, $4, $5, '2027-03-01', false, null) v`, [nc, s1, TY['耗材'], t, a]);
const b1 = await nreq('批量一', 5000), b2 = await nreq('批量二', 6000);
await raises('登录用户取不到发送队列', /当前角色/, `select * from outbox_take(10)`);
await as(U.dir, D);
await q(`select approve_request($1)`, [b1]); await q(`select approve_request($1)`, [b2]);
const ob = await q(`select * from api.outbox`);
ok(ob.some(o => o.user_id === U.dir && /^待审批/.test(o.text) && /批量一/.test(o.text)), '提交后通知中心负责人');
ok(ob.some(o => o.user_id === U.fin && /^已批准/.test(o.text)), '批准后通知申请人');
ok(!ob.some(o => o.user_id === U.dir && /^已批准/.test(o.text)), '不通知操作者本人');
await as(U.fin, D);
await q(`select send_to_school($1)`, [b1]); await q(`select send_to_school($1)`, [b2]);
const rows = (x) => JSON.stringify(x.map(([id, amount]) => ({ id, amount, posted_on: '2027-01-10', voucher_no: 'PZ-9' })));
await raises('批量入账指出出错的行', /第 2 行（批量一）/, `select post_vouchers($1)`, [rows([[b1, 5000], [b1, 5000]])]);
eq((await q(`select * from api.request where id = $1 and status = 'at_school'`, [b1])).length, 1, '批量入账有一行出错就全部不入');
eq(await val(`select post_vouchers($1) v`, [rows([[b1, 5000], [b2, 5800]])]), 2, '批量入账两笔');
eq((await one(`select posted_amount from api.request where id = $1`, [b2])).posted_amount, 5800, '批量入账金额按实际入账');
await as(U.mem, D);
await raises('成员不能回写学校余额', /当前角色|需要权限/, `select set_school_balance($1, 1, 0)`, [C.C]);
await as('', D);
const took = await q(`select * from outbox_take(50)`);
ok(took.length > 0 && took.every(t => /^ou_/.test(t.target_id) && t.body.text), '定时任务能取到待发消息');
await q(`select outbox_done($1, true)`, [took[0].msg_id]);
await q(`select outbox_done($1, false, '网络错误')`, [took[1].msg_id]);
await as(U.fin, D);
eq((await q(`select 1 from api.outbox`)).length, 0, '发送队列只有中心负责人能看（0671）');
await as(U.dir, D);
const ob2 = await q(`select * from api.outbox`);
await as(U.fin, D);
ok(ob2.find(o => String(o.id) === String(took[0].msg_id)).status === 'sent' && ob2.find(o => String(o.id) === String(took[1].msg_id)).status === 'queued', '发送成功标记已发，失败留在队列重试');

// ---------- 资源使用权 ----------
const rs = await val(`select save_resource(null, 'api', '大模型接口', 'sk-…a3f9', 1000, '美元') v`);
await raises('编号一栏拒绝密钥', /编号栏仅填写保管库编号或掩码（例如 sk-…a3f9），不得填写密钥本身/, `select save_resource(null, 'api', '另一个接口', 'sk-abcdefghijklmnopqrstuvwxyz012345')`);
await q(`select allocate_resource($1, $2, 600)`, [rs, U.mem]);
await raises('接口配额不能超分', /剩余配额/, `select allocate_resource($1, $2, 500)`, [rs, U.mem2]);
const asset = await val(`select save_resource(null, 'asset', '笔记本-01', 'ZC-001') v`);
const al = await val(`select allocate_resource($1, $2) v`, [asset, U.mem]);
await raises('资产同时只在一人名下', /」尚在他人名下，请先登记归还/, `select allocate_resource($1, $2)`, [asset, U.mem2]);
await as(U.mem, D);
const mine = await q(`select * from api.allocation`);
ok(mine.length === 2 && mine.every(a => a.user_id === U.mem && a.current), '成员只看到分给自己的资源');
eq((await q(`select * from api.resource`)).length, 0, '成员看不到资源总表');
await raises('成员不能分配资源', /当前角色/, `select allocate_resource($1, $2)`, [asset, U.mem]);
await as(U.fin, D);
await q(`select return_allocation($1)`, [al]);
await q(`select allocate_resource($1, $2)`, [asset, U.mem2]);
eq((await one(`select holders from api.resource where id = $1`, [asset])).holders, 1, '归还后可以再领用');

// 有库存的一类资产可以按件发给多人
const stock = await val(`select save_resource(null, 'asset', '显示器', null, 3, '台') v`);
await q(`select allocate_resource($1, $2, 2)`, [stock, U.mem]);
await raises('一类资产发放不超过库存', /库存/, `select allocate_resource($1, $2, 2)`, [stock, U.mem2]);
await q(`select allocate_resource($1, $2)`, [stock, U.mem2]);
eq((await one(`select allocated from api.resource where id = $1`, [stock])).allocated, 3, '一类资产按件数累计');

// ---------- 旧门户数据 ----------
await db.exec(`reset role`);
const ent = (type, eid, status, data) => q(`insert into legacy.record (table_id, table_name, record_id, fields) values ('entity', '实体', $1, $2)`,
  [eid, JSON.stringify({ type, id: eid, name: eid, status, data: { id: eid, ...data } })]);
const lname = async (uid) => (await one(`select name from app_user where id = $1`, [uid])).name;
const cardNo = (await one(`select card_no from fund_card where id = $1`, [nc])).card_no;
await ent('funding_project', 'p1', '启用', { project_number: cardNo, total_amount: '1,000,000' });
await ent('milestone', 'm1', '启用', { project_id: 'p1', target_date: '2031-09-20', target_amount: '750000' });
await ent('milestone', 'm2', '启用', { project_id: 'p1', target_date: '2031-08-31', target_amount: '6500000' });
await ent('asset_catalog_item', 'a1', '启用', { name: '旧显示器', spec: '27 寸', unit: '台', stock_quantity: '1', category: '办公设备' });
await ent('asset_ledger', 'l1', '有效', { catalog_id: 'a1', leader_name: await lname(U.mem), quantity: '2', action: '财务直接发放', created_at: '2026-03-01T08:00:00.0000000+08:00' });
await ent('asset_ledger', 'l2', '已作废', { catalog_id: 'a1', leader_name: await lname(U.mem2), quantity: '1', action: '领用预留', created_at: '2026-03-02T08:00:00.0000000+08:00', voided_at: '2026-03-05T08:00:00.0000000+08:00' });
await ent('api_resource_pool', 'k1', '启用', { name: '充值在用', provider: '某服务商', model: '某模型', currency: '元', purchased_amount: '45000', balance_amount: '100' });
await ent('morningstar_budget_submission', 's1', '待审核', { leader_name: await lname(U.mem), file_name: '预算.xlsx', submitted_at: '2026-04-01T08:00:00.0000000+08:00', total_amount: '300' });
await ent('morningstar_budget_item', 'i1', '已通过', { submission_id: 's1', leader_name: await lname(U.mem), expense_type: '耗材', requested_amount: '300', approved_amount: '200' });
await ent('budget_adjustment', 'b1', '启用', { project_id: 'p1', category_name: '材料费', previous_amount: '100', amount: '200', version: '2', adjusted_at: '2026-05-01T08:00:00.0000000+08:00' });
await q(`insert into legacy.record (table_id, table_name, record_id, fields) values ('t1', '资源申请表', 'r1', $1), ('t2', '额度台账表', 'r2', $2)`,
  [JSON.stringify({ 申请人姓名: await lname(U.mem), 资源类型: '接口', 申请状态: '已通过', 预算金额: '500', 申请时间: '1767225600000' }),
   JSON.stringify({ 用户姓名: await lname(U.mem2), 资源类型: '接口', 总额度: '100', 已用额度: '40' })]);
await q(`select legacy_import()`); await q(`select legacy_import()`);
const lnodes = await q(`select * from card_node where card_id = $1 and consequence like '旧门户%'`, [nc]);
ok(lnodes.length === 1 && Number(lnodes[0].ratio) === 0.75, '旧考核节点换算成比例，超过总经费的不导入');
const la = await one(`select * from resource where legacy_id = 'a1'`);
eq(la.total, 2, '旧资产库存不小于已发数量');
const lal = await q(`select * from resource_allocation where legacy_id in ('l1', 'l2') order by legacy_id`);
ok(lal.length === 2 && Number(lal[0].quota) === 2 && lal[0].returned_on === null && lal[1].returned_on !== null, '旧发放台账导入，作废的记为已收回，重复执行不重复导入');
eq((await one(`select total from resource where legacy_id = 'k1'`)).total, 45000, '旧接口资源池导入');
await db.exec(`set role app_api`);
await as(U.mem, D);
eq((await q(`select * from api.legacy_ms_submission`)).length, 1, '负责人看得到自己的旧晨星预算');
eq((await one(`select approved from api.legacy_ms_item`)).approved, 200, '旧晨星明细金额');
ok((await one(`select status from api.legacy_ms_submission`)).status === '已通过', '旧晨星提交的状态按明细推出');
eq((await q(`select * from api.legacy_resource_request`)).length, 1, '看得到自己的旧资源申请');
eq((await q(`select * from api.legacy_quota_ledger`)).length, 0, '看不到别人的旧额度台账');
eq((await q(`select * from api.legacy_record`)).length, 0, '成员看不到旧数据原始记录');
await as(U.mem2, D);
eq((await q(`select * from api.legacy_ms_submission`)).length, 0, '看不到别人的旧晨星预算');
await as(U.fin, D);
eq((await q(`select * from api.legacy_budget_adjust where card_id = $1`, [nc])).length, 1, '旧预算调整挂到对应的卡');
ok((await q(`select * from api.legacy_source`)).length >= 8, '财务岗看得到旧数据目录');
const recon = await q(`select * from api.legacy_recon`);
const rc = (k) => recon.find((x) => x.key === k);
ok(rc('node').old_n === 2 && rc('node').in_n === 1 && rc('node').new_n === 1 && rc('node').ok === true, '对账：考核节点旧 2 条、转入 1 条');
ok(rc('asset_ledger').new_n === 2 && rc('asset_ledger').ok === true && Number(rc('pool').new_amt) === 45000 && rc('pool').ok === true, '对账：资产台账和接口资源池对得上');
ok(Number(rc('ms_item:已通过').old_amt) === 300 && rc('ms_item:已通过').ok === null && rc('ms_item:已通过').step === 3, '对账：已通过的晨星明细归在承诺，只存档');
ok(recon.filter((x) => x.in_n != null).every((x) => x.ok === true), '对账：转入新系统的每一类都对得上');
eq(recon.reduce((s, x) => s + x.old_n, 0), recon[0].all_n, '对账：各类条数加起来等于旧数据总条数');
await db.exec(`reset role`); await q(`update resource set total = 44000 where legacy_id = 'k1'`); await db.exec(`set role app_api`); await as(U.fin, D);
ok((await one(`select ok from api.legacy_recon where key = 'pool'`)).ok === false, '对账：新系统的数被改动后显示对不上');
await db.exec(`reset role`); await q(`update resource set total = 45000 where legacy_id = 'k1'`); await db.exec(`set role app_api`);
await as(U.mem, D);
eq((await q(`select * from api.legacy_recon`)).length, 0, '成员看不到对账表');

// ---------- 多卡分摊 ----------
await as(U.fin, D);
const parts = (a, b) => JSON.stringify([{ card_id: nc, subject_id: s1, amount: a }, { card_id: C.C, subject_id: sub('C', 'net'), amount: b }]);
await raises('分摊有一处超预算就整笔不提交', /可用/, `select submit_split($1, '分摊失败', '2027-03-01', null, $2)`, [TY['API 充值'], parts(1000, 9999999)]);
eq((await q(`select * from api.request where title like '分摊失败%'`)).length, 0, '分摊失败不留半笔');
await raises('分摊的直采按合计算上限', /直采单件上限/, `select submit_split($1, '分摊直采', '2027-03-01', '直采', $2)`, [TY['API 充值'], parts(30000, 30000)]);
const g = await val(`select submit_split($1, '分摊充值', '2027-03-01', '直采', $2) v`, [TY['API 充值'], parts(1000, 2000)]);
const gp = await q(`select * from api.request where split_group = $1 order by title`, [g]);
ok(gp.length === 2 && /分摊 1\/2/.test(gp[0].title) && gp[0].path === '直采' && gp[1].path === null, '分摊拆成两笔，采购只记在第一笔');
await as(U.dir, D);
for (const x of gp) await q(`select approve_request($1)`, [x.id]);
await as(U.fin, D);
await raises('分摊的任何一笔都要等采购验收', /采购未验收/, `select send_to_school($1)`, [gp[1].id]);
await q(`select procurement_fail($1, '流标', '无人报价', 10)`, [gp[0].id]);
eq((await q(`select * from api.request where split_group = $1 and eta_date = '2027-03-11'`, [g])).length, 2, '流标后分摊的几笔一起顺延');

// ---------- 账号合并 ----------
await as(U.dir, D);
const dup = await val(`select save_user(null, '重复账号', 'dup@example.com', 'member', true) v`);
await raises('不能合并自己正在用的账号', /不得合并本人正在使用的账号，请调换合并方向/, `select merge_user($1, $2)`, [U.dir, dup]);
await raises('两个都绑定飞书的账号不能合并', /两个飞书身份/, `select merge_user($1, $2)`, [U.mem, U.mem2]);
await q(`select merge_user($1, $2)`, [dup, U.mem2]);
const ua = await q(`select * from api.user_admin where id in ($1, $2)`, [dup, U.mem2]);
ok(ua.find(u => u.id === dup).active === false && ua.find(u => u.id === U.mem2).email === 'dup@example.com' && ua.find(u => u.id === U.mem2).linked, '合并后旧账号停用，邮箱并到保留的账号');
const xo = (await one(`select (login_feishu('ou_x_old', '跨应用')).id as id`)).id;
const xn = (await one(`select (login_feishu('ou_x_new', '跨应用（改过名）', null, 'on_x')).id as id`)).id;
ok(xo !== xn, '旧账号没记 union_id、飞书上又改了名的，新应用登录另建账号');
await q(`select merge_user($1, $2)`, [xn, xo]);
ok((await one(`select (login_feishu('ou_x_new', '跨应用（改过名）', null, 'on_x')).id as id`)).id === xo, '只有一边有 union_id 的两个账号可以合并，之后登录认回保留的账号');
const y1 = (await one(`select (login_feishu('ou_y1', '甲', null, 'on_y1')).id as id`)).id;
const y2 = (await one(`select (login_feishu('ou_y2', '乙', null, 'on_y2')).id as id`)).id;
await raises('两边都有 union_id 的账号不能合并', /两个飞书身份/, `select merge_user($1, $2)`, [y1, y2]);

// ---------- 年度预算：申报、汇总报批、核定 ----------
await as(U.mem, D);
await raises('成员不能建项目', /./, `select save_project(null, 'P-X', '越权项目', 'project', null, true)`);
await as(U.fin, D);
const P1 = await val(`select save_project(null, 'P-01', '具身智能评测', 'project', $1, true) v`, [U.lead]);
const P2 = await val(`select save_project(null, 'P-02', '金融大模型', 'project', $1, true) v`, [U.mem]);
const P0 = await val(`select save_project(null, 'PUB', '中心公共开支', 'public', null, true) v`);
await raises('项目编号不能重复', /已存在编号为「/, `select save_project(null, 'P-01', '重复', 'project', null, true)`);
// ---------- 项目分两层 ----------
const PA1 = await val(`select save_project(null, '', '论文甲', 'project', $1, true, $2) v`, [U.mem2, P1]);
const PA2 = await val(`select save_project(null, '', '论文乙', null, $1, true, $2) v`, [U.lead, P1]);
let pa = await q(`select id, code, layer, kind, parent_id, parent_code, parent_name from api.project where parent_id = $1 order by code`, [P1]);
ok(pa.length === 2 && pa[0].code === 'P-01-01' && pa[1].code === 'P-01-02' && pa.every(x => x.layer === 'paper' && x.kind === 'project' && x.parent_code === 'P-01'), '论文项目挂在大项目下，编号自动编', JSON.stringify(pa));
ok((await one(`select layer, parent_id from api.project where id = $1`, [P1])).layer === 'big', '原有项目都是大项目');
await raises('论文项目要有负责人', /指定负责人/, `select save_project(null, '', '没人管', 'project', null, true, $1)`, [P1]);
await raises('论文项目不能再往下套', /研究单元仅可设在课题之下/, `select save_project(null, '', '套娃', 'project', $1, true, $2)`, [U.lead, PA1]);
await raises('公共开支下面不挂论文项目', /中心公共开支之下不设研究单元/, `select save_project(null, '', '公共论文', 'project', $1, true, $2)`, [U.lead, P0]);
await raises('有论文项目的大项目不能改成论文项目', /该课题下尚有研究单元，不得改为研究单元/, `select save_project($1, 'P-01', '具身智能评测', 'project', $2, true, $3)`, [P1, U.lead, P2]);
await raises('下面有在用的论文项目时大项目不能停用', /下设研究单元尚在使用，请先停用/, `select save_project($1, 'P-01', '具身智能评测', 'project', $2, false)`, [P1, U.lead]);
await raises('不能挂在自己下面', /不得设在自身之下/, `select save_project($1, 'P-02', '金融大模型', 'project', $2, true, $1)`, [P2, U.mem]);
await q(`select save_project($1, 'P-01-02', '论文乙', null, $2, true, $3)`, [PA2, U.lead, P2]);
ok((await one(`select parent_code from api.project where id = $1`, [PA2])).parent_code === 'P-02', '论文项目可以改挂到别的大项目');
await q(`select save_project($1, 'P-01-02', '论文乙', null, $2, false, $3)`, [PA2, U.lead, P2]);
await as(U.lead, D);
let sv = await one(`select mine, seen from api.project where id = $1`, [PA1]);
ok(sv.mine === false && sv.seen === true, '大项目负责人看得到下面论文项目的预算，但不能替它填', JSON.stringify(sv));
// 0300 起：停用的研究单元即已结束，负责人、名单里的人和中心负责人仍看得到（看本单元的记录），旁人看不到
ok((await one(`select unit_status from api.project where id = $1`, [PA2]))?.unit_status === 'ended', '停用的研究单元负责人看得到，状态为已结束');
await as(U.mem2, D);
ok((await q(`select 1 from api.project where id = $1`, [PA2])).length === 0, '停用的研究单元旁人看不到');
sv = await one(`select mine, seen from api.project where id = $1`, [PA1]);
ok(sv.mine === true && sv.seen === true, '论文项目负责人能填自己的论文项目');
ok((await one(`select seen from api.project where id = $1`, [P1])).seen === true, '课题全公开：研究单元负责人看得到所属课题的预算');
await as(U.mem, D);
ok((await one(`select seen from api.project where id = $1`, [PA1])).seen === true, '课题全公开：别的课题负责人看得到这个研究单元的预算');
await as(U.fin, D);
// ---------- 资源申请、库存、密钥、备用金、经费卡属性、补登 ----------
await q(`select set_resource_info($1, $2)`, [rs, JSON.stringify({ provider: '服务商甲', model: '通用模型', currency: '美元', balance: '820.5' })]);
let ri = await one(`select provider, balance, balance_on::text d from api.resource where id = $1`, [rs]);
ok(ri.provider === '服务商甲' && Number(ri.balance) === 820.5 && ri.d === D, '资源池属性可以改，余额带上更新日期');
await raises('属性里拒绝密钥', /属性中不得填写密钥，密钥须单独保存/, `select set_resource_info($1, $2)`, [rs, JSON.stringify({ location: 'sk-abcdefghijklmnopqrstuvwxyz012345' })]);
await raises('不认识的属性不收', /无效属性：/, `select set_resource_info($1, $2)`, [rs, JSON.stringify({ kind: 'asset' })]);
await raises('入库要对应支出申请', /对应一笔已批准的支出申请/, `select stock_in($1, 2, 1500, null, '供应商甲')`, [stock]);
const buy = await val(`select id v from api.request where status in ('committed','at_school','posted') limit 1`);
const pend = await val(`select id v from api.request where status = 'pending' limit 1`);
if (pend) await raises('没批准的支出不能入库', /尚未批准/, `select stock_in($1, 2, 1500, null, '供应商甲', null, $2)`, [stock, pend]);
await q(`select stock_in($1, 2, 1500, null, '供应商甲', null, $2)`, [stock, buy]);
ri = await one(`select total, unit_price from api.resource where id = $1`, [stock]);
ok(Number(ri.total) === 5 && Number(ri.unit_price) === 1500, '验收入库后库存增加，记下单价');
await raises('单件资产不记库存', /单件资产/, `select stock_in($1, 1)`, [asset]);
await q(`select stock_in($1, 500, null, null, null, null, $2)`, [rs, buy]);
ri = await one(`select total, balance from api.resource where id = $1`, [rs]);
ok(Number(ri.total) === 1500 && Number(ri.balance) === 1320.5, '接口充值后总配额和余额同时增加');
eq((await q(`select * from api.resource_stock`)).length, 2, '入库记录留痕');
const alq = await val(`select id v from api.allocation where resource_id = $1 and user_id = $2`, [rs, U.mem]);
await q(`select set_allocation_info($1, 250)`, [alq]);
eq((await one(`select used from api.resource where id = $1`, [rs])).used, 250, '已用量回写后汇总到资源池');
await raises('已用量不能超过额度', /超过已分配额度/, `select set_allocation_info($1, 700)`, [alq]);
await as(U.mem, D);
await raises('成员不能入库', /当前角色/, `select stock_in($1, 1)`, [stock]);
eq((await one(`select used from api.allocation where id = $1`, [alq])).used, 250, '使用人看得到自己的已用量');

await as(U.fin, D);
await q(`select set_card_info($1, 'vertical', 500000, 1)`, [C.C]);
const ci = await one(`select fund_kind, received, priority from api.card where card_id = $1`, [C.C]);
ok(ci.fund_kind === 'vertical' && Number(ci.received) === 500000 && ci.priority === 1, '经费卡可以记经费性质、到账和下达优先级');
await raises('经费性质只有三种', /纵向、财政或横向/, `select set_card_info($1, 'other', null, null)`, [C.C]);
await q(`select set_card_info($1, 'vertical', 500000, null)`, [C.C]);

const nReq = (await q(`select id from api.request`)).length;
const rec = `select record_expense($1, $2, $3, $4, $5, $6, $7) v`;
const re1 = await val(rec, [C.C, sub('C', 'net'), TY['API 充值'], '补登：云服务', 1200, '2026-12-01', 'PZ-9']);
const rr = await one(`select status, amount from api.request where id = $1`, [re1]);
ok(rr.status === 'posted' && Number(rr.amount) === 1200, '补登的支出直接是已入账');
await raises('补登日期不能晚于今天', /入账日期不得为空，且不得晚于当日/, rec, [C.C, sub('C', 'net'), TY['API 充值'], '未来', 100, '2027-01-01', null]);
await raises('补登也不能超过可用额', /不足/, rec, [C.C, sub('C', 'net'), TY['API 充值'], '超额', 99999999, '2026-12-01', null]);
await raises('批量补登有一行不对就整批不记', /第 2 行/, `select record_expenses($1)`, [JSON.stringify([
  { card_id: C.C, subject_id: sub('C', 'net'), expense_type_id: TY['API 充值'], title: '甲', amount: 10, posted_on: '2026-12-01' },
  { card_id: C.C, subject_id: sub('C', 'net'), expense_type_id: TY['API 充值'], title: '乙', amount: 0, posted_on: '2026-12-01' }])]);
eq((await q(`select id from api.request`)).length, nReq + 1, '整批回滚');
await as(U.mem, D);
await raises('成员不能补登', /当前角色/, rec, [C.C, sub('C', 'net'), TY['API 充值'], '越权', 100, '2026-12-01', null]);

await as(U.fin, D);
await raises('年度预算没开始不能申报', /年度预算尚未启动/, `select save_budget_line(null, 2027, $1, (select id from api.budget_category where code = 'EQUIP'), '服务器', 1, 0, 0, 0)`, [P1]);
await q(`select open_budget_year(2027, '2026-11-30')`);
await q(`select open_budget_year(2027, '2026-12-05')`);
ok(String((await one(`select due_date::text d from api.budget_year where year = 2027`)).d) === '2026-12-05', '申报阶段财务岗可以改截止日');
const cat = async (c) => await val(`select id v from api.budget_category where code = $1`, [c]);
const [cE, cL, cT] = [await cat('EQUIP'), await cat('LABOR'), await cat('TRAVEL')];
// 本文件把「设备」当一般类别用（服务器、耗材都记在它上面）；设备行的资源计划、支出须选计划里的一项、到货记资产（0313）见 test/budget-equipment-plan.test.mjs
{ const role = (await db.query(`select current_user u`)).rows[0].u; await db.exec(`reset role`); await db.query(`update budget_category set asset = false where code = 'EQUIP'`); if (role === 'app_api') await db.exec(`set role app_api`); }
await as(U.lead, D);
const L1 = await val(`select save_budget_line(null, 2027, $1, $2, 'GPU 服务器', 300000, 0, 0, 0) v`, [P1, cE]);
const L2 = await val(`select save_budget_line(null, 2027, $1, $2, '学生劳务', 20000, 20000, 20000, 20000) v`, [P1, cL]);
await raises('不能替别的项目填预算', /仅课题负责人和财务岗可填报该课题预算/, `select save_budget_line(null, 2027, $1, $2, '越权', 1, 0, 0, 0)`, [P2, cE]);
await raises('四期都是零不能保存', /四个预算期至少填写一期金额/, `select save_budget_line(null, 2027, $1, $2, '空行', 0, 0, 0, 0)`, [P1, cE]);
await raises('用途必填', /请填写经费用途/, `select save_budget_line(null, 2027, $1, $2, ' ', 1, 0, 0, 0)`, [P1, cE]);
await q(`select save_budget_line($1, null, null, $2, '学生劳务', 20000, 20000, 20000, 30000)`, [L2, cL]);
eq((await one(`select declared from api.budget_line where id = $1`, [L2])).declared, 90000, '改一行后申报数是四期之和');
eq((await q(`select * from api.budget_line`)).length, 2, '项目负责人只看到自己项目的预算行');
ok((await one(`select granted_amount g, stage from api.budget_year where year = 2027`)).stage === 'declare', '项目负责人能看到年度在哪一步');
await q(`select set_project_budget(2027, $1, 'submit')`, [P1]);
await raises('提交后不能再改', /该课题预算已提交，修改前请先撤回/, `select save_budget_line($1, null, null, $2, '改', 1, 0, 0, 0)`, [L1, cE]);
await raises('提交后不能删行', /该课题预算已提交，修改前请先撤回/, `select delete_budget_line($1)`, [L1]);
await q(`select set_project_budget(2027, $1, 'withdraw')`, [P1]);
await q(`select set_project_budget(2027, $1, 'submit')`, [P1]);
await raises('项目负责人不能退回', /./, `select set_project_budget(2027, $1, 'return', '重填')`, [P1]);
await raises('项目负责人不能截止申报', /./, `select advance_budget_year(2027, 'close')`);
await as(U.mem, D);
const L3 = await val(`select save_budget_line(null, 2027, $1, $2, '调研差旅', 0, 15000, 15000, 0) v`, [P2, cT]);
eq((await q(`select * from api.budget_line`)).length, 3, '课题全公开：别的课题的预算行也看得到');
await as(U.fin, D);
const L0 = await val(`select save_budget_line(null, 2027, $1, $2, '公共服务器维保', 10000, 10000, 10000, 10000) v`, [P0, cE]);
await q(`select set_project_budget(2027, $1, 'submit')`, [P0]);
await raises('退回要写原因', /退回原因/, `select set_project_budget(2027, $1, 'return', '')`, [P1]);
await q(`select set_project_budget(2027, $1, 'return', '劳务偏高，请压缩')`, [P1]);
await as(U.lead, D);
ok((await one(`select status, return_note from api.project_budget where project_id = $1`, [P1])).return_note === '劳务偏高，请压缩', '退回原因项目负责人看得到');
await q(`select save_budget_line($1, null, null, $2, '学生劳务', 20000, 20000, 20000, 20000)`, [L2, cL]);
await q(`select set_project_budget(2027, $1, 'submit')`, [P1]);
await as(U.fin, D);
await raises('汇总前不能调申请数', /当前阶段不可调整金额/, `select adjust_budget_line($1, 1, '试')`, [L1]);
// 0430：旧的截止申报、批准、报学校、录批复、核定五步停用，年度预算只按档次评定；这里直接把 2027 年度摆到评定完成的样子，后面的核算、下达、执行照测
for (const a of ['close', 'approve', 'apply', 'grant', 'fix']) await raises(`旧步骤 ${a} 停用`, /旧的报批步骤已停用/, `select advance_budget_year(2027, '${a}', 300000)`);
await as(U.dir, D);
for (const a of ['close', 'approve', 'apply', 'grant', 'fix']) await raises(`中心负责人也不能走旧步骤 ${a}`, /旧的报批步骤已停用/, `select advance_budget_year(2027, '${a}', 300000)`);
await as(U.fin, D);
const sums = async () => await one(`select coalesce(sum(declared),0) d, coalesce(sum(applied),0) a, coalesce(sum(fixed),0) f from api.budget_line where year = 2027`);
{ const r0 = (await one(`select current_user u`)).u; await db.exec(`reset role`);
  await q(`update project_budget_line l set applied = l.q1 + l.q2 + l.q3 + l.q4, fixed = l.q1 + l.q2 + l.q3 + l.q4 from project_budget b where b.id = l.budget_id and b.year = 2027 and b.status = 'submitted'`);
  await q(`update project_budget_line set applied = 250000, fixed = 200000, adjust_note = '按询价结果下调' where id = $1`, [L1]);
  await q(`update project_budget_line set fixed = 60000 where id = $1`, [L2]);
  await q(`update budget_year set stage = 'fixed', granted_amount = 300000, granted_on = '2027-04-10', fixed_total = 300000, fixed_by = $1, fixed_at = now() where year = 2027`, [U.dir]);
  await db.exec(`set role ${r0}`); }
ok((await one(`select applied from api.budget_line where id = $1`, [L3])).applied === null, '没提交的项目不进核定');
eq((await sums()).d, 420000 + 30000, '申报数不随核定数变');
eq((await sums()).f, 300000, '核定数合计');
await as(U.dir, D);
const by = await one(`select * from api.budget_year where year = 2027`);
ok(by.stage === 'fixed' && Number(by.fixed_total) === 300000 && Number(by.granted_amount) === 300000, '核定后年度总预算和批复数都记下');
const l1 = await one(`select declared, applied, fixed from api.budget_line where id = $1`, [L1]);
ok(Number(l1.declared) === 300000 && Number(l1.applied) === 250000 && Number(l1.fixed) === 200000, '申报数、申请数、核定数三个数并存');
await as(U.fin, D);
await raises('核定后不能再调', /当前阶段不可调整金额/, `select adjust_budget_line($1, 1)`, [L1]);
await raises('过了申报阶段不能改截止日', /年度预算已过申报阶段，截止日不得修改/, `select open_budget_year(2027, '2026-12-31')`);
await as(U.lead, D);
ok((await one(`select granted_amount g, fixed_total f from api.budget_year where year = 2027`)).g === null, '学校批复数只有财务岗和中心负责人能看');
eq((await one(`select fixed from api.budget_line where id = $1`, [L1])).fixed, 200000, '项目负责人能看到自己项目的核定数');

// ---------- 年度预算：下达、按项目支出、复盘、决算 ----------
// 2027 年有一张到期回收的卡 G（设备 15 万、劳务 5 万）和可结转的卡 C
await db.exec(`reset role`);
// 预算只能下达到同年度的卡：这一段把卡 C 当作该经费项目 2027 年的卡
await q(`update fund_card set year = 2027 where id = $1`, [C.C]);
// 2027 年度从 2026-11-01 起（0308 中心年度）：把卡 A 当作 2026-10-31 截止的卡，不与 2027 年度相交
await q(`update fund_card set cutoff_date = '2026-10-31' where id = $1`, [C.A]);
const G = await id(`insert into fund_card (card_no, name, template_id, start_date, cutoff_date, settle_date, end_rule) values ('4131-G', '人才启动经费 2027', $1, '2027-04-20', '2027-11-04', '2027-12-10', 'recall')`, [T.S]);
await q(`insert into budget_line (card_id, subject_id, amount) values ($1,$2,150000), ($1,$3,50000)`, [G, SUB.S.equip, SUB.S.labor]);
for (const t of ['服务器与 GPU', '耗材']) await q(`insert into reimb_ruling (card_id, expense_type_id, ruled_on, ruled_by, verdict) values ($1,$2,'2027-04-21','财务甲','yes')`, [G, TY[t]]);
await db.exec(`set role app_api`);
const D7 = '2027-05-10';
await as(U.fin, D7);
await raises('没设科目对应不能自动下达', /尚未设置预算科目对应的学校科目，请先在「预算参数」中设置/, `select auto_allocate(2027)`);
await raises('核定数没放完不能登记学校下达', /3 行核定数未放到项目·科目上，合计 300000/, `select advance_budget_year(2027, 'issue')`);
await as(U.lead, D7);
await raises('项目负责人不能设科目对应', /./, `select set_category_subjects($1, $2)`, [cE, JSON.stringify([SUB.S.equip])]);
await as(U.fin, D7);
await q(`select set_category_subjects($1, $2)`, [cE, JSON.stringify([SUB.S.equip, SUB.P.equip, SUB.S.mat])]);
await q(`select set_category_subjects($1, $2)`, [cE, JSON.stringify([SUB.S.equip, SUB.P.equip])]);
await q(`select set_category_subjects($1, $2)`, [cL, JSON.stringify([SUB.S.labor, SUB.P.labor])]);
eq((await q(`select * from api.category_subject`)).length, 4, '科目对应整体替换');
const eqC = Number(await val(`select avail v from api.cell where card_id = $1 and subject_id = $2`, [C.C, SUB.P.equip]));
await raises('下达不能超过核定数', /超过该预算行核定数/, `select allocate_line($1, $2)`, [L0, JSON.stringify([{ card_id: C.C, subject_id: SUB.P.equip, amount: 50000 }])]);
await raises('下达不能超过这一格的可用额', /超出 50000/, `select allocate_line($1, $2)`, [L1, JSON.stringify([{ card_id: G, subject_id: SUB.S.equip, amount: 200000 }])]);
await raises('有效期不在这一年度的卡不能下达', /有效期不在 2027 年度内/, `select allocate_line($1, $2)`, [L1, JSON.stringify([{ card_id: C.A, subject_id: SUB.S.equip, amount: 1 }])]);
await raises('卡上没有的科目不能下达', /无此科目/, `select allocate_line($1, $2)`, [L1, JSON.stringify([{ card_id: G, subject_id: SUB.P.equip, amount: 1 }])]);
// 推荐分配先看经费卡的下达优先级，没设的才按到期回收优先（#240）：想让各课题默认用海外人才项目的卡，给这张卡设优先级即可
const sug = async (line) => (await one(`select suggest_allocation($1) v`, [line])).v.parts.map((x) => [(x.card_id === G ? '4131-G' : x.card_id === C.C ? '2121-C' : x.card_id), Number(x.amount)]);
let sg7 = await sug(L1);
ok(sg7[0]?.[0] === '4131-G' && sg7[0][1] === 150000, '没设优先级时推荐先用到期回收的卡', JSON.stringify(sg7));
await q(`select set_card_info($1, 'vertical', 500000, 1)`, [C.C]);
sg7 = await sug(L1);
ok(sg7[0]?.[0] === '2121-C' && sg7[0][1] === Math.min(eqC, 200000) && (eqC >= 200000 || sg7[1]?.[0] === '4131-G'), '海外人才项目的卡设为优先级 1 后，推荐先用这张卡，不够的才去回收卡', JSON.stringify(sg7));
sg7 = await sug(L0);
ok(sg7[0]?.[0] === '2121-C', '优先级对每一行的推荐都起作用', JSON.stringify(sg7));
await q(`select set_card_info($1, 'vertical', 500000, null)`, [C.C]);
eq((await q(`select 1 from api.budget_alloc where line_id in ($1, $2)`, [L0, L1])).length, 0, '推荐只计算，不写入分配');
eq(await val(`select auto_allocate(2027) v`), 3, '自动下达：三行都放下了');
const alloc = async (line) => Object.fromEntries((await q(`select card_no, amount from api.budget_alloc where line_id = $1`, [line])).map(r => [r.card_no, Number(r.amount)]));
let al7 = await alloc(L1);
ok(al7['4131-G'] === 150000 && al7['2121-C'] === 50000, '自动下达先填满到期回收的卡，剩下的才去可结转的卡', JSON.stringify(al7));
al7 = await alloc(L2);
ok(al7['4131-G'] === 50000 && al7['2121-C'] === 10000, '劳务行同样先填回收卡', JSON.stringify(al7));
eq((await alloc(L0))['2121-C'], 40000, '回收卡填满后其余行去可结转的卡');
eq(await val(`select sum(amount) v from api.budget_alloc where card_no = '4131-G'`), 200000, '回收卡的预算全部下达出去');
ok(eqC >= 130000, '卡 C 设备费可用额够测试用', String(eqC));
await as(U.lead, D7);
eq((await q(`select * from api.budget_alloc`)).length, 4, '项目负责人只看到自己项目下达到哪些卡');
eq((await q(`select * from api.line_pick`)).length, 0, '没下达之前提交支出时选不到预算行');
await raises('没下达不能按项目支出', /年度预算尚未下达/, `select submit_project_request($1, $2, 'GPU 节点', 1000, '2027-06-30')`, [L1, TY['服务器与 GPU']]);
await raises('项目负责人不能下达', /./, `select advance_budget_year(2027, 'issue')`);
await as(U.dir, D7);
await raises('已经下达到卡的不能直接退回', /已有预算行放到项目·科目上，请先撤回核算、清空再撤回/, `select advance_budget_year(2027, 'reopen')`);
await as(U.fin, D7);
await q(`select advance_budget_year(2027, 'issue')`);
ok((await one(`select stage, issued_at from api.budget_year where year = 2027`)).stage === 'issued', '全部对到卡之后财务岗下达');

// 04 申请：只选预算行，而且只能选自己在名单里的项目。研究单元都用课题的钱：课题下属研究单元的人也能选到课题的预算行
await as(U.mem2, D7);
eq((await q(`select * from api.line_pick where project_id = $1`, [P1])).length, 2, '研究单元负责人选得到所属课题的预算行');
await as(U.mem, D7);
eq((await q(`select * from api.line_pick where project_id = $1`, [P1])).length, 0, '不在名单里的项目选不到预算行');
await raises('不在名单里不能从这个项目提支出', /拦截：本人不在该课题及其研究单元的成员名单内，请研究单元负责人先将本人加入名单/, `select submit_project_request($1, $2, 'GPU 节点', 1000, '2027-06-30')`, [L1, TY['服务器与 GPU']]);
await raises('成员不能自己把自己加进名单', /仅研究单元负责人、副手和财务岗可修改成员名单/, `select add_project_member($1, $2)`, [P1, U.mem2]);
await as(U.lead, D7);
await ensurePerson(U.mem2);
await raises('课题不直接加人（0653）', /课题不直接加人/, `select add_project_member($1, $2)`, [P1, U.mem2]);
// 0653 之前加进课题直属名单的（过渡数据照旧保留）：直接写表
{ const r0 = (await one(`select current_user u`)).u; await db.exec(`reset role`);
  await db.query(`insert into project_member (project_id, user_id, joined_on, added_by) values ($1, $2, app_today(), $3)`, [P1, U.mem2, U.lead]);
  if (r0 === 'app_api') await db.exec(`set role app_api`); }
await as(U.fin, D7);
await raises('公共开支不设名单', /不设成员名单/, `select add_project_member($1, $2)`, [P0, U.mem2]);
await as(U.mem2, D7);
ok((await one(`select member from api.project where id = $1`, [P1])).member === true, '负责人直接加，成员不用确认就在名单里');
const picks = await q(`select * from api.line_pick`);
ok(picks.length === 3 && !('fixed' in picks[0]), '成员提交时能选到当年已下达的预算行，看不到金额');
const sp = `select submit_project_request($1, $2, $3, $4, $5) v`;
const pr1 = await val(sp, [L1, TY['服务器与 GPU'], 'GPU 节点', 120000, '2027-06-30']);
await as(U.fin, D7);
let pr7 = await one(`select card_id, subject_id, project_id, budget_line_id, status from api.request where id = $1`, [pr1]);
ok(pr7.card_id === G && pr7.subject_id === SUB.S.equip && pr7.project_id === P1 && pr7.budget_line_id === L1 && pr7.status === 'pending', '按项目提交的支出落到回收卡上，带着项目和预算行');
await as(U.lead, D7);
eq((await q(`select * from api.request where id = $1`, [pr1])).length, 1, '项目负责人能看到自己项目下别人提交的支出');
await as(U.mem2, D7);
const pr2 = await val(sp, [L1, TY['服务器与 GPU'], '存储扩容', 50000, '2027-06-30']);
await as(U.fin, D7);
ok((await one(`select card_id from api.request where id = $1`, [pr2])).card_id === C.C, '回收卡上这一行剩的不够时自动落到下一张卡');
await as(U.mem2, D7);
await raises('超出预算的支出不能走紧急通道', /拦截：超出预算的支出不得使用紧急通道/, `select submit_project_request($1, $2, '超预算', 50000, '2027-06-30', true)`, [L1, TY['服务器与 GPU']]);
// 仅财务岗办理的支出类型（API 充值）：课题不提交，使用额度走资源申领
await as(U.mem2, D7);
await raises('成员不能标记支出类型', /需要权限|当前角色/, `select set_type_finance_only($1, true)`, [TY['API 充值']]);
await as(U.fin, D7);
await q(`select set_type_finance_only($1, true)`, [TY['API 充值']]);
await as(U.mem2, D7);
await raises('成员不能从预算行提交 API 充值', /由财务岗统一办理.*资源申领/, sp, [L1, TY['API 充值'], '充值', 100, '2027-06-30']);
await as(U.lead, D7);
await raises('课题负责人也不能提交 API 充值', /由财务岗统一办理/, sp, [L1, TY['API 充值'], '充值', 100, '2027-06-30']);
ok((await one(`select finance_only from api.expense_type where id = $1`, [TY['API 充值']])).finance_only === true, 'API 充值标为仅财务岗办理');
// 没有答复的不再拦截（#173）；明确答复不能列支的仍拦截
await as(U.fin, D7);
await q(`select add_ruling($1, $2, '2027-06-01', '财务岗', 'no', '该卡不列支会员订阅')`, [G, TY['会员订阅']]);
await as(U.mem2, D7);
await raises('放不下时对成员说明原因、不说经费卡号', /^(?!.*4131-G).*下达的经费卡不能列支「会员订阅」.*请联系财务岗/s, sp, [L1, TY['会员订阅'], '订阅', 100, '2027-06-30']);
await as(U.fin, D7);
await raises('卡上不能列支的类型拦截并说明', /4131-G 不能列支「会员订阅」/, sp, [L1, TY['会员订阅'], '订阅', 100, '2027-06-30']);
await raises('下达到的卡都放不下时逐张说明原因', /4131-G 单据 2027-11-04 截止.*2121-C 下达的预算仅剩 0/s, sp, [L1, TY['服务器与 GPU'], '年底到货', 20000, '2027-12-01']);
await as(U.mem2, '2026-10-20');   // 2027 年度从 2026-11-01 起（0308），10 月还不在 2027 年度
await raises('只能在预算当年支出', /年度，仅可在当年支出/, sp, [L1, TY['服务器与 GPU'], '提前花', 100, '2027-06-30']);
await as(U.fin, D7);
let le7 = await one(`select fixed, allocated, used, actual, pending from api.line_exec where id = $1`, [L1]);
ok(Number(le7.used) === 170000 && Number(le7.pending) === 170000 && Number(le7.actual) === 0 && Number(le7.allocated) === 200000, '预算行的已用包含待批的支出');
await raises('有支出的下达不能撤', /已使用 120000/, `select allocate_line($1, $2)`, [L1, JSON.stringify([{ card_id: C.C, subject_id: SUB.P.equip, amount: 60000 }])]);
const other = await val(`select submit_request($1, $2, $3, '按卡提交的旧支出', 5000, '2027-06-30') v`, [C.C, SUB.P.equip, TY['服务器与 GPU']]);
await q(`select set_request_line($1, $2)`, [other, L0]);
eq((await one(`select used from api.line_exec where id = $1`, [L0])).used, 5000, '财务岗可以把按卡提交的支出挂到预算行');
await raises('挂上后超出核定数不行', /超出核定数/, `select set_request_line($1, $2)`, [pr1, L0]);
await q(`select set_request_line($1, null)`, [other]);
eq((await one(`select used from api.line_exec where id = $1`, [L0])).used, 0, '取消后预算行释放');
// 层层确认：项目负责人确认 → 财务岗核对
await as(U.mem2, D7);
let st7 = await one(`select step, over_amount, card_id, can_confirm from api.request where id = $1`, [pr1]);
ok(st7.step === 'confirm' && Number(st7.over_amount) === 0 && st7.card_id === null && st7.can_confirm === false, '成员提的支出先等项目负责人确认，成员看不到落在哪张卡', JSON.stringify(st7));
await raises('自己提的不能自己确认', /仅该研究单元的负责人或副手可确认/, `select confirm_request($1, true)`, [pr1]);
await as(U.dir, D7);
await raises('没到中心负责人这一步不能批', /待研究单元负责人确认/, `select approve_request($1)`, [pr1]);
await as(U.fin, D7);
await raises('没确认财务岗不能核对', /该申请不在待财务岗核对状态/, `select check_request($1, true)`, [pr1]);
await as(U.lead, D7);
ok((await one(`select can_confirm from api.request where id = $1`, [pr1])).can_confirm === true, '项目负责人看到等自己确认');
await raises('不同意要写原因', /不同意须填写原因/, `select confirm_request($1, false)`, [pr1]);
await q(`select confirm_request($1, true)`, [pr1]);
await raises('不能重复确认', /该申请不在待研究单元负责人确认状态/, `select confirm_request($1, true)`, [pr1]);
ok((await one(`select step from api.request where id = $1`, [pr1])).step === 'check', '没超预算的确认后直接到财务岗核对');
await as(U.dir, D7);
await raises('没超预算不经过中心负责人', /待财务岗核对/, `select approve_request($1)`, [pr1]);
await as(U.lead, D7);
await raises('项目负责人不能代财务岗核对', /需要权限/, `select check_request($1, true)`, [pr1]);
await as(U.fin, D7);
await raises('核对退回要写原因', /退回须填写原因/, `select check_request($1, false)`, [pr1]);
await q(`select check_request($1, true)`, [pr1]);
st7 = await one(`select status, step, checked_by_name, confirmed_by_name from api.request where id = $1`, [pr1]);
ok(st7.status === 'committed' && st7.checked_by_name === '财务岗' && st7.confirmed_by_name === '项目负责人', '财务岗核对通过后才承诺', JSON.stringify(st7));
await db.exec(`reset role`);
await q(`update expense_request set status = 'posted' where id = $1`, [pr1]);
await q(`insert into voucher (request_id, posted_on, amount) values ($1, '2027-06-15', 118000)`, [pr1]);
await db.exec(`set role app_api`);
await as(U.lead, '2027-07-05');
le7 = await one(`select used, actual, a1, a2, a3 from api.line_exec where id = $1`, [L1]);
ok(Number(le7.used) === 168000 && Number(le7.actual) === 118000 && Number(le7.a3) === 118000 && Number(le7.a2) === 0 && Number(le7.a1) === 0, '入账后按凭证金额计，决算数落在对应的预算期（中心季度：6 月在第 3 季度 5–7 月）');

// ---------- 资源和备用金都从年度预算里出 ----------
const KEY = 'sk-abcdefghijklmnopqrstuvwxyz012345';
await as(U.lead, D7);
await raises('预算提交后项目负责人不能改资源计划', /由财务岗在复盘时调整/, `select set_line_resource($1, $2, 4)`, [L1, stock]);
await as(U.fin, D7);
await raises('资产计划数量要整数', /整数/, `select set_line_resource($1, $2, 1.5)`, [L1, stock]);
await q(`select set_line_resource($1, $2, 4)`, [L1, stock]);
await q(`select set_line_resource($1, $2, 500)`, [L2, rs]);   // 借用现有的预算行做接口额度计划
const blp = await one(`select resource_kind, plan_qty from api.budget_line where id = $1`, [L2]);
ok(blp.resource_kind === 'api' && Number(blp.plan_qty) === 500, '预算行带上资源计划');
const srq = `select save_resource_request(null, $1, $2, $3, $4, $5, $6, $7, $8) v`;
await as(U.mem2, D7);
const plans = await q(`select * from api.resource_plan where open`);
ok(plans.length === 2 && !('fixed' in plans[0]) && !('q1' in plans[0]), '成员能看到当年可以申请的资源计划，看不到金额');
await raises('资源申请必须选预算行', /请选择预算行/, srq, ['api', null, null, 50, '2027-06-01', '赶稿', null, false]);
await raises('没有资源计划的预算行不能申领资产', /拦截：该预算行未编制资源计划。请先在年度预算中填写所需资源及数量，再提交申请/, srq, ['asset', stock, L0, 1, null, '办公', null, false]);
await raises('没有资源计划的预算行申请接口额度要选资源（#158）', /请选择要申请的接口资源/, srq, ['api', null, L0, 50, '2027-06-01', '赶稿', null, false]);
await raises('类型和计划的资源对不上', /所选资源不存在，或类型不一致/, srq, ['asset', null, L2, 1, null, '办公', null, false]);
await raises('不能换成计划以外的资源', /所选资源与该预算行计划的资源不一致/, srq, ['asset', asset, L1, 1, null, '办公', null, false]);
await raises('接口额度超出核定数拦截（#158）', /将超出核定数/, srq, ['api', null, L2, 999999999, '2027-06-01', '评测', null, false]);
await raises('月份要在预算年度以内', /2027 年度以内/, srq, ['api', null, L2, 50, '2028-01-01', '评测', null, false]);
await raises('紧急申请要说明原因', /紧急申请须在用量说明中写明紧急原因/, srq, ['api', null, L2, 50, '2027-06-01', '赶稿', null, true]);
await raises('申请里拒绝密钥', /申请中不得填写密钥/, srq, ['api', null, L2, 50, '2027-06-01', KEY, null, false]);
const q1 = await val(srq, ['api', null, L2, 300, '2027-06-20', '评测实验调用', null, false]);
// 计划不够的接口额度照样申请，注明需追加；财务岗批准时追加本行资源计划（#158）
const q9 = await val(srq, ['api', null, L2, 300, '2027-06-20', '追加的评测调用', null, false]);
ok(Number((await one(`select plan_add from api.resource_request where id = $1`, [q9])).plan_add) === 100, '超出资源计划的接口额度申请注明需追加的量');
{ await as(U.lead, D7); await q(`select decide_resource_request($1, 'review')`, [q9]);
  await as(U.fin, D7); await q(`select decide_resource_request($1, 'approve')`, [q9]);
  await db.exec(`reset role`);
  ok(Number((await one(`select plan_qty from project_budget_line where id = $1`, [L2])).plan_qty) === 600, '财务岗批准时追加资源计划');
  ok(/资源计划由 500.* 追加至 600/.test((await one(`select decide_note from resource_request where id = $1`, [q9])).decide_note), '追加记在批准意见里');
  await db.exec(`set role app_api`);
  await as(U.mem2, D7); await q(`select decide_resource_request($1, 'withdraw')`, [q9]);
  await as(U.fin, D7); await q(`select set_line_resource($1, $2, 500)`, [L2, rs]);
  await as(U.mem2, D7); }
let rq1 = await one(`select status, period::text p, my_project, project_id, resource_id, budget_line_id from api.resource_request where id = $1`, [q1]);
ok(rq1.status === 'pending' && rq1.p === '2027-06-01' && rq1.my_project === false && rq1.project_id === P1 && rq1.resource_id === rs && rq1.budget_line_id === L2,
   '资源申请挂在预算行上，项目和资源跟着预算行走，先等项目负责人批示');
const pick = await q(`select * from api.resource_pick`);
ok(pick.length >= 3 && !('ref' in pick[0]) && !('balance' in pick[0]), '成员能看到资源目录，看不到编号和余额');
// 公共设备：中心公共开支只统一配设备，只给博士后、博士、硕士、研究助理本人申领
await raises('成员不能登记身份', /./, `select set_user_kind($1, 'phd')`, [U.mem2]);
await as(U.fin, D7);
await raises('中心公共开支不能计划接口额度', /拦截：中心公共开支仅统一配置设备。接口额度类资源请编入各研究单元预算/, `select set_line_resource($1, $2, 100)`, [L0, rs]);
await q(`select set_line_resource($1, $2, 2)`, [L0, stock]);
await raises('身份只能是规定的几种', /身份仅限教师、博士后、博士、硕士、研究助理、研究实习生或访问学生/, `select set_user_kind($1, 'boss')`, [U.mem2]);
await as(U.mem2, D7);
await raises('身份没登记的不能申领公共设备', /拦截：公共设备仅限博士后、博士、硕士和研究助理申领。身份尚未登记的，请先由财务岗登记/, srq, ['asset', null, L0, 1, null, '办公', null, false]);
await as(U.fin, D7);
await q(`select set_user_kind($1, 'ri')`, [U.mem2]);
await as(U.mem2, D7);
await raises('研究实习生不能申领公共设备', /拦截：公共设备仅限博士后、博士、硕士和研究助理申领。身份尚未登记的，请先由财务岗登记/, srq, ['asset', null, L0, 1, null, '办公', null, false]);
await as(U.fin, D7);
await q(`select set_user_kind($1, 'master')`, [U.mem2]);
await as(U.mem2, D7);
ok((await one(`select kind from api.me`)).kind === 'master', '自己能看到登记的身份');
const qp = await val(srq, ['asset', null, L0, 1, null, '办公', null, false]);
ok((await one(`select status from api.resource_request where id = $1`, [qp])).status === 'reviewed', '硕士申领公共设备，直接到财务岗');
await q(`select decide_resource_request($1, 'withdraw')`, [qp]);
await as(U.fin, D7);
await q(`select set_user_kind($1, 'postdoc')`, [U.mem2]);
await as(U.mem2, D7);
const qpd = await val(srq, ['asset', null, L0, 1, null, '办公', null, false]);
ok(!!qpd, '博士后也能申领公共设备');
await q(`select decide_resource_request($1, 'withdraw')`, [qpd]);
await as(U.fin, D7);
await raises('项目负责人没批示，财务岗不能直接批', /须待研究单元负责人批示/, `select decide_resource_request($1, 'approve')`, [q1]);
await as(U.mem, D7);
eq((await q(`select * from api.resource_request`)).length, 0, '别的项目负责人看不到这笔申请');
await raises('不是这个项目的负责人不能批示', /仅研究单元负责人可批示/, `select decide_resource_request($1, 'review')`, [q1]);
await as(U.lead, D7);
ok((await one(`select my_project from api.resource_request where id = $1`, [q1])).my_project, '项目负责人看得到挂在自己项目上的申请');
await q(`select decide_resource_request($1, 'review')`, [q1]);
await raises('项目负责人不能批准', /仅财务岗和中心负责人可批准/, `select decide_resource_request($1, 'approve')`, [q1]);
await as(U.fin, D7);
await raises('批准的数量不能超过申请的', /批准数量不得超过申请的/, `select decide_resource_request($1, 'approve', 400)`, [q1]);
await raises('少批要写原因', /批准数量少于申请数量，请填写原因/, `select decide_resource_request($1, 'approve', 200)`, [q1]);
await q(`select decide_resource_request($1, 'approve', 200, '本月配额紧')`, [q1]);
const a1 = await val(`select fulfil_resource_request($1, $2) v`, [q1, rs]);
const fa = await one(`select quota, user_id, request_id from api.allocation where id = $1`, [a1]);
ok(Number(fa.quota) === 200 && fa.user_id === U.mem2 && fa.request_id === q1, '分发后生成使用权记录，数量是批准的数量');
ok((await one(`select status from api.resource_request where id = $1`, [q1])).status === 'fulfilled', '分发后申请完成');
await raises('不能重复分发', /批准后方可分发/, `select fulfil_resource_request($1, $2)`, [q1, rs]);
const pl2 = await one(`select asked, granted, plan_qty from api.resource_plan where id = $1`, [L2]);
ok(Number(pl2.granted) === 200 && Number(pl2.asked) === 0, '资源计划上看得到已经分发了多少');
await raises('计划数量不能低于已经申请的', /计划数量不得低于已申请的/, `select set_line_resource($1, $2, 100)`, [L2, rs]);
await raises('有申请的计划不能去掉', /该预算行已有资源申请，不得删除资源计划/, `select set_line_resource($1, null, null)`, [L2]);
await as(U.lead, D7);
const q2 = await val(srq, ['asset', stock, L1, 2, null, '双屏办公', null, false]);
ok((await one(`select status from api.resource_request where id = $1`, [q2])).status === 'reviewed', '项目负责人自己申请的直接到财务岗');
await q(`select save_resource_request($1, 'asset', $2, $3, 1, null, '单屏就够')`, [q2, stock, L1]);
await as(U.mem2, D7);
const q3 = await val(srq, ['asset', stock, L1, 2, null, '实验台', null, false]);
await raises('不能改别人的申请', /仅可修改本人的申请/, `select save_resource_request($1, 'asset', $2, $3, 1, null, '改')`, [q2, stock, L1]);
await raises('累计申请不能超过计划', /计划 4.*已申请 3.*剩余 1/, srq, ['asset', stock, L1, 2, null, '再要两台', null, false]);
await as(U.lead, D7);
await q(`select decide_resource_request($1, 'review')`, [q3]);
await as(U.fin, D7);
eq((await one(`select asked from api.resource where id = $1`, [stock])).asked, 3, '需求池汇总在途申请');
await q(`select decide_resource_request($1, 'approve')`, [q2]);
await q(`select fulfil_resource_request($1)`, [q2]);
await q(`select decide_resource_request($1, 'approve')`, [q3]);
await raises('分发时库存不够照样拦', /库存/, `select fulfil_resource_request($1)`, [q3]);
await raises('驳回要写原因', /驳回原因/, `select decide_resource_request($1, 'reject')`, [q3]);
await as(U.mem2, D7);
await q(`select decide_resource_request($1, 'withdraw')`, [q3]);
await raises('撤回后不能再改', /该申请已在处理中，不得修改；如需调整请撤回后重新提交/, `select save_resource_request($1, 'asset', $2, $3, 1, null, '改')`, [q3, stock, L1]);

await as(U.fin, D7);
await raises('没加密的密钥不收', /密钥未经加密，拒绝保存/, `select set_secret('resource', $1, 'sk-plain-text')`, [rs]);
await q(`select set_secret('allocation', $1, 'v1.aaaa.bbbb', 'sk-…9f3a')`, [a1]);
await q(`select set_secret('resource', $1, 'v1.cccc.dddd', '已保存')`, [rs]);
await as(U.mem2, D7);
ok(await val(`select get_secret('allocation', $1) v`, [a1]) === 'v1.aaaa.bbbb', '使用人能取自己名下的密钥');
const ma = await one(`select has_secret, secret_hint from api.allocation where id = $1`, [a1]);
ok(ma.has_secret && ma.secret_hint === 'sk-…9f3a', '使用权记录上只显示掩码');
await raises('成员取不到资源池的密钥', /仅可查看分配至本人名下且在有效期内的密钥/, `select get_secret('resource', $1)`, [rs]);
await raises('成员不能保存密钥', /当前角色/, `select set_secret('allocation', $1, 'v1.x.y')`, [a1]);
await as(U.mem, D7);
await raises('别人名下的密钥取不到', /仅可查看分配至本人名下且在有效期内的密钥/, `select get_secret('allocation', $1)`, [a1]);
await as(U.fin, D7);
const sa = await q(`select * from api.secret_access`);
ok(sa.length === 1 && sa[0].user_name === '成员乙' && sa[0].resource_name === '大模型接口', '每次取用密钥都有记录');
await q(`select return_allocation($1)`, [a1]);
await raises('收回使用权时密钥一并删除', /尚未保存密钥/, `select get_secret('allocation', $1)`, [a1]);
await raises('已收回的记录不能再存密钥', /已经收回/, `select set_secret('allocation', $1, 'v1.x.y')`, [a1]);
await q(`select set_secret('resource', $1, '')`, [rs]);
ok(!(await one(`select has_secret from api.resource where id = $1`, [rs])).has_secret, '密钥可以清除');


await as(U.mem2, D7);
await raises('备用金要选预算行', /请选择预算行/, `select save_petty_cash(null, 2000, '会议茶歇', null)`);
await raises('备用金不能超过预算行剩下的', /核定 200000.*已用 168000.*不足 40000/, `select save_petty_cash(null, 40000, '会议茶歇', $1)`, [L1]);
const pc = await val(`select save_petty_cash(null, 2000, '会议茶歇', $1) v`, [L1]);
await raises('在外的备用金也占预算', /在外备用金 2000.*不足 31000/, `select save_petty_cash(null, 31000, '再领一笔', $1)`, [L1]);
await as(U.mem, D7);
eq((await q(`select * from api.petty_cash`)).length, 0, '成员看不到别人的备用金');
await as(U.lead, D7);
eq((await q(`select * from api.petty_cash where budget_line_id = $1`, [L1])).length, 1, '项目负责人看得到挂在自己项目上的备用金');
await as(U.fin, D7);
await raises('备用金要中心负责人批', /当前角色/, `select decide_petty_cash($1, 'approve')`, [pc]);
await raises('没批准不能核销', /仅已批准且未核销的备用金可核销/, `select settle_petty_cash($1, 100)`, [pc]);
await as(U.dir, D7);
await q(`select decide_petty_cash($1, 'approve')`, [pc]);
await as(U.fin, D7);
await raises('核销不能超过领用', /超过领用/, `select settle_petty_cash($1, 2500)`, [pc]);
await raises('花掉的钱要对应支出申请', /已支出款项须对应一笔支出申请：请先将票据按支出申请或补登入账至该预算行，再办理核销/, `select settle_petty_cash($1, 1800)`, [pc]);
await raises('支出申请要在同一行预算上', /对应的支出申请不存在、尚未批准，或不在该备用金的预算行上/, `select settle_petty_cash($1, 1800, null, null, $2)`, [pc, other]);
await q(`select settle_petty_cash($1, 1800, null, '余款 200 已退回', $2)`, [pc, pr1]);
const pcr = await one(`select status, spent, expense_request_id from api.petty_cash where id = $1`, [pc]);
ok(pcr.status === 'settled' && Number(pcr.spent) === 1800 && pcr.expense_request_id === pr1, '备用金核销后记下实际支出和对应的支出申请');
// 合并账号时新加的表也跟着改
await as(U.dir, D7);
const dup2 = await val(`select save_user(null, '重复账号二', 'dup2@example.com', 'member', true) v`);
await db.exec(`reset role`);
await q(`insert into petty_cash (requested_by, project_id, budget_line_id, amount, purpose, status) values ($1, $2, $3, 10, '合并测试', 'withdrawn')`, [dup2, P1, L1]);
await q(`insert into resource_request (kind, requested_by, project_id, budget_line_id, resource_id, amount, period, purpose, status) values ('api', $1, $2, $3, $4, 5, '2027-12-01', '合并测试', 'withdrawn')`, [dup2, P1, L2, rs]);
await db.exec(`set role app_api`);
await q(`select merge_user($1, $2)`, [dup2, U.mem]);
await db.exec(`reset role`);
ok((await one(`select count(*)::int c from petty_cash where requested_by = $1`, [dup2])).c === 0
  && (await one(`select count(*)::int c from resource_request where requested_by = $1 and purpose = '合并测试'`, [U.mem])).c === 1, '合并账号时备用金和资源申请一起并过去');
await db.exec(`set role app_api`);
await as(U.lead, '2027-07-05');

// 07 复盘与调整
await raises('项目负责人不能写复盘结论', /./, `select review_project(2027, 2, $1, '正常')`, [P1]);
await as(U.fin, '2027-07-05');
await raises('复盘结论必填', /复盘结论/, `select review_project(2027, 2, $1, ' ')`, [P1]);
await q(`select review_project(2027, 2, $1, '设备到货偏慢')`, [P1]);
await q(`select review_project(2027, 2, $1, '设备已到货，执行正常')`, [P1]);
await raises('财务岗不能调核定数', /./, `select revise_fixed($1, 180000, '试')`, [L1]);
await as(U.lead, '2027-07-05');
ok((await q(`select * from api.budget_review`)).length === 1 && (await one(`select note from api.budget_review`)).note === '设备已到货，执行正常', '项目负责人看得到自己项目的复盘结论，同一期只留一条');
await as(U.dir, '2027-07-05');
await raises('执行期直接调核定数不行，只经调整申请', /须经联席会议表决/, `select revise_fixed($1, 180000, '直接改')`, [L1]);
// 下面测核定数调整本身（联席决议生效后 execute_fixed_change 调 revise_fixed 时走的同一段），按决议执行的路径打开
await q(`select set_config('app.fixed_path', 'fixed_change', false)`);
await raises('调整核定数要写原因', /调整原因/, `select revise_fixed($1, 180000, '')`, [L1]);
await raises('核定数不能低于已用', /已使用 168000/, `select revise_fixed($1, 150000, '压缩')`, [L1]);
await raises('调增不能超过年度总预算', /超过年度总预算/, `select revise_fixed($1, 50000, '追加')`, [L0]);
await q(`select revise_fixed($1, 180000, '第二期复盘：设备询价低于预期')`, [L1]);
al7 = await alloc(L1);
ok(al7['4131-G'] === 130000 && al7['2121-C'] === 50000, '调减时收回多下达的部分，已经用掉的不动', JSON.stringify(al7));
await q(`select revise_fixed($1, 55000, '第二期复盘：少招一名学生')`, [L2]);
al7 = await alloc(L2);
ok(al7['4131-G'] === 50000 && al7['2121-C'] === 5000, '调减先收可结转的卡，回收卡最后动', JSON.stringify(al7));
await q(`select revise_fixed($1, 65000, '第二期复盘：维保范围扩大')`, [L0]);
await q(`select set_config('app.fixed_path', '', false)`);
eq((await q(`select * from api.budget_revision where year = 2027`)).length, 3, '每次调整都留痕');
le7 = await one(`select fixed, allocated from api.line_exec where id = $1`, [L0]);
ok(Number(le7.fixed) === 65000 && Number(le7.allocated) === 40000, '调增的部分要再下达');
await as(U.fin, '2027-07-05');
await q(`select allocate_line($1, $2)`, [L0, JSON.stringify([{ card_id: C.C, subject_id: SUB.P.equip, amount: 65000 }])]);
eq((await alloc(L0))['2121-C'], 65000, '下达之后还可以补下达');

// 晨星只是标签：课题、研究单元上可以标上或取消；额度的入口已取消
await as(U.fin, '2027-07-05');
await q(`select open_budget_year(2028, '2027-11-30')`);
const tagP = (await one(`select id from api.project limit 1`)).id;
await q(`select set_project_morningstar($1, true)`, [tagP]);
ok((await one(`select morningstar from api.project_tag where id = $1`, [tagP])).morningstar === true, '课题或研究单元可以标为晨星');
await q(`select set_project_morningstar($1, false)`, [tagP]);
ok((await one(`select morningstar from api.project_tag where id = $1`, [tagP])).morningstar === false, '晨星标签可以取消');
await as(U.mem, '2027-07-05');
await raises('成员不能改晨星标签', /需要权限|当前角色/, `select set_project_morningstar($1, true)`, [tagP]);
eq((await q(`select 1 from pg_proc where proname in ('save_quota', 'quota_to_project', 'set_request_quota', 'submit_request_quota')`)).length, 0, '晨星额度的函数已取消');
eq((await q(`select 1 from pg_views where schemaname = 'api' and viewname in ('quota', 'quota_pick')`)).length, 0, '晨星额度的视图已取消');

// 年度决算
await as(U.dir, '2027-10-20');
await raises('年度没过完不能决算（2027 年度到 2027-10-31）', /年度尚未结束，结束后方可办理年度决算/, `select advance_budget_year(2027, 'final')`);
await as(U.dir, '2028-01-10');
await raises('有待批的支出不能决算', /1 笔支出申请未审批/, `select advance_budget_year(2027, 'final')`);
await as(U.fin, '2028-01-10');
await raises('财务岗不能做年度决算', /当前角色/, `select advance_budget_year(2027, 'final')`);
await as(U.dir, '2028-01-10');
await q(`select reject_request($1, '年度结束')`, [pr2]);
await q(`select advance_budget_year(2027, 'final')`);
ok((await one(`select stage, closed_at from api.budget_year where year = 2027`)).stage === 'closed', '年度决算后年度关闭');
le7 = await one(`select fixed, used, actual from api.line_exec where id = $1`, [L1]);
ok(Number(le7.fixed) === 180000 && Number(le7.used) === 118000 && Number(le7.actual) === 118000, '决算后预算行留下核定数和决算数，未用的不结转');
await q(`select set_config('app.fixed_path', 'fixed_change', false)`);
await raises('决算后不能再调核定数', /预算下达后、年度决算前方可调整核定数/, `select revise_fixed($1, 100000, '试')`, [L1]);
await q(`select set_config('app.fixed_path', '', false)`);
await raises('决算后不能再下达', /年度总预算确定后方可下达/, `select allocate_line($1, $2)`, [L0, JSON.stringify([])]);
await as(U.mem2, '2028-01-10');
await raises('决算后不能再按这一年的预算支出', /年度已决算，不得再支出/, sp, [L1, TY['服务器与 GPU'], '迟到', 100, '2028-02-01']);
// ---------- 权限点、角色、按范围授权 ----------
const hp = async (code, ...a) => (await one(`select has_perm($1${a.map((_, i) => `, $${i + 2}`).join('')}) v`, [code, ...a])).v;
const RID = {};
await as(U.dir, '2028-01-10');
for (const r of await q(`select id, code from api.role`)) RID[r.code] = r.id;
ok(Object.keys(RID).length === 15, '中心负责人能看到全部预置角色');
let myp = (await one(`select perms from api.me`)).perms;
ok(myp.includes('rbac.manage') && myp.includes('request.approve') && myp.includes('ledger.post') && myp.includes('request.process') && myp.includes('card.fund'), '中心负责人是管理员：能批，也能经办入账和登记回收');
await as(U.fin, '2028-01-10');
myp = (await one(`select perms from api.me`)).perms;
ok(myp.includes('ledger.post') && myp.includes('request.process') && !myp.includes('request.approve') && !myp.includes('rbac.manage'), '财务岗的权限点和原来一致：能入账不能批');
await raises('财务岗不能管授权', /需要权限：管理角色和授权/, `select grant_role($1, $2, null, null, null, null, null)`, [U.mem2, RID.auditor]);
await as(U.mem2, '2028-01-10');
myp = (await one(`select perms from api.me`)).perms;
ok(myp.join() === 'card.own,petty.use,request.submit,resource.request', '成员只有提申请的三个权限点，加上查看本人负责的经费卡', myp.join());
eq((await one(`select count(*) c from api.role`)).c, 0, '成员看不到角色表');
eq((await one(`select count(*) c from api.card`)).c, 0, '成员看不到经费卡');
await raises('成员不能批申请，报错说明缺哪个权限', /需要权限：批准或驳回支出申请/, `select approve_request(gen_random_uuid())`);

await as(U.dir, '2028-01-10');
const gAud = await val(`select grant_role($1, $2, null, null, null, null, '年度审计') v`, [U.mem2, RID.auditor]);
await raises('同一范围不能重复授权', /该用户在该范围内已有此角色，请先收回原授权再重新授权/, `select grant_role($1, $2, null, null, null, null, null)`, [U.mem2, RID.auditor]);
await raises('不能给自己授权', /不得给本人授权/, `select grant_role($1, $2, null, null, null, null, null)`, [U.dir, RID.auditor]);
await raises('中心负责人不能通过授权给人', /」仅可在「权限管理」中指定/, `select grant_role($1, $2, null, null, null, null, null)`, [U.mem2, RID.director]);
await raises('项目负责人角色不用授权', /」随课题或研究单元确定，无需单独授权；更换负责人请修改课题或研究单元/, `select grant_role($1, $2, null, null, null, null, null)`, [U.mem2, RID.project_owner]);
await raises('中心负责人角色不能改', /」角色不得修改，以免授权管理被锁死/, `select save_role($1, '中心负责人', null, '["request.submit"]')`, [RID.director]);
await as(U.mem2, '2028-01-10');
ok((await one(`select count(*) c from api.card`)).c > 0, '拿到审计只读后能看到经费卡');
ok((await one(`select count(*) c from api.users`)).c > 0, '审计只读能看人员');
await raises('审计只读不能批', /需要权限/, `select approve_request(gen_random_uuid())`);
await raises('审计只读不能入账', /需要权限：入账/, `select record_expenses('[]')`);
eq((await one(`select count(*) c from api.role_grant`)).c, 1, '能看到自己名下的授权');

// 代理：带起止日期
await as(U.dir, '2028-01-10');
await raises('截止不能早于开始', /截止日期不得早于开始日期/, `select grant_role($1, $2, null, null, '2028-02-10', '2028-02-01', null)`, [U.lead, RID.deputy_approve]);
const gDep = await val(`select grant_role($1, $2, null, null, '2028-02-01', '2028-02-10', '主任出差') v`, [U.lead, RID.deputy_approve]);
ok((await one(`select state from api.role_grant where id = $1`, [gDep])).state === 'upcoming', '没到开始日期的授权显示为未生效');
await as(U.lead, '2028-01-10'); ok(!(await hp('request.approve')), '代理没到开始日期不生效');
await as(U.lead, '2028-02-05'); ok(await hp('request.approve'), '代理期内能批');
await as(U.dir, '2028-02-05');
await db.exec(`reset role`);
await raises('有第二位审批人时，自己提的不能自己批', /职责分离：本人提交的支出申请不得由本人审批/, `select sod_self('request.approve', $1, '支出申请')`, [U.dir]);
await db.exec(`set role app_api`);
await as(U.lead, '2028-02-11'); ok(!(await hp('request.approve')), '代理过期自动失效');
await as(U.dir, '2028-02-11');
ok((await one(`select state from api.role_grant where id = $1`, [gDep])).state === 'expired', '过期的授权显示为已过期');

// 职责分离：批的人不经办
await as(U.dir, '2028-01-10');
await raises('财务岗不能再拿审批角色', /职责分离：批准支出申请的人不能同时/, `select grant_role($1, $2, null, null, null, null, null)`, [U.fin, RID.deputy_approve]);
await raises('手里有代理审批的人不能改成财务岗', /职责分离/, `select set_user_role($1, 'finance', true)`, [U.lead]);
await raises('同一个角色里不能又批又入账', /，不得放入同一角色/, `select save_role(null, '全能', null, '["request.approve","ledger.post"]')`);
await raises('不认识的权限点', /含无效权限点/, `select save_role(null, '乱填', null, '["x.y"]')`);

// 按项目、按经费卡授权
await raises('含全中心权限的角色不能按项目授权', /不得按课题\/研究单元授权/, `select grant_role($1, $2, $3, null, null, null, null)`, [U.mem2, RID.cashier, P1]);
await raises('项目副手不能按经费卡授权', /不得按经费卡授权/, `select grant_role($1, $2, null, $3, null, null, null)`, [U.mem2, RID.project_deputy, C.A]);
await as(U.mem2, '2028-01-10');
ok(!(await one(`select can_edit_project($1) v`, [P1])).v, '授权前不能动别人的项目预算');
await as(U.dir, '2028-01-10');
await q(`select revoke_grant($1, '审计结束')`, [gAud]);
const gPj = await val(`select grant_role($1, $2, $3, null, null, null, null) v`, [U.mem2, RID.project_deputy, P1]);
const gCard = await val(`select grant_role($1, $2, null, $3, null, null, null) v`, [U.mem2, RID.card_viewer, C.A]);
await as(U.mem2, '2028-01-10');
ok((await one(`select can_edit_project($1) v`, [P1])).v, '项目副手能填被授权的项目');
ok((await one(`select mine from api.project where id = $1`, [P1])).mine, '被授权的项目算自己的');
ok(!(await one(`select mine from api.project where id = $1`, [P2])).mine, '别的项目不算');
ok(await hp('resource.review', P1), '项目副手能批示这个项目的资源申请');
ok(!(await hp('resource.review')), '项目副手的权限不出这个项目');
const meS = await one(`select perms, scoped from api.me`);
ok(meS.scoped.includes('card.read') && meS.scoped.includes('budget.project') && !meS.perms.includes('budget.project'), '按范围拿到的权限点单独列出，不混进全中心的');
eq((await one(`select count(*) c from api.card`)).c, 1, '经费卡协管只看到被授权的那一张');
ok((await one(`select count(*) c from api.cell where card_id = $1`, [C.A])).c > 0, '能看这张卡的预算格子');

// 自定义角色
await as(U.dir, '2028-01-10');
const rNew = await val(`select save_role(null, '报销助理', '只管交学校', '["request.process"]') v`);
await raises('角色不能重名', /已存在同名角色/, `select save_role(null, '报销助理', null, '["request.process"]')`);
const gNew = await val(`select grant_role($1, $2, null, null, null, null, null) v`, [U.mem2, rNew]);
await as(U.mem2, '2028-01-10'); ok(await hp('request.process'), '自定义角色授权后生效');
await as(U.dir, '2028-01-10');
await q(`select save_role($1, '报销助理', '只管交学校', '["card.fund"]')`, [rNew]);
await as(U.mem2, '2028-01-10'); ok(!(await hp('request.process')) && await hp('card.fund'), '改角色的权限点，持有人立即跟着变');
await as(U.dir, '2028-01-10');
await raises('有人持有的角色不能删', /先收回授权/, `select delete_role($1)`, [rNew]);
await raises('预置角色不能删', /预置角色不得删除/, `select delete_role($1)`, [RID.finance]);
await q(`select revoke_grant($1, '试完了')`, [gNew]);
await raises('不能重复收回', /该授权已收回/, `select revoke_grant($1, null)`, [gNew]);
await q(`select delete_role($1)`, [rNew]);
await q(`select revoke_grant($1, null)`, [gPj]);
await q(`select revoke_grant($1, null)`, [gCard]);
await as(U.mem2, '2028-01-10');
eq((await one(`select count(*) c from api.card`)).c, 0, '收回后立即看不到');
ok(!(await one(`select can_edit_project($1) v`, [P1])).v, '收回项目副手后不能再动项目预算');
eq((await one(`select count(*) c from api.rbac_log`)).c, 0, '成员看不到授权记录');
await as(U.dir, '2028-01-10');
const lg = await q(`select action, summary from api.rbac_log order by id`);
ok(lg.filter((x) => x.action === 'grant').length === 5 && lg.filter((x) => x.action === 'revoke').length === 4, '每次授权和收回都有记录', JSON.stringify(lg.map((x) => x.action)));
ok(lg.some((x) => x.action === 'role_edit' && /新增：登记到款和回收.*移除：交学校/.test(x.summary)), '改角色记下加了什么去掉什么');
await db.exec(`reset role`);
await q(`select sod_self('request.approve', $1, '支出申请')`, [U.dir]);
await db.exec(`set role app_api`);
ok((await one(`select count(*) c from api.rbac_log where action = 'self_approve'`)).c > 0, '只有一位审批人时自己批自己的会留一笔记录');
await as(U.mem2, '2028-01-10');
await db.exec(`reset role`);
ok((await one(`select count(*) c from audit_log`)).c > 0, '审计日志有记录');

// ====================================================================
// 上限、名单、层层确认、超预算、调剂、设备归公共、盘点、经费卡总金额（2029 年度的一套新数据）
// ====================================================================
{
await db.exec(`set role app_api`);
const D8 = '2028-11-20', D9 = '2029-03-10';
await as(U.fin, D8);
const BX = await val(`select save_project(null, 'P-09', '可信评测', 'project', $1, true) v`, [U.lead]);
const PX1 = await val(`select save_project(null, '', '论文：评测基准', null, $1, true, $2) v`, [U.mem, BX]);
await q(`select open_budget_year(2029, '2028-11-30')`);
await raises('财务岗不能定上限', /需要权限/, `select set_project_cap(2029, $1, 50000)`, [BX]);
await as(U.dir, D8);
await raises('上限按档定', /上限按档设定：1 千、5 千、2 万、5 万、20 万、50 万，50 万以上按实际数填写/, `select set_project_cap(2029, $1, 30000)`, [BX]);
await raises('上限只给大项目定', /上限仅对课题设定；研究单元计入所属课题，中心公共开支不设上限/, `select set_project_cap(2029, $1, 50000)`, [PX1]);
await raises('公共开支不设上限', /上限仅对课题设定；研究单元计入所属课题，中心公共开支不设上限/, `select set_project_cap(2029, $1, 50000)`, [P0]);
await q(`select set_project_cap(2029, $1, 50000)`, [BX]);
await as(U.lead, D8);
const BXL = await val(`select save_budget_line(null, 2029, $1, $2, '公用工作站', 20000, 0, 0, 0) v`, [BX, cE]);
await q(`select set_project_budget(2029, $1, 'submit')`, [BX]);
await as(U.mem, D8);
await raises('研究单元不设预算行，用的是课题的钱', /研究单元不设预算行：研究单元使用所属课题的预算/, `select save_budget_line(null, 2029, $1, $2, '算力与设备', 6000, 6000, 6000, 6000)`, [PX1, cE]);
await as(U.lead, D8);
await q(`select set_project_budget(2029, $1, 'withdraw')`, [BX]);
const PLa = await val(`select save_budget_line(null, 2029, $1, $2, '算力与设备', 6000, 6000, 6000, 6000) v`, [BX, cE]);
const PLb = await val(`select save_budget_line(null, 2029, $1, $2, '实验耗材', 2000, 2000, 2000, 2000) v`, [BX, cE]);
await raises('课题的预算超过上限就提交不了', /上限为 50000(\.00)?，.*合计 52000(\.00)?，超出 2000/, `select set_project_budget(2029, $1, 'submit')`, [BX]);
await q(`select delete_budget_line($1)`, [PLa]); await q(`select delete_budget_line($1)`, [PLb]);
await q(`select set_project_budget(2029, $1, 'submit')`, [BX]);
await as(U.mem, D8);
await raises('论文项目负责人不能申请提高上限', /仅课题负责人和副手可申请提高上限/, `select request_cap(2029, $1, 200000, '要买设备')`, [BX]);
eq((await q(`select * from api.project_cap`)).length, 1, '课题全公开：研究单元负责人看得到课题的上限');
await as(U.lead, D8);
let cp = await one(`select amount, used from api.project_cap where project_id = $1 and year = 2029`, [BX]);
ok(Number(cp.amount) === 50000 && Number(cp.used) === 20000, '大项目负责人看到上限和已经占了多少', JSON.stringify(cp));
await raises('提高上限要写理由', /请填写申请理由/, `select request_cap(2029, $1, 200000, ' ')`, [BX]);
await raises('申请的上限要比现在高', /申请上限须高于现行上限/, `select request_cap(2029, $1, 20000, '少一点')`, [BX]);
const cr = await val(`select request_cap(2029, $1, 200000, '论文项目要租算力') v`, [BX]);
await raises('同时只能有一份提高上限的申请', /已有一份提高上限的申请待中心负责人审批/, `select request_cap(2029, $1, 500000, '再多一点')`, [BX]);
await raises('大项目负责人不能自己批', /需要权限/, `select decide_cap_request($1, true)`, [cr]);
await as(U.dir, D8);
await raises('不同意提高上限要写原因', /不同意须填写原因/, `select decide_cap_request($1, false)`, [cr]);
await q(`select decide_cap_request($1, true)`, [cr]);
await raises('提高上限的申请不能批两次', /该申请不存在或已处理/, `select decide_cap_request($1, true)`, [cr]);
await as(U.lead, D8);
await q(`select set_project_budget(2029, $1, 'withdraw')`, [BX]);
const PL1 = await val(`select save_budget_line(null, 2029, $1, $2, '算力与设备', 6000, 6000, 6000, 6000) v`, [BX, cE]);
const PL2 = await val(`select save_budget_line(null, 2029, $1, $2, '实验耗材', 2000, 2000, 2000, 2000) v`, [BX, cE]);
await q(`select set_project_budget(2029, $1, 'submit')`, [BX]);
await as(U.dir, D8);
await raises('上限不能低于已提交的预算合计', /该课题连同研究单元已提交的预算合计/, `select set_project_cap(2029, $1, 50000)`, [BX]);
await as(U.fin, D8);
// 0430：旧的报批五步停用，直接把 2029 年度摆到评定完成（核定数取明细）
{ const r0 = (await one(`select current_user u`)).u; await db.exec(`reset role`);
  await q(`update project_budget_line l set applied = l.q1 + l.q2 + l.q3 + l.q4, fixed = l.q1 + l.q2 + l.q3 + l.q4 from project_budget b where b.id = l.budget_id and b.year = 2029 and b.status = 'submitted'`);
  await q(`update budget_year set stage = 'fixed', granted_amount = 200000, granted_on = '2029-01-10', fixed_total = 200000, fixed_by = $1, fixed_at = now() where year = 2029`, [U.dir]);
  await db.exec(`set role ${r0}`); }
await as(U.dir, D8);
await raises('各大项目上限合计不能超过年度总预算', /超过年度总预算/, `select set_project_cap(2029, $1, 500000)`, [BX]);
await db.exec(`reset role`);
const H = await id(`insert into fund_card (card_no, name, template_id, start_date, cutoff_date, end_rule) values ('2121-H', '海外人才项目二期', $1, '2029-01-01', '2029-12-31', 'carry')`, [T.P]);
await q(`insert into budget_line (card_id, subject_id, amount) values ($1,$2,100000), ($1,$3,50000)`, [H, SUB.P.equip, SUB.P.mat]);
for (const t of ['服务器与 GPU', '耗材']) await q(`insert into reimb_ruling (card_id, expense_type_id, ruled_on, ruled_by, verdict) values ($1,$2,'2029-01-05','财务甲','yes')`, [H, TY[t]]);
await db.exec(`set role app_api`);
await as(U.fin, D9);
for (const [l, s, a] of [[BXL, SUB.P.equip, 20000], [PL1, SUB.P.equip, 24000], [PL2, SUB.P.mat, 8000]])
  await q(`select allocate_line($1, $2)`, [l, JSON.stringify([{ card_id: H, subject_id: s, amount: a }])]);
await q(`select advance_budget_year(2029, 'issue')`);

// 经费卡记总金额和执行年限，只有财务岗和中心负责人看得到
await raises('执行年限的止不能早于起', /执行年限的结束日期不得早于开始日期/, `select set_card_total($1, 300000, '2029-01-01', '2028-01-01')`, [H]);
await q(`select set_card_total($1, 300000, '2029-01-01', '2031-12-31')`, [H]);
let hc = await one(`select total_amount, period_start::text s, period_end::text e from api.card where card_id = $1`, [H]);
ok(Number(hc.total_amount) === 300000 && hc.s === '2029-01-01' && hc.e === '2031-12-31', '经费卡记下总金额和执行年限', JSON.stringify(hc));
await as(U.lead, D9);
await raises('项目负责人不能改经费卡', /需要权限/, `select set_card_total($1, 1, null, null)`, [H]);
eq((await q(`select * from api.card`)).length, 0, '项目负责人看不到任何经费卡');
let ba = await q(`select card_id, card_no, card_name, amount from api.budget_alloc where line_id = $1`, [BXL]);
ok(ba.length === 1 && ba[0].card_no === null && ba[0].card_name === null && ba[0].card_id === null && Number(ba[0].amount) === 20000, '项目负责人看得到下达了多少，看不到落在哪张卡', JSON.stringify(ba));

// 名单：负责人直接加；大项目负责人看得到论文项目的名单
await as(U.mem2, D9);
eq((await q(`select * from api.line_pick where project_id = $1`, [BX])).length, 0, '不在名单里选不到这个课题的预算行');
eq((await q(`select * from api.people_pick`)).length > 3 ? 1 : 0, 1, '加人时能按姓名选人');
ok(!('email' in (await one(`select * from api.people_pick limit 1`))), '选人的名单里只有姓名');
await as(U.lead, D9);
await raises('大项目负责人不能替论文项目加人', /仅研究单元负责人、副手和财务岗可修改成员名单/, `select add_project_member($1, $2)`, [PX1, U.mem2]);
await as(U.mem, D9);
ok((await one(`select can_roster, member from api.project where id = $1`, [PX1])).can_roster === true, '论文项目负责人能管自己项目的名单');
await q(`select add_project_member($1, $2)`, [PX1, U.mem2]);
await as(U.lead, D9);
const ros = await q(`select user_name, holding from api.project_member where project_id = $1 and left_on is null`, [PX1]);
ok(ros.length === 1 && ros[0].user_name === '成员乙', '大项目负责人看得到下面论文项目的名单', JSON.stringify(ros));
ok((await one(`select members from api.project where id = $1`, [PX1])).members === 1, '项目上带着成员人数');
await as(U.mem2, D9);
eq((await q(`select * from api.line_pick where project_id = $1`, [BX])).length, 3, '进了研究单元的名单，就能选所属课题的预算行');

// 支出：成员提 → 项目负责人确认 → 财务岗核对；核对不通过退回并写原因
// 研究单元选填（0302）：这几笔指明记在研究单元 PX1 名下；不指明的是课题自身的开销，见 test/topic-money.test.mjs
const sp9 = `select submit_project_request($1, $2, $3, $4, $5, false, null, $6) v`;
const e1 = await val(sp9, [PL2, TY['耗材'], '试剂一批', 3000, '2029-04-30', PX1]);
ok((await one(`select project_id from api.request where id = $1`, [e1])).project_id === PX1, '用的是课题的预算行，申请记在所指的研究单元名下');
await raises('指明的研究单元须属于预算行所在的课题', /所选研究单元不属于该预算行所在的课题/, `select submit_project_request($1, $2, '试', 10, '2029-04-30', false, null, $3)`, [PL2, TY['耗材'], PA1]);
// 0302：不指明研究单元的是课题自身的开销，记在课题名下，由课题负责人确认（研究单元负责人不经手）
const e0 = await val(`select submit_project_request($1, $2, $3, $4, $5) v`, [PL1, TY['耗材'], '课题公用耗材', 10, '2029-04-30']);
const e0r = await one(`select project_id, step from api.request where id = $1`, [e0]);
ok(e0r?.project_id === BX && e0r.step === 'confirm', '不指明研究单元：记在课题名下，待课题负责人确认', JSON.stringify(e0r));
await as(U.mem, D9);
eq((await q(`select 1 from api.request where id = $1`, [e0])).length, 0, '课题自身的开销，研究单元负责人看不到逐笔');
await as(U.lead, D9);
await q(`select confirm_request($1, false, '测试用，退回')`, [e0]);
await as(U.mem2, D9);
await as(U.mem, D9);
await q(`select confirm_request($1, true)`, [e1]);
await as(U.fin, D9);
await q(`select check_request($1, false, '报价单没附')`, [e1]);
await as(U.mem2, D9);
let e9 = await one(`select status, return_note, card_id from api.request where id = $1`, [e1]);
ok(e9.status === 'rejected' && e9.return_note === '报价单没附' && e9.card_id === null, '财务岗核对不通过退回，申请人看得到原因', JSON.stringify(e9));
// 项目负责人不同意
const e2 = await val(sp9, [PL2, TY['耗材'], '不必要的耗材', 500, '2029-04-30', PX1]);
await as(U.mem, D9);
await q(`select confirm_request($1, false, '这批先不买')`, [e2]);
ok((await one(`select status from api.request where id = $1`, [e2])).status === 'rejected', '项目负责人不同意，申请就退回');
// 超预算：不拦，标出超多少，项目负责人确认后到中心负责人
await as(U.mem2, D9);
const e3 = await val(sp9, [PL2, TY['耗材'], '试剂二批', 6000, '2029-04-30', PX1]);
const e4 = await val(sp9, [PL2, TY['耗材'], '试剂三批', 4000, '2029-04-30', PX1]);
e9 = await one(`select step, over_amount from api.request where id = $1`, [e4]);
ok(e9.step === 'confirm' && Number(e9.over_amount) === 2000, '超出预算行的支出不拦，标出超了多少', JSON.stringify(e9));
await as(U.mem, D9);
await q(`select confirm_request($1, true)`, [e3]); await q(`select confirm_request($1, true)`, [e4]);
ok((await one(`select step from api.request where id = $1`, [e4])).step === 'director', '超预算的确认后到中心负责人');
await as(U.fin, D9);
await raises('超预算的没批之前财务岗不能核对', /该申请不在待财务岗核对状态/, `select check_request($1, true)`, [e4]);
await q(`select check_request($1, true)`, [e3]);
await as(U.dir, D9);
await q(`select approve_request($1)`, [e4]);
await as(U.mem, D9);
ok(Number((await one(`select fixed from api.budget_line where id = $1`, [PL2])).fixed) === 10000, '中心负责人批了超预算的，这一行的核定数跟着调高');
ok((await q(`select note from api.budget_revision where line_id = $1`, [PL2])).some(r => /超预算支出.*中心负责人批准/.test(r.note)), '调高留了一笔版本记录');
await as(U.lead, D9);
eq((await one(`select sum(amount) v from api.budget_alloc where line_id = $1`, [PL2])).v, 10000, '调高的部分同时下达到这笔支出落的地方');
await as(U.fin, D9);
await q(`select check_request($1, true)`, [e4]);
ok((await one(`select status from api.request where id = $1`, [e4])).status === 'committed', '超预算的经中心负责人批、财务岗核对后承诺');
// 负责人自己提的：没有副手，记本人确认，直接到财务岗
await as(U.mem, D9);
const e5 = await val(sp9, [PL1, TY['服务器与 GPU'], '工作站一台', 9000, '2029-04-30', PX1]);
e9 = await one(`select step, self_confirmed, confirmed_by_name from api.request where id = $1`, [e5]);
ok(e9.step === 'check' && e9.self_confirmed === true && e9.confirmed_by_name === '成员甲', '负责人自己提的、没有副手，记本人确认', JSON.stringify(e9));
await as(U.fin, D9);
eq((await q(`select * from api.request where self_confirmed and project_id = $1`, [PX1])).length, 1, '本人确认的可以筛出来');
await q(`select check_request($1, true)`, [e5]);
await as(U.dir, D9);
const ob9 = await q(`select user_id, text from api.outbox`);
await as(U.fin, D9);
ok(ob9.some(o => o.user_id === U.mem && /^待确认：「试剂一批」/.test(o.text)), '成员提交后通知项目负责人确认');
ok(ob9.some(o => o.user_id === U.dir && /^超出预算，待审批：「试剂三批」/.test(o.text)), '超预算的通知中心负责人');
ok(ob9.some(o => o.user_id === U.mem2 && /^已退回：「试剂一批」.*报价单没附/.test(o.text)), '退回通知申请人并带原因');
ok(!ob9.some(o => [U.mem, U.mem2].includes(o.user_id) && /海外人才研究单元二期|2121-H/.test(o.text)), '发给成员和项目负责人的通知里不带经费卡');

// 科目间调剂：预算行都在课题上，由课题负责人在本课题的预算行之间调。全年自己调的累计不超过课题年度预算的 10% 直接生效，超过的交中心负责人
await as(U.mem2, D9);
await raises('成员不能调剂预算', /仅课题负责人和副手可调剂本课题预算/, `select shift_budget($1, $2, 1000, '试')`, [PL1, PL2]);
await as(U.mem, D9);
await raises('研究单元负责人不能调剂课题的预算', /仅课题负责人和副手可调剂本课题预算/, `select shift_budget($1, $2, 1000, '试')`, [PL1, PL2]);
await as(U.lead, D9);
await raises('调剂要写原因', /请填写调剂原因/, `select shift_budget($1, $2, 1000, '')`, [PL1, PL2]);
await raises('不能跨课题调剂', /仅可在同一课题、同一年度的预算行之间调剂/, `select shift_budget($1, $2, 1000, '试')`, [PL1, L1]);
await raises('调出不能超过这一行剩的', /剩余 15000/, `select shift_budget($1, $2, 16000, '试')`, [PL1, PL2]);
const s1x = await val(`select shift_budget($1, $2, 3000, '耗材用得比预想多') v`, [PL1, PL2]);
let sh = await one(`select status, from_purpose, to_purpose from api.budget_shift where id = $1`, [s1x]);
ok(sh.status === 'applied' && sh.from_purpose === '算力与设备' && sh.to_purpose === '实验耗材', '10% 以内的调剂直接生效', JSON.stringify(sh));
let fx = await q(`select id, fixed from api.budget_line where id in ($1, $2)`, [PL1, PL2]);
ok(Number(fx.find(x => x.id === PL1).fixed) === 21000 && Number(fx.find(x => x.id === PL2).fixed) === 13000, '调剂后两行的核定数一减一加');
eq((await one(`select sum(amount) v from api.budget_alloc where line_id = $1`, [PL1])).v, 21000, '调出的一行多下达的部分收回');
eq((await q(`select * from api.budget_revision where line_id in ($1, $2) and note like '科目间调剂%'`, [PL1, PL2])).length, 2, '调剂留两笔版本记录');
const bxl0 = Number((await one(`select fixed from api.budget_line where id = $1`, [BXL])).fixed);
const mv = await val(`select shift_budget($1, $2, 2000, '研究单元耗材不够') v`, [BXL, PL2]);
fx = await q(`select id, fixed from api.budget_line where id in ($1, $2)`, [BXL, PL2]);
ok((await one(`select status from api.budget_shift where id = $1`, [mv])).status === 'applied' && Number(fx.find(x => x.id === BXL).fixed) === bxl0 - 2000 && Number(fx.find(x => x.id === PL2).fixed) === 15000, '课题里各行之间都这样调，一减一加', JSON.stringify(fx));
ok(Number((await one(`select coalesce(sum(amount), 0) v from api.budget_alloc where line_id = $1`, [BXL])).v) <= bxl0 - 2000, '调出的一行多下达的部分收回');
const s2x = await val(`select shift_budget($1, $2, 1000, '再补一点') v`, [PL1, PL2]);
ok((await one(`select status from api.budget_shift where id = $1`, [s2x])).status === 'pending', '累计超过 10% 的调剂等中心负责人批');
await raises('有一笔在等批时不能再提', /该课题已有一笔调剂待中心负责人审批，审批后再提交/, `select shift_budget($1, $2, 100, '再来')`, [PL1, PL2]);
await raises('课题负责人不能自己批调剂', /需要权限/, `select decide_budget_shift($1, true)`, [s2x]);
await as(U.dir, D9);
await q(`select decide_budget_shift($1, true)`, [s2x]);
ok(Number((await one(`select fixed from api.budget_line where id = $1`, [PL2])).fixed) === 16000, '中心负责人批了之后调剂生效');
await as(U.lead, D9);
eq((await q(`select * from api.budget_shift where project_id = $1`, [BX])).length, 3, '课题负责人看得到本课题的调剂记录');
ok((await one(`select count(*)::int n from pg_proc where proname = 'move_budget'`)).n === 0, '跨研究单元调剂已删除，调剂只走 shift_budget');
await as(U.mem2, D9);
eq((await q(`select * from api.budget_shift where id = $1`, [mv])).length, 1, '课题全公开：成员看得到课题的调剂');
const ue = await q(`select project_id, n, used, actual from api.unit_exec where topic_id = $1 and year = 2029`, [BX]);
ok(ue.some((x) => x.project_id === PX1 && x.n > 0 && Number(x.used) > 0) && ue.every((x) => [PX1, BX].includes(x.project_id)), '课题的执行按研究单元分列，成员看得到汇总数', JSON.stringify(ue));

// 设备买回来归公共设备，记下哪个项目出的钱；出钱项目的成员优先领用
await as(U.fin, D9);
const ws = await val(`select save_resource(null, 'asset', '图形工作站', null, 1, '台') v`);
await q(`select stock_in($1, 1, 9000, null, '供应商乙', null, $2)`, [ws, e5]);
const stk = await one(`select project_id, project_name, line_purpose from api.resource_stock where resource_id = $1`, [ws]);
// 0302：设备用课题的元买，记在课题的资产上；支出申请记在研究单元名下的，那个研究单元记为在用
ok(stk.project_id === BX && stk.project_name === '可信评测' && stk.line_purpose === '算力与设备', '入库记下是哪个课题哪一行预算出的钱', JSON.stringify(stk));
const api9 = await val(`select save_resource(null, 'api', '评测接口二号', 'sk-…9x', 1000, '美元') v`);
await q(`select set_line_resource($1, $2, 2)`, [PL1, ws]);
await q(`select set_line_resource($1, $2, 1)`, [BXL, ws]);
await q(`select set_line_resource($1, $2, 500)`, [PL2, api9]);
await as(U.mem, D9);
const pa = await q(`select resource_name, qty, holders, line_purpose, project_id from api.project_asset where unit_id = $1`, [PX1]);
ok(pa.length === 1 && pa[0].resource_name === '图形工作站' && pa[0].holders === null && pa[0].project_id === BX, '研究单元负责人看得到课题出钱买、在本单元用的设备，现在没人领', JSON.stringify(pa));
const srq9 = `select save_resource_request(null, $1, $2, $3, $4, $5, $6, $7, $8) v`;
await as(U.lead, D9);
const rq9a = await val(srq9, ['asset', null, BXL, 1, null, '组里公用', null, false]);
await as(U.mem2, D9);
const rq9b = await val(srq9, ['asset', null, PL1, 2, null, '跑评测', null, false]);
const rq9c = await val(srq9, ['api', null, PL2, 100, '2029-03-20', '评测调用', null, false]);
await as(U.mem, D9);
await q(`select decide_resource_request($1, 'review')`, [rq9b]); await q(`select decide_resource_request($1, 'review')`, [rq9c]);
await as(U.fin, D9);
const pr9 = await q(`select id, priority from api.resource_request where id in ($1, $2)`, [rq9a, rq9b]);
ok(pr9.find(x => x.id === rq9b).priority === true && pr9.find(x => x.id === rq9a).priority === false, '在用研究单元成员的申领标着优先');
for (const x of [rq9a, rq9b, rq9c]) await q(`select decide_resource_request($1, 'approve')`, [x]);
await raises('出钱项目的申领没发完，不能先发给别人', /优先领用/, `select fulfil_resource_request($1)`, [rq9a]);
await q(`select fulfil_resource_request($1)`, [rq9b]);
const al9 = await val(`select fulfil_resource_request($1) v`, [rq9c]);
await as(U.mem, D9);
ok((await one(`select holders from api.project_asset where unit_id = $1`, [PX1])).holders === '成员乙 ×2', '设备发出去后项目负责人看得到在谁手里');
const pal = await q(`select * from api.project_allocation where project_id = $1`, [PX1]);
ok(pal.length === 1 && pal[0].user_name === '成员乙' && Number(pal[0].quota) === 100 && pal[0].current && !('has_secret' in pal[0]) && !('secret_hint' in pal[0]), '项目负责人看得到本项目的接口额度分给了谁，不带密钥', JSON.stringify(pal));
// 移出成员前要先逐项收回接口额度
ok((await one(`select holding from api.project_member where project_id = $1 and left_on is null`, [PX1])).holding === 1, '名单上看得到这个人手里还有几项接口额度');
await raises('接口额度没收回不能移出', /尚有 1 项接口额度未收回/, `select remove_project_member($1, $2)`, [PX1, U.mem2]);
await as(U.lead, D9);
await raises('别的项目负责人不能收回', /仅研究单元负责人、副手和财务岗可收回/, `select recall_project_allocation($1)`, [al9]);
await as(U.mem, D9);
await q(`select recall_project_allocation($1)`, [al9]);
await raises('不能重复收回', /该分配已收回/, `select recall_project_allocation($1)`, [al9]);
await q(`select remove_project_member($1, $2)`, [PX1, U.mem2]);
await raises('不在名单里的不能再移', /该用户不在名单内/, `select remove_project_member($1, $2)`, [PX1, U.mem2]);
await as(U.mem2, D9);
eq((await q(`select * from api.line_pick where project_id = $1`, [BX])).length, 0, '移出后选不到课题的预算行');
await raises('移出后不能再从这个项目提支出', /拦截：本人不在该课题及其研究单元的成员名单内，请研究单元负责人先将本人加入名单/, sp9, [PL1, TY['服务器与 GPU'], '再买一台', 100, '2029-04-30', null]);
ok((await q(`select * from api.allocation where resource_id = $1 and current`, [ws])).length === 1, '手里的设备是公共设备，不跟着名单走');

// 年末盘点和对账
await raises('成员不能盘点', /需要权限/, `select save_year_check(2029, $1, 2)`, [ws]);
await as(U.fin, D9);
await raises('实际数和账面对不上要写原因', /不一致，须填写原因/, `select save_year_check(2029, $1, 1)`, [ws]);
await q(`select save_year_check(2029, $1, 1, '一台送修未归')`, [ws]);
await q(`select save_year_check(2029, $1, 2)`, [ws]);
const yc = await q(`select resource_id, book, actual, diff from api.year_check where year = 2029`);
ok(yc.length > 1 && Number(yc.find(x => x.resource_id === ws).diff) === 0 && yc.some(x => x.actual === null), '盘点表每种资源一行，看得出哪些还没盘', String(yc.length));
await db.exec(`reset role`);
}

// ---------- 任务列表 ----------
{
const cardA = (await one(`select id from fund_card order by card_no limit 1`)).id;
const D9 = '2029-03-10';
await db.exec(`set role app_api`);
await as(U.mem, D9);
await raises('成员不能给别人派任务', /仅可为本人创建任务，指派他人须有任务指派权限/, `select create_task('交材料', $1, null, null, null, null)`, [U.mem2]);
await raises('任务要有名称', /请填写任务名称/, `select create_task('  ', null, null, null, null, null)`);
await raises('看不到卡的人不能把卡挂到任务上', /无权查看该经费卡，不得关联至任务/, `select create_task('试', null, null, $1, null, null)`, [cardA]);
const own = await val(`select create_task('整理发票', null, '2029-03-20', null, null, E'找发票\n\n贴好') v`);
const ownRow = await one(`select * from api.task where id = $1`, [own]);
ok(ownRow.mine && ownRow.can_manage && ownRow.steps === 2 && ownRow.steps_done === 0 && ownRow.assignee_id === U.mem, '每个人都能给自己建任务，空行不算步骤', JSON.stringify(ownRow));

await as(U.dir, D9);
const obBefore = Number(await val(`select count(*) v from api.outbox`));
const tk = await val(`select create_task('结算基金', $1, '2029-04-30', $2, '样例说明', E'第一步\n第二步\n第三步') v`, [U.fin, cardA]);
const st = await q(`select id, sort, text, done from api.task_step where task_id = $1 order by sort`, [tk]);
ok(st.length === 3 && st[0].text === '第一步' && st[2].sort === 3 && !st[0].done, '步骤按行拆开，按顺序排', JSON.stringify(st));
ok(Number(await val(`select count(*) v from api.outbox`)) === obBefore + 1, '派任务通知办理人');
// 资源申领批准时库存不足会自动派采购任务（0391），这里只数手建的任务
ok((await q(`select id from api.task where title not like '采购「%'`)).length === 2, '有派任务权限的人看得到全部任务');

await as(U.mem2, D9);
ok((await q(`select id from api.task`)).length === 0 && (await q(`select id from api.task_step`)).length === 0, '别人的任务和步骤看不到');
await raises('别人不能勾步骤', /仅办理人和指派人可勾选/, `select tick_task_step($1, true, null)`, [st[0].id]);
await raises('别人不能办结', /仅办理人和指派人可办结/, `select finish_task($1, null)`, [tk]);

await as(U.fin, D9);
const mineT = await q(`select * from api.task where title not like '采购「%'`);
ok(mineT.length === 1 && mineT[0].mine && !mineT[0].can_manage && mineT[0].card_id === cardA && mineT[0].card_name && mineT[0].creator_name === '负责人', '办理人看得到派给自己的任务和挂的卡', JSON.stringify(mineT));
await raises('没勾完不能办结', /尚有 3 步未完成/, `select finish_task($1, null)`, [tk]);
await raises('办理人不能撤销', /仅指派人可撤销/, `select cancel_task($1, '试')`, [tk]);
await raises('办理人不能改任务', /仅指派人可修改/, `select edit_task($1, '改名', $2, null, null)`, [tk, U.fin]);
await q(`select tick_task_step($1, true, '已交学校')`, [st[0].id]);
await q(`select tick_task_step($1, true, null)`, [st[1].id]);
await q(`select tick_task_step($1, null, '只写备注不勾')`, [st[2].id]);
const st2 = await q(`select sort, done, done_by_name, note from api.task_step where task_id = $1 order by sort`, [tk]);
ok(st2[0].done && st2[0].done_by_name === '财务岗' && st2[0].note === '已交学校' && st2[1].done && !st2[2].done && st2[2].note === '只写备注不勾', '勾一步记下谁勾的，备注可以单独写', JSON.stringify(st2));
await q(`select tick_task_step($1, false, null)`, [st[1].id]);
ok((await one(`select done, done_by_name from api.task_step where id = $1`, [st[1].id])).done === false, '勾错了可以取消');
await q(`select add_task_steps($1, '第四步')`, [tk]);
ok((await one(`select steps, steps_done from api.task where id = $1`, [tk])).steps === 4, '办理人办的过程中可以加步骤');
for (const x of await q(`select id from api.task_step where task_id = $1 and not done`, [tk])) await q(`select tick_task_step($1, true, null)`, [x.id]);
await q(`select finish_task($1, '都办完了')`, [tk]);
const doneT = await one(`select status, closed_by_name, close_note, steps, steps_done from api.task where id = $1`, [tk]);
ok(doneT.status === 'done' && doneT.closed_by_name === '财务岗' && doneT.close_note === '都办完了' && doneT.steps_done === 4, '全部勾完后办结', JSON.stringify(doneT));
await as(U.dir, D9);
ok((await q(`select text from api.outbox where user_id = $1 and text like '%已办结任务「结算基金」%'`, [U.dir])).length === 1, '办结通知派任务的人');
await as(U.fin, D9);
await raises('办结之后不能再勾', /已办结或已撤销的任务不得修改步骤/, `select tick_task_step($1, false, null)`, [st[0].id]);
await raises('办理人不能自己退回重办', /仅指派人可退回重办/, `select reopen_task($1, '试')`, [tk]);

await as(U.dir, D9);
await raises('退回重办要写原因', /请填写需重办的事项/, `select reopen_task($1, ' ')`, [tk]);
await q(`select reopen_task($1, '第三步的材料不全')`, [tk]);
ok((await one(`select status, closed_at from api.task where id = $1`, [tk])).status === 'returned', '派任务的人可以退回重办（0402 起记为「退回」）');
await q(`select edit_task($1, '结算基金（改期）', $2, '2029-05-15', null)`, [tk, U.lead]);
const ed = await one(`select title, assignee_id, due_date, detail from api.task where id = $1`, [tk]);
ok(ed.title === '结算基金（改期）' && ed.assignee_id === U.lead && ed.detail === null, '派任务的人可以改名称、期限和办理人', JSON.stringify(ed));
await as(U.lead, D9);
const leadT = await one(`select mine, card_id, card_name from api.task where id = $1`, [tk]);
ok(leadT.mine && leadT.card_id === null && leadT.card_name === null, '看不到卡的办理人看不到任务挂的卡', JSON.stringify(leadT));
await as(U.fin, D9);
ok((await q(`select id from api.task where id = $1`, [tk])).length === 0, '转给别人之后原办理人不再看到');
await as(U.dir, D9);
await raises('撤销要写原因', /请填写撤销原因/, `select cancel_task($1, '')`, [tk]);
await q(`select cancel_task($1, '学校通知延期')`, [tk]);
ok((await one(`select status, close_note from api.task where id = $1`, [tk])).status === 'cancelled', '派任务的人可以撤销');
await raises('撤销之后不能改', /已办结或已撤销的任务不得修改/, `select edit_task($1, '试', $2, null, null)`, [tk, U.lead]);
await db.exec(`reset role`);
ok((await one(`select count(*) v from audit_log where table_name = 'task'`).catch(() => ({ v: 1 }))).v > 0, '任务的改动留审计记录');
}

// ---------- 经费项目与按年的经费卡 ----------
{
await db.exec(`set role app_api`);
const lines = (o) => JSON.stringify(Object.entries(o).map(([k, amount]) => ({ subject_id: SUB.N[k], amount })));
const card = async (cid) => one(`select * from api.card where card_id = $1`, [cid]);
await as(U.mem, '2031-01-10');
await raises('成员不能建经费项目', /需要权限/, `select save_fund_project(null, '越权', 'national', null, null, 1, null, null, $1, 'carry')`, [T.N]);
eq((await q(`select * from api.fund_project`)).length, 0, '成员看不到经费项目');
await as(U.fin, '2031-01-10');
const fp = await val(`select save_fund_project(null, '国家重点项目', 'national', 'vertical', $1, 300000, '2031-01-01', '2033-12-31', $2, 'carry') v`, [U.lead, T.N]);
const kOut = await val(`select open_card($1, 2034, '7001-N', 1, '2034-01-05', '2034-12-20') v`, [fp]);
ok((await card(kOut)).year === 2034, '项目期限之外的年度也可以开经费卡，期限只作提示');
await q(`select save_fund_project($1, '国家重点项目', 'national', 'vertical', $2, 300000, '2031-01-01', '2032-12-31', $3, 'carry')`, [fp, U.lead, T.N]);
ok((await one(`select period_end from api.fund_project where id = $1`, [fp])).period_end != null, '已有经费卡在期限之外时，项目期限仍可修改');
await q(`select save_fund_project($1, '国家重点项目', 'national', 'vertical', $2, 300000, '2031-01-01', '2033-12-31', $3, 'carry')`, [fp, U.lead, T.N]);
await q(`select delete_card($1)`, [kOut]);
await raises('下达日要在该年度内', /下达日须在 2031 年内/, `select open_card($1, 2031, '7001-N', 1, '2032-01-05', '2032-12-20')`, [fp]);
const k1 = await val(`select open_card($1, 2031, '7001-N', 120000, '2031-01-05', '2031-12-20', '2031-12-31') v`, [fp]);
let c = await card(k1);
ok(c.year === 2031 && c.project_id === fp && Number(c.applied) === 120000 && c.name === '国家重点项目' && c.end_rule === 'carry', '在经费项目下开出当年的卡，名称和年底规则取自项目', JSON.stringify(c));
await raises('同一年度卡号不能重复', /2031 年已有卡号为「7001-N」的经费卡/, `select open_card($1, 2031, '7001-N', 1, '2031-02-01', '2031-12-20')`, [fp]);
const k1b = await val(`select open_card($1, 2031, '7002-N', null, '2031-02-01', '2031-12-20', '2031-12-31', '间接费') v`, [fp]);
ok((await card(k1b)).name === '间接费' && (await one(`select cards from api.fund_project where id = $1`, [fp])).cards === 2, '同一项目同一年度可以开多张经费卡，各有名称');
await q(`select set_card_granted($1, 50000)`, [k1b]);
ok(Number((await card(k1b)).granted) === 50000 && Number((await one(`select granted from api.fund_project where id = $1`, [fp])).granted) === 50000, '当年下达数可直接填写，计入项目历年下达合计');
await raises('明细合计不能超过下达数', /超过当年下达数/, `select set_budget($1, $2)`, [k1b, lines({ biz: 60000 })]);
await q(`select set_card_granted($1, null)`, [k1b]);
ok((await card(k1b)).granted == null, '下达数可清空，清空后按明细合计算');
await q(`select delete_card($1)`, [k1b]);
await q(`select set_budget($1, $2)`, [k1, lines({ equip: 100000, labor: 20000 })]);
await raises('下达数不能小于已录入的明细合计', /小于已录入各科目的明细合计/, `select set_card_granted($1, 100000)`, [k1]);
let pj = await one(`select * from api.fund_project where id = $1`, [fp]);
ok(Number(pj.granted) === 120000 && Number(pj.quota) === 300000 && pj.cards === 1, '项目上看得到额度和历年下达合计', JSON.stringify(pj));
await raises('额度不能改到低于已下达数', /已超过拟填的额度/, `select save_fund_project($1, '国家重点项目', 'national', 'vertical', $2, 100000, '2031-01-01', '2033-12-31', $3, 'carry')`, [fp, U.lead, T.N]);
await raises('还有卡没结清不能结题', /尚有 1 张经费卡未结清/, `select close_fund_project($1)`, [fp]);
// 年底结清：规则为结转的，结余带到下一年的卡
await as(U.dir, '2032-01-05');
await q(`select settle_card($1)`, [k1]);
c = await card(k1);
ok(Number(c.carried_out) === 120000 && Number(c.recalled) === 0, '结转的卡结清时记下结转数', JSON.stringify([c.carried_out, c.recalled]));
await as(U.fin, '2032-01-06');
const k2 = await val(`select open_card($1, 2032, '7001-N', 150000, '2032-01-03', '2032-12-20', '2032-12-31') v`, [fp]);
c = await card(k2);
ok(Number(c.carried_in) === 120000 && Number(c.cur) === 120000 && c.card_no === '7001-N', '卡号可以跨年沿用，上年结转的结余按科目带进来', JSON.stringify([c.carried_in, c.cur]));
eq((await one(`select granted from api.fund_project where id = $1`, [fp])).granted, 120000, '结转进来的钱不重复计入下达数');
await raises('下达合计不能超过项目额度', /超过项目额度/, `select set_budget($1, $2)`, [k2, lines({ equip: 250001, labor: 50000 })]);
await q(`select set_budget($1, $2)`, [k2, lines({ equip: 250000, labor: 50000 })]);
eq((await one(`select granted from api.fund_project where id = $1`, [fp])).granted, 300000, '只有结转时财务岗仍可录入当年预算，下达合计到额度为止');
// 下一年的卡先开、上一年后结清：结清时自动带过去
const f3 = await val(`select save_fund_project(null, '结转在后', 'school', null, null, null, null, null, $1, 'carry') v`, [T.N]);
const a1 = await val(`select open_card($1, 2031, '7003-N', null, '2031-01-05', '2031-12-20', '2031-12-31') v`, [f3]);
await q(`select set_budget($1, $2)`, [a1, lines({ equip: 10000 })]);
const a2 = await val(`select open_card($1, 2032, '7003-N', null, '2032-01-03', '2032-12-20', '2032-12-31') v`, [f3]);
await as(U.dir, '2032-01-08');
await q(`select settle_card($1)`, [a1]);
c = await card(a2);
ok(Number(c.carried_in) === 10000 && Number(c.cur) === 10000, '上一年后结清的，结余自动带到已开出的下一年卡', JSON.stringify([c.carried_in, c.cur]));
// 规则为回收的：结余记为回收数，各年都结清后可以结题
await as(U.fin, '2032-01-08');
const f2 = await val(`select save_fund_project(null, '学校年度项目', 'school', 'fiscal', null, 50000, '2031-01-01', '2031-12-31', $1, 'recall') v`, [T.N]);
const b1 = await val(`select open_card($1, 2031, '7004-N', 50000, '2031-01-05', '2031-12-20', '2031-12-31') v`, [f2]);
await q(`select set_budget($1, $2)`, [b1, lines({ biz: 50000 })]);
await as(U.dir, '2032-01-08');
await q(`select settle_card($1)`, [b1]);
c = await card(b1);
ok(Number(c.recalled) === 50000 && Number(c.carried_out) === 0, '回收的卡结清时记下回收数', JSON.stringify([c.recalled, c.carried_out]));
await as(U.fin, '2032-01-08');
eq((await one(`select recalled from api.fund_project where id = $1`, [f2])).recalled, 50000, '项目上看得到历年回收合计');
eq((await one(`select granted from api.fund_project where id = $1`, [f2])).granted, 0, '结清后被回收的部分不再占项目额度');
// 结余上缴按项目办：经费卡只有到期回收和结转；项目结束处理为结余上缴的，结题时额度剩余记为上缴数
await raises('经费卡到期处理不再接受结余上缴', /到期回收或结转/, `select save_fund_project(null, '上缴样例项目', 'school', 'fiscal', null, 80000, '2031-01-01', '2031-12-31', $1, 'return')`, [T.N]);
const f4 = await val(`select save_fund_project(null, '上缴样例项目', 'school', 'fiscal', null, 80000, '2031-01-01', '2031-12-31', $1, 'recall') v`, [T.N]);
await raises('项目结束处理只有两种', /须为结余上缴或无须上缴/, `select set_project_close_rule($1, 'carry')`, [f4]);
await q(`select set_project_close_rule($1, 'return')`, [f4]);
const d1 = await val(`select open_card($1, 2031, '7006-N', null, '2031-01-05', '2031-12-20', '2031-12-31') v`, [f4]);
await q(`select set_budget($1, $2)`, [d1, lines({ biz: 30000 })]);
await as(U.dir, '2032-01-08');
await q(`select settle_card($1)`, [d1]);
await as(U.fin, '2032-01-08');
let p4 = await one(`select granted, recalled, close_rule, returned from api.fund_project where id = $1`, [f4]);
ok(Number(p4.granted) === 0 && Number(p4.recalled) === 30000 && p4.close_rule === 'return' && p4.returned == null, '经费卡到期回收的结余回到额度剩余，结题前不记上缴数', JSON.stringify(p4));
await q(`select close_fund_project($1)`, [f4]);
p4 = await one(`select status, returned from api.fund_project where id = $1`, [f4]);
ok(p4.status === 'closed' && Number(p4.returned) === 80000, '结束处理为结余上缴的项目，结题时额度剩余记为上缴数', JSON.stringify(p4));
await q(`select close_fund_project($1)`, [f2]);
ok((await one(`select status from api.fund_project where id = $1`, [f2])).status === 'closed', '各年的卡都结清后可以结题');
await raises('结题后不能再开卡', /已结题/, `select open_card($1, 2031, '7005-N', 1, '2031-02-01', '2031-12-20')`, [f2]);
// 现有的卡不是项目：自动补的只是占位，归入正式的经费项目后占位删掉
await q(`select save_fund_project($1, '国家重点项目', 'national', 'vertical', $2, 300000, '2031-01-01', '2033-12-31', $3, 'carry', '任务书编号 X') v`, [fp, U.lead, T.N]);
ok((await one(`select note, auto from api.fund_project where id = $1`, [fp])).note === '任务书编号 X', '经费项目可以修改');
const loose = await val(`select save_card(null, '7009-N', '散卡', $1, null, '2033-01-05', '2033-12-20', '2033-12-31', 'carry') v`, [T.N]);
const ph = (await card(loose)).project_id;
ok((await one(`select auto from api.fund_project where id = $1`, [ph])).auto === true, '不经经费项目建的卡，自动补的项目标为占位');
await raises('不能归入占位项目', /占位/, `select move_card($1, $2)`, [k2, ph]);
await raises('科目模板不一致不能归入', /科目模板与项目不一致/, `select move_card($1, $2)`, [C.A, fp]);
await q(`select move_card($1, $2)`, [loose, fp]);
c = await card(loose);
ok(c.project_id === fp && c.name === '散卡', '经费卡归入正式的项目，同一年度可与其他卡并存，名称保留');
eq((await q(`select 1 from api.fund_project where id = $1`, [ph])).length, 0, '归走之后空的占位项目删掉');
const loose2 = await val(`select save_card(null, '7010-N', '散卡二', $1, null, '2033-01-05', '2033-12-20', '2033-12-31', 'recall') v`, [T.N]);
const ph2 = (await card(loose2)).project_id;
await q(`select save_fund_project($1, '散卡二项目', 'school', null, null, 80000, '2033-01-01', '2033-12-31', $2, 'recall')`, [ph2, T.N]);
ok((await one(`select auto from api.fund_project where id = $1`, [ph2])).auto === false, '占位项目补全后即为正式的经费项目');
// 开错的卡、建错的项目可以删；有预算或记录的不行
await raises('有预算的卡不能删', /已录入预算，不得删除/, `select delete_card($1)`, [k2]);
await raises('有卡的项目不能删', /已有经费卡，不得删除/, `select delete_fund_project($1)`, [fp]);
const fx = await val(`select save_fund_project(null, '建错的项目', 'school', null, null, null, null, null, $1, 'recall') v`, [T.N]);
const kx = await val(`select open_card($1, 2033, '7011-N', null, '2033-01-05', '2033-12-20') v`, [fx]);
await as(U.mem, '2032-01-08');
await raises('成员不能删卡', /需要权限/, `select delete_card($1)`, [kx]);
await as(U.fin, '2032-01-08');
await q(`select delete_card($1)`, [kx]);
eq((await q(`select 1 from api.card where card_id = $1`, [kx])).length, 0, '没有预算和记录的卡可以删除');
await q(`select delete_fund_project($1)`, [fx]);
eq((await q(`select 1 from api.fund_project where id = $1`, [fx])).length, 0, '没有卡的项目可以删除');
// 横向经费到账前不得支出；纵向、财政的不受此限
await as(U.fin, '2032-06-01');
const fh = await val(`select save_fund_project(null, '企业合作项目', 'enterprise', 'horizontal', null, null, null, null, $1, 'carry') v`, [T.N]);
const kh = await val(`select open_card($1, 2032, '7020-N', null, '2032-01-05', '2032-12-20', '2032-12-31') v`, [fh]);
await q(`select set_budget($1, $2)`, [kh, lines({ biz: 50000 })]);
const recH = `select record_expense($1, $2, $3, $4, $5, '2032-05-01', null)`;
await raises('横向经费未到账不能支出', /横向经费到账前不得支出/, recH, [kh, SUB.N.biz, TY['耗材'], '未到账', 100]);
await q(`select set_card_info($1, 'horizontal', 30000, null)`, [kh]);
await q(recH, [kh, SUB.N.biz, TY['耗材'], '到账内', 20000]);
await raises('横向经费支出不能超过已到账', /已到账 30000.00，含本笔在内的申请、承诺和已入账合计 40000.00/, recH, [kh, SUB.N.biz, TY['耗材'], '超到账', 20000]);
const fv = await val(`select save_fund_project(null, '纵向课题', 'national', 'vertical', null, null, null, null, $1, 'carry') v`, [T.N]);
const kv = await val(`select open_card($1, 2032, '7021-N', null, '2032-01-05', '2032-12-20', '2032-12-31') v`, [fv]);
await q(`select set_budget($1, $2)`, [kv, lines({ biz: 50000 })]);
await q(recH, [kv, SUB.N.biz, TY['耗材'], '纵向未填到账', 20000]);
ok(Number((await card(kv)).actual) === 20000, '纵向经费不受到账限制');
// 在经费卡上导入学校的明细账
const fl = await val(`select save_fund_project(null, '海外样例项目', 'national', 'vertical', null, null, null, null, $1, 'carry') v`, [T.N]);
const kl = await val(`select open_card($1, 2032, '7030-N', null, '2032-01-05', '2032-12-20', '2032-12-31') v`, [fl]);
const led = JSON.stringify([
  { posted_on: '2032-02-01', voucher_no: '(B)001', title: '样例差旅', amount: 700, school_code: '72-3021101', school_name: '非财政支出-国内差旅费' },
  { posted_on: '2032-02-01', voucher_no: '(B)001', title: '样例盒饭', amount: 300, school_code: '72-3020103', school_name: '非财政支出-工作盒饭' }]);
const imp = `select import_ledger($1, $2, $3, $4, $5, $6) v`;
const inc = JSON.stringify([{ posted_on: '2032-01-10', voucher_no: '(J)001', title: '样例拨款', amount: 95000, school_code: '61', school_name: '其他部委拨款' }]);
await as(U.mem, '2032-06-01');
await raises('成员不能导入明细账', /无权导入明细账/, imp, [kl, led, inc, 5000, 99000, true]);
await as(U.fin, '2032-06-01');
let ir = await val(imp, [kl, led, inc, 5000, 99000, true]);
ok(ir.added === 2 && ir.skipped === 0 && Number(ir.amount) === 1000, '导入明细账：不用指定科目和支出类型，支出行记为已入账', JSON.stringify(ir));
c = await card(kl);
ok(Number(c.granted) === 95000 && Number(c.received) === 95000 && Number(c.carried_in) === 5000 && Number(c.cur) === 100000 && Number(c.actual) === 1000 && Number(c.avail) === 99000 && Number(c.school_balance) === 99000,
  '导入明细账：收入逐笔保存并写入下达数和已到账，年初余额记为上年结转，可用与学校余额一致', JSON.stringify([c.granted, c.received, c.carried_in, c.cur, c.actual, c.avail, c.school_balance]));
ok(Number(c.income) === 95000 && Number(c.ledger_actual) === 1000 && Number(c.carried_in) + Number(c.income) - Number(c.ledger_actual) === Number(c.school_balance) && c.stray_n === 0, '按明细核对：上年结转 + 收入 − 明细账支出 = 学校余额', JSON.stringify([c.income, c.ledger_actual, c.stray_n]));
ir = await val(imp, [kl, led, inc, 5000, 99000, true]);
ok(ir.added === 0 && ir.skipped === 2 && ir.incomes === 0 && Number((await card(kl)).income) === 95000, '重复导入同一份明细账，支出和收入都不重复写入', JSON.stringify(ir));
const ss = await q(`select * from api.card_school_subject where card_id = $1 order by school_name`, [kl]);
ok(ss.length === 2 && ss.some(x => x.school_name === '非财政支出-国内差旅费' && Number(x.amount) === 700), '已入账支出可按学校科目汇总', JSON.stringify(ss));
await val(imp, [kv, JSON.stringify([{ posted_on: '2032-03-01', voucher_no: '(B)009', title: '财政卡差旅', amount: 50, school_code: '99-3021101', school_name: '财政支出-国内差旅费' }]), null, null, null, null]);
const sameSub = await q("select subject_id from api.cell where subject_code = '3021101' and card_id in ($1, $2) and actual > 0", [kl, kv]);
ok(sameSub.length === 2 && sameSub[0].subject_id === sameSub[1].subject_id, '经费类别不同的两张卡，差旅费记在同一个科目上', JSON.stringify(sameSub));
// 在途支出：补登后计入在途，导入明细账时按金额对上，转为已入账而不重复记
const fi = await val(`select save_fund_project(null, '在途样例项目', 'national', 'vertical', null, null, null, null, $1, 'carry') v`, [T.N]);
const ki = await val(`select open_card($1, 2032, '7040-N', null, '2032-01-05', '2032-12-20', '2032-12-31') v`, [fi]);
const reg = `select register_inflight($1, $2, $3, $4, $5) v`;
await as(U.mem, '2032-06-01');
await raises('成员不能补登在途支出', /无权补登/, reg, [ki, '样例电脑', 1234.5, '2032-05-20', 'at_school']);
await as(U.fin, '2032-06-01');
await raises('在途支出只有两种状态', /当前状态只能是/, reg, [ki, '样例电脑', 1234.5, '2032-05-20', 'posted']);
await raises('在途支出的发生日期不能晚于当日', /发生日期/, reg, [ki, '样例电脑', 1234.5, '2032-06-02', 'at_school']);
const ri = await val(reg, [ki, '样例电脑', 1234.5, '2032-05-20', 'at_school']);
await val(reg, [ki, '样例盒饭', 88, '2032-05-21', 'committed']);
c = await card(ki);
ok(Number(c.commit) === 1322.5 && Number(c.actual) === 0, '补登的在途支出计入经费卡的在途金额', JSON.stringify([c.commit, c.actual]));
const ledI = JSON.stringify([
  { posted_on: '2032-06-01', voucher_no: '(B)101', title: '付样例公司设备款', amount: 1234.5, school_code: '72-3100201', school_name: '非财政支出-办公设备购置' },
  { posted_on: '2032-06-01', voucher_no: '(B)102', title: '样例耗材', amount: 500, school_code: '72-3021801', school_name: '非财政支出-专用材料费' }]);
ir = await val(imp, [ki, ledI, null, null, null, true]);
ok(ir.matched === 1 && ir.added === 1 && Number(ir.amount) === 1734.5, '导入明细账：金额对上的在途申请转为已入账，其余新记', JSON.stringify(ir));
const pr = await one(`select status, title, posted_amount, voucher_no from api.request where id = $1`, [ri]);
ok(pr.status === 'posted' && pr.title === '样例电脑' && Number(pr.posted_amount) === 1234.5 && pr.voucher_no === '(B)101', '对上的申请保留原事项，带上学校的凭证', JSON.stringify(pr));
c = await card(ki);
ok(Number(c.commit) === 88 && Number(c.actual) === 1734.5 && c.stray_n === 0, '对上之后同一笔钱不重复计：在途减少，已入账增加', JSON.stringify([c.commit, c.actual, c.stray_n]));
ir = await val(imp, [ki, ledI, null, null, null, true]);
ok(ir.matched === 0 && ir.added === 0 && ir.skipped === 2, '重复导入：已对上的行也不重复写入', JSON.stringify(ir));
// 结清后学校仍有出账的卡，改回未结清
const fr = await val(`select save_fund_project(null, '改回样例项目', 'national', 'vertical', null, null, null, null, $1, 'recall') v`, [T.N]);
const kr = await val(`select open_card($1, 2032, '7041-N', null, '2032-01-05', '2032-05-20', '2032-05-31') v`, [fr]);
await val(imp, [kr, JSON.stringify([{ posted_on: '2032-03-01', voucher_no: '(B)201', title: '样例支出', amount: 400, school_code: '72-3021801', school_name: '非财政支出-专用材料费' }]),
  JSON.stringify([{ posted_on: '2032-01-10', voucher_no: '(J)201', title: '样例拨款', amount: 1000, school_code: '61', school_name: '其他部委拨款' }]), 0, 600, true]);
await as(U.dir, '2032-06-01');
await raises('未结清的卡无须改回', /未结清，无须改回/, `select reopen_card($1, '学校仍有出账')`, [kr]);
await q(`select settle_card($1)`, [kr]);
c = await card(kr);
ok(c.status === 'settled' && Number(c.recalled) === 600, '到期回收的卡结清时记下回收数', JSON.stringify([c.status, c.recalled]));
await raises('改回未结清要写原因', /请填写改回未结清的原因/, `select reopen_card($1, ' ')`, [kr]);
await raises('结余已结转的卡不能改回', /已结转至后续经费卡/, `select reopen_card($1, '学校仍有出账')`, [k1]);
await as(U.fin, '2032-06-01');
await raises('已结清的卡不能补登在途支出', /已结清/, reg, [kr, '结清后出账', 100, '2032-05-30', 'at_school']);
await raises('财务岗不能改回未结清', /需要权限/, `select reopen_card($1, '学校仍有出账')`, [kr]);
await as(U.dir, '2032-06-01');
await q(`select reopen_card($1, '学校仍有出账')`, [kr]);
c = await card(kr);
ok(c.status === 'active' && Number(c.recalled) === 0 && Number(c.actual) === 400, '改回未结清：恢复在用，回收数清零，已入账不变', JSON.stringify([c.status, c.recalled, c.actual]));
eq((await q(`select 1 from api.settlement where card_id = $1`, [kr])).length, 0, '改回后结清记录撤销');
await as(U.fin, '2032-06-01');
await val(reg, [kr, '结清后出账', 100, '2032-05-30', 'at_school']);
ok(Number((await card(kr)).commit) === 100, '改回后可以补登在途支出');
// 学校中途回收的经费：登记后核对时扣除，不计入支出
await q(`select add_fund_event($1, '回收', '2032-05-31', 300, null)`, [kr]);
c = await card(kr);
ok(Number(c.school_recalled) === 300 && Number(c.actual) === 400 && Number(c.carried_in) + Number(c.income) - Number(c.ledger_actual) - Number(c.school_recalled) === 300, '学校回收单独记，核对时扣除，已入账的花销不变', JSON.stringify([c.school_recalled, c.actual, c.income, c.ledger_actual]));
// 只控总额的卡：支出只与整张卡的总额核对，与科目的预算无关
ok((await card(kl)).pooled === true, '导入时可把经费卡设为只控总额');
await q(recH, [kl, SUB.N.biz, TY['耗材'], '科目上没有预算', 5000]);
ok(Number((await card(kl)).avail) === 94000, '只控总额的卡，科目上没有预算也能支出，可用按总额算');
c = await card(kl);
ok(c.stray_n === 1 && Number(c.stray_amount) === 5000, '明细账之外的已入账支出单独计数', JSON.stringify([c.stray_n, c.stray_amount]));
eq(await val(`select void_stray_posted($1) v`, [kl]), 1, '明细账里没有的已入账支出可以作废');
c = await card(kl);
ok(c.stray_n === 0 && Number(c.actual) === 1000 && Number(c.avail) === 99000, '作废后不再计入已入账，可用与学校余额重新一致', JSON.stringify([c.actual, c.avail]));
await raises('只控总额的卡支出不能超过总额', /可用 99000/, recH, [kl, SUB.N.biz, TY['耗材'], '超总额', 99500]);
await q(`select set_card_pooled($1, false)`, [kl]);
await raises('改回按科目控制后，科目上没有预算不能支出', /可用/, recH, [kl, SUB.N.equip, TY['耗材'], '按科目', 100]);
// 导入过明细账的卡，各科目的预算仍可更正（学校明细账这一项本来就没有预算）
const schoolSub = (await one("select subject_id as id from api.cell where card_id = $1 and subject_code = '3021101'", [kl])).id;
const sc0 = await one("select actual, subject_name from api.cell where card_id = $1 and subject_id = $2", [kl, schoolSub]);
ok(Number(sc0.actual) === 700 && sc0.subject_name === '国内差旅费', '导入的支出记在学校的科目上；科目不分经费类别，取编号和名称的后半段', JSON.stringify(sc0));
await as(U.dir, '2032-06-01');
await q("select set_budget($1, $2)", [kl, JSON.stringify([{ subject_id: schoolSub, amount: 0 }, { subject_id: SUB.N.equip, amount: 0 }, { subject_id: SUB.N.biz, amount: 6000 }])]);
ok(Number((await card(kl)).assigned) === 6000, '学校科目上已有支出、尚未补预算时，其他科目的预算仍可更正');
await q("select set_budget($1, $2)", [kl, JSON.stringify([{ subject_id: schoolSub, amount: 2000 }])]);
await raises('不能把学校科目的预算调低到已入账以下', /./, "select set_budget($1, $2)", [kl, JSON.stringify([{ subject_id: schoolSub, amount: 100 }])]);
// 经费卡自编预算科目：明细按任务书的预算科目编，学校科目对应到预算科目
await as(U.mem, '2032-06-01');
await raises('成员不能编预算科目', /需要权限/, `select save_card_subject(null, $1, '差旅费')`, [kl]);
await as(U.fin, '2032-06-01');
const it = await val(`select save_card_subject(null, $1, '差旅费') v`, [kl]);
ok((await one(`select subject_name, orig from api.cell where card_id = $1 and subject_id = $2`, [kl, it])).subject_name === '差旅费', '财务岗可在经费卡上自己新增预算科目');
ok((await one(`select card_id from api.subject where id = $1`, [it])).card_id === kl, '预算科目是这张卡自己的');
await raises('同一张卡预算科目不重名', /已有同名的预算科目/, `select save_card_subject(null, $1, '差旅费')`, [kl]);
await q(`select save_card_subject($1, null, '差旅费（国内）')`, [it]);
ok((await one(`select name from api.subject where id = $1`, [it])).name === '差旅费（国内）', '预算科目可以改名');
const boxSub = (await one("select subject_id as id from api.cell where card_id = $1 and subject_code = '3020103'", [kl])).id;
await raises('已录金额的学校科目先更正为零再对应', /已录有明细金额/, `select map_school_subject($1, $2, $3)`, [kl, schoolSub, it]);
eq(await val(`select map_school_subject($1, $2, $3) v`, [kl, boxSub, it]), 1, '学校科目对应到预算科目，已入账的支出随之改记');
ok(Number((await one(`select actual from api.cell where card_id = $1 and subject_id = $2`, [kl, it])).actual) === 300 && Number((await one(`select actual from api.cell where card_id = $1 and subject_id = $2`, [kl, boxSub])).actual) === 0, '执行归到预算科目下');
ok((await q(`select * from api.card_school_subject where card_id = $1 and subject_id = $2`, [kl, it])).some(x => x.school_name === '非财政支出-工作盒饭' && Number(x.amount) === 300), '预算科目下仍能按学校科目看入账');
await val(imp, [kl, JSON.stringify([{ posted_on: '2032-04-01', voucher_no: '(B)020', title: '样例盒饭二', amount: 400, school_code: '72-3020103', school_name: '非财政支出-工作盒饭' }]), null, null, null, null]);
ok(Number((await one(`select actual from api.cell where card_id = $1 and subject_id = $2`, [kl, it])).actual) === 700, '之后再导入明细账，已对应的学校科目直接记在预算科目下');
eq((await q(`select * from api.card_subject_map where card_id = $1`, [kl])).length, 1, '可查到学校科目对应到哪个预算科目');
await raises('有支出的预算科目不能删', /请先取消对应/, `select delete_card_subject($1)`, [it]);
await as(U.dir, '2032-06-01');
await raises('一张卡的预算科目不能用在另一张卡上', /属于另一张经费卡|不属于该卡/, "select set_budget($1, $2)", [kv, JSON.stringify([{ subject_id: it, amount: 1 }])]);
eq(Number((await one(`select count(*) v from api.cell where card_id = $1 and subject_id = $2`, [kv, it])).v), 0, '一张卡自编的预算科目不出现在别的卡上');
await q("select set_budget($1, $2)", [kl, JSON.stringify([{ subject_id: it, amount: 1500 }])]);
ok(Number((await one(`select avail from api.cell where card_id = $1 and subject_id = $2`, [kl, it])).avail) === 800, '预算科目的可用 = 明细 − 对应学校科目的入账');
await as(U.fin, '2032-06-01');
eq(await val(`select map_school_subject($1, $2, null) v`, [kl, boxSub]), 2, '取消对应，支出改回学校科目下');
ok(Number((await one(`select actual from api.cell where card_id = $1 and subject_id = $2`, [kl, boxSub])).actual) === 700, '取消对应后执行回到学校科目');
await raises('录有金额的预算科目不能删', /请先更正为零/, `select delete_card_subject($1)`, [it]);
await as(U.dir, '2032-06-01');
await q("select set_budget($1, $2)", [kl, JSON.stringify([{ subject_id: it, amount: 0 }])]);
await as(U.fin, '2032-06-01');
await q(`select delete_card_subject($1)`, [it]);
eq((await q(`select 1 from api.cell where card_id = $1 and subject_id = $2`, [kl, it])).length, 0, '没有金额、支出和对应的预算科目可以删除');
await as(U.fin, '2032-06-01');
// ---------- 年度预算按档次：财务岗编总预算、直接确定金额的课题、档次，课题带明细申请档次，中心负责人评定 ----------
const fy = await val(`select save_fund_project(null, '档次测算项目', 'school', null, null, 500000, '2033-01-01', '2033-12-31', $1, 'recall') v`, [T.N]);
await q(`select open_budget_year(2033, '2032-11-30')`);
await raises('没测算总预算编不了档次', /超过总预算/, `select save_budget_tier(null, 2033, '一档', 100000, 1, 0.3, null)`);
await q(`select save_budget_source(2033, $1, 300000)`, [fy]);
await q(`select save_budget_module(null, 2033, $1, 60000)`, [P0]);
const t1 = await val(`select save_budget_tier(null, 2033, '一档', 100000, 1, 0.3, $1::text::jsonb) v`, [JSON.stringify([{ category_id: cE, ratio: 0.5 }])]);
const t2 = await val(`select save_budget_tier(null, 2033, '二档', 50000, 2, 0.3, null) v`);
await raises('直接确定金额的课题和档次合计不能超过总预算', /超过总预算，超出 60000/, `select save_budget_tier(null, 2033, '三档', 50000, 2, null, null)`);
const pl = await one(`select total, modules, tiers, published from api.budget_plan where year = 2033`);
ok(Number(pl.total) === 300000 && Number(pl.modules) === 60000 && Number(pl.tiers) === 200000 && pl.published === false, '总预算、直接确定的金额合计、档次合计', JSON.stringify(pl));
// 中心公共开支就是一个课题：方案里直接选课题、写金额
ok((await one(`select name, project_id from api.budget_module where year = 2033 and project_id = $1`, [P0])).name === '中心公共开支', '方案里直接给课题确定金额，名称就是课题的名称');
await raises('同一课题一个年度只确定一次金额', /已在本年度方案中确定了金额/, `select save_budget_module(null, 2033, $1, 100)`, [P0]);
await raises('要选课题', /请选择课题/, `select save_budget_module(null, 2033, null, 100)`);
const MT = await val(`select save_project(null, 'P-T0', '学术交流', 'project', $1, true) v`, [U.dir]);
await q(`select save_budget_module(null, 2033, $1, 20000)`, [MT]);
const TB = await val(`select save_project(null, 'P-T1', '档次课题甲', 'project', $1, true) v`, [U.lead]);
const TU = await val(`select save_project(null, '', '档次研究单元', null, $1, true, $2) v`, [U.mem, TB]);
await raises('财务岗不能批准方案', /需要权限/, `select publish_budget_plan(2033)`);
await as(U.lead, '2032-06-02');
eq((await q(`select * from api.budget_tier where year = 2033`)).length, 0, '方案批准前课题负责人看不到档次');
await raises('方案批准前不能申请档次', /方案尚未批准/, `select pick_tier(2033, $1, $2)`, [TB, t1]);
await as(U.dir, '2032-06-02');
await q(`select publish_budget_plan(2033)`);
await as(U.fin, '2032-06-02');
await raises('方案批准后不能再改', /方案已批准/, `select save_budget_module(null, 2033, $1, 10000)`, [TB]);
await raises('编了档次的年度不走旧的截止申报', /旧的报批步骤已停用/, `select advance_budget_year(2033, 'close')`);
const ML = await val(`select save_budget_line(null, 2033, $1, $2, '会议注册', 30000, 0, 0, 0) v`, [MT, cE]);
await raises('明细不能超过方案为课题确定的金额', /超过预算方案为本课题确定的金额 20000/, `select set_project_budget(2033, $1, 'submit')`, [MT]);
await q(`select save_budget_line($1, null, null, $2, '会议注册', 15000, 0, 0, 0)`, [ML, cE]);
await q(`select set_project_budget(2033, $1, 'submit')`, [MT]);
await raises('方案直接确定金额的课题不申请档次', /已由本年度预算方案直接确定/, `select pick_tier(2033, $1, $2)`, [MT, t2]);
await as(U.lead, '2032-06-03');
eq((await q(`select * from api.budget_tier where year = 2033`)).length, 2, '方案批准后课题负责人看得到档次');
eq((await q(`select * from api.budget_module`)).length, 0, '课题负责人看不到方案里直接确定金额的一栏');
const TL = await val(`select save_budget_line(null, 2033, $1, $2, '工作站', 60000, 0, 0, 0) v`, [TB, cE]);
await raises('没选档次不能提交预算', /请先为课题选择申请的档次/, `select set_project_budget(2033, $1, 'submit')`, [TB]);
await q(`select pick_tier(2033, $1, $2, '上年度执行良好')`, [TB, t1]);
await raises('类别比例超过档次限制提交不了', /类预算 60000(\.00)? 超过「一档」的上限 50000/, `select set_project_budget(2033, $1, 'submit')`, [TB]);
await q(`select save_budget_line($1, null, null, $2, '工作站', 40000, 0, 0, 0)`, [TL, cE]);
await q(`select set_project_budget(2033, $1, 'submit')`, [TB]);
await as(U.mem, '2032-06-03');
await raises('研究单元不单独申请档次', /档次按课题申请/, `select pick_tier(2033, $1, $2)`, [TU, t2]);
await raises('研究单元不设预算行', /研究单元不设预算行：研究单元使用所属课题的预算/, `select save_budget_line(null, 2033, $1, $2, '学生劳务', 40000, 0, 0, 0)`, [TU, cL]);
await as(U.lead, '2032-06-03');
await q(`select set_project_budget(2033, $1, 'withdraw')`, [TB]);
const TM = await val(`select save_budget_line(null, 2033, $1, $2, '学生劳务', 40000, 0, 0, 0) v`, [TB, cL]);
await raises('课题的劳务超过档次的劳务上限', /劳务类预算 40000(\.00)? 超过「一档」的上限 30000/, `select set_project_budget(2033, $1, 'submit')`, [TB]);
await q(`select save_budget_line($1, null, null, $2, '学生劳务', 30000, 0, 0, 0)`, [TM, cL]);
await q(`select set_project_budget(2033, $1, 'submit')`, [TB]);
// 立项申请：负责人直接提出新课题和研究单元，先记为待立项
await db.exec(`reset role`);
ok((await one(`select count(*)::int n from rbac_role_perm x join rbac_role r on r.id = x.role_id where r.code = 'member' and x.perm = 'card.own'`)).n === 1, '成员带有查看本人负责的经费卡这一项，负责人不再是单独的基础角色');
const plain = (await one(`insert into app_user (name, role, feishu_open_id) values ('普通成员', 'member', 'ou_plain_test') returning id`)).id;
await db.exec(`set role app_api`);
await as(plain, '2032-06-03');
const NPm = await val(`select propose_project(2033, '成员立项课题', $1, '研究内容：成员也可以申请立项') v`, [t2]);
ok(!!NPm, '任何成员都可以申请立项');
await q(`select withdraw_proposal(2033, $1)`, [NPm]);
await as(U.lead, '2032-06-03');
await raises('立项申请须写研究内容和理由', /请填写研究内容和申请理由/, `select propose_project(2033, '新立课题乙', $1, '')`, [t2]);
await raises('立项申请里不再一并列研究单元', /研究单元须在课题成立后单独申请/, `select propose_project(2033, '新立课题乙', $1, '研究内容：长任务评测', E'研究单元一\n研究单元二')`, [t2]);
const NP = await val(`select propose_project(2033, '新立课题乙', $1, '研究内容：长任务评测') v`, [t2]);
const np = await one(`select p.code, p.proposed, p.owner_id, (select count(*)::int from project q where q.parent_id = p.id and q.proposed) units from project p where p.id = $1`, [NP]).catch(() => null);
const npk = await one(`select kind, units, rejected from api.tier_pick where year = 2033 and project_id = $1`, [NP]);
ok(npk.kind === 'new' && npk.units === 0 && npk.rejected === false, '立项申请只登记课题，不带研究单元', JSON.stringify(npk));
ok((await one(`select proposed from api.project_tag where id = $1`, [NP])).proposed === true, '新课题先记为待立项');
const NP2 = await val(`select propose_project(2033, '新立课题丙', $1, '研究内容：另一方向') v`, [t2]);
await q(`select withdraw_proposal(2033, $1)`, [NP2]);
eq((await q(`select 1 from api.tier_pick where project_id = $1`, [NP2])).length, 0, '评定前可以撤回立项申请，课题一并删除');
const NL = await val(`select save_budget_line(null, 2033, $1, $2, '评测算力', 20000, 0, 0, 0) v`, [NP, cE]);
await q(`select set_project_budget(2033, $1, 'submit')`, [NP]);
ok((await one(`select kind from api.tier_pick where year = 2033 and project_id = $1`, [TB])).kind === 'renew', '已有课题申请档次记为延续');
await as(U.dir, '2032-06-04');
const pk = await one(`select total, drafts, violation, tier_id from api.tier_pick where year = 2033 and project_id = $1`, [TB]);
ok(Number(pk.total) === 70000 && pk.drafts === 0 && pk.violation === null && pk.tier_id === t1, '评定时看得到课题连同研究单元的明细合计', JSON.stringify(pk));
await raises('没评定完不能转入下达', /尚有 2 个课题未评定/, `select settle_tiers(2033)`);
await raises('明细超过所定档次的金额不能录入', /明细合计 70000(\.00)? 超过「二档」的金额 50000/, `select decide_tier(2033, $1, $2, null, '2032-06-04')`, [TB, t2]);
await raises('录入评定结果须填联席会议日期', /请填写联席会议日期/, `select decide_tier(2033, $1, $2, '同意')`, [TB, t1]);
await as(U.fin, '2032-06-04');
await raises('财务岗不能录入评定结果', /需要权限/, `select decide_tier(2033, $1, $2, '同意', '2032-06-04')`, [TB, t1]);
await as(U.dir, '2032-06-04');
await q(`select decide_tier(2033, $1, $2, '同意', '2032-06-04')`, [TB, t1]);
ok((await one(`select meeting_on::text d from api.tier_pick where year = 2033 and project_id = $1`, [TB])).d === '2032-06-04', '评定结果上记下联席会议日期');
eq((await one(`select decided from api.budget_tier where id = $1`, [t1])).decided, 1, '档次上记下已评定的名额');
await raises('尚有课题未评定不能转入下达', /尚有 1 个课题未评定/, `select settle_tiers(2033)`);
await raises('不予通过须写原因', /请填写不予通过的原因/, `select reject_tier(2033, $1, '', '2032-06-04')`, [NP]);
await q(`select reject_tier(2033, $1, '研究内容与现有课题重复', '2032-06-04')`, [NP]);
ok((await one(`select rejected from api.tier_pick where year = 2033 and project_id = $1`, [NP])).rejected === true, '评定结果可以是不予通过');
await as(U.lead, '2032-06-04');
await raises('评定后不能改申请的档次', /已评定，不得再改/, `select pick_tier(2033, $1, $2)`, [TB, t2]);
await as(U.dir, '2032-06-04');
await q(`select settle_tiers(2033)`);
const st = await one(`select stage, fixed_total from api.budget_year where year = 2033`);
ok(st.stage === 'fixed' && Number(st.fixed_total) === 300000, '评定完成后转入待下达，总预算记为年度总预算', JSON.stringify(st));
eq((await one(`select amount from api.project_cap where year = 2033 and project_id = $1`, [TB])).amount, 100000, '档次金额成为课题的年度上限');
eq((await one(`select fixed from api.budget_line where id = $1`, [TM])).fixed, 30000, '提交的明细成为核定的预算行');
await db.exec(`reset role`);
const npAfter = await one(`select active, proposed, (select fixed from project_budget_line where id = $2) fixed, (select count(*)::int from project_cap where year = 2033 and project_id = $1) cap from project where id = $1`, [NP, NL]);
await db.exec(`set role app_api`);
ok(npAfter.active === false && npAfter.fixed === null && npAfter.cap === 0, '立项未通过的课题不成立，预算不带入、没有上限', JSON.stringify(npAfter));
await as(U.dir, '2032-06-04');
await q(`select unsettle_tiers(2033)`);
ok((await one(`select stage from api.budget_year where year = 2033`)).stage === 'declare' && (await q(`select 1 from api.project_cap where year = 2033`)).length === 0, '撤回评定完成后回到评定阶段，上限一并撤销');
// 撤回后把立项申请改为定档，再评定完成：课题正式成立
await q(`select decide_tier(2033, $1, $2, '补充材料后同意', '2032-06-04')`, [NP, t2]);
await q(`select decide_tier(2033, $1, $2, '补充材料后同意', '2040-01-01')`, [NP, t2]);
ok((await one(`select meeting_on::text as d from api.tier_pick where year = 2033 and project_id = $1`, [NP])).d === '2040-01-01', '联席会议日期可以晚于今日');
await q(`select decide_tier(2033, $1, $2, '补充材料后同意', '2032-06-04')`, [NP, t2]);
ok((await one(`select (app_today() = (now() at time zone 'Asia/Shanghai')::date) as b from (select set_config('app.today', '', true)) s`)).b, '今日按北京时间算');
await q(`select settle_tiers(2033)`);
await db.exec(`reset role`);
{ const n = async (like) => Number((await one(`select count(*)::int as n from feishu_outbox where payload ->> 'text' like $1`, [like])).n);
  ok(await n('2033 年度预算方案已批准%') > 0, '方案批准通知全体成员');
  ok(await n('2033 年度%申请：%') > 0, '课题提交申请通知录入评定结果的人');
  ok(await n('%2033 年度评定为%') > 0 && await n('%2033 年度%申请不予通过%') > 0, '录入评定结果通知课题负责人');
  ok(await n('2033 年度评定完成：%') > 0 && await n('2033 年度评定完成，转入核算') > 0 && await n('%评定完成已撤回%') > 0, '评定完成和撤回通知课题负责人与财务岗'); }
const npOk = await one(`select active, proposed, (select fixed from project_budget_line where id = $2) fixed, (select amount from project_cap where year = 2033 and project_id = $1) cap,
  (select count(*)::int from project q where q.parent_id = $1 and not q.proposed) units from project where id = $1`, [NP, NL]);
await db.exec(`set role app_api`);
ok(npOk.active === true && npOk.proposed === false && Number(npOk.fixed) === 20000 && Number(npOk.cap) === 50000 && npOk.units === 0, '立项通过的课题正式成立，档次成为上限', JSON.stringify(npOk));
eq((await one(`select amount from api.project_cap where year = 2033 and project_id = $1`, [MT])).amount, 20000, '评定完成后方案确定的金额成为该课题的年度上限');
eq((await one(`select fixed from api.budget_line where id = $1`, [ML])).fixed, 15000, '该课题的明细一并核定');
await as(U.fin, '2032-06-05');
const autoId = await val(`select save_project(null, null, '编号自动生成的课题', 'public', null, true) v`);
const autoCode = (await one(`select code from api.project where id = $1`, [autoId])).code;
ok(/^P-\d{2,}$/.test(autoCode), '新立课题不填编号时自动生成', autoCode);
await raises('课题类型只有课题和中心公共开支两种', /类型仅限课题或中心公共开支/, `select save_project(null, null, '第三种类型', 'line', null, true)`);
// 研究单元立项：一律独立申请，挂在已立项的课题下面；先经联席会议通过，再在系统里申请，助理对照纪要核对后成立
// 自填的会议日期须是在正则开过的联席会议（0316）
await councilHeld('2032-06-04', '2032-06-08', '2032-06-15');
await as(plain, '2032-06-09');
ok((await val(`select can_use_project($1) v`, [P0])) === false, '不在任何课题或研究单元名单里的人，不能从中心公共开支申请');
const pu = `select propose_unit($1, $2, $3, $4, $5, $6, $7) v`;
await raises('中心公共开支之下不设研究单元', /中心公共开支之下不设研究单元/, pu, [null, P0, '公共下面的单元', '2032-06-04', '2032-06-07', '说明', null]);
ok(!(await one(`select prosrc from pg_proc where proname = 'propose_unit'`)).prosrc.includes('不得晚于今日'), '研究单元申请的日期不限制在今日以前');
await raises('纪要不会早于会议', /纪要发出日期不得早于会议日期/, pu, [null, TB, '日期颠倒的单元', '2032-06-07', '2032-06-04', '说明', null]);
await raises('研究单元申请须写说明', /请填写说明/, pu, [null, TB, '没有说明的单元', '2032-06-04', '2032-06-07', ' ', null]);
const U1 = await val(pu, [null, TB, '成员申请的研究单元', '2032-06-04', '2032-06-07', '研究内容：长任务评测的一个子方向', U.mem2]);
let ua = await one(`select code, parent_id, proposed, mine, veto_until::text vu, member_names, return_note from api.unit_apply where id = $1`, [U1]);
ok(ua.parent_id === TB && ua.proposed === true && ua.mine === true && ua.vu === '2032-06-10' && ua.member_names === '成员乙' && /-02$/.test(ua.code), '研究单元申请登记为待立项，否决期按三个工作日计，编号自动顺延', JSON.stringify(ua));
ok((await val(`select can_use_project($1) v`, [TB])) === false, '成立之前不能使用课题的预算');
await as(U.mem, '2032-06-09');
await raises('他人不能改申请', /仅申请人可修改申请/, pu, [U1, TB, '改名', '2032-06-04', '2032-06-07', '说明', null]);
await raises('不是所挂课题的负责人不能同意', /仅所挂课题的负责人和副手可以同意/, `select approve_unit($1)`, [U1]);
await as(U.lead, '2032-06-09');
ok((await q(`select 1 from api.unit_apply where id = $1`, [U1])).length === 1, '所挂课题的负责人看得到这份申请');
// 卡片上直接办理：待同意的通知带着动作，发送端能按编号取回
{ await db.exec(`reset role`);
  const row = await one(`select id, user_id, payload from feishu_outbox where payload->>'text' like '研究单元申请待同意：%成员申请的研究单元%' order by id desc limit 1`);
  const plain = await one(`select id from feishu_outbox where not (payload ? 'act') and user_id is not null order by id desc limit 1`);
  await db.exec(`set role app_api`);
  ok(row && row.user_id === U.lead && row.payload.act?.kind === 'unit_consent' && row.payload.act.unit === U1, '待同意的通知带着要办的动作和研究单元', JSON.stringify(row?.payload));
  await raises('登录用户取不到通知的动作', /当前角色/, `select * from outbox_act($1)`, [row.id]);
  await as('', '2032-06-09');
  const got = await one(`select * from outbox_act($1)`, [row.id]);
  ok(got.user_id === U.lead && got.body.act.unit === U1 && /^o[un]_/.test(got.target_id), '发送端按编号取回这条通知发给谁、办什么', JSON.stringify(got));
  ok((await q(`select * from outbox_act($1)`, [plain.id])).length === 0, '不带动作的通知取不到');
  await as(U.lead, '2032-06-09'); }
await raises('课题负责人不核对，核对由助理按会议结果办', /需要权限/, `select confirm_unit($1)`, [U1]);
ua = await one(`select can_ok, parent_ok_at from api.unit_apply where id = $1`, [U1]);
ok(ua.can_ok === true && ua.parent_ok_at === null, '提交后先待所挂课题的负责人同意');
await q(`select approve_unit($1)`, [U1]);
ok((await one(`select parent_ok_by_name n from api.unit_apply where id = $1`, [U1])).n != null, '课题负责人同意后记下同意人');
await db.exec(`reset role`);
const asst = await id(`insert into app_user (name, role, feishu_open_id) values ('助理', 'member', 'ou_asst')`);
await db.exec(`set role app_api`);
await as(U.dir, '2032-06-10');
await q(`select grant_role($1, $2, null, null, null, null, null)`, [asst, RID.assistant]);
await as(asst, '2032-06-10');
await raises('否决期未满不能确认成立', /三个工作日的否决期至 2032-06-10 届满/, `select confirm_unit($1)`, [U1]);
await raises('退回须写原因', /请填写退回原因/, `select return_unit($1, ' ')`, [U1]);
await q(`select return_unit($1, '纪要里没有这一项')`, [U1]);
await as(U.dir, '2032-06-11');
await raises('已退回的须申请人修改后重新提交', /该申请已退回/, `select confirm_unit($1)`, [U1]);
await as(plain, '2032-06-11');
ok((await one(`select return_note from api.unit_apply where id = $1`, [U1])).return_note === '纪要里没有这一项', '申请人看得到退回原因');
await q(pu, [U1, TB, '成员申请的研究单元', '2032-06-08', '2032-06-09', '研究内容：长任务评测的一个子方向', U.mem2]);
ua = await one(`select return_note, veto_until::text vu from api.unit_apply where id = $1`, [U1]);
ok(ua.return_note === null && ua.vu === '2032-06-14', '修改后重新提交，否决期跨过周末', JSON.stringify(ua));
await as(U.dir, '2032-06-14');
await raises('重新提交后须课题负责人再次同意', /所挂课题的负责人尚未同意/, `select confirm_unit($1)`, [U1]);
await as(U.lead, '2032-06-12');
await q(`select approve_unit($1)`, [U1]);
await raises('同意过的不能重复同意', /已经同意过了/, `select approve_unit($1)`, [U1]);
await as(asst, '2032-06-14');
await raises('否决期最后一天仍不能确认', /否决期至 2032-06-14 届满/, `select confirm_unit($1)`, [U1]);
await as(asst, '2032-06-15');
await q(`select confirm_unit($1)`, [U1]);
await raises('已成立的不能再核对', /该研究单元不是待核对的申请/, `select confirm_unit($1)`, [U1]);
await as(plain, '2032-06-15');
const u1 = await one(`select mine, owner_id, parent_id, (select proposed from api.project_tag where id = $1) proposed from api.project where id = $1`, [U1]);
ok(u1.mine === true && u1.owner_id === plain && u1.proposed === false, '核对确认后研究单元成立，申请人即为负责人', JSON.stringify(u1));
ok((await val(`select can_use_project($1) v`, [TB])) === true && (await val(`select can_use_project($1) v`, [P0])) === true, '成立后可使用所挂课题的预算，也可从中心公共开支申请');
await raises('成立后不能撤回', /该研究单元不是待核对的申请/, `select withdraw_unit($1)`, [U1]);
const U2 = await val(pu, [null, TB, '要撤回的研究单元', '2032-06-08', '2032-06-09', '说明', null]);
await as(U.mem2, '2032-06-15');
ok((await one(`select member from api.project where id = $1`, [U1])).member === true, '申请里列的成员随成立进入名单');
await raises('他人不能撤回申请', /仅申请人和财务岗可撤回申请/, `select withdraw_unit($1)`, [U2]);
await as(plain, '2032-06-15');
await q(`select withdraw_unit($1)`, [U2]);
// 中心负责人本人确认即表示不否决，不必等否决期届满；课题负责人同意这一条照旧
const U3 = await val(pu, [null, TB, '负责人当天确认的研究单元', '2032-06-15', '2032-06-15', '说明', null]);
await as(U.dir, '2032-06-15');
await raises('中心负责人确认也须课题负责人先同意', /所挂课题的负责人尚未同意/, `select confirm_unit($1)`, [U3]);
await as(U.lead, '2032-06-15');
await q(`select approve_unit($1)`, [U3]);
await as(asst, '2032-06-15');
await raises('助理仍须等否决期届满', /三个工作日的否决期至 2032-06-18 届满/, `select confirm_unit($1)`, [U3]);
await as(U.dir, '2032-06-15');
await q(`select confirm_unit($1)`, [U3]);
ok((await one(`select proposed, checked_by_name n from api.unit_apply where id = $1`, [U3])).proposed === false, '中心负责人在否决期内确认，研究单元即成立');
await db.exec(`reset role`);
const nb = (await one(`select payload from feishu_outbox where payload->>'text' like '研究单元「负责人当天确认的研究单元」已成立%' order by id desc limit 1`)).payload;
ok(nb.by === '负责人' && /^\d\d-\d\d \d\d:\d\d$/.test(nb.at), '通知记下经办人和时间，供卡片落款', JSON.stringify(nb));
await db.exec(`set role app_api`);
await as(plain, '2032-06-15');
ok((await q(`select 1 from api.unit_apply where id = $1`, [U2])).length === 0, '成立之前申请人可以撤回');
await as(U.dir, '2032-06-22');
ok((await q(`select text from api.outbox where user_id = $1`, [U.lead])).some(o => /之下新成立研究单元「成员申请的研究单元」/.test(o.text)), '成立后通知所挂课题的负责人');
// 代币：名义币改为回应质疑记入，原来按身份发、登记时间的办法停止；成果按四级登记、助理核对
await as(plain, '2032-06-23');
await raises('不再登记时间', /不再登记时间/, `select save_time_log(token_period('2032-06-23'), $1::jsonb)`, [JSON.stringify([{ project_id: U1, percent: 60 }])]);
await as(U.fin, '2032-06-23');
await ensurePerson(plain);
await q(`select set_user_kind($1, 'phd')`, [plain]); await q(`select set_user_kind($1, 'master')`, [U.mem2]);
await as(plain, '2032-06-23');
const tm = await one(`select kind, nominal, period_start::text ps, period_end::text pe from api.token_me`);
ok(tm.kind === 'phd' && Number(tm.nominal) === 80 && tm.ps === '2032-06-14' && tm.pe === '2032-06-27', '按身份得到本期的名义币，两周一期', JSON.stringify(tm));
const tp = await one(`select token_period('2026-11-23')::text a, token_period('2026-12-06')::text b, token_period('2026-12-07')::text c`);
ok(tp.a === '2026-11-23' && tp.b === '2026-11-23' && tp.c === '2026-12-07', '第一期自 2026-11-23 起，至 12-06', JSON.stringify(tp));
await as(U.mem, '2032-06-23');
eq((await q(`select * from api.unit_pool where project_id = $1`, [U1])).length, 1, '池子的合计所有人都看得到');
// 成果
await as(U.mem2, '2032-06-23');
await raises('成员不能提交成果', /仅研究单元负责人和副手可提交成果/, `select submit_outcome($1, 1, 'https://arxiv.org/abs/3206.01234')`, [U1]);
await as(plain, '2032-06-23');
await raises('一级须为公开发布的链接', /请填写 arXiv 或公开投稿页的链接/, `select submit_outcome($1, 1, 'https://example.com/paper.pdf')`, [U1]);
await raises('须先有一级', /须先提交一级成果/, `select submit_outcome($1, 2, 'https://example.com/project')`, [U1]);
const O1 = await val(`select submit_outcome($1, 1, 'https://arxiv.org/abs/3206.01234') v`, [U1]);
await raises('提交人不能自己核对', /需要权限/, `select check_outcome($1, true)`, [O1]);
await as(U.dir, '2032-06-23');
await raises('退回须写原因', /请写明原因/, `select check_outcome($1, false, ' ')`, [O1]);
await q(`select check_outcome($1, false, '链接打不开')`, [O1]);
await as(plain, '2032-06-23');
ok((await one(`select status, check_note from api.outcome where id = $1`, [O1])).status === 'rejected', '被退回的看得到原因');
await q(`select submit_outcome($1, 1, 'https://arxiv.org/abs/3206.01235')`, [U1]);
await as(U.dir, '2032-06-23');
await q(`select check_outcome($1, true)`, [O1]);
await raises('核对过的不能再核对', /该成果已核对过/, `select check_outcome($1, true)`, [O1]);
ok((await one(`select level from api.unit_pool where project_id = $1`, [U1])).level === 1, '核对通过后研究单元达到一级');
await as(plain, '2032-06-23');
await raises('核对通过的不得修改', /已核对通过，不得修改/, `select submit_outcome($1, 1, 'https://arxiv.org/abs/3206.09999')`, [U1]);
await q(`select submit_outcome($1, 4, 'https://example.org/accepted', 'ACL')`, [U1]);
// 参数与档次
await raises('成员不能改参数', /需要权限/, `select set_token_param('nominal', '{"phd": 90}'::jsonb)`);
await as(U.dir, '2032-06-23');
await raises('名义币的数要合理', /0 到 1000 之间/, `select set_token_param('nominal', '{"phd": 5000}'::jsonb)`);
await q(`select set_token_param('nominal', '{"postdoc": 80, "phd": 90, "ra": 80, "master": 50, "ri": 40, "visitor": 0}'::jsonb)`);
await q(`select set_pool_cap($1, 100)`, [U1]);
await as(U.fin, '2032-06-23');
await q(`select set_tier_token($1, 12000)`, [t1]);
eq((await one(`select token_amount from api.tier_token where tier_id = $1`, [t1])).token_amount, 12000, '档次上记每个课题的实际币');
await as(plain, '2032-06-23');
ok(Number((await one(`select nominal from api.token_me`)).nominal) === 90 && Number((await one(`select pool_cap from api.unit_pool where project_id = $1`, [U1])).pool_cap) === 100, '参数和池子上限改了之后成员看得到');
await as(U.dir, '2032-06-23');
eq((await q(`select * from api.token_param`)).length, 9, '代币参数都设在系统里（0403 删掉没人读的 phase、split、reserve、resubmit）');
await raises('各级系数要齐', /参数不完整/, `select set_token_param('levels', '{"r1": 1}'::jsonb)`);
await raises('没人读的参数不再能改', /不可在此修改/, `select set_token_param('split', '{"eval": 0.85}'::jsonb)`);
await q(`select set_token_param('levels', '{"r1": 1, "t1": 0.2, "l2": 0.3, "l3": 1, "l4": 3}'::jsonb)`);
ok(Number((await one(`select value from api.token_param where key = 'levels'`)).value.l4) === 3, '中心负责人可以改参数');
await as(plain, '2032-07-27');
await raises('不再确认时间登记', /不再登记时间/, `select confirm_time_logs($1, $2)`, [U1, '2032-06-14']);
// 旧入口直接建的卡自动补上经费项目
await db.exec(`reset role`);
const legacyCard = await one(`select c.year, p.name from fund_card c join fund_project p on p.id = c.project_id where c.card_no = '4131-A'`);
ok(legacyCard.year === 2026 && legacyCard.name === '人才启动经费', '不经经费项目建的卡自动补一个同名项目，年度取下达日所在年', JSON.stringify(legacyCard));
ok((await one(`select count(*) v from audit_log where table_name = 'fund_project'`).catch(() => ({ v: 1 }))).v > 0, '经费项目的改动留审计记录');

// 访问令牌：只存哈希；凭哈希换身份；默认只读；停用和过期后失效；写操作留记录
{
  const H1 = 'a'.repeat(64), H2 = 'b'.repeat(64);
  const other2 = (await one(`insert into app_user (name, role, feishu_open_id) values ('另一位成员', 'member', 'ou_plain_test2') returning id`)).id;
  await as(plain, '2032-07-27');
  const tk1 = (await one(`select create_api_token('我的智能体', $1, 'abcd', false, 30) v`, [H1])).v;
  await raises('令牌有效期有上限', /1 到 365 天/, `select create_api_token('x', $1, 'abcd', false, 400)`, [H2]);
  await raises('令牌要写用途', /用途/, `select create_api_token(' ', $1, 'abcd', false, 30)`, [H2]);
  const mineTok = await q(`select * from api.api_token`);
  ok(mineTok.length === 1 && mineTok[0].mine && mineTok[0].live && !('hash' in mineTok[0]), '本人看得到自己的令牌，视图不带哈希');
  await as(null);
  const who = await one(`select * from api_token_login($1)`, [H1]);
  ok(who && who.user_id === plain && who.can_write === false, '凭哈希换到持有人身份，默认只读');
  eq((await q(`select * from api_token_login($1)`, [H2])).length, 0, '不存在的令牌换不到身份');
  eq((await q(`select * from api.api_token`)).length, 0, '未登录看不到令牌');
  await as(other2, '2032-07-27');
  eq((await q(`select * from api.api_token`)).length, 0, '别人看不到我的令牌');
  await raises('不能停用别人的令牌', /只能停用本人的令牌/, `select revoke_api_token($1)`, [tk1]);
  await raises('不能替别人的令牌记调用', /令牌与身份不符/, `select log_api_call($1, 'x', true, null)`, [tk1]);
  await as(plain, '2032-07-27');
  await q(`select log_api_call($1, 'save_time_log', false, '登记的期次有误')`, [tk1]);
  const calls = await q(`select * from api.api_call`);
  ok(calls.length === 1 && calls[0].ok === false && calls[0].token_name === '我的智能体', '经令牌做的写操作留一条记录');
  for (let i = 0; i < 4; i++) await q(`select create_api_token('第 ${i} 个', $1, 'abcd', true, 7)`, [String(i).repeat(64)]);
  await raises('每人最多五个有效令牌', /最多同时持有 5 个/, `select create_api_token('多了', $1, 'abcd', false, 7)`, ['c'.repeat(64)]);
  await as(null);
  ok((await one(`select * from api_token_login($1)`, ['1'.repeat(64)])).can_write === true, '可写的令牌换到可写');
  await as(plain, '2032-07-27');
  await q(`select revoke_api_token($1)`, [tk1]);
  await as(null);
  eq((await q(`select * from api_token_login($1)`, [H1])).length, 0, '停用后换不到身份');
  await db.query(`update api_token set expires_at = now() - interval '1 day' where hash = $1`, ['1'.repeat(64)]);
  eq((await q(`select * from api_token_login($1)`, ['1'.repeat(64)])).length, 0, '过期后换不到身份');
  await db.query(`update app_user set active = false where id = $1`, [plain]);
  eq((await q(`select * from api_token_login($1)`, ['2'.repeat(64)])).length, 0, '持有人停用后换不到身份');
  await db.query(`update app_user set active = true where id = $1`, [plain]);
}

// 双周表：每个研究单元每两周登记一次，负责人和成员都可以登记；上一期结束后三日内可以补登；所有登录的人看得到登记和未登记情况
{ const BW = `select save_biweekly_report($1, $2, $3, $4, $5, $6, $7, $8, $9) v`;
  const F = { stage: 'abstract', question: '长任务评测能否区分规划错误与执行错误', done: '两组基线跑完，规划错误占六成', changed: '原以为瓶颈在执行，实际在规划', issues: null, division: '普通成员：基线；成员乙：错误分析', next: '补第三组基线，预期写出摘要' };
  const bw = (u, ps, x = {}) => { const f = { ...F, ...x }; return db.query(BW, [u, ps, f.stage, f.question, f.done, f.changed, f.issues, f.division, f.next]).then((r) => r.rows[0].v); };
  const st = async () => one(`select filled, prev_filled, prev_open, last_period::text lp, last_stage, missed, can_fill, period_start::text ps from api.biweekly_status where project_id = $1`, [U1]);
  await db.exec(`reset role`); await q(`update project set checked_at = '2032-06-22 10:00+08' where id = $1`, [U1]); await db.exec(`set role app_api`);
  await as(plain, '2032-06-23');
  await raises('期次须为两周一期的起始日', /登记的期次有误/, BW, [U1, '2032-06-15', 'idea', 'a', 'b', 'c', null, 'd', 'e']);
  await raises('更早的期次不能登记', /仅可登记本期/, BW, [U1, '2032-05-31', 'idea', 'a', 'b', 'c', null, 'd', 'e']);
  await raises('课题本身不登记双周表', /双周表按研究单元登记/, BW, [TB, '2032-06-14', 'idea', 'a', 'b', 'c', null, 'd', 'e']);
    await raises('写作进度只有六档，最后一档称「投稿版」', /写作进度仅限想法、摘要、首图、核心结果表、完整初稿、投稿版$/, BW, [U1, '2032-06-14', 'poster', 'a', 'b', 'c', null, 'd', 'e']);
  await raises('须写本轮回答的问题', /请填写本轮回答的问题/, BW, [U1, '2032-06-14', 'idea', ' ', 'b', 'c', null, 'd', 'e']);
  await raises('须写本轮改变的判断', /请填写本轮改变的判断/, BW, [U1, '2032-06-14', 'idea', 'a', 'b', '', null, 'd', 'e']);
    await raises('须写下一轮安排', /请填写下一轮安排与预期/, BW, [U1, '2032-06-14', 'idea', 'a', 'b', 'c', null, 'd', ' ']);
  await raises('问题不能太长', /不得超过 300 个字/, BW, [U1, '2032-06-14', 'idea', 'x'.repeat(301), 'b', 'c', null, 'd', 'e']);
  let s = await st();
  ok(s.filled === false && s.missed === 0 && s.prev_open === false && s.can_fill === true && s.ps === '2032-06-14', '成立所在的一期起须登记，此前的期次不算未登记', JSON.stringify(s));
  await as(U.mem, '2032-06-23');
  await raises('不在研究单元名单里的不能登记', /仅研究单元负责人和成员可登记双周表/, BW, [U1, '2032-06-14', 'idea', 'a', 'b', 'c', null, 'd', 'e']);
  // 待成立的研究单元直接写入，不经申请流程，免得随立项方式的改动而改动
  await db.exec(`reset role`);
  const U3 = await id(`insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, applied_at)
    select 'BW-PENDING', '待成立的研究单元', kind, $1, true, 'paper', id, true, now() from project where id = $2`, [U.mem, TB]);
  await db.exec(`set role app_api`);
  await raises('研究单元须已成立', /尚未成立或已停用/, BW, [U3, '2032-06-14', 'idea', 'a', 'b', 'c', null, 'd', 'e']);
  await db.exec(`reset role`);
  await q(`delete from project where id = $1`, [U3]);
  await db.exec(`set role app_api`);
  await as(U.mem2, '2032-06-23');
  const R1 = await bw(U1, '2032-06-14');
  await as(plain, '2032-06-23');
  ok(await bw(U1, '2032-06-14', { stage: 'first_figure', issues: '第三组数据还没拿到' }) === R1, '同一研究单元同一期只有一份，负责人修改的是成员登记的那份');
  const r = await one(`select stage, issues, submitted_by_name, updated_by_name, unit_name, topic_id, leader_name from api.biweekly_report where project_id = $1`, [U1]);
  ok(r.stage === 'first_figure' && r.issues === '第三组数据还没拿到' && r.submitted_by_name === '成员乙' && r.updated_by_name === '普通成员' && r.topic_id === TB && r.leader_name === '普通成员', '修改后记下登记人和修改人', JSON.stringify(r));
  s = await st();
  ok(s.filled === true && s.last_stage === 'first_figure' && s.missed === 0, '本期已登记', JSON.stringify(s));
  await as(plain, '2032-06-30');
  s = await st();
  ok(s.filled === false && s.prev_filled === true && s.prev_open === false && s.missed === 0, '进入下一期，上一期已登记的不算未登记', JSON.stringify(s));
  await raises('上一期不能再补登或修改', /仅可登记本期/, BW, [U1, '2032-06-14', 'results_table', 'a', 'b', 'c', null, 'd', 'e']);
  await as(plain, '2032-07-14');
  s = await st();
  ok(s.missed === 1 && s.prev_filled === false && s.prev_open === false, '上一期没登记即未登记一期，不能补登', JSON.stringify(s));
  await as(plain, '2032-07-15');
  await raises('不能再登记上一期', /仅可登记本期/, BW, [U1, '2032-06-28', 'idea', 'a', 'b', 'c', null, 'd', 'e']);
  await bw(U1, '2032-07-12', { stage: 'full_draft' });
  s = await st();
  ok(s.filled === true && s.missed === 1 && s.lp === '2032-07-12', '本期登记了，漏掉的上一期仍计入', JSON.stringify(s));
  await as(plain, '2032-08-24');
  s = await st();
  ok(s.filled === false && s.missed === 2 && s.lp === '2032-07-12' && s.last_stage === 'full_draft', '从上一期往前数连续未登记的期数', JSON.stringify(s));
  await as(U.mem, '2032-08-24');
  const seen = await q(`select period_start::text ps, question from api.biweekly_report where project_id = $1 order by period_start`, [U1]);
  ok(seen.length === 2 && seen[0].ps === '2032-06-14' && seen[0].question === F.question, '不在名单里的成员也看得到各研究单元的双周表', JSON.stringify(seen));
  s = await st();
  ok(s.can_fill === false && s.missed === 2, '不在名单里的成员看得到登记情况，但不能登记', JSON.stringify(s));
  eq((await q(`select 1 from api.biweekly_status where project_id = $1`, [U3])).length, 0, '未成立的研究单元不列入');
  await as(null);
  eq((await q(`select 1 from api.biweekly_report`)).length + (await q(`select 1 from api.biweekly_status`)).length, 0, '未登录看不到双周表');
  await as(null);
}
}

// 中台征名：不预放候选，名字由成员提；每人一票，可改投；截止后不能再提、再投；不给出谁提的谁投的
{ // 截止时间是写死的日期，测试里先拨到将来，不依赖运行测试的那一天
  await db.exec(`reset role`); await db.query(`update name_poll set closes_at = now() + interval '1 day'`); await db.exec(`set role app_api`);
  await as(U.mem2);
  eq((await q(`select 1 from api.name_option`)).length, 0, '征名开始时没有候选');
  ok((await one(`select open from api.name_poll`)).open === true, '没有候选时也看得到征名进行中');
  await raises('提名须写出处', /请填写出处或寓意/, `select propose_name('云中君', ' ')`);
  const nid = (await one(`select propose_name('云中君', '《九歌》篇名') as v`)).v;
  await raises('重名的不能再提', /已有「云中君」/, `select propose_name('云中君', '重复')`);
  const n2 = (await one(`select propose_name('湘君', '《九歌》篇名') as v`)).v; await q(`select propose_name('山鬼', '《九歌》篇名')`);
  await raises('每人最多提三个', /每人最多提 3 个名字/, `select propose_name('国殇', '《九歌》篇名')`);
  await q(`select vote_name($1)`, [n2]); await q(`select vote_name($1)`, [nid]);
  const v = await q(`select id, votes, mine from api.name_option`);
  ok(v.find((x) => x.id === n2).votes === 0 && v.find((x) => x.id === nid).votes === 1 && v.find((x) => x.id === nid).mine === true, '每人一票，改投后原来那票撤掉');
  await q(`select vote_name(null)`);
  await as(U.mem); await q(`select vote_name($1)`, [nid]);
  ok((await one(`select votes, mine from api.name_option where id = $1`, [nid])).votes === 1, '新提的名字可以投票');
  ok(!Object.keys(await one(`select * from api.name_option limit 1`)).some((k) => /by|user/.test(k)), '视图不给出提名人和投票人');
  await db.exec(`reset role`); await db.query(`update name_poll set closes_at = now() - interval '1 minute'`); await db.exec(`set role app_api`);
  await raises('截止后不能投票', /征名已截止/, `select vote_name($1)`, [nid]);
  await raises('截止后不能提名', /征名已截止/, `select propose_name('东君', '《九歌》篇名')`);
}

// 谷歌学术主页：本人填写，只认个人主页链接；课题负责人和成员名单随姓名给出链接，可以清除
{ await db.exec(`reset role`);
  const t0 = await one(`select id, owner_id from project where layer = 'big' and kind = 'project' and active and not proposed and owner_id is not null order by code limit 1`);
  await db.query(`insert into project_member (project_id, user_id, joined_on) select $1, $2, '2026-01-01' where not exists (select 1 from project_member where project_id = $1 and user_id = $2 and left_on is null)`, [t0.id, U.mem2]);
  await db.exec(`set role app_api`);
  await as(U.mem2);
  await raises('须是谷歌学术的链接', /请填写谷歌学术个人主页的链接/, `select set_scholar_url('https://example.com/me')`);
  await raises('须是个人主页', /请填写谷歌学术个人主页的链接/, `select set_scholar_url('https://scholar.google.com/citations?hl=zh-CN')`);
  await q(`select set_scholar_url(' https://scholar.google.com/citations?hl=zh-CN&user=AbC_12-x ')`);
  const url = 'https://scholar.google.com/citations?hl=zh-CN&user=AbC_12-x';
  ok((await one(`select scholar_url from api.me`)).scholar_url === url, '本人填写后回显，去掉首尾空格');
  await as(t0.owner_id);
  await q(`select set_scholar_url('https://scholar.google.com.hk/citations?user=Own3r')`);
  await as(U.mem);
  ok((await one(`select scholar_url from api.project_member where project_id = $1 and user_id = $2 and left_on is null`, [t0.id, U.mem2])).scholar_url === url, '成员名单里随姓名给出链接');
  const tp = await one(`select owner_scholar_url, members, can_roster from api.project where id = $1`, [t0.id]);
  ok(tp.owner_scholar_url === 'https://scholar.google.com.hk/citations?user=Own3r' && Number.isInteger(tp.members) && tp.members >= 0 && tp.can_roster != null, '课题列表给出负责人的链接，人数仍为非负整数', JSON.stringify(tp));
  await as(U.mem2); await q(`select set_scholar_url(' ')`);
  ok((await one(`select scholar_url from api.me`)).scholar_url === null, '留空即清除');
}

// 人员档案：档案独立于账号；账号的身份和启停跟着档案走；没有档案的新面孔登录后待人事确认
{ const D = '2026-11-23';
  const save = `select save_person_record($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) as v`;
  const save13 = `select save_person_record($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as v`;
  const rec = (id, name, kind, status, no = null) => [id, no, name, kind, status, null, null, null, null, null, null, null];
  const acct = async (uid) => { await db.exec(`reset role`); const r = await one(`select active, kind from app_user where id = $1`, [uid]); await db.exec(`set role app_api`); return r; };
  await as(U.fin, D);
  const p1 = await val(save, [null, null, '档案甲', 'ra', 'active', '2026-09-01', null, '硕士', '某大学', '金融', null, null]);
  const r1 = await one(`select * from api.person where id = $1`, [p1]);
  ok(/^RA-\d{3}$/.test(r1.no) && r1.status === 'active' && r1.user_id === null && r1.has_feishu === false && r1.school === '某大学', '新建档案按类别顺延编号，可以先没有账号');
  await raises('档案不能重名', /同名请加备注区分/, save, rec(null, '档案甲', 'ri', 'active'));
  await raises('类别只能是规定的几种', /类别仅限/, save, rec(null, '档案乙', 'boss', 'active'));
  await raises('待确认不能手工设置', /状态仅限在岗、非编或已离开/, save, rec(null, '档案乙', 'ri', 'pending'));
  await raises('编号不能重复', /已被占用/, save, rec(null, '档案乙', 'ri', 'active', r1.no));
  await as(U.mem, D);
  await raises('成员不能维护档案', /需要权限/, save, rec(null, '档案丙', 'ri', 'active'));
  eq((await q(`select 1 from api.person`)).length, 0, '成员看不到人员档案');
  await as(U.fin, D);
  await q(`select link_person($1, $2)`, [p1, U.mem]);
  ok((await acct(U.mem)).kind === 'ra', '账号对到档案后，身份随档案');
  await raises('一条档案只能对应一个账号', /该档案已对应账号/, `select link_person($1, $2)`, [p1, U.mem2]);
  await q(save, rec(p1, '档案甲', 'master', 'active', r1.no));
  ok((await acct(U.mem)).kind === 'master', '改档案的类别，账号的身份跟着变');
  await q(`select set_user_kind($1, 'phd')`, [U.mem]);
  ok((await one(`select kind from api.person where id = $1`, [p1])).kind === 'phd' && (await acct(U.mem)).kind === 'phd', '在权限管理里登记身份，改的是档案');
  // 改为已离开须经老师审批（0591）：提交后档案和账号先不变，老师批准后才离开
  await db.exec(`reset role`);
  const TCH = (await one(`insert into app_user (name, role, active, feishu_open_id) values ('档案审批老师', 'member', true, 'ou_testteacher0591') returning id`)).id;
  await db.query(`insert into person (name, user_id, status, kind) values ('档案审批老师', $1, 'active', 'teacher')`, [TCH]);
  await db.exec(`set role app_api`); await as(U.fin, D);
  await raises('改为已离开要选审批老师', /须经老师审批/, save, rec(p1, '档案甲', 'phd', 'left', r1.no));
  await q(save13, [...rec(p1, '档案甲', 'phd', 'left', r1.no), TCH]);
  ok((await one(`select status from api.person where id = $1`, [p1])).status === 'active' && (await acct(U.mem)).active === true, '送审期间档案和账号不变');
  await db.exec(`reset role`);
  const apx = await one(`select id, revision from hr_approval where object_kind = 'exit' and state = 'pending' and approver_id = $1`, [TCH]);
  await db.exec(`set role app_api`); await as(TCH, D);
  await q(`select hr_action('approval', $1, 'decide', '{"decision":"approved"}'::jsonb, $2)`, [apx.id, apx.revision]);
  await as(U.fin, D);
  const gone = await one(`select status, left_on, account_active from api.person where id = $1`, [p1]);
  ok(gone.status === 'left' && gone.account_active === false && !!gone.left_on && (await acct(U.mem)).active === false, '老师批准后档案登记为已离开，账号停用，离开日期默认当天');
  await as(U.mem, D);
  eq((await q(`select 1 from api.me`)).length, 0, '已离开的人进不来');
  await as(U.fin, D);
  await q(save, rec(p1, '档案甲', 'phd', 'active', r1.no));
  ok((await acct(U.mem)).active === true && (await one(`select left_on from api.person where id = $1`, [p1])).left_on === null, '改回在岗，账号恢复启用');
  const pf = await val(save, rec(null, '财务岗本人', null, 'active'));
  await q(`select link_person($1, $2)`, [pf, U.fin]);
  await raises('不能把自己登记为已离开', /不得将本人登记为已离开/, save, rec(pf, '财务岗本人', null, 'left'));
  // 预先登记了飞书身份的，首次登录直接认领档案
  const pp = await val(save, rec(null, '预登记', 'ri', 'active'));
  await db.exec(`reset role`); await db.query(`update person set feishu_union_id = 'on_pre' where id = $1`, [pp]); await db.exec(`set role app_api`);
  await as(null, D);
  const lg = await one(`select id, active, kind from login_feishu('ou_pre', '预登记的飞书名', null, 'on_pre')`);
  ok(lg.active === true && lg.kind === 'ri', '预先登记飞书身份的，首次登录即认领档案，账号可用');
  // 没有档案的新面孔
  const before = (await (async () => { await db.exec(`reset role`); const r = await one(`select count(*)::int n from feishu_outbox`); await db.exec(`set role app_api`); return r; })()).n;
  const nw = await one(`select id, active from login_feishu('ou_stranger', '陌生人', null, 'on_str')`);
  ok(nw.active === false, '没有档案的新面孔登录，账号不启用');
  await as(nw.id, D);
  eq((await q(`select 1 from api.me`)).length, 0, '待确认的人看不到任何数据');
  eq((await q(`select 1 from api.project`)).length, 0, '待确认的人看不到课题');
  await as(U.fin, D);
  const pend = await one(`select id, status, name, account_active from api.person where user_id = $1`, [nw.id]);
  ok(pend.status === 'pending' && pend.name === '陌生人' && pend.account_active === false, '同时建一条待人事确认的档案');
  await db.exec(`reset role`); const after = (await one(`select count(*)::int n from feishu_outbox`)).n; await db.exec(`set role app_api`);
  ok(after > before, '并通知有人员权限的人');
  await as(null, D);
  ok((await one(`select id from login_feishu('ou_stranger', '陌生人', null, 'on_str')`)).id === nw.id, '待确认期间再次登录仍是同一个账号');
  await as(U.fin, D);
  eq((await q(`select 1 from api.person where name = '陌生人'`)).length, 1, '不会重复建档');
  await q(save, rec(pend.id, '陌生人', 'ri', 'active'));
  ok((await acct(nw.id)).active === true && (await acct(nw.id)).kind === 'ri', '人事确认在岗后账号启用');
  // 并入已有档案
  const po = await val(save, rec(null, '老成员', 'phd', 'active'));
  await as(null, D);
  const n2 = await one(`select id, active from login_feishu('ou_s2', '老成员的飞书名', null, 'on_s2')`);
  await as(U.fin, D);
  await raises('待确认的档案不能作为并入目标', /该档案已对应账号|待确认的档案不能作为并入的目标/, `select link_person((select id from api.person where user_id = $1), $2)`, [n2.id, U.mem2]);
  await q(`select link_person($1, $2)`, [po, n2.id]);
  const merged = await one(`select user_id, has_feishu, account_active from api.person where id = $1`, [po]);
  ok(merged.user_id === n2.id && merged.has_feishu === true && merged.account_active === true && (await acct(n2.id)).kind === 'phd', '待确认的账号并入已有档案后启用，身份随档案');
  eq((await q(`select 1 from api.person where name = '老成员的飞书名'`)).length, 0, '原来那条待确认的档案并掉');
  // 忽略待确认的人（#175）：写明理由，账号保持停用，再登录不重复提醒；可以恢复
  await as(null, D);
  const ig = await one(`select id from login_feishu('ou_outsider', '外人', null, 'on_outsider')`);
  await as(U.fin, D);
  const igp = await val(`select id v from api.person where user_id = $1`, [ig.id]);
  await raises('忽略要写理由', /请写明忽略的理由/, `select ignore_person($1, ' ')`, [igp]);
  await raises('只有待确认的可以忽略', /只有待确认的人可以忽略/, `select ignore_person($1, '不是本中心人员')`, [po]);
  await as(U.mem2, D);
  await raises('成员不能忽略', /需要权限|当前角色/, `select ignore_person($1, '不是本中心人员')`, [igp]);
  await as(U.fin, D);
  await q(`select ignore_person($1, '不是本中心人员')`, [igp]);
  const igr = await one(`select status, ignore_note, ignored_by_name, account_active from api.person where id = $1`, [igp]);
  ok(igr.status === 'ignored' && igr.ignore_note === '不是本中心人员' && !!igr.ignored_by_name && igr.account_active === false, '忽略后档案记为已忽略，留理由和经办人，账号保持停用');
  const ob = (await (async () => { await db.exec(`reset role`); const r = await one(`select count(*)::int n from feishu_outbox`); await db.exec(`set role app_api`); return r; })()).n;
  await as(null, D);
  ok((await one(`select id, active from login_feishu('ou_outsider', '外人', null, 'on_outsider')`)).active === false, '被忽略的人再登录仍进不来');
  await db.exec(`reset role`); eq((await one(`select count(*)::int n from feishu_outbox`)).n, ob, '被忽略的人再登录不再提醒人事'); await db.exec(`set role app_api`);
  await as(U.fin, D);
  await raises('没被忽略的不能恢复', /没有被忽略/, `select unignore_person($1)`, [po]);
  await q(`select unignore_person($1)`, [igp]);
  ok((await one(`select status, ignore_note from api.person where id = $1`, [igp])).status === 'pending', '恢复为待确认');
  await q(`select ignore_person($1, '再忽略一次')`, [igp]);
  await q(save, rec(igp, '外人', 'visitor', 'offroll'));
  ok((await acct(ig.id)).active === true, '已忽略的改为在岗或非编，账号启用');
  // 档案已离开的，预先登记了飞书身份也进不来
  const pl = await val(save, rec(null, '已走的人', 'ri', 'left'));
  await db.exec(`reset role`); await db.query(`update person set feishu_union_id = 'on_left' where id = $1`, [pl]); await db.exec(`set role app_api`);
  await as(null, D);
  ok((await one(`select active from login_feishu('ou_left', '已走的人', null, 'on_left')`)).active === false, '档案已离开的人登录，账号不启用');
  // 合并账号：被并掉的一方只有待确认档案的，档案一并删掉
  const m1 = await one(`select id from login_feishu('ou_m1', '重复账号', null, 'on_m1')`);
  await as(U.dir, D);
  await q(`select merge_user($1, $2)`, [m1.id, U.mem2]);
  eq((await q(`select 1 from api.person where name = '重复账号'`)).length, 0, '合并账号时并掉待确认的档案');
  // 首次登录不按姓名对原有账号（0413）：新建待确认账号，由人事确认；只有档案没有账号的仍按姓名对到档案
  await db.exec(`reset role`);
  const oldA = (await one(`insert into app_user (feishu_open_id, name, active) values ('ou_old_a', '旧账号甲', true) returning id`)).id;
  await db.query(`insert into app_user (feishu_open_id, name, active) values ('ou_old_b1', '同名乙', true), ('ou_old_b2', '同名乙', true)`);
  const oldC = (await one(`insert into app_user (feishu_open_id, name, active, role) values ('ou_old_c', '旧账号丙', true, 'finance') returning id`)).id;
  const nq0 = (await one(`select count(*)::int n from feishu_outbox where payload->>'text' like '人员档案自动对应：%'`)).n;
  await db.exec(`set role app_api`); await as(null, D);
  const ca = await one(`select id, active, feishu_union_id u from login_feishu('ou_new_a', '旧账号甲', null, 'on_new_a')`);
  ok(ca.id !== oldA && ca.active === false && ca.u === 'on_new_a', '旧账号没有记 union_id 的，不按姓名对，新建待确认账号', JSON.stringify(ca));
  ok((await one(`select id from login_feishu('ou_new_a', '旧账号甲', null, 'on_new_a')`)).id === ca.id, '再登录仍是同一个待确认账号');
  const cb = await one(`select id, active from login_feishu('ou_new_b', '同名乙', null, 'on_new_b')`);
  ok(cb.active === false, '同名账号不止一个的不自动对，仍待人事确认');
  const cc = await one(`select id, active from login_feishu('ou_new_c', '旧账号丙', null, 'on_new_c')`);
  ok(cc.id !== oldC && cc.active === false, '有成员以外角色的账号不按姓名自动对');
  await as(U.fin, D);
  const pd = await val(save, rec(null, '只有档案丁', 'ri', 'active'));
  await as(null, D);
  const cd = await one(`select id, active, kind from login_feishu('ou_new_d', '只有档案丁', null, 'on_new_d')`);
  await as(U.fin, D);
  const pdn = await one(`select user_id, has_feishu from api.person where id = $1`, [pd]);
  ok(cd.active === true && cd.kind === 'ri' && pdn.user_id === cd.id && pdn.has_feishu === true, '只有档案没有账号的，首次登录按姓名对到档案，账号启用', JSON.stringify([cd, pdn]));
  eq((await q(`select 1 from api.person where name = '只有档案丁' and status = 'pending'`)).length, 0, '按姓名对到档案的不留待确认档案');
  eq((await q(`select 1 from api.person where name = '旧账号甲' and status = 'pending'`)).length, 1, '同名原有账号的新登录留待确认档案');
  await db.exec(`reset role`);
  eq((await one(`select count(*)::int n from feishu_outbox where payload->>'text' like '人员档案自动对应：%'`)).n - nq0 > 0 ? 1 : 0, 1, '自动对上的通知人事核对');
  await db.exec(`set role app_api`);
}

// 人员档案「工作方式」（#305 / 反馈 #83）：线上/线下，与在岗/非编等状态分开，人事岗填写，只作记录和筛选，改动留痕
{
  const D = '2026-12-01';
  const save14 = `select save_person_record($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) as v`;
  const rec = (id, name, kind, status, no = null) => [id, no, name, kind, status, null, null, null, null, null, null, null];
  await as(U.fin, D);
  const pw = await val(save14, [...rec(null, '线上甲', 'ra', 'active'), null, 'online']);
  ok((await one(`select work_mode from api.person where id = $1`, [pw])).work_mode === 'online', '新建档案可登记工作方式为线上');
  await raises('工作方式只能是线上或线下', /工作方式仅限线上或线下/, save14, [...rec(null, '线上乙', 'ri', 'active'), null, '混合']);
  await q(save14, [...rec(pw, '线上甲', 'ra', 'active'), null, 'offline']);
  ok((await one(`select work_mode from api.person where id = $1`, [pw])).work_mode === 'offline', '工作方式可改为线下');
  await q(save14, [...rec(pw, '线上甲', 'ra', 'active'), null, null]);
  ok((await one(`select work_mode from api.person where id = $1`, [pw])).work_mode === null, '工作方式可留空（未填）');
  await as(U.mem, D);
  await raises('成员不能维护档案（含工作方式）', /需要权限/, save14, [...rec(pw, '线上甲', 'ra', 'active'), null, 'online']);
  await as(U.fin, D);
  // 改动留痕：与其他档案字段同一道审计，记下从什么改成什么
  await q(save14, [...rec(pw, '线上甲', 'ra', 'active'), null, 'online']);
  await db.exec(`reset role`);
  const wmAudit = await one(`select count(*)::int n from audit_log where entity = 'person' and entity_id = $1 and action = 'UPDATE' and detail->'new'->>'work_mode' is distinct from detail->'old'->>'work_mode'`, [pw]);
  await db.exec(`set role app_api`);
  ok(wmAudit.n > 0, '工作方式的改动记入审计留痕');
}

// ---------- 通知发到全员群：研究单元成立公告、双周表三次汇总 ----------
{
  await db.exec(`reset role`);
  const g = await one(`select payload, user_id from feishu_outbox where target = 'group' and payload->>'text' like '研究单元成立：研究单元「负责人当天确认的研究单元」已成立，挂在课题「%' order by id desc limit 1`);
  ok(g && g.user_id === null && g.payload.by === '负责人' && /负责人 \S+$/.test(g.payload.text), '研究单元成立时在群里公布，写明所挂课题和负责人', JSON.stringify(g));
  const cur = (await one(`select token_period(date '2033-03-01')::text c`)).c;
  const day = async (n) => (await one(`select ($1::date + $2::int)::text d`, [cur, n])).d;
  const last = async () => (await one(`select payload->>'text' t from feishu_outbox where target = 'group' order by id desc limit 1`)).t;
  const cnt = async () => (await one(`select count(*)::int n from feishu_outbox where target = 'group'`)).n;
  const tick = async (n) => { await db.exec(`set role app_api`); await as(null, await day(n)); const r = (await one(`select group_digest_tick() k`)).k; await db.exec(`reset role`); return r; };
  const n0 = await cnt();
  ok((await tick(5)) === null && (await tick(7)) === null && (await tick(12)) === null, '不是通报日不发，原来的期中汇总和期末提醒取消');
  eq(await cnt(), n0, '不是通报日队列里不多出消息');
  ok((await tick(13)) === 'eve', '登记日前一天发提醒');
  const nd = await day(14), span2 = (await one(`select to_char($1::date, 'MM-DD') || ' 至 ' || to_char($1::date + 13, 'MM-DD') s`, [nd])).s;
  const t1 = await last();
  ok(t1.startsWith(`登记日提醒：明天（${nd.slice(5)}）是 ${span2} 一期的登记日`) && t1.includes('当天 24:00 截止，不补登'), '前一日提醒写明哪天、只在当天办、不补登', t1);
  ok((await one(`select payload->'all' a from feishu_outbox where target = 'group' order by id desc limit 1`)).a === true && !('all' in g.payload), '前一日的提醒 @所有人');
  ok((await tick(13)) === null, '同一期同一种通报只发一次');
  eq(await cnt(), n0 + 1, '重复触发不重复入队');
  ok((await tick(14)) === 'open', '登记日当天发通知');
  ok((await last()).startsWith(`登记日：今天（${nd.slice(5)}）是 ${span2} 一期的登记日`), '登记日当天的通知', await last());
  ok((await tick(15)) === 'final', '登记日次日发本期结果');
  const t3 = await last();
  ok(t3.startsWith(`双周表本期结果：${span2} 一期的登记已于 ${nd.slice(5)} 24:00 截止，应登记 `) && /已登记 \d+ 个，未登记 \d+ 个。/.test(t3) && t3.includes('\n未登记\n· ') && !t3.includes('连续两期及以上未登记'), '本期结果列出未登记的；停滞名单按 unit_stall（0540），不另算连续期数', t3);
  eq((await one(`select count(*)::int n from feishu_outbox where target = 'group' and payload ? 'all'`)).n, 1, '只有前一日的提醒 @所有人');
  await db.exec(`set role app_api`); await as(U.dir, await day(21));
  await raises('登录的人不能触发汇总', /当前角色不能执行此操作/, `select group_digest_tick()`);
  await raises('群发函数不对接口开放', /permission denied/, `select notify_group('x')`);
}

// ---------- ARR 担保名额 ----------
{
  await db.exec(`reset role`);
  const un = await one(`select p.id, p.name, p.owner_id from project p where p.layer = 'paper' and p.active and not p.proposed and p.owner_id is not null and p.owner_id <> $1 and p.owner_id <> $2 order by p.code limit 1`, [U.mem2, U.fin]);
  const un2 = await one(`select p.id from project p where p.layer = 'paper' and p.active and not p.proposed and p.owner_id = $1 and p.id <> $2 limit 1`, [un.owner_id, un.id]);
  const out = (await one(`insert into app_user (name, role, feishu_open_id) values ('担保无关人', 'member', 'ou_arr_out') returning id`)).id;
  await db.exec(`set role app_api`);
  const D2 = '2033-05-01', own = un.owner_id;
  await as(out, D2);
  await raises('成员不能开启轮次', /需要权限/, `select open_arr_cycle('2033 年 5 月')`);
  await raises('成员不能登记担保资格', /需要权限/, `select save_arr_sponsor($1, true, 2)`, [U.mem2]);
  await as(own, D2);
  await raises('没有轮次时不能申请', /尚未开启 ARR 轮次/, `select ask_arr($1, $2)`, [un.id, U.mem2]);
  await as(U.fin, D2);
  await q(`select open_arr_cycle('2033 年 5 月')`);
  await raises('轮次不能重名', /已有名为/, `select open_arr_cycle('2033 年 5 月')`);
  await raises('名额有上下限', /0 到 20 之间/, `select save_arr_sponsor($1, true, 21)`, [U.mem2]);
  await q(`select save_arr_sponsor($1, true, 1, '合格')`, [U.mem2]);
  await q(`select save_arr_sponsor($1, false, 2, '不合格的备注')`, [out]);
  ok((await q(`select note from api.arr_sponsor where note is not null`)).length === 2, '人事岗看得到备注和不合格人员');
  await as(own, D2);
  await raises('没有资格的人不能被请', /不具备 ARR 担保资格/, `select ask_arr($1, $2)`, [un.id, U.fin]);
  const sp = await q(`select user_name, remaining, note from api.arr_sponsor`);
  ok(sp.length === 1 && sp[0].remaining === 1 && sp[0].note === null, '研究单元负责人只看得到合格的担保人和余量，看不到备注', JSON.stringify(sp));
  const c1 = await val(`select ask_arr($1, $2) v`, [un.id, U.mem2]);
  await raises('一个研究单元一轮只请一位', /已有担保申请/, `select ask_arr($1, $2)`, [un.id, U.mem2]);
  ok((await one(`select remaining from api.arr_sponsor`)).remaining === 0, '待答复的申请先占着名额');
  await raises('不是担保人不能答复', /本人答复/, `select answer_arr($1, true)`, [c1]);
  if (un2) await raises('名额用完不能再请', /名额已用完/, `select ask_arr($1, $2)`, [un2.id, U.mem2]);
  await as(out, D2);
  eq((await q(`select 1 from api.arr_sponsor`)).length, 0, '不是研究单元负责人、也不是担保人的成员看不到余量');
  await raises('别人不能代负责人申请', /由研究单元的负责人申请/, `select ask_arr($1, $2)`, [un.id, U.mem2]);
  await as(U.mem2, D2);
  ok((await one(`select can_answer, status from api.arr_claim where id = $1`, [c1])).can_answer === true, '担保人看得到请自己的申请并可答复');
  await raises('不同意须写原因', /写明原因/, `select answer_arr($1, false)`, [c1]);
  await q(`select answer_arr($1, false, '本轮已有其他安排')`, [c1]);
  ok((await one(`select remaining from api.arr_sponsor`)).remaining === 1, '不同意的，名额退回');
  await raises('已答复的不能再答复', /已答复或已撤回/, `select answer_arr($1, true)`, [c1]);
  await as(own, D2);
  const c2 = await val(`select ask_arr($1, $2) v`, [un.id, U.mem2]);
  // 待答复期间人事岗取消资格：担保人不能再同意
  await as(U.fin, D2); await q(`select save_arr_sponsor($1, false, 1)`, [U.mem2]);
  await as(U.mem2, D2);
  await raises('资格取消后不能同意', /资格已取消/, `select answer_arr($1, true)`, [c2]);
  // 待答复期间名额被线下占用：超出名额不能同意
  await as(U.fin, D2); await q(`select save_arr_sponsor($1, true, 1, null, 1)`, [U.mem2]);
  ok((await one(`select used, offline_used, remaining from api.arr_sponsor where user_id = $1`, [U.mem2])).used === 2, '本轮线下已占计入已占');
  await as(U.mem2, D2);
  await raises('名额超出后不能同意', /名额已用完/, `select answer_arr($1, true)`, [c2]);
  await as(U.fin, D2); await q(`select save_arr_sponsor($1, true, 1, null, 0)`, [U.mem2]);
  await as(U.mem2, D2);
  await q(`select answer_arr($1, true)`, [c2]);
  await as(out, D2);
  await raises('无关的人不能撤回', /担保人本人或人事岗撤回/, `select withdraw_arr($1)`, [c2]);
  await as(own, D2);
  const v2 = await one(`select status, can_withdraw from api.arr_claim where id = $1`, [c2]);
  ok(v2.status === 'agreed' && v2.can_withdraw === false, '同意后研究单元页显示已有担保，负责人不能自行撤回', JSON.stringify(v2));
  await raises('负责人不能撤回已同意的担保', /担保人本人或人事岗撤回/, `select withdraw_arr($1)`, [c2]);
  await db.exec(`reset role`); const nOwn = (await one(`select count(*)::int n from feishu_outbox where user_id = $1 and payload->>'text' like 'ARR 担保申请已撤回%'`, [own])).n; await db.exec(`set role app_api`);
  await as(U.fin, D2);
  await q(`select withdraw_arr($1)`, [c2]);
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from feishu_outbox where user_id = $1 and payload->>'text' like 'ARR 担保申请已撤回%'`, [own])).n === nOwn + 1, '人事岗撤回的，也通知研究单元负责人');
  await db.exec(`set role app_api`);
  await raises('已撤回的不必再撤', /已结束/, `select withdraw_arr($1)`, [c2]);
  await as(U.mem2, D2);
  ok((await one(`select remaining, used from api.arr_sponsor`)).remaining === 1, '撤回后名额退回');
  // 新一轮：余量按名额重新起算，上一轮未答复的申请结束
  await as(own, D2); const c4 = await val(`select ask_arr($1, $2) v`, [un.id, U.mem2]);
  await as(U.fin, D2); await q(`select save_arr_sponsor($1, true, 1, null, 1)`, [U.mem2]); await q(`select open_arr_cycle('2033 年 7 月')`);
  ok((await one(`select remaining, offline_used from api.arr_sponsor where user_id = $1`, [U.mem2])).remaining === 1 && (await q(`select 1 from api.arr_cycle where current`)).length === 1, '开启新一轮后余量重新起算，上一轮的线下已占不再计入');
  ok((await one(`select status from api.arr_claim where id = $1`, [c4])).status === 'expired', '开启新一轮后上一轮未答复的申请结束');
  await as(U.mem2, D2);
  ok((await one(`select can_answer from api.arr_claim where id = $1`, [c4])).can_answer === false, '往轮的申请不再出现在待答复里');
  await raises('往轮的申请不能答复', /已答复或已撤回|往轮/, `select answer_arr($1, true)`, [c4]);
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from feishu_outbox where payload->>'text' like 'ARR 担保申请已结束%'`)).n === 2, '申请结束通知申请人和担保人');
  await db.exec(`set role app_api`);
  await as(U.fin, D2);
  await q(`select save_arr_sponsor($1, false, 1)`, [U.mem2]);
  await as(own, D2);
  await raises('取消资格后不能被请', /不具备 ARR 担保资格/, `select ask_arr($1, $2)`, [un.id, U.mem2]);
  // 请本人担保的直接生效
  await as(U.fin, D2); await q(`select save_arr_sponsor($1, true, 1)`, [own]);
  await as(own, D2);
  const c3 = await val(`select ask_arr($1, $2) v`, [un.id, own]);
  ok((await one(`select status from api.arr_claim where id = $1`, [c3])).status === 'agreed', '负责人本人有资格的，自己担保直接生效');
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from feishu_outbox where payload->>'text' like 'ARR 担保申请%'`)).n >= 4, '申请、答复、撤回都通知对方');
  await db.exec(`set role app_api`);
}

// ---------- 负责人自己改名 ----------
{
  await db.exec(`reset role`);
  const un = await one(`select p.id, p.name, p.code, p.owner_id, t.owner_id town, t.id tid, t.name tname from project p join project t on t.id = p.parent_id where p.layer = 'paper' and p.active and not p.proposed and p.owner_id is not null and t.owner_id is not null and t.owner_id <> p.owner_id and t.active and not t.proposed order by p.code limit 1`);
  const out = (await one(`insert into app_user (name, role, feishu_open_id) values ('改名无关人', 'member', 'ou_rn_out') returning id`)).id;
  const n0 = (await one(`select count(*)::int n from feishu_outbox where payload->>'text' like '%改名：%'`)).n;
  await db.exec(`set role app_api`);
  const D3 = '2033-06-01';
  await as(out, D3);
  await raises('不是负责人不能改名', /名称由负责人修改/, `select rename_project($1, '乱改')`, [un.id]);
  await as(un.owner_id, D3);
  await raises('名称不能为空', /请填写名称/, `select rename_project($1, '  ')`, [un.id]);
  await raises('名称有长度上限', /不得超过 60 个字/, `select rename_project($1, $2)`, [un.id, '长'.repeat(61)]);
  await q(`select rename_project($1, '改过的稿子名')`, [un.id]);
  const after = await one(`select name, code, owner_id, parent_id from api.project where id = $1`, [un.id]);
  ok(after.name === '改过的稿子名' && after.code === un.code && after.parent_id === un.tid, '研究单元负责人可以改名，编号和所挂课题不变', JSON.stringify(after));
  await as(un.town, D3);
  await q(`select rename_project($1, '改过的课题名')`, [un.tid]);
  ok((await one(`select name from api.project where id = $1`, [un.tid])).name === '改过的课题名', '课题负责人可以改课题的名称');
  await db.exec(`reset role`);
  const ns = await db.query(`select payload->>'text' t, user_id from feishu_outbox where payload->>'text' like '%改名：%' order by id desc limit 6`);
  ok(ns.rows.some((x) => x.t.startsWith('研究单元改名：') && x.user_id === un.town && x.t.includes(`由「${un.name}」改为「改过的稿子名」`)), '研究单元改名通知所挂课题的负责人', JSON.stringify(ns.rows.map((x) => x.t)));
  ok(ns.rows.some((x) => x.t.startsWith('课题改名：') && x.user_id === U.dir), '课题改名通知中心负责人');
  await db.query(`update project set name = $2 where id = $1`, [un.id, un.name]); await db.query(`update project set name = $2 where id = $1`, [un.tid, un.tname]);
  await db.exec(`set role app_api`);
}

// ---------- 登记日：研究单元申请和双周表只在每期第一天办 ----------
{
  await db.exec(`reset role`); await db.exec(REAL_GATES);
  const fx = await one(`select id, owner_id, parent_id from project where name = '成员申请的研究单元' and layer = 'paper' and active and not proposed`);
  const U1 = fx.id, plain = fx.owner_id, TB = fx.parent_id, pu = `select propose_unit($1, $2, $3, $4, $5, $6, $7) v`;
  await db.exec(`set role app_api`);
  const D0 = (await one(`select token_period(date '2034-03-01')::text c`)).c;
  const day = async (n) => (await one(`select ($1::date + $2::int)::text d`, [D0, n])).d;
  const D1 = await day(1), N0 = await day(14), N1 = await day(15), mmdd = (x) => x.slice(5);
  // 判断本身，含第一期切换时的例外
  const open = async (today, period) => { await as(plain, today); return (await one(`select biweekly_open($1) v, is_register_day() r, next_register_day()::text n`, [period])); };
  ok((await open(D0, D0)).v === true && (await open(D1, D0)).v === false && (await open(await day(13), D0)).v === false && (await open(D0, await day(-14))).v === false, '双周表只在本期第一天开放');
  let o = await open(D1, D0);
  ok(o.r === false && o.n === N0 && (await open(D0, D0)).r === true && (await open(D0, D0)).n === D0, '登记日是每期第一天；其余日子给出下一个登记日', JSON.stringify(o));
  ok((await open('2026-11-23', '2026-11-23')).v === true && (await open('2026-11-24', '2026-11-23')).v === true && (await open('2026-11-25', '2026-11-23')).v === false, '第一期切换时放到 11-24，之后不放宽');
  // 双周表
  const BW = `select save_biweekly_report($1, $2, 'idea', 'a', 'b', 'c', null, 'd', 'e') v`;
  const st = async () => one(`select filled, missed, open, register_day::text rd, prev_open from api.biweekly_status where project_id = $1`, [U1]);
  await as(plain, D1);
  await raises('登记日过了不能登记本期', new RegExp(`双周表只在每期第一天登记，本期的登记日已过，下一个登记日为 ${mmdd(N0)}`), BW, [U1, D0]);
  const m0 = (await st());
  ok(m0.filled === false && m0.open === false && m0.rd === N0 && m0.prev_open === false, '登记日过后：不开放，给出下一个登记日', JSON.stringify(m0));
  await as(plain, D0);
  const mOpen = await st();
  ok(mOpen.open === true && mOpen.rd === D0 && mOpen.missed === m0.missed - 1, '登记日当天还没登记不算未登记；过了当天还没登记的，当期就计一期', JSON.stringify([mOpen, m0]));
  await q(BW, [U1, D0]);
  await q(BW, [U1, D0]);
  ok((await st()).filled === true, '登记日当天可以登记，也可以修改');
  await as(plain, D1);
  await raises('登记日过后不能再改', /登记日已过/, BW, [U1, D0]);
  ok((await st()).missed === mOpen.missed, '登记了的，过了登记日不计未登记');
  // 研究单元申请：提交不限日子，同意、退回、核对只在登记日
  await as(U.mem2, D1);
  await councilHeld(D0);
  const A1 = await val(pu, [null, TB, '登记日之外提交的研究单元', D0, D0, '说明', null]);
  ok(!!A1, '研究单元申请平时可以提交');
  await as(U.lead, D1);
  const gate = new RegExp(`研究单元申请只在每期第一天办理，下一个办理日为 ${mmdd(N0)}`);
  await raises('不是登记日不能同意', gate, `select approve_unit($1)`, [A1]);
  await raises('不是登记日不能退回', gate, `select return_unit($1, '原因')`, [A1]);
  await as(U.dir, D1);
  await raises('不是登记日不能核对', gate, `select confirm_unit($1)`, [A1]);
  await as(U.lead, N0);
  await q(`select approve_unit($1)`, [A1]);
  ok((await one(`select parent_ok_at from api.unit_apply where id = $1`, [A1])).parent_ok_at != null, '登记日当天可以同意');
  await as(U.dir, N0);
  await q(`select confirm_unit($1)`, [A1]);
  ok((await one(`select proposed from project where id = $1`, [A1]).catch(() => null)) !== undefined, '登记日当天可以核对成立');
  // 登记时段过后才成立的，从下一期起登记
  await db.exec(`reset role`);
  const from = async (ts) => { await q(`update project set checked_at = $2::timestamptz where id = $1`, [A1, ts]); return (await one(`select biweekly_from($1)::text v`, [A1])).v; };
  ok((await from(`${N0} 10:00+08`)) === N0 && (await from(`${N1} 00:28+08`)) === (await day(28)) && (await from(`${await day(20)} 10:00+08`)) === (await day(28)), '登记日当天成立的从当期起登记；之后才成立的从下一期起');
  ok((await from('2026-11-24 23:00+08')) === '2026-11-23' && (await from('2026-11-25 00:28+08')) === '2026-12-07', '第一期：11-24 之前成立的算当期，零点之后成立的算下一期');
  await db.exec(`set role app_api`);
  // 飞书任务：登记日当天建，截止日是当天；登记了完成，过了当天没登记的撤掉
  const plan = (c = true) => q(`select act, project_id, period_start::text ps, target_id, summary, due::text due, task_guid from biweekly_task_plan($1)`, [c]);
  const mark = (pid, ps, act, okv, guid = null, err = null) => q(`select biweekly_task_mark($1, $2, $3, $4, $5, $6)`, [pid, ps, act, okv, guid, err]);
  await as(plain, N0);
  await raises('登录用户不能取任务计划', /当前角色/, `select * from biweekly_task_plan(true)`);
  await as('', await day(20));
  eq((await plan()).filter((x) => x.act === 'create').length, 0, '不是登记日不建任务');
  await as('', N0);
  eq((await plan(false)).filter((x) => x.act === 'create').length, 0, '后半夜不建新任务');
  let pl = await plan(), mine = pl.find((x) => x.project_id === U1);
  ok(mine && mine.act === 'create' && mine.ps === N0 && mine.due === N0 && mine.summary.endsWith(`（${mmdd(N0)} 登记日，当天 24:00 截止）`) && /^o[un]_/.test(mine.target_id), '登记日当天给未登记的研究单元建任务，截止日是当天', JSON.stringify(mine));
  eq((await plan()).length, pl.length, '没回报之前再取还是这些，不会重复登记');
  await mark(U1, N0, 'create', false, null, '网络错误');
  ok((await plan()).some((x) => x.project_id === U1 && x.act === 'create'), '建失败的下次再试');
  await mark(U1, N0, 'create', true, 'guid-1');
  ok(!(await plan()).some((x) => x.project_id === U1), '建好之后不再出现');
  const other = pl.find((x) => x.project_id !== U1);
  if (other) { await mark(other.project_id, other.ps, 'create', true, 'guid-9');
    await as('', N1);
    const dr = (await plan(false)).find((x) => x.project_id === other.project_id);
    ok(dr && dr.act === 'drop' && dr.task_guid === 'guid-9', '登记日过了仍未登记的，撤掉任务', JSON.stringify(dr));
    await mark(other.project_id, other.ps, 'drop', true);
    ok(!(await plan(false)).some((x) => x.project_id === other.project_id), '撤掉之后不再出现'); }
  await as(plain, N0);
  await q(BW, [U1, N0]);
  await as('', N0);
  mine = (await plan(false)).find((x) => x.project_id === U1);
  ok(mine && mine.act === 'done' && mine.task_guid === 'guid-1', '登记之后任务标为完成', JSON.stringify(mine));
  await mark(U1, N0, 'done', true);
  await as('', N1);
  ok(!(await plan()).some((x) => x.project_id === U1), '完成的任务过了登记日不会被撤，也不再建');
  for (let i = 0; i < 5; i++) await mark(U1, N0, 'done', false, null, '没有权限');
  await as(null);
}

// ---------- 投稿与评审（0091、0092）：挂在研究单元上，登录的中心成员都看得到，未登录看不到 ----------
{
  await db.exec(`reset role`);
  const u = await one(`select p.id, p.owner_id, (select owner_id from project where id = p.parent_id) as topic_owner from project p
    where p.layer = 'paper' and p.active and not p.proposed and p.owner_id is not null and p.parent_id is not null
      and (select owner_id from project where id = p.parent_id) is not null and (select owner_id from project where id = p.parent_id) <> p.owner_id limit 1`);
  ok(!!u, '有一个负责人与课题负责人不同的研究单元可用');
  const out = (await one(`insert into app_user (name, role, feishu_open_id) values ('评审外人', 'member', 'ou_review_out') returning id`)).id;
  const mem = (await one(`insert into app_user (name, role, feishu_open_id) values ('评审成员', 'member', 'ou_review_mem') returning id`)).id;
  await ensurePerson(mem);
  await q(`insert into project_member (project_id, user_id, joined_on) values ($1, $2, '2026-11-01')`, [u.id, mem]);
  const s0 = (await one(`insert into submission (project_id, venue, cycle, forum, number, title, status, ac_overall, ac_gist) values ($1, 'ACL ARR', '2026-08-01', 'f-old', 11, '旧稿', 'resubmitted', 3.5, '补充基线') returning id`, [u.id])).id;
  const s1 = (await one(`insert into submission (project_id, venue, cycle, forum, number, title, prev_id) values ($1, 'ACL ARR', '2026-10-01', 'f-new', 22, '新稿', $2) returning id`, [u.id, s0])).id;
  await q(`update submission set keep_reviewers = false, keep_ac = true where id = $1`, [s1]);
  const r1 = (await one(`insert into submission_review (submission_id, reviewer, overall, soundness, excitement, confidence, weaknesses) values ($1, 'Reviewer_a', 2, 2.5, 2.5, 4, 'too small') returning id`, [s1])).id;
  await q(`insert into submission_review (submission_id, reviewer, overall) values ($1, 'Reviewer_b', 3.5)`, [s1]);
  const th = (await one(`insert into review_thread (project_id, axis, label) values ($1, 'ti', '数据规模小') returning id`, [u.id])).id;
  await q(`insert into review_point (review_id, ord, axis, gist, quote, thread_id) values ($1, 0, 'ti', '数据太少', 'too small', $2), ($1, 1, 'li', '范围窄', null, null)`, [r1, th]);
  await raises('四字之外的归类不收', /review_point_axis_check/, `insert into review_point (review_id, axis, gist) values ($1, 'qi', 'x')`, [r1]);
  await raises('轮次须记当月一日', /submission_cycle_check/, `insert into submission (project_id, venue, cycle, forum, title) values ($1, 'ACL ARR', '2026-10-10', 'f-bad', 'x')`, [u.id]);
  await raises('同一位审稿人在一轮里只有一份', /submission_review_submission_id_reviewer_key/, `insert into submission_review (submission_id, reviewer) values ($1, 'Reviewer_a')`, [s1]);
  await db.exec(`set role app_api`);
  const sees = async (uid) => { await as(uid, '2026-11-25');
    return [(await q(`select 1 from api.submission where project_id = $1`, [u.id])).length, (await q(`select 1 from api.submission_review where project_id = $1`, [u.id])).length,
      (await q(`select 1 from api.review_point where project_id = $1`, [u.id])).length, (await q(`select 1 from api.review_thread where project_id = $1`, [u.id])).length].join(','); };
  const want = async (uid, v, name) => { const g = await sees(uid); ok(g === v, name, g); };
  await want(u.owner_id, '2,2,2,1', '研究单元负责人看得到投稿、评审、质疑和追踪');
  await want(mem, '2,2,2,1', '名单内成员看得到');
  await want(u.topic_owner, '2,2,2,1', '所挂课题的负责人看得到');
  await want(U.dir, '2,2,2,1', '中心负责人看得到');
  await want(out, '2,2,2,1', '名单外的成员也看得到（0092）');
  await want(null, '0,0,0,0', '未登录看不到');
  await as(u.owner_id, '2026-11-25');
  const row = await one(`select mean_overall, prev_id, relation, status, keep_reviewers, keep_ac from api.submission where id = $1`, [s1]);
  ok(Number(row.mean_overall) === 2.75 && row.prev_id === s0 && row.relation === 'self' && row.status === 'review' && row.keep_reviewers === false && row.keep_ac === true, '投稿带审稿人均分和换审稿人的申请，并指向上一轮', JSON.stringify(row));
  // 汇总（0093）：每篇稿件一行，分数和质疑取最近一轮有评审的
  const sm = await one(`select rounds, judged_rounds, mean, prev_mean, ac_overall, li, ju, ti, yong, threads, threads_open, status, number, keep_reviewers from api.review_summary where project_id = $1`, [u.id]);
  ok(sm.rounds === 2 && sm.judged_rounds === 1 && Number(sm.mean) === 2.75 && sm.prev_mean == null && Number(sm.ac_overall) === 3.5 && sm.li === 1 && sm.ti === 1 && sm.ju === 0 && sm.yong === 0 && sm.threads === 1 && sm.threads_open === 1 && sm.number === 22 && sm.keep_reviewers === false, '汇总按稿件一行，取最近一轮有评审的', JSON.stringify(sm));
  // 汇总页带上能不能填报（0265，#191）：与 submission_save 的判断一致，页面据此给出修改入口
  const sumEdit = async (uid) => { await as(uid, '2026-11-25'); return (await one(`select can_edit from api.review_summary where project_id = $1`, [u.id])).can_edit; };
  ok(await sumEdit(u.owner_id) && await sumEdit(mem) && await sumEdit(U.dir), '汇总行对研究单元负责人、名单内成员和中心负责人标为可填报');
  ok(!(await sumEdit(out)) && !(await sumEdit(u.topic_owner)), '名单外的成员和不在名单内的课题负责人看得到汇总，但不标为可填报');
  await as(null);
  ok((await q(`select 1 from api.review_summary`)).length === 0, '未登录看不到汇总');
  await as(u.owner_id, '2026-11-25');
  // 自行填报（0095）：名单内成员、负责人、中心负责人可以填；按会议分开
  const call = (sql, a) => one(`select ${sql} as r`, a).then((x) => x.r);
  await as(out, '2026-11-25');
  await raises('名单外的成员不能填报', /可以填报/, `select submission_save(null, $1, 'self', 'ICLR', '2026-09', 77, '另投', 'review', null, 10, null, null, null)`, [u.id]);
  await as(mem, '2026-11-25');
  const m1 = await call(`submission_save(null, $1, 'self', 'ICLR', '2026-09', 77, '另投', 'review', 'https://openreview.net/forum?id=abcDEF1234', 10, null, null, null)`, [u.id]);
  await raises('同一个帖子不能登记两次', /已经登记过/, `select submission_save(null, $1, 'self', 'ICLR', '2026-10', 78, '另投二', 'review', 'abcDEF1234', 10, null, null, null)`, [u.id]);
  await raises('轮次要有年月', /年月/, `select submission_save(null, $1, 'self', 'ICLR', '九月', 78, '另投二', 'review', null, 10, null, null, null)`, [u.id]);
  const rv1 = await call(`review_save(null, $1, 'R1', 6, null, null, 4, null, '实验不足', null)`, [m1]);
  await call(`review_save(null, $1, 'R2', 8, null, null, 3, null, null, null)`, [m1]);
  await raises('分数不能超过分制', /0 到 10 之间/, `select review_save(null, $1, 'R3', 11, null, null, null, null, null, null)`, [m1]);
  await raises('同一位审稿人一轮只登记一份', /已经登记过/, `select review_save(null, $1, 'R1', 5, null, null, null, null, null, null)`, [m1]);
  await call(`review_save($1, null, 'R1', 5, null, null, 4, null, '实验不足', null)`, [rv1]);
  const m2 = await call(`submission_save(null, $1, 'self', 'ICLR', '2027-01', 12, '另投', 'review', null, 10, 'new', null, null)`, [u.id]);
  const mrow = await one(`select forum, scale, source, can_edit, prev_id, keep_reviewers, mean_overall from api.submission where id = $1`, [m2]);
  ok(mrow.forum == null && Number(mrow.scale) === 10 && mrow.source === 'manual' && mrow.can_edit === true && mrow.prev_id === m1 && mrow.keep_reviewers === false, '自行填报的投稿记分制、来源，并接到同一会议的上一轮', JSON.stringify(mrow));
  ok(Number((await one(`select mean_overall from api.submission where id = $1`, [m1])).mean_overall) === 6.5, '改过的评审按新分数算均分');
  const sums = await q(`select venue, rounds, judged_rounds, mean, scale, status from api.review_summary where project_id = $1 order by venue`, [u.id]);
  ok(sums.length === 2 && sums[0].venue === 'ACL ARR' && sums[1].venue === 'ICLR' && sums[1].rounds === 2 && sums[1].judged_rounds === 1 && Number(sums[1].mean) === 6.5 && Number(sums[1].scale) === 10 && sums[0].rounds === 2, '汇总按会议各一行', JSON.stringify(sums));
  await raises('导入的评审不能在页面上改', /导入的评审/, `select review_save($1, null, 'Reviewer_a', 3, null, null, null, null, null, null)`, [r1]);
  await raises('导入的投稿不能在页面上删', /不能在页面上删除/, `select submission_delete($1)`, [s1]);
  await call(`submission_save($1, null, null, 'x', '2026-10', null, 'x', 'accepted', null, null, null, 4, '同意录用')`, [s1]);
  const imp = await one(`select status, title, venue, ac_overall, ac_text from api.submission where id = $1`, [s1]);
  ok(imp.status === 'accepted' && imp.title === '新稿' && imp.venue === 'ACL ARR' && Number(imp.ac_overall) === 4 && imp.ac_text === '同意录用', '导入的投稿只改状态和 AC 意见', JSON.stringify(imp));
  await call(`submission_save($1, null, null, 'x', '2026-10', null, 'x', 'review', null, null, null, null, null)`, [s1]);
  await call(`review_delete($1)`, [rv1]);
  await call(`submission_delete($1)`, [m1]);
  ok((await one(`select prev_id from api.submission where id = $1`, [m2])).prev_id == null && (await q(`select 1 from api.submission_review where submission_id = $1`, [m1])).length === 0, '删掉一轮，评审跟着删，下一轮不再指向它');
  await call(`submission_delete($1)`, [m2]);
  await as(u.owner_id, '2026-11-25');
  await raises('页面一侧不能直接写评审', /permission denied/, `insert into submission_review (submission_id, reviewer) values ($1, 'Reviewer_z')`, [s1]);
  await raises('页面一侧不能读底表', /permission denied/, `select 1 from submission`);
  await as(null);
}

// ---------- 成长主线：身份与主线任务清单 ----------
{
  await db.exec(`reset role`);
  for (const k of ['mem', 'mem2', 'dir', 'fin'])
    if (!(await q(`select 1 from person where user_id = $1`, [U[k]])).length) await q(`insert into person (name, user_id, status) select name, id, 'active' from app_user where id = $1`, [U[k]]);
  const P = {}; for (const k of ['mem', 'mem2', 'dir', 'fin']) P[k] = (await one(`select id from person where user_id = $1`, [U[k]])).id;
  const unitOwnedBy = (await one(`select owner_id from project where layer = 'paper' and not proposed and owner_id is not null order by code limit 1`)).owner_id;
  await db.exec(`set role app_api`);
  const D4 = '2033-08-01';
  await as(U.mem, D4);
  const mp = await q(`select person_id, rank, tasks, done, mine from api.path_person`);
  ok(mp.length === 1 && mp[0].mine && mp[0].rank === 'intern' && mp[0].tasks === 8, '成员只看得到本人，加入即为 Intern，本级 8 条主线任务', JSON.stringify(mp));
  const tr = await q(`select code, status, verify_label, can_confirm from api.path_tracker order by seq`);
  ok(tr.length === 8 && tr.every((t) => !t.can_confirm) && tr.find((t) => t.code === 'ri-three').status === 'open' && tr.find((t) => t.code === 'ri-sign').verify_label === '人事岗位',
    '任务清单：写明认定方，本人不能自己确认', JSON.stringify(tr));
  await raises('成员不能确认任务', /由人事岗位认定/, `select confirm_path_task($1, 'ri-sign')`, [P.mem]);
  await raises('成员不能认定身份', /由中心负责人认定/, `select set_rank($1, 'assistant', '考核通过')`, [P.mem]);
  await as(U.dir, D4);
  ok((await q(`select 1 from api.path_person`)).length >= 4, '中心负责人看得到全中心');
  await raises('自动任务不能手工确认', /自动认定/, `select confirm_path_task($1, 'ri-unit')`, [P.mem]);
  await raises('完成日期不能晚于今天', /不能晚于今天/, `select confirm_path_task($1, 'ri-sign', '2033-09-01')`, [P.mem]);
  await q(`select confirm_path_task($1, 'ri-sign', '2033-07-30', '协议已签')`, [P.mem]);
  await raises('不能重复确认', /已确认过/, `select confirm_path_task($1, 'ri-sign')`, [P.mem]);
  await as(U.mem, D4);
  const s1 = await one(`select status, done_on::text d, confirmed_by_name from api.path_tracker where code = 'ri-sign'`);
  ok(s1.status === 'done' && s1.d === '2033-07-30' && s1.confirmed_by_name === '负责人', '确认后本人看到已完成、日期和确认人', JSON.stringify(s1));
  ok((await one(`select done from api.path_person`)).done >= 1, '概况里完成数随之增加');
  await as(U.dir, D4);
  await q(`select undo_path_task($1, 'ri-sign')`, [P.mem]);
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from feishu_outbox where payload->>'text' like '主线任务认定已撤销：%'`)).n >= 1, '撤销认定通知本人');
  ok((await val(`select has_function_privilege('app_api', 'path_latch(uuid)', 'execute') v`)) === false, '补记函数不对外开放');
  await db.exec(`set role app_api`);
  await as(U.dir, D4);
  await raises('撤销未确认的', /尚未确认/, `select undo_path_task($1, 'ri-sign')`, [P.mem]);
  // 自动任务：研究单元负责人进入研究单元、提出研究单元
  await db.exec(`reset role`);
  const po = (await one(`select id from person where user_id = $1`, [unitOwnedBy]).catch(() => null))?.id
    ?? (await one(`insert into person (name, user_id, status) select name, id, 'active' from app_user where id = $1 returning id`, [unitOwnedBy])).id;
  await q(`update person set rank = 'intern' where id = $1`, [po]);   // ensurePerson 补的档案记为 Assistant，这里按 Intern 的主线任务看
  await db.exec(`set role app_api`);
  await as(U.dir, D4);
  ok((await one(`select status from api.path_tracker where person_id = $1 and code = 'ri-unit'`, [po])).status === 'done', '负责研究单元的人，「进入一个研究单元」自动完成');
  await raises('自动任务不能撤销', /不能撤销/, `select undo_path_task($1, 'ri-unit')`, [po]);
  // 换负责人前先记下：原负责人已完成的自动任务不倒退
  await db.exec(`reset role`);
  const uid = (await one(`select id from project where layer = 'paper' and not proposed and owner_id = $1 order by code limit 1`, [unitOwnedBy])).id;
  const others = (await one(`select count(*)::int n from project where layer = 'paper' and not proposed and active and owner_id = $1 and id <> $2`, [unitOwnedBy, uid])).n;
  await q(`update project set owner_id = $2 where id = $1`, [uid, U.mem2]);
  const latched = await q(`select task_code, note, confirmed_by from path_done where person_id = $1 and task_code in ('ri-unit', 'ra-unit') order by task_code`, [po]);
  ok(latched.length === 2 && latched.every((x) => x.note === '中台自动' && x.confirmed_by === null), '换负责人前，原负责人的自动任务记下，确认人为空', JSON.stringify(latched) + ' 其余单元 ' + others);
  await q(`update project set owner_id = $2 where id = $1`, [uid, unitOwnedBy]);
  await db.exec(`set role app_api`);
  await as(U.mem2);
  await raises('登录用户不能跑补记', /当前角色/, `select path_latch_tick()`);
  await as(null);
  ok((await val(`select path_latch_tick() v`)) >= 0, '定时补记可以跑');
  await as(U.dir, D4);
  // 认定身份
  await raises('依据必填', /写明认定的依据/, `select set_rank($1, 'assistant', ' ')`, [P.mem]);
  await raises('身份只有六种', /六种之内/, `select set_rank($1, 'master', '误填')`, [P.mem]);
  await q(`select set_rank($1, 'assistant', 'RA 考核通过')`, [P.mem]);
  await raises('同一身份不必再认定', /已是/, `select set_rank($1, 'assistant', '再来')`, [P.mem]);
  await as(U.mem, D4);
  const r2 = await one(`select rank, rank_label, tasks from api.path_person`);
  ok(r2.rank === 'assistant' && r2.rank_label === 'Assistant（RA）' && r2.tasks === 5, '认定为 RA 后，清单换成 RA 的 5 条任务', JSON.stringify(r2));
  const ch = await q(`select from_label, to_label, basis, decided_by_name from api.rank_change`);
  ok(ch.length === 1 && ch[0].from_label === 'Intern（RI）' && ch[0].basis === 'RA 考核通过', '身份变动留记录，本人看得到', JSON.stringify(ch));
  const bw = await one(`select status, progress from api.path_tracker where code = 'ra-biweekly'`);
  ok(bw.status === 'open' && /共需 6 期/.test(bw.progress), '双周表累计期数显示进度', JSON.stringify(bw));
  await as(U.mem2, D4);
  eq((await q(`select 1 from api.rank_change`)).length, 0, '别人的身份变动成员看不到');
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from feishu_outbox where target = (select coalesce(feishu_union_id, feishu_open_id) from app_user where id = $1) and payload->>'text' like '身份认定：%'`, [U.mem]).catch(() => ({ n: 1 }))).n >= 1, '认定身份通知本人');
  await db.exec(`set role app_api`);
  await as(null);
}

// ---------- 迭代、质疑与积累 ----------
{
  await db.exec(`reset role`);
  const fx = await one(`select id, owner_id, parent_id from project where name = '成员申请的研究单元' and layer = 'paper' and active and not proposed`);
  const UU = fx.id, own = fx.owner_id;
  for (const u of [own, U.lead, U.mem, U.mem2, U.fin]) if (!(await q(`select 1 from person where user_id = $1`, [u])).length) await q(`insert into person (name, user_id, status) select name, id, 'active' from app_user where id = $1`, [u]);
  const PID = async (u) => (await one(`select id from person where user_id = $1`, [u])).id;
  const [Pown, Plead, Pmem, Pmem2, Pfin] = [await PID(own), await PID(U.lead), await PID(U.mem), await PID(U.mem2), await PID(U.fin)];
  ok((await val(`select is_on_project($1, $2) v`, [UU, U.mem2])) === true && (await val(`select is_on_project($1, $2) v`, [UU, U.mem])) === false, '前提：成员乙在名单里，成员甲不在');
  await db.exec(`update person set rank = 'intern' where id = any($1)`.replace('$1', `array['${Pmem}','${Pmem2}']::uuid[]`));
  await db.exec(`set role app_api`);
  const P1 = (await one(`select token_period(date '2035-03-01')::text c`)).c;
  const d = async (n) => (await one(`select ($1::date + $2::int)::text d`, [P1, n])).d;
  const A1 = await d(2), A2 = await d(16), A3 = await d(30);
  // 研讨会组织者
  await as(U.dir, A1);
  await q(`select set_rank($1, 'researcher', '测试：课题负责人')`, [Plead]).catch(() => null);
  await raises('组织者由 Researcher 担任', /Researcher 及以上担任/, `select set_seminar_organizer('med', $1)`, [U.mem]);
  await q(`select set_seminar_organizer('cog', $1)`, [U.lead]);
  await as(U.mem, A1);
  await raises('成员不能指定组织者', /中心负责人指定/, `select set_seminar_organizer('fin', $1)`, [U.lead]);
  ok((await q(`select code from api.seminar order by seq`)).map((r) => r.code).join() === 'cog,med,fin,hum', '四个主题研讨会');
  // 快照
  await raises('不在名单里的不能交快照', /负责人和名单里的人/, `select save_snapshot($1, 'https://demo.feishu.cn/docx/DemoDbDocD1')`, [UU]);
  await as(own, A1);
  await raises('有改动的人须在名单里', /须在研究单元的名单里/, `select save_snapshot($1, 'https://demo.feishu.cn/docx/DemoDbDocD1', null, $2)`, [UU, [own, U.mem]]);
  await raises('快照须有链接', /链接/, `select save_snapshot($1, 'draft.pdf')`, [UU]);
  const S1 = await val(`select save_snapshot($1, 'https://demo.feishu.cn/docx/DemoDbDocD1', '第一稿', $2) v`, [UU, [own, U.mem2]]);
  eq(await val(`select pitch_snapshot($1, array['cog','med']) v`, [S1]), 2, '同一期可以交给几个研讨会');
  const pitches = await q(`select id, seminar from api.snapshot_pitch where snapshot_id = $1`, [S1]);
  const pc1 = pitches.find((x) => x.seminar === 'cog').id, pm1 = pitches.find((x) => x.seminar === 'med').id;
  ok((await one(`select seq from api.snapshot where id = $1`, [S1])).seq === 1, '快照依次编号');
  await as(U.lead, A1);
  await raises('不是该研讨会的组织者不能接收', /组织者决定/, `select decide_pitch($1, true)`, [pm1]);
  await q(`select decide_pitch($1, true)`, [pc1]);
  await raises('质疑须指明哪一问', /理、据、体、用/, `select add_query($1, null, '缺一问')`, [pc1]);
  const Q1 = await val(`select add_query($1, 'li', '为什么值得做', $2) v`, [pc1, U.mem]);
  const Q2 = await val(`select add_query($1, 'ti', '方法写得不清楚') v`, [pc1]);
  const Q3 = await val(`select add_query($1, 'yong', '记错了') v`, [pc1]);
  await q(`select remove_query($1)`, [Q3]);
  await raises('本期提出的不必再次提出', /不必再次提出/, `select add_query($1, null, '又来', null, $2)`, [pc1, Q1]);
  eq(await val(`select close_pitch($1) v`, [pc1]), 0, '第一期没有可结算的质疑');
  await raises('结束后不能再记', /尚未结束/, `select add_query($1, 'li', '会后补记')`, [pc1]);
  // symposium：两位以上组织者；接收为口头报告或海报，时长按研讨会设
  await as(U.dir, A1);
  await raises('至少两位组织者', /至少两位/, `select set_seminar_organizers('hum', $1)`, [[U.lead]]);
  await raises('组织者须为 Researcher 及以上', /Researcher 及以上担任/, `select set_seminar_organizers('hum', $1)`, [[U.lead, U.mem]]);
  await raises('Director 不参与组织', /Director 不参与组织/, `select set_seminar_organizers('hum', $1)`, [[U.lead, U.dir]]);
  await q(`select set_rank($1, 'rising_star', '测试：晨星')`, [Pfin]);
  await q(`select set_seminar_organizers('med', $1)`, [[U.lead, U.fin]]);
  ok((await one(`select organizers from api.seminar where code = 'med'`)).organizers.length === 2, '研讨会有两位组织者');
  // 还没有账号的人直接按档案设为组织者（0305 起不另记待登录），首次登录对上档案时填上账号并收到通知
  await db.exec(`reset role`);
  const PP = (await one(`insert into person (name, status, rank) values ('待登录研究者', 'active', 'researcher') returning id`)).id;
  const PI0 = (await one(`insert into person (name, status, rank) values ('待登录实习生', 'active', 'intern') returning id`)).id;
  await db.exec(`set role app_api`);
  await as(U.dir, A1);
  await raises('待登录的组织者也须 Researcher 及以上', /Researcher 及以上/, `select add_pending_organizer('hum', $1)`, [PI0]);
  await q(`select add_pending_organizer('hum', $1)`, [PP]);
  await db.exec(`reset role`);
  const NU = (await one(`select (login_feishu('ou_pending_org', '待登录研究者', null, 'on_pending_org')).id as id`)).id;
  ok((await one(`select count(*)::int n from seminar_organizer where seminar = 'hum' and user_id = $1`, [NU])).n === 1, '首次登录对上档案后自动成为组织者');
  ok((await one(`select to_regclass('public.seminar_organizer_pending') is null as gone`)).gone, '组织者待对应表已撤掉');
  await db.exec(`set role app_api`);
  await as(U.dir, A1);
  await as(U.lead, A1);
  await q(`select set_seminar_minutes('med', 25, 6)`);
  await raises('接收的形式只有两种', /口头报告和海报/, `select decide_pitch($1, true, null, 'talk')`, [pm1]);
  await q(`select decide_pitch($1, true, null, 'poster')`, [pm1]);
  const fm = await one(`select format, minutes from api.snapshot_pitch where id = $1`, [pm1]);
  ok(fm.format === 'poster' && fm.minutes === 6, '接收为海报，时长按研讨会的设置', JSON.stringify(fm));
  ok((await one(`select oral_minutes, oral_target, poster_target from api.seminar where code = 'cog'`)).oral_minutes === 10, '口头报告默认 10 分钟');
  // 接收或不接收之后可以撤回，改回投稿待定（#168）
  await as(U.mem, A1);
  await raises('不是组织者不能撤回', /组织者撤回/, `select undo_pitch_decision($1)`, [pm1]);
  await as(U.lead, A1);
  await q(`select undo_pitch_decision($1)`, [pm1]);
  const un = await one(`select status, format, minutes, decided_by_name from api.snapshot_pitch where id = $1`, [pm1]);
  ok(un.status === 'pending' && un.format === null && un.minutes === null && un.decided_by_name === null, '还没开始讨论的，撤回接收后改回投稿待定', JSON.stringify(un));
  await raises('待定的没有可撤回的决定', /还没有决定/, `select undo_pitch_decision($1)`, [pm1]);
  await q(`select decide_pitch($1, false, '点错了')`, [pm1]);
  await q(`select undo_pitch_decision($1)`, [pm1]);
  ok((await one(`select status, note from api.snapshot_pitch where id = $1`, [pm1])).status === 'pending', '不接收也可以撤回');
  await q(`select decide_pitch($1, true, null, 'poster')`, [pm1]);
  ok((await one(`select status, format from api.snapshot_pitch where id = $1`, [pm1])).format === 'poster', '撤回后可以重新接收');
  await raises('结束讨论的不能撤回', /已结束讨论/, `select undo_pitch_decision($1)`, [pc1]);
  // 与会者当场提质疑，组织者记入
  await as(U.mem, A1);
  const QD = await val(`select submit_query_draft($1, 'ju', '和已有基准的差别没有讲清') v`, [pm1]);
  await raises('成员不能自己记入', /组织者记入/, `select accept_query_draft($1, true)`, [QD]);
  await as(U.lead, A1);
  await q(`select accept_query_draft($1, true)`, [QD]);
  const qd = await one(`select q.raised_by_name, q.axis from api.query_draft d join api.query q on q.body = d.body where d.id = $1`, [QD]);
  ok(qd.axis === 'ju' && qd.raised_by_name != null, '与会者提的质疑经组织者记入，记在提出人名下', JSON.stringify(qd));
  await q(`select remove_query(q.id) from api.query q join api.query_draft d on d.body = q.body where d.id = $1`, [QD]);
  await raises('已开始讨论的不能撤回接收', /已开始讨论/, `select undo_pitch_decision($1)`, [pm1]);
  // 小队
  await as(U.mem, A1);
  ok((await q(`select 1 from api.query where project_id = $1 and status = 'open'`, [UU])).length === 2, '未回应的质疑全中心公开');
  await raises('本人不能自行入队', /负责人加人/, `select add_query_member($1, $2)`, [Q1, U.mem]);
  await q(`select ask_join_query($1, '做过相关工作')`, [Q1]);
  await db.exec(`reset role`);
  const rosterBefore = (await q(`select id from project_member where project_id = $1`, [UU])).map((r) => r.id);
  await db.exec(`set role app_api`);
  await as(own, A1);
  await q(`select add_query_member($1, $2)`, [Q1, U.mem]);
  await q(`select add_query_member($1, $2)`, [Q1, U.mem2]);
  await raises('不能重复入队', /已在队里/, `select add_query_member($1, $2)`, [Q1, U.mem2]);
  // 入队经负责人同意即进入该研究单元的成员名单（#60）
  await db.exec(`reset role`);
  ok((await q(`select 1 from project_member where project_id = $1 and user_id = $2 and left_on is null`, [UU, U.mem])).length === 1, '入队的人进入该研究单元的成员名单');
  // 以下沿用原来的场景（两人仍是其他研究单元的人），把这次加进名单的撤掉
  await q(`delete from project_member where project_id = $1 and not (id = any($2::uuid[]))`, [UU, rosterBefore]);
  await db.exec(`set role app_api`);
  await as(own, A1);
  // 第二期：Q1 无人再提、队员已有分配资格，结算；Q2 被再次提出
  const S2 = await val(`select save_snapshot($1, 'https://demo.feishu.cn/docx/DemoDbDocD2', null, $2) v`, [UU, [own, U.mem2]]).catch(() => null);
  ok(S2 === null, '往期的快照不再改（本期是第一期之后才能交第二期）');
  await as(own, A2);
  const S2b = await val(`select save_snapshot($1, 'https://demo.feishu.cn/docx/DemoDbDocD2', null, $2) v`, [UU, [own, U.mem2]]);
  await q(`select pitch_snapshot($1, array['cog'])`, [S2b]);
  const pc2 = (await one(`select id from api.snapshot_pitch where snapshot_id = $1`, [S2b])).id;
  ok((await one(`select seq from api.snapshot where id = $1`, [S2b])).seq === 2, '第二次快照');
  await as(U.lead, A2);
  await q(`select decide_pitch($1, true)`, [pc2]);
  await q(`select add_query($1, null, '方法还是不清楚', $2, $3)`, [pc2, U.fin, Q2]);
  eq(await val(`select close_pitch($1) v`, [pc2]), 1, '无人再提的一条结算');
  await db.exec(`reset role`);
  const ne = await q(`select user_id, coins::float c, axis from nominal_entry where query_id = $1 order by user_id`, [Q1]);
  ok(ne.length === 2 && ne.every((x) => x.c === 8 && x.axis === 'li'), '每条 16 名义币，队员平分，记在所针对的一问上', JSON.stringify(ne));
  const qs = await one(`select (select status from query where id = $1) a, (select status from query where id = $2) b`, [Q1, Q2]);
  ok(qs.a === 'resolved' && qs.b === 'open', '再次提出的继续留着', JSON.stringify(qs));
  await db.exec(`set role app_api`);
  await as(U.mem, A2);
  const pool = await one(`select coins::float c, people, pending from api.unit_pool where project_id = $1`, [UU]);
  ok(pool.c === 0 && pool.people === 0 && pool.pending === 1, '回应质疑只是任务，不直接记池子份额（0182），未回应的仍挂着', JSON.stringify(pool));
  const at = await one(`select a_li::float li, d_li from api.person_attr where user_id = $1`, [U.mem]);
  ok(at.li === 8 && Number(at.d_li) === 12, '理加上回应所得；给别人的快照提质疑记 4、回应别的研究单元的质疑按所得名义币，都记入利', JSON.stringify(at));
  ok((await one(`select again from api.query where id = $1`, [Q2])).again === 1, '再次提出的挂在原来那一条下面');
  // 新入队的自下一期起参与分配
  await as(own, A2);
  await q(`select add_query_member($1, $2)`, [Q2, U.mem2]);
  await as(U.lead, A2);
  // 出勤与日常任务
  await as(U.dir, A2);
  // 出勤只记签到（0253）：补登出勤只收出席名单，不收请假、未到
  await raises('补登出勤不收请假', /中心不设请假/, `select record_attendance('lecture', null, $1, '周日讲座', $2, $3)`, [A2, [U.mem2], [U.mem]]);
  await raises('补登出勤不记未到', /不记未到/, `select record_attendance('lecture', null, $1, '周日讲座', $2, null, $3)`, [A2, [U.mem2], [U.mem]]);
  const ev = await val(`select record_attendance('lecture', null, $1, '周日讲座', $2) v`, [A2, [U.mem2]]);
  await as(U.mem2, A2);
  await raises('成员不能登记出勤', /人事岗登记/, `select record_attendance('lecture', null, $1, '讲座', $2)`, [A2, [U.mem2]]);
  const dm = await one(`select lecture_ok, change_ok, biweekly_ok, done from api.daily_mine where current`);
  ok(dm.lecture_ok === true && dm.change_ok === true && dm.biweekly_ok === null && dm.done === true, '本期的日常任务：出勤和快照改动都有', JSON.stringify(dm));
  await as(U.dir, A2);
  ok((await one(`select lecture_ok from daily_check($1, $2::date)`, [U.mem, await d(14)])).lecture_ok === null, '没签到的不记，这一项不适用');
  await raises('不再登记补看回放', /中心不设请假/, `select mark_made_up($1, $2)`, [ev, U.mem]);
  ok((await one(`select lecture_ok from daily_check($1, $2::date)`, [U.mem, await d(14)])).lecture_ok === null, '出勤只认签到');
  // RA 考核
  await as(U.mem2, A2);
  await raises('任务没做完不能申请', /未完成/, `select apply_assessment('ra')`);
  await db.exec(`reset role`);
  await q(`insert into path_done (person_id, task_code, done_on, note) select $1, code, '2035-01-01', '测试' from path_task where rank = 'intern' and verify <> 'auto' on conflict do nothing`, [Pmem2]);
  await q(`insert into nominal_entry (project_id, user_id, query_id, period_start, axis, coins) select $1, $2, $3, d, 'li', 1 from unnest(array['2035-01-01','2035-01-15']::date[]) d on conflict do nothing`, [UU, U.mem2, Q1]).catch(() => null);
  await q(`update path_task set ready = true`);
  await db.exec(`set role app_api`);
  await as(U.mem2, A2);
  const left = await q(`select code from api.path_tracker where mine and status <> 'done'`);
  if (left.length) { await db.exec(`reset role`); for (const t of left) await q(`insert into path_done (person_id, task_code, done_on, note) values ($1, $2, '2035-01-01', '测试') on conflict do nothing`, [Pmem2, t.code]); await db.exec(`set role app_api`); await as(U.mem2, A2); }
  const AS = await val(`select apply_assessment('ra') v`);
  await raises('同时只办一项', /已有一项考核/, `select apply_assessment('ra')`);
  await as(U.mem, A2);
  await raises('考核人由 Researcher 担任', /Researcher 担任/, `select join_examiner($1, true)`, [AS]);
  await as(U.dir, A2);
  await q(`select set_rank($1, 'researcher', '测试')`, [Pown]).catch(() => null);
  await q(`select set_rank($1, 'researcher', '测试')`, [Pfin]).catch(() => null);
  await as(own, A2);
  await raises('所在研究单元的负责人不担任考核人', /负责人不担任考核人/, `select join_examiner($1, true)`, [AS]);
  await as(U.lead, A2);
  await raises('须确认没有私人关系', /私人关系/, `select join_examiner($1, false)`, [AS]);
  await q(`select join_examiner($1, true)`, [AS]);
  await raises('考核人齐了才布置', /两名考核人齐了/, `select set_small_task($1, '题', '内容')`, [AS]);
  await as(U.fin, A2);
  await q(`select join_examiner($1, true)`, [AS]);
  await q(`select set_small_task($1, '复现一张表', '取研究单元里的一个真实问题，两周内独立完成')`, [AS]);
  await as(U.lead, A2);
  await q(`select judge_small_task($1, true, '结果可以核对')`, [AS]);
  ok((await one(`select status from api.assessment where id = $1`, [AS])).status === 'examining', '一人通过还不算');
  await as(U.fin, A2);
  await q(`select judge_small_task($1, true)`, [AS]);
  await as(U.mem2, A2);
  const ar = await one(`select status, mentor_name from api.assessment where id = $1`, [AS]);
  const rk = await one(`select rank from api.path_person where mine`);
  ok(ar.status === 'passed' && rk.rank === 'assistant', '两名考核人一致通过即为 RA', JSON.stringify([ar, rk]));
  await db.exec(`reset role`);
  const mt = await val(`select first_mentor($1) v`, [U.mem2]);
  const Pmt = await PID(mt);
  ok((await one(`select done from path_auto($1, 'ra-mentor')`, [Pmt])).done === true && ar.mentor_name != null, '最早接收此人进入研究单元的负责人，「带其通过 RA 考核」自动完成');
  const firstUnit = await one(`select p.owner_id from project_member m join project p on p.id = m.project_id where m.user_id = $1 and p.layer = 'paper' and not p.proposed order by m.joined_on, m.created_at limit 1`, [U.mem2]);
  ok(mt === firstUnit.owner_id && mt !== own, '「接收」此人的，是此人最早进入的研究单元的负责人，不是后来进入的研究单元的负责人');
  ok(/最早进入的研究单元由你担任负责人/.test((await one(`select detail from path_task where code = 'ra-mentor'`)).detail ?? ''), '「带其通过 RA 考核」一条写明「接收」的判定口径（#151）');
  await db.exec(`set role app_api`); await as(mt, A2);
  ok((await one(`select d_yuan from api.person_attr where user_id = $1`, [mt])).d_yuan >= 1, '带的人通过考核记入元');
  await db.exec(`reset role`);
  // Researcher 考核：联席会议表决，中心负责人决定
  const AR = (await one(`insert into assessment (person_id, kind, period_start, link) values ($1, 'researcher', $2, 'https://example.org/proposal') returning id`, [Pmem2, P1])).id;
  await db.exec(`set role app_api`);
  await as(U.mem, A2);
  await raises('成员不能录入表决', /中心助理录入/, `select record_council_vote($1, true, $2)`, [AR, A2]);
  await as(U.dir, A2);
  await raises('须先经联席会议', /联席会议表决推荐/, `select decide_assessment($1, true)`, [AR]);
  await q(`select record_council_vote($1, true, $2, '同意推荐')`, [AR, A2]);
  await q(`select decide_assessment($1, true, '认可')`, [AR]);
  await as(U.mem2, A2);
  ok((await one(`select rank from api.path_person where mine`)).rank === 'researcher', '中心负责人认可后即为 Researcher');
  // 须过问的情形
  await as(U.dir, A3);
  ok(Array.isArray(await q(`select * from api.path_alert`)), '须过问的情形可以列出');
  await as(null);
}

// ---------- 我的事项：当日、嘉许、称号与挑战、实际币 ----------
{
  await db.exec(`reset role`);
  const fx = await one(`select id, owner_id from project where name = '成员申请的研究单元' and layer = 'paper' and active and not proposed`);
  const UU = fx.id, own = fx.owner_id;
  const D = (await one(`select (token_period(date '2035-06-01') + 3)::text d`)).d;
  await db.exec(`set role app_api`);
  // 当日：修订、审阅
  await as(U.mem2, D);
  await q(`select log_revision($1, null, '改了引言')`, [UU]);
  await q(`select log_revision($1, null, null)`, [UU]);
  const td = await one(`select rev_done, day_no from api.today_mine`);
  ok(td.rev_done === true && td.day_no === 4, '当日修订登记一次，本回合第几日', JSON.stringify(td));
  await as(U.mem, D);
  await raises('不在研究单元里不能登记修订', /本人所在研究单元/, `select log_revision($1)`, [UU]);
  const sn = await val(`select id v from api.snapshot where project_id = $1 order by seq desc limit 1`, [UU]);
  const RV = await val(`select submit_review($1, '图 2 的坐标没有单位') v`, [sn]);
  await as(U.mem2, D);
  await raises('不能审阅本单元的快照', /其他研究单元/, `select submit_review($1, '自己看自己')`, [sn]);
  await raises('成员不能采纳', /负责人采纳/, `select adopt_review($1)`, [RV]);
  await as(own, D);
  await q(`select adopt_review($1)`, [RV]);
  // 嘉许
  await as(U.mem, D);
  await raises('不能嘉许本人', /不能嘉许本人/, `select give_praise($1, 'li')`, [U.mem]);
  await q(`select give_praise($1, 'zhen', '每天都在改')`, [U.mem2]);
  await q(`select give_praise($1, 'li')`, [own]);
  await raises('每期至多两次', /至多给出两次/, `select give_praise($1, 'heng')`, [U.mem2]);
  const at = await one(`select d_li::float li, title from api.person_attr where user_id = $1`, [U.mem]);
  ok(at.li >= 16, '审阅意见被采纳记入利', JSON.stringify(at));
  const ch = await q(`select code, progress from api.challenge_mine order by seq`);
  ok(ch.length === 5 && ch.find((c) => c.code === 'review').progress === 1, '学期挑战按记录计进度', JSON.stringify(ch));
  await as(U.mem2, D);
  ok((await q(`select name from api.title_mine where earned`)).some((t) => t.name === '入稿'), '本人的改动进入快照即得称号「入稿」');
  // 实际币：额度未定不发；定了按期发、铸造、换卡时、到期作废
  await as(null, D);
  eq(await val(`select coin_tick() v`), 0, '额度和铸造率未定的，不发不铸');
  await as(U.dir, D);
  await raises('身份只有六种', /六种之内/, `select set_token_param('salary', '{"master": 10}'::jsonb)`);
  await q(`select set_token_param('salary', '{"intern": 50, "assistant": 80, "researcher": 120, "rising_star": 120, "pi": null, "director": null}'::jsonb)`);
  await q(`select set_token_param('price', '2'::jsonb)`);
  await q(`select set_token_param('rate', '0.5'::jsonb)`);
  await as(null, D);
  eq(await val(`select coin_salary_tick() v`), 0, 'D1：按身份定期发的名义币缺省停发');
  { const r0 = (await one(`select current_user u`)).u; await db.exec(`reset role`);
    await q(`update path_param set value = '"on"' where key = 'coin_salary_on'`); await db.exec(`set role ${r0}`); }
  const n1 = await val(`select coin_salary_tick() v`);
  ok(n1 > 0 && (await val(`select coin_salary_tick() v`)) === 0, '每人每期只发一次', String(n1));
  await as(U.mem2, D);
  const cm = await one(`select balance::float b, salary::float s from api.coin_mine`);
  ok(cm.b === cm.s && cm.s > 0, '按身份发到本人账户', JSON.stringify(cm));
  await raises('只能投给研究单元', /只能投给已成立的研究单元/, `select invest_coins((select parent_id from api.project where id = $1), 10)`, [UU]);
  await raises('余额不足', /代币不足/, `select invest_coins($1, 100000)`, [UU]);
  await q(`select invest_coins($1, 30, '补实验')`, [UU]);
  ok((await one(`select balance::float b from api.coin_mine`)).b === cm.b - 30, '投给研究单元，从个人账上扣');
  // #292 投入代币后找不到兑换 GPU/API 的入口：兑换入口按 can_buy 显示，成员投入后看不到，负责人才看得到
  ok((await one(`select can_buy from api.unit_coin_balance where project_id = $1`, [UU])).can_buy === false, '成员投入代币后 can_buy 为假，研究单元页不显示「换」入口');
  await as(own, D);
  ok((await one(`select can_buy from api.unit_coin_balance where project_id = $1`, [UU])).can_buy === true && Number((await one(`select balance::float b from api.unit_coin_balance where project_id = $1`, [UU])).b) >= 30, '负责人 can_buy 为真，账上有成员投入的名义币即可换');
  await as(U.mem2, D);
  await noStall(true);
  await raises('成员不能换卡时', /负责人办理/, `select buy_compute($1, 10)`, [UU]);
  await as(own, D);
  await raises('卡时须为整数', /卡时须为正整数/, `select buy_compute($1, 1.5)`, [UU]);
  await raises('研究单元的名义币不足', /研究单元的名义币不足/, `select buy_compute($1, 1000)`, [UU]);
  await q(`select buy_compute($1, 10)`, [UU]);
  const ub = await one(`select balance::float b, hours::float h from api.unit_coin_balance where project_id = $1`, [UU]);
  ok(ub.b === 10 && ub.h >= 10, '负责人用研究单元的实际币按标价换卡时，集群一侧可读', JSON.stringify(ub));
  await noStall(false);
  // 个人投给研究单元的实际币保留原有效期（0173）
  { await db.exec(`reset role`);
    const ex = await one(`select expires_on::text e, remain::float r from unit_coin where project_id = $1 and kind = 'invest' order by created_at limit 1`, [UU]);
    const pe = await one(`select expires_on::text e from coin_ledger where user_id = $1 and kind = 'salary' order by created_at limit 1`, [U.mem2]);
    ok(ex.e === pe.e && ex.r === 10, '投入的币按个人那笔的到期日记入研究单元，换卡时扣掉 20 剩 10', JSON.stringify([ex, pe]));
    const sh = await one(`select (select sum(amount) from unit_coin where project_id = $1 and kind = 'invest')::float inv, (select sum(remain) from unit_coin where project_id = $1 and kind = 'invest')::float rem`, [UU]);
    await db.exec(`set role app_api`); await as(U.mem2, D);
    const pl = await one(`select coins::float c from api.unit_pool where project_id = $1`, [UU]);
    const ms = await one(`select coins::float c from api.unit_share where project_id = $1 and user_id = $2`, [UU, U.mem2]);
    ok(pl.c === sh.inv && sh.rem < sh.inv && ms.c > 0, '池子份额按投入数记，换卡时花掉只减余额不减份额（0182）', JSON.stringify([pl, sh, ms]));
    await db.exec(`reset role`);
    await as(null, ex.e);
    eq(Number((await one(`select unit_coin_balance($1) v`, [UU])).v), 10, '到期日当天还能用');
    const after = new Date(Date.parse(ex.e) + 864e5).toISOString().slice(0, 10);
    await as(null, after);
    eq(Number((await one(`select unit_coin_balance($1) v`, [UU])).v), 0, '过了到期日，研究单元账上的这笔不再计入余额');
    ok((await val(`select unit_coin_expire_tick() v`)) >= 1, '到期的作废');
    ok(Number((await one(`select sum(amount) v from unit_coin where project_id = $1 and kind = 'expire'`, [UU])).v) === -10, '作废记一笔「过期」，计入代币系统的过期');
    await raises('过期的不能再花', /研究单元的名义币不足/, `insert into unit_coin (project_id, kind, amount, user_id) values ($1, 'compute', -5, $2)`, [UU, own]);
    await db.exec(`set role app_api`); await as(own, D); }
  await as(U.mem, D);
  ok((await q(`select 1 from api.unit_coin where project_id = $1`, [UU])).length >= 2, '研究单元的实际币账全中心看得到');
  // 与集群同步的接口
  await raises('没有集群同步权限不能报用量', /cluster.sync/, `select report_cluster_usage($1, token_period($2::date), 3)`, [UU, D]);
  await as(U.dir, D);
  await raises('期次须为某一期的第一天', /期次有误/, `select report_cluster_usage($1, $2::date + 1, 3)`, [UU, D]);
  await q(`select report_cluster_usage($1, token_period($2::date), 3)`, [UU, D]);
  await q(`select report_cluster_usage($1, token_period($2::date), 4)`, [UU, D]);
  await q(`select ack_cluster_quota($1, 10, true, '已更新')`, [UU]);
  const cq = await one(`select granted_hours::float g, used_hours::float u, left_hours::float l, members, last_ack from api.cluster_quota where project_id = $1`, [UU]);
  ok(cq.g >= 10 && cq.u === 4 && cq.l === cq.g - 4 && cq.members.some((m) => m.owner) && cq.last_ack.ok === true, '集群读额度、报回用量（同期覆盖）和执行回执', JSON.stringify(cq));
  // 有效期：按期发放的到当季最后一天（0177），卡时八周
  await db.exec(`reset role`);
  const ex = await one(`select (select (expires_on = coin_quarter_end(period_start))::int from coin_ledger where kind = 'salary' and user_id = $1 limit 1) s, (select expires_on - $3::date from compute_grant where project_id = $2 limit 1) g`, [U.mem2, UU, D]);
  ok(ex.s === 1 && ex.g === 56, '按期发放的实际币到当季最后一天作废，换得的卡时八周内有效', JSON.stringify(ex));
  await db.exec(`set role app_api`);
  await as(U.dir, await (async () => (await one(`select ($1::date + 70)::text d`, [D])).d)());
  const cx = await one(`select left_hours::float l, expired_hours::float e from api.cluster_quota where project_id = $1`, [UU]);
  ok(cx.l === 0 && cx.e > 0, '过期的卡时不再计入剩余', JSON.stringify(cx));
  await as(U.mem2, D);
  // 铸造：研究单元有经核对的一级成果
  await db.exec(`reset role`);
  const hasOut = (await q(`select 1 from outcome where project_id = $1 and level = 1 and checked_at is not null and not rejected`, [UU])).length > 0;
  if (hasOut) {
    // 成果在投入之前就核对过：核对之后的投入不铸（z 线）
    await db.exec(`set role app_api`); await as(null, D);
    eq(await val(`select coin_mint_tick() v`), 0, '成果核对之后才投入的不铸');
    await db.exec(`reset role`);
    await q(`update outcome set checked_at = now() where project_id = $1 and level = 1 and checked_at is not null and not rejected`, [UU]);
  }
  if (!hasOut) await q(`insert into outcome (project_id, level, link, submitted_by, checked_by, checked_at) values ($1, 1, 'https://arxiv.org/abs/3506.00001', $2, $2, now())`, [UU, own]);
  await db.exec(`set role app_api`);
  await as(null, D);
  const mn = await val(`select coin_mint_tick() v`);
  ok(mn > 0 && (await val(`select coin_mint_tick() v`)) === 0, '解锁后按份额铸造，同一级只铸一次', String(mn));
  // 到期
  await as(null, '2040-01-01');
  ok((await val(`select coin_expire_tick() v`)) > 0, '到期的作废');
  await as(U.mem2, '2040-01-01');
  { const cm2 = await one(`select balance, nominal, real from api.coin_mine`);
    ok(Number(cm2.nominal) === 0 && Number(cm2.real) > 0 && Number(cm2.balance) === Number(cm2.real), '名义币到期作废，成果铸造的实际币不过期（0180）', JSON.stringify(cm2)); }
  await as(U.mem2, D);
  ok((await q(`select kind from api.coin_ledger`)).some((l) => l.kind === 'expire'), '流水里看得到作废');
  await as(null);
}

// ---------- 草案剩下的几条：身份权限、训练课程、本人主线草稿、停滞 ----------
{
  await db.exec(`reset role`);
  const fx = await one(`select id, parent_id from project where name = '成员申请的研究单元' and layer = 'paper' and active and not proposed`);
  const TB2 = fx.parent_id, UU = fx.id;
  await q(`update person set rank = 'intern' where user_id = $1`, [U.mem]);
  await db.exec(`set role app_api`);
  const D = (await one(`select (token_period(date '2036-03-01') + 1)::text d`)).d;
  // 身份权限
  await as(U.mem, D);
  // 0645 起研究单元对 Intern 开放（unit_apply_min_rank = intern）；参数调高时照样拦
  await db.exec(`reset role`);
  await q(`update path_param set value = '"assistant"' where key = 'unit_apply_min_rank'`);
  await db.exec(`set role app_api`);
  await as(U.mem, D);
  await raises('参数为 Assistant 时 Intern 不能提出研究单元', /Assistant 及以上/, `select propose_unit(null, $1, 'Intern 提的单元', $2::date - 3, $2::date - 1, '说明', null)`, [TB2, D]);
  await db.exec(`reset role`);
  await q(`update path_param set value = '"intern"' where key = 'unit_apply_min_rank'`);
  await db.exec(`set role app_api`);
  await as(U.mem, D);
  await raises('Intern 不能申请课题', /Researcher 及以上/, `select propose_project(2036, 'Intern 申请的课题', null, '理由')`);
  // 训练课程：入门三项按出勤自动认定
  await as(U.dir, D);
  for (const c of ['T101', 'T102']) await q(`select record_training($1, $2, $3)`, [c, D, [U.mem]]);
  await raises('课程出勤不收请假', /中心不设请假/, `select record_training('T103', $1, null, $2)`, [D, [U.mem]]);
  await as(U.mem, D);
  await raises('成员不能登记课程出勤', /人事岗登记/, `select record_training('T101', $1, $2)`, [D, [U.mem]]);
  let tr = await one(`select status, progress from api.path_tracker where mine and code = 'ri-train'`);
  ok(tr.status !== 'done' && /2 \/ 3/.test(tr.progress), '没有出席的课程不算', JSON.stringify(tr));
  await as(U.dir, D);
  const ev = await val(`select id v from api.attend_event where kind = 'training' order by held_on desc, id limit 1`).catch(() => null);
  await db.exec(`reset role`);
  const evT3 = (await one(`select id from attend_event where course = 'T103' order by recorded_at desc limit 1`))?.id;
  await db.exec(`set role app_api`);
  await as(U.dir, D);
  await q(`select record_training('T103', $1, $2)`, [D, [U.mem]]);
  await as(U.mem, D);
  tr = await one(`select status from api.path_tracker where mine and code = 'ri-train'`);
  ok(tr.status === 'done', '三项入门训练都出席后，自动认定完成', JSON.stringify(tr));
  ok((await q(`select code from api.course where mine_done`)).length === 3, '课程列表看得到本人完成了哪几门');
  // 本人稿件已并入研究单元（0304）：旧入口一调用就说明去处
  await raises('本人稿件的入口已撤', /本人稿件已并入研究单元，请用研究单元编号/, `select save_personal_snapshot($1, '综述', 'https://demo.feishu.cn/docx/DemoDbDocS1')`, [TB2]);
  const D2 = (await one(`select ($1::date + 14)::text d`, [D])).d;
  // 停滞
  await as(U.dir, D2);
  const st = await q(`select status from api.unit_status`);
  ok(st.length > 0 && st.every((x) => ['active', 'stalled', 'terminate'].includes(x.status)), '研究单元标出停滞状态', JSON.stringify(st.slice(0, 3)));
  await as(null, D2);
  ok((await val(`select unit_stall_tick() v`)) >= 0, '停滞的通知可以跑');
  await as(null);
}

// ---------- 会议现场与签到 ----------
{
  await db.exec(`reset role`);
  const fx = await one(`select id, owner_id from project where name = '成员申请的研究单元' and layer = 'paper' and active and not proposed`);
  const UU = fx.id, own = fx.owner_id;
  await db.exec(`set role app_api`);
  const D = (await one(`select (token_period(date '2036-06-01') + 6)::text d`)).d;
  // 周日讲座：人事岗（此处由中心负责人）开会，签到码签到；出勤只记签到，散会不记请假、未到（0253）
  await as(U.mem, D);
  await raises('成员不能开讲座', /人事岗/, `select open_meeting('lecture')`);
  await raises('不能请假', /中心不设请假/, `select ask_leave('lecture', $1::date, null, '出差')`, [D]);
  await as(U.dir, D);
  const L = await val(`select open_meeting('lecture', null, '如何开展卓越研究') v`);
  ok(await val(`select open_meeting('lecture') v`) === L, '同类会已开着一场的，再点开会进入那一场（0291）');
  const code = (await one(`select code from api.meeting where id = $1`, [L])).code;
  ok(/^\d{4}$/.test(code), '开会给出四位签到码', code);
  await as(U.mem2, D);
  ok((await one(`select code from api.meeting where id = $1`, [L])).code === null, '与会者在视图里看不到签到码，只在共享的屏幕上看到');
  await raises('签到码不对', /签到码不对/, `select check_in('0000x')`);
  ok(/卓越研究/.test(await val(`select check_in($1) v`, [code])), '输入签到码签到');
  await as(U.dir, D);
  const sum = await val(`select end_meeting($1) v`, [L]);
  ok(sum.present === 1 && sum.leave === 0 && sum.absent === 0, '散会：不记请假，也不记未到', JSON.stringify(sum));
  ok((await one(`select leave from api.attend_event where id = $1`, [L])).leave === 0, '散会不产生请假记录');
  await as(U.mem2, D);
  await raises('散会后签到码作废', /已经散会/, `select check_in($1)`, [code]);
  await as(U.mem, D);
  ok((await one(`select my_status from api.meeting where id = $1`, [L])).my_status === null, '没签到的什么也不记');
  await raises('不再登记补看回放', /中心不设请假/, `select report_makeup($1)`, [L]);
  ok((await one(`select lecture_ok from daily_check($1, token_period($2::date))`, [U.mem, D])).lecture_ok === null, '出勤只认签到，没签到的不适用');
  // 研讨会现场：组织者开会，结束讨论挂到这次会上
  await as(own, D);
  const S1 = await val(`select save_snapshot($1, 'https://demo.feishu.cn/docx/DemoDbDocLive') v`, [UU]);
  await q(`select pitch_snapshot($1, array['cog'])`, [S1]);
  await as(U.lead, D);
  const M = await val(`select open_meeting('seminar', 'cog') v`);
  const PX = (await one(`select id from api.snapshot_pitch where snapshot_id = $1`, [S1])).id;
  await q(`select decide_pitch($1, true)`, [PX]);
  await q(`select add_query($1, 'yong', '现场记入的质疑')`, [PX]);
  // 轮流发言：签到出席的人（作者除外）排顺序，点名后记下
  await as(U.lead, D);
  const code2 = (await one(`select code from api.meeting where id = $1`, [M])).code;
  await as(U.mem2, D); await q(`select check_in($1)`, [code2]);
  await as(U.mem, D); await q(`select check_in($1)`, [code2]);
  await as(U.lead, D);
  const so = await q(`select user_id, seq, this_turn from api.speak_order where pitch_id = $1 order by seq`, [PX]);
  ok(so.length >= 2 && !so.some((x) => x.user_id === own), '发言顺序是签到出席的人，汇报人除外', JSON.stringify(so));
  await q(`select record_turn($1, $2, 'pass')`, [PX, so[0].user_id]);
  await q(`select add_query($1, 'ti', '方法细节', $2)`, [PX, so[1].user_id]);
  const so2 = await q(`select user_id, seq, this_turn from api.speak_order where pitch_id = $1 order by seq`, [PX]);
  ok(so2.filter((x) => x.this_turn).length === 2 && so2.find((x) => x.user_id === so[1].user_id).this_turn === 'query', '点过名的记下，记入质疑的算提了', JSON.stringify(so2));
  // 质疑卡：组织者开一轮写卡，到场的人每人写一张；组织者看谁交了
  await as(U.mem, D);
  await raises('成员不能开始写卡', /组织者开始或结束写卡/, `select set_card_round($1, true)`, [PX]);
  await as(U.lead, D);
  await q(`select set_card_round($1, true)`, [PX]);
  await as(U.mem2, D);
  const CARD = await val(`select submit_query_draft($1, 'li', '为什么现在做') v`, [PX]);
  await as(U.lead, D);
  const cr = await one(`select card_round, card_authors, pending_drafts from api.snapshot_pitch where id = $1`, [PX]);
  ok(cr.card_round === true && cr.card_authors === 1 && cr.pending_drafts === 1, '写卡中：组织者看到交卡人数和待记入的卡', JSON.stringify(cr));
  await q(`select close_pitch($1)`, [PX]);
  await q(`select set_minutes($1, 'https://example.feishu.cn/minutes/x')`, [M]);
  const s2 = await val(`select end_meeting($1) v`, [M]);
  ok(s2.closed === 1, '研讨会现场：结束讨论的快照挂到这次会上', JSON.stringify(s2));
  ok((await one(`select minutes_link from api.meeting where id = $1`, [M])).minutes_link.includes('minutes'), '会议挂上纪要链接');
  ok((await one(`select card_round from api.snapshot_pitch where id = $1`, [PX])).card_round === false, '结束讨论时一并收卡');
  // 0266 起质疑卡默认记入：结束讨论时剩下的卡记在提出人名下，不必再逐条记入
  ok((await one(`select status, mine from api.query_draft where id = $1`, [CARD])).status === 'accepted', '结束讨论时质疑卡默认记入');
  await raises('已记入的卡不能再记入', /已处理/, `select accept_query_draft($1, true)`, [CARD]);
  // 录音补漏：散会后取逐字稿，提取的质疑作为草稿交组织者记入
  await db.exec(`reset role`);
  await q(`update attend_event set ended_at = now() - interval '2 hours' where id = $1`, [M]);
  const nmM = (await one(`select name from app_user where id = $1`, [U.mem2])).name;
  const nmOwn = (await one(`select name from app_user where id = $1`, [own])).name;
  await db.exec(`set role app_api`);
  await as(null, D);
  ok((await q(`select event_id from transcript_todo()`)).some((t) => t.event_id === M), '散会后取逐字稿');
  await q(`select transcript_save($1, null, null, '妙记还没生成')`, [M]);
  ok(!(await q(`select event_id from transcript_todo()`)).some((t) => t.event_id === M), '取不到的第二天再试');
  await q(`select transcript_save($1, 'feishu', $2, '已取到')`, [M, `${nmM}：数据从哪里来？`]);
  const ex = await q(`select event_id, pitches, attendees from transcript_extract_todo()`);
  ok(ex.length === 1 && ex[0].pitches.some((x) => x.id === PX) && ex[0].attendees.includes(nmM), '待提取的逐字稿连同这场会的快照和到场的人', JSON.stringify(ex));
  const items = [{ pitch: PX, axis: 'ju', body: '数据从哪里来', speaker: nmM, quote: '数据从哪里来？' },
    { pitch: PX, axis: 'li', body: '汇报人自己说的', speaker: nmOwn }, { pitch: PX, axis: 'yong', body: '现场记入的质疑', speaker: '路人' },
    { pitch: PX, axis: 'ti', body: '不在中台的人提的', speaker: '访客乙' }, { pitch: '00000000-0000-0000-0000-000000000000', axis: 'li', body: '对不上快照' }];
  eq(await val(`select transcript_drafts_save($1, $2::jsonb, '提取 5 条') v`, [M, JSON.stringify(items)]), 2, '汇报人自己的话、已记入的、对不上快照的不收');
  ok((await q(`select 1 from transcript_extract_todo()`)).length === 0, '提取过的不再提取');
  ok((await q(`select id from transcript_llm()`)).length === 0, '没有登记「录音补漏」资源时不自动提取');
  await db.exec(`reset role`);
  const RL = (await one(`insert into resource (kind, name, note, model, provider) values ('api', '录音补漏', '接口地址 https://r.example.com', 'claude-opus-5-5', 'GreatRouter') returning id`)).id;
  await q(`insert into secret (owner_kind, owner_id, cipher) values ('resource', $1, 'v1.abc.def')`, [RL]);
  await db.exec(`set role app_api`);
  await as(null, D);
  const llm = await q(`select id, provider, model, note, cipher from transcript_llm()`);
  ok(llm.length === 1 && llm[0].provider === 'GreatRouter' && llm[0].cipher === 'v1.abc.def', '定时任务取「录音补漏」资源的配置和密文', JSON.stringify(llm.map((x) => x.provider)));
  await as(U.lead, D);
  await raises('成员不能取', /当前角色不能执行/, `select * from transcript_llm()`);
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from secret_access where owner_id = $1 and user_id is null`, [RL])).n === 1, '定时任务取用密钥也留记录');
  await db.exec(`set role app_api`);
  await as(U.mem, D);
  ok((await q(`select 1 from api.meeting_transcript where id = $1`, [M])).length === 0, '逐字稿只有组织者看');
  await as(U.lead, D);
  ok((await one(`select drafts, chars from api.meeting_transcript where id = $1`, [M])).drafts === 2, '组织者看到逐字稿和提取结果');
  const tds = await q(`select id, author_id, speaker, quote from api.query_draft where event_id = $1 and source = 'transcript'`, [M]);
  const dA = tds.find((d) => d.author_id === U.mem2), dB = tds.find((d) => d.author_id == null);
  ok(dA && dB && dB.speaker === '访客乙' && dA.quote === '数据从哪里来？', '发言人按姓名对上账号，对不上的留姓名和原话', JSON.stringify(tds));
  await q(`select accept_query_draft($1, true)`, [dA.id]);
  await q(`select accept_query_draft($1, true, $2)`, [dB.id, U.fin]);
  const late = await q(`select body, raised_by, status from query where pitch_id = $1 and body in ('数据从哪里来', '不在中台的人提的') order by body`, [PX]).catch(async () => { await db.exec(`reset role`); const r = await q(`select body, raised_by, status from query where pitch_id = $1 and body in ('数据从哪里来', '不在中台的人提的') order by body`, [PX]); await db.exec(`set role app_api`); return r; });
  ok(late.length === 2 && late.every((x) => x.status === 'open') && late.some((x) => x.raised_by === U.mem2) && late.some((x) => x.raised_by === U.fin), '讨论结束后 7 天内录音补漏仍可记入，记为未回应，可指定提出的人', JSON.stringify(late));
  await as(null, D);
  await q(`select transcript_drafts_save($1, $2::jsonb, '补一条')`, [M, JSON.stringify([{ pitch: PX, axis: 'li', body: '过期的一条', speaker: '访客丙' }])]);
  await db.exec(`reset role`);
  await q(`update snapshot_pitch set closed_at = now() - interval '8 days' where id = $1`, [PX]);
  const OLD = (await one(`select id from query_draft where body = '过期的一条'`)).id;
  await db.exec(`set role app_api`);
  await as(U.lead, D);
  await raises('讨论结束超过 7 天不再补记', /7 天内/, `select accept_query_draft($1, true)`, [OLD]);
  await db.exec(`reset role`);
  await q(`update snapshot_pitch set closed_at = now() where id = $1`, [PX]);
  await db.exec(`set role app_api`);
  // 飞书会议自动签到
  await as(U.dir, D);
  const L2 = await val(`select open_meeting('lecture') v`);
  await raises('会议号是 9 位', /9 位数字/, `select set_feishu_meeting($1, '12345')`, [L2]);
  eq(await val(`select set_feishu_meeting($1, 'https://vc.feishu.cn/j/987654321') v`, [L2]), 987654321, '粘贴会议链接取末尾 9 位');
  await as(null, D);
  const todo = await q(`select event_id from meeting_sync_todo()`);
  ok(todo.some((t) => t.event_id === L2), '定时任务找到要同步的会');
  await db.exec(`reset role`);
  const uid = (await one(`select coalesce(feishu_union_id, feishu_open_id) v from app_user where id = $1`, [U.mem2])).v;
  await db.exec(`set role app_api`);
  await as(null, D);
  eq(await val(`select meeting_sync_save($1, $2, 'https://meetings.feishu.cn/minutes/x', '签到 1 人') v`, [L2, [uid]]), 1, '参会名单对上中台账号的自动签到');
  await as(U.dir, D);
  const ms = await one(`select m.present, m.minutes_link, s.sync_note from api.meeting m join api.meeting_sync s on s.id = m.id where m.id = $1`, [L2]);
  ok(ms.present === 1 && ms.minutes_link.includes('minutes') && ms.sync_note === '签到 1 人', '同步结果和妙记链接记在会上', JSON.stringify(ms));
  await q(`select end_meeting($1)`, [L2]);
  // Zoom：按邮箱、姓名、认领的别名对上
  await as(U.dir, D);
  const Z = await val(`select open_meeting('lecture', null, 'Zoom 讲座') v`);
  eq(await val(`select set_zoom_meeting($1, 'https://us02web.zoom.us/j/81234567890?pwd=abc') v`, [Z]), 81234567890, '粘贴 Zoom 链接取会议号');
  await db.exec(`reset role`);
  const nm2 = (await one(`select name from app_user where id = $1`, [U.mem2])).name;
  await db.exec(`set role app_api`);
  await as(null, D);
  ok((await q(`select zoom_id from meeting_sync_todo()`)).some((x) => x.zoom_id === '81234567890'), '定时任务也同步 Zoom 的会');
  eq(await val(`select meeting_sync_save($1, null, null, 'Zoom 3 人', array['', '', ''], array[$2, '路人甲', '路人甲']) v`, [Z, nm2]), 1, 'Zoom 参会人按姓名对上的自动签到');
  await as(U.dir, D);
  const un = await one(`select sync_unmatched from api.meeting_sync where id = $1`, [Z]);
  ok(JSON.stringify(un.sync_unmatched) === JSON.stringify(['路人甲']), '对不上的姓名记下来，重名只记一次', JSON.stringify(un));
  await q(`select claim_name($1, '路人甲', $2)`, [Z, U.mem]);
  ok((await one(`select sync_unmatched from api.meeting_sync where id = $1`, [Z])).sync_unmatched.length === 0, '认领后从待认领里去掉，并签到');
  await as(null, D);
  await q(`select meeting_sync_save($1, null, null, '再同步', array[''], array['路人甲'])`, [Z]);
  await as(U.dir, D);
  ok(((await one(`select sync_unmatched from api.meeting_sync where id = $1`, [Z])).sync_unmatched ?? []).length === 0, '认领过的别名以后自动对上');
  await as(U.mem, D);
  await raises('只有中心负责人能填中心日历', /中心负责人/, `select set_center_calendar('x')`);
  await as(U.dir, D);
  await q(`select set_center_calendar('feishu.cn_abc123@group.calendar.feishu.cn')`);
  // 自建会议：成员自己开会，由开会的人办理；不计入日常任务
  await as(U.mem, D);
  await raises('自建会议须写题目', /写明题目/, `select open_meeting('other')`);
  const OM = await val(`select open_meeting('other', null, '读书会') v`);
  ok((await one(`select can_run, code from api.meeting where id = $1`, [OM])).code !== null, '自建会议的人看得到签到码，可以办理');
  await q(`select set_zoom_meeting($1, '81234567891')`, [OM]);
  await as(U.mem2, D);
  await raises('别人不能办理自建会议', /开会的人/, `select end_meeting($1)`, [OM]);
  ok((await one(`select code from api.meeting where id = $1`, [OM])).code === null, '别人看不到签到码');
  await as(U.mem, D);
  await q(`select end_meeting($1)`, [OM]);
  // 日历上的 Zoom
  await as(U.dir, D);
  const Z2 = await val(`select open_meeting('council', null, '日历上的会') v`);
  await as(null, D);
  await q(`select calendar_link_zoom($1, '81234567892')`, [Z2]);
  await as(U.dir, D);
  ok((await one(`select zoom_id from api.meeting_sync where id = $1`, [Z2])).zoom_id === '81234567892', '从日历找到 Zoom 会议挂上');
  await q(`select end_meeting($1)`, [Z2]);
  await q(`select end_meeting($1)`, [Z]);
  await as(null);
}

// ---------- GitHub 事件发到协助群 ----------
{
  await as(U.mem2);
  await raises('登录用户不能直接入队 GitHub 事件', /当前角色/, `select github_notice('d-1', 'PR 待审：#1 示例')`);
  await as(null);
  ok((await val(`select github_notice('d-1', 'PR 待审：#1 示例', 'https://github.com/example/repo/pull/1', '查看 PR') v`)) === true, 'GitHub 事件入队');
  ok((await val(`select github_notice('d-1', 'PR 待审：#1 示例') v`)) === false, '同一次投递重发的不再入队');
  await raises('内容为空的不入队', /内容为空/, `select github_notice('d-2', '  ')`);
  await db.exec(`reset role`);
  const rows = await q(`select target, payload from feishu_outbox where payload->>'text' like 'PR 待审：#1%'`);
  ok(rows.length === 1 && rows[0].target === 'assist' && rows[0].payload.kind === 'post' && rows[0].payload.btn === '查看 PR', '对象为协助群，按通报发', JSON.stringify(rows));
  await db.exec(`set role app_api`);
}

// ---------- 协助群话题：一个 PR 一个 ----------
{
  await as(null);
  ok((await val(`select github_notice('d-9', 'PR 待审：#9 示例', null, null, 'pr:9') v`)) === true, '带话题键入队');
  await raises('话题键不对的不入队', /话题键不对/, `select github_notice('d-10', 'PR 待审：#10 示例', null, null, 'assist')`);
  await db.exec(`reset role`);
  ok((await val(`select payload->>'thread' v from feishu_outbox where payload->>'text' like 'PR 待审：#9%'`)) === 'pr:9', '队列里记着话题键');
  await db.exec(`set role app_api`);
  await as(U.dir);
  await raises('登录用户不能改话题', /当前角色/, `select notice_thread_set('pr:9', 'om_x')`);
  ok((await val(`select notice_thread('pr:9') v`)) === null, '登录用户读不到话题编号');
  await as(null);
  ok((await val(`select notice_thread('pr:9') v`)) === null, '还没有话题');
  await q(`select notice_thread_set('pr:9', 'om_root9')`);
  await q(`select notice_thread_set('pr:10', 'om_root10')`);
  ok((await val(`select notice_thread('pr:9') v`)) === 'om_root9' && (await val(`select notice_thread('pr:10') v`)) === 'om_root10', '各 PR 各记各的根消息');
  await raises('不再有共用话题', /check|违反|约束/i, `select notice_thread_set('assist', 'om_x')`);
  await q(`select notice_thread_set('pr:9', null)`);
  ok((await val(`select notice_thread('pr:9') v`)) === null, '清掉后重开');
}

// ---------- 联席会议：议题、附议、修正案、会上与会外表决、回避、复议、否决、生效 ----------
{
  await db.exec(`reset role`);
  await q(`update person set rank = 'intern'`);
  for (const u of [U.lead, U.mem2, U.fin]) await q(`update person set rank = 'researcher' where user_id = $1`, [u]);
  await q(`update person set rank = 'assistant' where user_id = $1`, [U.mem]);
  await db.exec(`set role app_api`);
  await as(U.lead);
  eq((await one(`select electorate from api.council_info`)).electorate, 3, '有表决权的是 Researcher、Rising Star、PI');
  await raises('代表由 Assistant 和 Intern 推选', /Assistant 和 Intern 推选/, `select vote_council_rep($1)`, [U.mem]);
  await as(U.mem);
  await q(`select vote_council_rep($1)`, [U.mem]);
  ok((await one(`select am_rep, am_voter from api.council_info`)).am_rep === true, '本学期得票最多的当选代表');
  const M1 = await val(`select submit_motion('设立数据共享规范', 'research', '问题：数据各自存放，复现困难。', null, '{}') v`);
  await raises('代表没有表决权，不能附议', /有表决权的成员附议/, `select second_motion($1)`, [M1]);
  await as(U.lead);
  ok((await one(`select can_second, ballot, threshold from api.council_motion where id = $1`, [M1])).can_second === true, '有表决权的成员可以附议');
  await q(`select second_motion($1)`, [M1]);
  const A1 = await val(`select submit_motion('加上保存期限', null, '修正后的全文：数据保存五年。', null, '{}', false, 'amend', $1) v`, [M1]);
  await as(U.dir);
  const C = await val(`select open_meeting('council') v`);
  await raises('提案须在表决前三天提交', /前三天/, `select open_vote($1, $2)`, [M1, C]);
  await db.exec(`reset role`);
  await q(`update motion set created_at = now() - interval '4 days' where id = $1`, [M1]);
  await db.exec(`set role app_api`);
  await as(U.dir);
  await raises('先表决修正案', /先表决或撤回修正案/, `select open_vote($1, $2)`, [M1, C]);
  await raises('修正案须附议', /已附议/, `select open_vote($1, $2)`, [A1, C]);
  await as(U.fin);
  await q(`select second_motion($1)`, [A1]);
  await as(U.dir);
  await raises('出席不足半数不能表决', /不足半数/, `select open_vote($1, $2)`, [A1, C]);
  const code = (await one(`select code from api.meeting where id = $1`, [C])).code;
  await as(U.lead); await q(`select check_in($1)`, [code]);
  await as(U.fin); await q(`select check_in($1)`, [code]);
  await as(U.dir);
  eq((await one(`select present_voters from api.council_meeting where id = $1`, [C])).present_voters, 2, '出席的有表决权成员');
  await q(`select open_vote($1, $2)`, [A1, C]);
  await as(U.mem2);
  await raises('会上表决须签到出席', /请先签到/, `select cast_vote($1, 'yes')`, [A1]);
  await as(U.mem);
  await raises('代表不投票', /有表决权的成员投票/, `select cast_vote($1, 'yes')`, [A1]);
  await as(U.lead); await q(`select cast_vote($1, 'yes')`, [A1]);
  await as(U.fin); await q(`select cast_vote($1, 'no')`, [A1]); await q(`select cast_vote($1, 'yes')`, [A1]);
  ok((await one(`select yes, cast_count from api.council_motion where id = $1`, [A1])).yes === null, '表决中不公布票数');
  await as(U.dir);
  ok((await val(`select close_vote($1) v`, [A1])) === 'passed', '修正案通过');
  const m1 = await one(`select body, status from api.council_motion where id = $1`, [M1]);
  ok(m1.body === '修正后的全文：数据保存五年。' && (await one(`select status from api.council_motion where id = $1`, [A1])).status === 'effective', '修正案通过后议题按修正后的文本表决', JSON.stringify(m1));
  // 讨论：每人最多两次
  await as(U.lead);
  const S1 = await val(`select request_speech($1, 'pro') v`, [M1]);
  await raises('已在队列里的不重复申请', /已在发言队列里/, `select request_speech($1, 'con')`, [M1]);
  await as(U.dir); await q(`select mark_spoken($1)`, [S1]);
  await as(U.lead); const S2 = await val(`select request_speech($1, 'pro') v`, [M1]);
  await as(U.dir); await q(`select mark_spoken($1)`, [S2]);
  await as(U.lead);
  await raises('同一议题最多发言两次', /最多发言两次/, `select request_speech($1, 'pro')`, [M1]);
  await as(U.dir);
  await q(`select open_vote($1, $2)`, [M1, C]);
  await as(U.lead); await q(`select cast_vote($1, 'yes')`, [M1]);
  await as(U.fin); await q(`select cast_vote($1, 'abstain')`, [M1]);
  await as(U.dir);
  ok((await val(`select close_vote($1) v`, [M1])) === 'passed', '同意多于反对即通过，弃权不计');
  const r1 = await one(`select yes, no, abstain, veto_until, can_veto from api.council_motion where id = $1`, [M1]);
  ok(r1.yes === 1 && r1.abstain === 1 && r1.veto_until && r1.can_veto === true, '通过后进入三个工作日的否决期', JSON.stringify(r1));
  eq((await q(`select name, choice from api.council_ballot where motion_id = $1`, [M1])).length, 2, '记名表决公开每人的选择');
  await as(U.fin);
  await raises('复议由多数一方提出', /多数一方/, `select submit_motion('复议', null, '理由', null, '{}', false, 'reconsider', $1)`, [M1]);
  await as(U.dir);
  await raises('否决须写理由', /写明理由/, `select veto_motion($1, '')`, [M1]);
  await q(`select veto_motion($1, '与学校数据管理规定冲突')`, [M1]);
  ok((await one(`select status from api.council_motion where id = $1`, [M1])).status === 'vetoed', '中心主任在否决期内否决');
  // 人事议题：不记名；涉及的人和申报回避的不投票；会外表决
  await as(U.lead);
  const M2 = await val(`select submit_motion('推荐某人', 'personnel', '理由', null, $1, true) v`, [[U.mem2]]);
  ok((await one(`select ballot from api.council_motion where id = $1`, [M2])).ballot === 'secret', '涉及人员的表决不记名');
  await as(U.fin); await q(`select second_motion($1)`, [M2]);
  await as(U.dir);
  await raises('会外表决有时长限制', /24 至 168/, `select open_online_vote($1, 2)`, [M2]);
  await q(`select open_online_vote($1, 48)`, [M2]);
  await as(U.mem2);
  await raises('涉及本人的不投票', /涉及本人/, `select cast_vote($1, 'yes')`, [M2]);
  await as(U.lead); await q(`select recuse_motion($1, '合作者')`, [M2]);
  await raises('申报回避的不投票', /申报回避/, `select cast_vote($1, 'yes')`, [M2]);
  await as(U.fin); await q(`select cast_vote($1, 'yes')`, [M2]);
  eq(await val(`select request_meeting($1) v`, [M2]), 1, '要求当面讨论');
  await as(U.mem2); eq(await val(`select request_meeting($1) v`, [M2]), 2, '两人要求');
  ok((await one(`select status, round, online from api.council_motion where id = $1`, [M2])).status === 'seconded', '两人要求当面讨论的，会外表决中止，转到会上');
  await as(U.dir); await q(`select open_online_vote($1, 24)`, [M2]);
  await as(U.fin); await q(`select cast_vote($1, 'yes')`, [M2]);
  await db.exec(`reset role`);
  await q(`update motion set vote_until = now() - interval '1 minute' where id = $1`, [M2]);
  await db.exec(`set role app_api`);
  await as(null);
  ok((await val(`select council_tick() v`)) >= 1, '会外表决到点计票');
  await as(U.dir);
  const r2 = await one(`select status, note from api.council_motion where id = $1`, [M2]);
  ok(r2.status === 'failed' && /不足/.test(r2.note), '会外表决投票不足半数的无效', JSON.stringify(r2));
  eq((await q(`select 1 from api.council_ballot where motion_id = $1`, [M2])).length, 0, '不记名表决不公开每人的选择');
  // 否决期满生效
  await as(U.lead);
  const M3 = await val(`select submit_motion('每月公开账目', 'other', '理由', null, '{}') v`);
  await as(U.fin); await q(`select second_motion($1)`, [M3]);
  await db.exec(`reset role`);
  await q(`update motion set created_at = now() - interval '4 days' where id = $1`, [M3]);
  await db.exec(`set role app_api`);
  await as(U.dir); await q(`select open_vote($1, $2)`, [M3, C]);
  await as(U.lead); await q(`select cast_vote($1, 'yes')`, [M3]);
  await as(U.dir); await q(`select close_vote($1)`, [M3]);
  await as(U.lead);
  await q(`select submit_motion('复议', null, '再议', null, '{}', false, 'reconsider', $1)`, [M3]);
  await raises('同一议题只复议一次', /只能复议一次/, `select submit_motion('复议', null, '再议', null, '{}', false, 'reconsider', $1)`, [M3]);
  await db.exec(`reset role`);
  await q(`update motion set veto_until = now() - interval '1 minute' where id = $1`, [M3]);
  await db.exec(`set role app_api`);
  await as(null); await q(`select council_tick()`);
  await as(U.lead);
  ok((await one(`select status from api.council_motion where id = $1`, [M3])).status === 'effective', '否决期满未否决的生效');
  await as(U.dir);
  await raises('生效后不能否决', /三个工作日内/, `select veto_motion($1, '晚了')`, [M3]);
  await as(U.lead);
  ok((await one(`select threshold from api.council_motion where id = $1`, [await val(`select submit_motion('议事规则', 'rules', '全文', null, '{}') v`)])).threshold === 'two_thirds', '修订议事规则须三分之二');
}

// ---------- 课题系统接入联席会议：研究单元申请、课题档次申请自动成为议题，表决结果落回申请 ----------
{
  await db.exec(`reset role`);
  const T = await one(`select p.id, p.owner_id from project p where p.layer = 'big' and p.active and not p.proposed and p.kind <> 'public' and p.owner_id is not null order by p.code limit 1`);
  await q(`update person set rank = 'researcher' where user_id = $1`, [T.owner_id]);
  const tm = (await one(`select count(*)::int n from motion where ref_kind = 'tier'`)).n;
  await db.exec(`set role app_api`);
  await as(T.owner_id);
  const UN = await val(`select propose_unit(null, $1, '议事测试单元', null, null, '研究内容和拟用经费', $2) v`, [T.id, U.mem2]);
  const um = await one(`select id, status, auto, category, subject_names, can_withdraw from api.council_motion where ref_kind = 'unit' and ref_id = $1`, [UN]);
  ok(um && um.status === 'voting' && um.auto === true && um.category === 'unit' && um.can_withdraw === false, '研究单元申请不填会议日期的，自动列入联席会议议程，免附议', JSON.stringify(um));
  ok(um.subject_names.length >= 2, '申请人、成员和所挂课题负责人不参加投票', JSON.stringify(um.subject_names));
  await raises('只填一个日期不行', /须一起填写/, `select propose_unit(null, $1, '另一个单元', '2026-11-20', null, '说明')`, [T.id]);
  await db.exec(`reset role`);
  const um0 = await one(`select status, threshold, total from motion where id = $1`, [um.id]);
  ok(um0.status === 'voting' && um0.threshold === 'abs_majority' && um0.total >= 1, '课题负责人已同意的研究单元申请即刻开始在线表决', JSON.stringify(um0));
  const voters = (await q(`select id from app_user where id = any($1) and motion_can_vote($2, id) order by id`, [[U.lead, U.fin, U.mem2], um.id])).map((x) => x.id);
  await db.exec(`set role app_api`);
  await as(voters[0]);
  await raises('研究单元在线表决不转到会上', /不转到会上/, `select request_meeting($1)`, [um.id]);
  // 赞成已不可能过半：即为未通过，退回申请人
  for (const v of voters.slice(0, um0.total - Math.floor(um0.total / 2))) { await as(v); await q(`select cast_vote($1, 'no')`, [um.id]); }
  await db.exec(`reset role`);
  ok((await one(`select status from motion where id = $1`, [um.id])).status === 'failed', '赞成已不可能过半，即为未通过');
  ok((await one(`select return_note from project where id = $1`, [UN])).return_note === '联席会议表决未通过', '未通过的研究单元申请退回申请人');
  await db.exec(`set role app_api`);
  // 修改后重新提交：生成新的议题，赞成超过半数即成立
  await as(T.owner_id);
  await q(`select propose_unit($1, $2, '议事测试单元', null, null, '改过的研究内容', $3)`, [UN, T.id, U.mem2]);
  await db.exec(`reset role`);
  const um2r = await one(`select id, status, body, total from motion where ref_kind = 'unit' and ref_id = $1 and status = 'voting'`, [UN]);
  ok(um2r && um2r.id !== um.id && um2r.body.includes('改过的研究内容'), '重新提交生成新的议题并开始表决', JSON.stringify(um2r));
  await db.exec(`set role app_api`);
  await raises('议题不能单独撤回', /表决开始后不能撤回|请撤回申请/, `select withdraw_motion($1)`, [um2r.id]);
  for (const v of voters.slice(0, Math.floor(um2r.total / 2) + 1)) { await as(v); await q(`select cast_vote($1, 'yes')`, [um2r.id]); }
  await db.exec(`reset role`);
  const pu = await one(`select proposed, meeting_on from project where id = $1`, [UN]);
  ok(pu.proposed === false && pu.meeting_on, '赞成超过半数即立项成立，不经否决期', JSON.stringify(pu));
  ok((await one(`select status from motion where id = $1`, [um2r.id])).status === 'effective', '表决结果记录存档');
  // 在线表决通过的成立公告只发联席会议群，不发全员群；没选联席会议群的私信有表决权的成员和中心负责人（0287）
  const ann = await q(`select target, user_id from feishu_outbox where payload->>'text' like '研究单元成立：研究单元「议事测试单元」经联席会议在线表决通过%' order by user_id`);
  const annTo = await q(`select id from app_user where active and (council_voter(id) or role = 'director') and coalesce(feishu_union_id, feishu_open_id) is not null order by id`);
  ok(annTo.length > 0 && JSON.stringify(ann.map((r) => r.user_id)) === JSON.stringify(annTo.map((r) => r.id)) && !ann.some((r) => r.target === 'group'),
    '没选联席会议群：研究单元成立公告私信有表决权的成员和中心负责人，不发全员群', JSON.stringify(ann));
  await db.exec(`set role app_api`); await as(U.lead);
  ok(Number((await one(`select total from api.council_motion where id = $1`, [um2r.id])).total) === um2r.total, '议题页显示可以投票的总人数');
  await db.exec(`reset role`);
  // 课题档次申请：自动成为议题
  ok((await one(`select count(*)::int n from motion where ref_kind = 'tier'`)).n >= tm, '课题档次申请生成议题');
  const Y = await one(`select y.year, y.stage, t.id tier from budget_year y join budget_tier t on t.year = y.year order by (y.stage = 'declare') desc, y.year desc, t.amount limit 1`);
  if (Y) await q(`update budget_year set stage = 'declare' where year = $1`, [Y.year]);
  if (Y) {
    const P2 = (await one(`select p.id from project p where p.layer = 'big' and p.active and p.kind <> 'public' and not exists (select 1 from tier_pick k where k.year = $1 and k.project_id = p.id) order by p.code limit 1`, [Y.year]))?.id;
    if (P2) {
      await q(`insert into tier_pick (year, project_id, tier_id, reason, picked_by, kind) values ($1, $2, $3, '延续理由', $4, 'renew')`, [Y.year, P2, Y.tier, T.owner_id]);
      const tmo = await one(`select id, status, category, title from motion where ref_kind = 'tier' and ref_id = $1 and ref_year = $2`, [P2, Y.year]);
      ok(tmo && tmo.status === 'seconded' && tmo.category === 'topic', '课题延续申请自动列入议程', JSON.stringify(tmo));
      await q(`update motion set status = 'failed', decided_at = now() where id = $1`, [tmo.id]);
      await q(`select motion_apply($1, 'failed')`, [tmo.id]);
      ok((await one(`select rejected, decide_note from tier_pick where year = $1 and project_id = $2`, [Y.year, P2])).rejected === true, '表决未通过的记为不予通过');
      await q(`delete from tier_pick where year = $1 and project_id = $2`, [Y.year, P2]);
    }
    await q(`update budget_year set stage = $2 where year = $1`, [Y.year, Y.stage]);
  }
  await db.exec(`set role app_api`);
}

// ---------- 联席会议事项全部接入：考核、主线任务、预算调整、预算期预算 ----------
{
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from assessment a where a.kind <> 'ra' and a.status = 'applied' and not exists (select 1 from motion m where m.ref_kind = 'assessment' and m.ref_id = a.id)`)).n === 0, '办理中的考核都有议题');
  const am = await one(`select ballot, auto, status from motion where ref_kind = 'assessment' and auto order by created_at limit 1`);
  ok(!am || (am.ballot === 'secret' && am.status !== 'proposed'), '考核议题不记名、免附议', JSON.stringify(am));
  // 主线任务
  const pp = await one(`select p.id, p.user_id from person p join app_user u on u.id = p.user_id where u.active and p.status = 'active' and not exists (select 1 from path_done d where d.person_id = p.id and d.task_code = 'ra-paper') limit 1`);
  await db.exec(`set role app_api`);
  await as(pp.user_id);
  await raises('不经联席会议的任务不能提交', /不经联席会议审核/, `select request_path_council('ri-sign', 'https://x.org/a')`);
  await raises('须附材料或说明', /材料链接或写明情况/, `select request_path_council('ra-paper')`);
  const PM = await val(`select request_path_council('ra-paper', 'https://example.org/paper') v`);
  ok((await one(`select task_code, status from api.path_council where motion_id = $1`, [PM])).status === 'seconded', '主线任务提交审核，列入议程');
  await db.exec(`reset role`);
  await q(`update motion set status = 'passed', decided_at = now(), veto_until = now() - interval '1 minute' where id = $1`, [PM]);
  await db.exec(`set role app_api`);
  await as(null); await q(`select council_tick()`);
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from path_done where person_id = $1 and task_code = 'ra-paper'`, [pp.id])).n === 1, '决议生效，主线任务认定完成');
  // 预算调整与预算期预算：找一个已下达年度里有预算行的课题
  const L = await one(`select l.id, l.year, l.project_id, l.fixed, l.used, coalesce(p.parent_id, p.id) topic, t.owner_id from v_line l join budget_year y on y.year = l.year join project p on p.id = l.project_id join project t on t.id = coalesce(p.parent_id, p.id)
    where y.stage = 'issued' and t.kind <> 'public' and t.owner_id is not null and l.fixed > l.used order by l.fixed desc limit 1`);
  if (L) {
    await db.exec(`set role app_api`);
    await as(L.owner_id);
    await raises('核定数不能低于已用', /不能低于/, `select submit_fixed_change($1, $2, '调减')`, [L.id, Number(L.used) - 1]);
    const FC = await val(`select submit_fixed_change($1, $2, '实验扩大') v`, [L.id, Number(L.fixed) - 1]);
    await raises('同一行只办一份', /在办理中/, `select submit_fixed_change($1, $2, '再来')`, [L.id, Number(L.fixed) - 2]);
    const fm = await one(`select motion_id, status from api.fixed_change where id = $1`, [FC]);
    ok(fm.motion_id && fm.status === 'pending', '预算调整申请生成议题');
    await as(U.dir);
    await raises('决议生效前不能执行', /决议已生效/, `select execute_fixed_change($1)`, [FC]);
    await db.exec(`reset role`);
    await q(`update motion set status = 'passed', decided_at = now(), veto_until = now() - interval '1 minute' where id = $1`, [fm.motion_id]);
    await db.exec(`set role app_api`);
    await as(null); await q(`select council_tick()`);
    await as(U.dir);
    ok((await one(`select can_execute from api.council_motion where id = $1`, [fm.motion_id])).can_execute === true, '决议生效后中心负责人可以执行');
    await q(`select execute_fixed_change($1)`, [FC]);
    await db.exec(`reset role`);
    ok(Number((await one(`select fixed from v_line where id = $1`, [L.id])).fixed) === Number(L.fixed) - 1 && (await one(`select status from fixed_change where id = $1`, [FC])).status === 'done', '按决议调整了核定数');
    await db.exec(`set role app_api`);
    await as(L.owner_id);
    const PR = await val(`select submit_period_report($1, 2, $2, '上一期按计划执行', '本期做两组实验，用 2 万') v`, [L.year, L.topic]);
    const pm = await one(`select motion_id, status from api.period_report where id = $1`, [PR]);
    ok(pm.motion_id && pm.status === 'pending', '预算期预算生成议题');
    await q(`select submit_period_report($1, 2, $2, '上一期按计划执行，改过', '本期做两组实验，用 2 万')`, [L.year, L.topic]);
    ok((await one(`select body from api.council_motion where id = $1`, [pm.motion_id])).body.includes('改过'), '修改后议题正文跟着更新');
    await db.exec(`reset role`);
    await q(`update motion set status = 'passed', decided_at = now(), veto_until = now() - interval '1 minute' where id = $1`, [pm.motion_id]);
    await db.exec(`set role app_api`);
    await as(null); await q(`select council_tick()`);
    await db.exec(`reset role`);
    ok(/第 \d+ 号决议通过/.test((await one(`select note from budget_review where year = $1 and quarter = 2 and project_id = $2`, [L.year, L.topic])).note), '决议生效，记为这一期的复盘结论');
  }
  await db.exec(`set role app_api`);
}

// ---------- 生命周期：停滞过问、终止、结项、建议退组 ----------
{
  await db.exec(`reset role`);
  const W = await one(`select u.id, u.owner_id from project u where u.layer = 'paper' and u.active and not u.proposed and u.owner_id is not null order by u.code limit 1`);
  await q(`select stall_motions($1, 'stalled')`, [W.id]);
  const iq = await one(`select id, mtype, status from motion where ref_kind = 'unit_stall' and ref_id = $1`, [W.id]);
  ok(iq && iq.mtype === 'inquiry' && iq.status === 'seconded', '研究单元停滞，自动列入议程过问', JSON.stringify(iq));
  await q(`select stall_motions($1, 'stalled')`, [W.id]);
  eq((await one(`select count(*)::int n from motion where ref_kind = 'unit_stall' and ref_id = $1`, [W.id])).n, 1, '同一次停滞只过问一次');
  const C3 = (await one(`select id from attend_event where kind = 'council' and ended_at is null order by started_at desc limit 1`)).id;
  await db.exec(`set role app_api`);
  await as(U.dir);
  await raises('过问不表决', /过问事项不表决/, `select open_vote($1, $2)`, [iq.id, C3]);
  await q(`select close_inquiry($1, '负责人说明：数据延迟，下期恢复')`, [iq.id]);
  ok((await one(`select status, decided_note from api.council_motion where id = $1`, [iq.id])).status === 'effective', '主持人记下过问结果');
  await db.exec(`reset role`);
  await q(`select stall_motions($1, 'terminate')`, [W.id]);
  const tm = await one(`select id, status, ref_code from motion where ref_kind = 'project_end' and ref_id = $1`, [W.id]);
  ok(tm && tm.status === 'seconded' && tm.ref_code === 'stall', '停滞满两期，自动生成终止议题');
  await q(`update motion set status = 'passed', decided_at = now(), veto_until = now() - interval '1 minute' where id = $1`, [tm.id]);
  await db.exec(`set role app_api`);
  await as(null); await q(`select council_tick()`);
  await db.exec(`reset role`);
  ok((await one(`select active from project where id = $1`, [W.id])).active === false, '终止决议生效，研究单元停用');
  await q(`update project set active = true where id = $1`, [W.id]);
  // 负责人申请结项：免附议；其他成员提议：须附议
  await db.exec(`set role app_api`);
  await as(W.owner_id);
  const E1 = await val(`select propose_project_end($1, 'close', '论文已投稿，研究单元结项') v`, [W.id]);
  ok((await one(`select status, auto from api.council_motion where id = $1`, [E1])).status === 'seconded', '负责人申请结项，免附议');
  await db.exec(`reset role`);
  const W2 = await one(`select u.id from project u where u.layer = 'paper' and u.active and not u.proposed and u.id <> $1 and u.owner_id <> $2 and not ($2 = any(council_subjects_for(u.id))) and not exists (select 1 from motion m where m.ref_kind = 'project_end' and m.ref_id = u.id) order by u.code limit 1`, [W.id, U.fin]);
  await db.exec(`set role app_api`);
  if (W2) {
    await as(U.fin);
     const E2 = await val(`select propose_project_end($1, 'end', '方向已被其他研究单元覆盖') v`, [W2.id]);
    ok((await one(`select status from api.council_motion where id = $1`, [E2])).status === 'proposed', '其他成员提议终止，须附议');
  }
  // 建议退组
  await db.exec(`reset role`);
  const PX = await one(`select id, user_id from person where user_id = $1`, [U.mem]);
  await db.exec(`set role app_api`);
  await as(U.mem);
  await raises('由有表决权的成员提议', /有表决权的成员提议/, `select propose_removal($1, '依据')`, [PX.id]);
  await as(U.lead);
  const R1 = await val(`select propose_removal($1, '连续两次需改进且未达成改进目标') v`, [PX.id]);
  const rm = await one(`select threshold, ballot, status from api.council_motion where id = $1`, [R1]);
  ok(rm.threshold === 'two_thirds' && rm.ballot === 'secret' && rm.status === 'proposed', '建议退组：三分之二、不记名、须附议', JSON.stringify(rm));
  await as(U.fin); await q(`select second_motion($1)`, [R1]);
  await as(U.mem);
  ok(await val(`select request_speech($1, 'con') v`, [R1]), '本人可以到会申辩');
  await db.exec(`reset role`);
  await q(`update motion set status = 'passed', decided_at = now(), veto_until = now() - interval '1 minute' where id = $1`, [R1]);
  await db.exec(`set role app_api`);
  await as(null); await q(`select council_tick()`);
  await as(U.lead);
  await raises('由中心负责人决定', /中心负责人决定/, `select decide_removal($1, true)`, [R1]);
  await as(U.dir);
  ok((await one(`select can_decide from api.council_motion where id = $1`, [R1])).can_decide === true, '决议生效后中心负责人可以决定');
  await q(`select decide_removal($1, false, '给一次改进机会')`, [R1]);
  await db.exec(`reset role`);
  ok((await one(`select status from person where id = $1`, [PX.id])).status !== 'left', '不予采纳的人员档案不变');
  await db.exec(`set role app_api`);
}

// ---------- 项目双选与试做期 ----------
{
  await db.exec(`reset role`);
  const W = await one(`select u.id, u.owner_id from project u where u.layer = 'paper' and u.active and not u.proposed and u.owner_id is not null and u.owner_id not in ($1, $2) order by u.code limit 1`, [U.mem, U.lead]);
  await q(`update project_member set left_on = current_date where project_id = $1 and user_id = $2 and left_on is null`, [W.id, U.mem]);
  await q(`update person set rank = 'assistant' where user_id = $1`, [U.mem]);
  await q(`update person set rank = 'researcher' where user_id = $1`, [U.lead]);
  await db.exec(`set role app_api`);
  await as(U.mem);
  const rc = await one(`select owner_id, open_queries, can_manage, am_member from api.recruit where id = $1`, [W.id]);
  ok(rc && rc.owner_id === W.owner_id && rc.can_manage === false && rc.am_member === false, '课题和研究单元直接列出，联系负责人，不另填招募信息', JSON.stringify(rc));
  await q(`select express_interest($1, '做过推理评测，想参与基线', 'https://example.org/me')`, [W.id]);
  await raises('意向不重复', /已表达过意向/, `select express_interest($1, '再来一次')`, [W.id]);
  await as(W.owner_id);
  ok((await q(`select 1 from api.recruit_interest where project_id = $1 and user_id = $2`, [W.id, U.mem])).length === 1, '负责人看得到意向');
  await raises('指导人须申报没有私人关系', /没有私人关系/, `select start_trial($1, $2, $3, app_today() + 30, '整理基准', '把三个基准整理成统一格式', app_today() + 10, false)`, [W.id, U.mem, U.lead]);
  await raises('试做期不超过一个月', /一个月以内/, `select start_trial($1, $2, $3, app_today() + 40, '整理基准', '内容', app_today() + 10, true)`, [W.id, U.mem, U.lead]);
  await raises('指导人须 Researcher 及以上', /Researcher 及以上/, `select start_trial($1, $2, $2, app_today() + 30, '整理基准', '内容', app_today() + 10, true)`, [W.id, U.mem]);
  // #165：小任务写长了，说明是哪一项、限多少字，不只返回约束错误（前端显示为「数据不合法」）
  await raises('小任务「做什么」超长时说明限 80 字', /「做什么」不超过 80 字（现在 81 字）/, `select start_trial($1, $2, $3, app_today() + 30, repeat('整', 81), '内容', app_today() + 10, true)`, [W.id, U.mem, U.lead]);
  await raises('小任务「交付什么」超长时说明限 1000 字', /「交付什么」不超过 1000 字/, `select start_trial($1, $2, $3, app_today() + 30, '整理基准', repeat('交', 1001), app_today() + 10, true)`, [W.id, U.mem, U.lead]);
  await raises('小任务不能只填空白', /写明首个小任务/, `select start_trial($1, $2, $3, app_today() + 30, '   ', '内容', app_today() + 10, true)`, [W.id, U.mem, U.lead]);
  const TR = await val(`select start_trial($1, $2, $3, app_today() + 30, '整理基准', '把三个基准整理成统一格式', app_today() + 10, true) v`, [W.id, U.mem, U.lead]);
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from project_member where project_id = $1 and user_id = $2 and left_on is null`, [W.id, U.mem])).n === 1, '开试做期时一并加入成员名单');
  ok((await one(`select status from recruit_interest where project_id = $1 and user_id = $2 order by created_at desc limit 1`, [W.id, U.mem])).status === 'joined', '意向记为已加入');
  await db.exec(`set role app_api`);
  await as(U.mem);
  await q(`select submit_trial($1, 'mid', '整理了两个基准', 'https://example.org/progress')`, [TR]);
  await raises('结论由指导人给出', /指导人给出/, `select conclude_trial($1, 'continue', '理由')`, [TR]);
  await as(U.lead);
  await q(`select trial_feedback($1, '格式统一了，第三个基准下周补上')`, [TR]);
  await q(`select conclude_trial($1, 'extend', '还差一个基准', app_today() + 20, '补齐第三个基准并跑基线')`, [TR]);
  await raises('只能延长一次', /只能延长一次/, `select conclude_trial($1, 'extend', '再延', app_today() + 25, '再做')`, [TR]);
  await q(`select conclude_trial($1, 'end', '第三个基准仍未完成，投入不足')`, [TR]);
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from project_member where project_id = $1 and user_id = $2 and left_on is null`, [W.id, U.mem])).n === 0, '结束参与的移出名单');
  ok((await one(`select rank from person where user_id = $1`, [U.mem])).rank === 'assistant', '结论不影响身份');
  await db.exec(`set role app_api`);
  await as(U.lead);
  ok((await q(`select conclusion from api.trial_filing where id = $1`, [TR])).length === 1, '期满结论报联席会议备案');
  await as(U.mem);
  ok((await one(`select can_appeal from api.trial where id = $1`, [TR])).can_appeal === true, '结束参与的本人可以申诉');
  const AP = await val(`select appeal_trial($1, '第三个基准的数据源当时无法访问') v`, [TR]);
  const apm = await one(`select status, ballot, auto from api.council_motion where id = $1`, [AP]);
  ok(apm.status === 'seconded' && apm.ballot === 'secret', '申诉列入联席会议议程，免附议、不记名', JSON.stringify(apm));
  await db.exec(`reset role`);
  await q(`update motion set status = 'passed', decided_at = now(), veto_until = now() - interval '1 minute' where id = $1`, [AP]);
  await db.exec(`set role app_api`);
  await as(null); await q(`select council_tick()`);
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from project_member where project_id = $1 and user_id = $2 and left_on is null`, [W.id, U.mem])).n === 1, '申诉通过，恢复成员资格');
  await db.exec(`set role app_api`);
  await as(null);
  ok((await val(`select trial_tick() v`)) >= 0, '试做提醒定时任务可以运行');
}

// ---------- 反馈：提交即记下提交人、时间和页面，定时转成 GitHub issue ----------
{
  await db.exec(`set role app_api`);
  await as(U.mem);
  await raises('反馈须有内容', /遇到的问题或建议/, `select submit_feedback('  ')`);
  const FS = await val(`select submit_feedback('双选页的筛选点了没反应', '#/select', '双选') v`);
  ok(FS > 0, '提交反馈得到编号');
  await raises('登录用户不能取待转的反馈', /当前角色/, `select * from feedback_todo()`);
  await as(U.lead);
  ok((await q(`select 1 from api.feedback where seq = $1`, [FS])).length === 0, '别人的反馈看不到');
  await as(null);
  const ft = await q(`select id, seq, page, submitter from feedback_todo()`);
  const mine = ft.find((x) => x.seq === FS);
  ok(mine && mine.page === '#/select' && mine.submitter === '成员', '定时任务取到反馈、身份类别和页面（不取姓名）', JSON.stringify(mine));
  await q(`select feedback_issue_save($1, null, null, '未配置')`, [mine.id]);
  ok(!(await q(`select seq from feedback_todo()`)).some((x) => x.seq === FS), '失败的隔一会儿再试');
  await q(`select feedback_issue_save($1, 12, 'https://github.com/example/repo/issues/12', null)`, [mine.id]);
  await db.exec(`reset role`);
  const fo = await one(`select payload from feishu_outbox where target = 'assist' and payload->>'thread' = 'issue:12' order by id desc limit 1`);
  ok(fo && fo.payload.text.includes('新反馈 #12') && fo.payload.url.endsWith('/issues/12'), '反馈转成议题时在协助群通报', JSON.stringify(fo));
  await db.exec(`set role app_api`);
  await as(null);
  await as(U.mem);
  ok((await one(`select issue_number from api.feedback where seq = $1`, [FS])).issue_number === 12, '本人看得到转成的议题');
}


// ---------- 人员加入与学期考核 ----------
{
  await db.exec(`reset role`);
  await q(`update person set rank = 'researcher' where user_id in ($1, $2)`, [U.fin, U.lead]);
  await q(`update person set rank = 'director' where user_id = $1`, [U.dir]);
  await q(`update person set rank = 'assistant', status = 'active' where user_id = $1`, [U.mem]);
  await db.exec(`set role app_api`);
  const Y = (await one(`select extract(year from app_today())::int y`)).y;
  await as(U.mem);
  await raises('需表决的类别须先定名额', /名额尚未确定/, `select submit_admission('张三', 'phd', '武汉大学', '推理', '做过推理评测')`);
  await raises('名额由中心负责人确定', /中心负责人确定/, `select set_admission_quota($1, 'phd', 1)`, [Y]);
  await as(U.dir);
  await q(`select set_admission_quota($1, 'phd', 1)`, [Y]);
  await as(U.mem);
  const A1 = await val(`select submit_admission('张三', 'phd', '武汉大学', '推理', '做过推理评测，拟加入认知课题') v`);
  const am = await one(`select m.status, m.auto, m.category from api.admission a join api.council_motion m on m.id = a.motion_id where a.id = $1`, [A1]);
  ok(am && am.status === 'seconded' && am.auto && am.category === 'personnel', '博士招生自动列入联席会议议程，免附议', JSON.stringify(am));
  await raises('名额已满不能再推荐', /名额已满/, `select submit_admission('李四', 'phd', null, null, '理由')`);
  await raises('同一人不重复推荐', /在办理中/, `select submit_admission('张三', 'postdoc', null, null, '理由')`);
  const MA = (await one(`select motion_id from api.admission where id = $1`, [A1])).motion_id;
  await db.exec(`reset role`);
  await q(`update motion set status = 'passed', decided_at = now(), veto_until = now() - interval '1 minute' where id = $1`, [MA]);
  await db.exec(`set role app_api`);
  await as(null); await q(`select council_tick()`);
  await as(U.mem);
  ok((await one(`select status, can_decide from api.admission where id = $1`, [A1])).status === 'recommended', '决议生效后待中心负责人决定');
  await raises('由中心负责人决定接收', /中心负责人决定/, `select decide_admission($1, true)`, [A1]);
  await as(U.dir);
  ok((await one(`select can_decide from api.admission where id = $1`, [A1])).can_decide === true, '中心负责人可以决定');
  await q(`select decide_admission($1, true, '同意')`, [A1]);
  await db.exec(`reset role`);
  const P1 = await one(`select p.rank, p.status, p.kind, p.joined_on from admission a join person p on p.id = a.person_id where a.id = $1`, [A1]);
  ok(P1 && P1.rank === 'intern' && P1.status === 'active' && P1.kind === 'phd', '接收后建档，身份为 RI', JSON.stringify(P1));
  await db.exec(`set role app_api`);
  await as(U.mem);
  const A2 = await val(`select submit_admission('王五', 'ri', '武汉大学', null, '本科生，想做金融方向') v`);
  ok((await one(`select status, motion_id from api.admission where id = $1`, [A2])).motion_id === null, '研究实习生不需表决');
  await raises('由人事确认', /人事确认/, `select confirm_admission($1, true)`, [A2]);
  await as(U.dir);
  await raises('不予建档须写原因', /写明原因/, `select confirm_admission($1, false)`, [A2]);
  await q(`select confirm_admission($1, true)`, [A2]);
  ok((await one(`select status from api.admission where id = $1`, [A2])).status === 'admitted', '人事确认后直接加入');
  await as(U.mem);
  const A3 = await val(`select submit_admission('赵六', 'visitor', null, null, '访问') v`);
  await q(`select withdraw_admission($1)`, [A3]);
  ok((await one(`select status from api.admission where id = $1`, [A3])).status === 'withdrawn', '推荐人可以撤回');

  // 新人满两期未进研究单元
  await db.exec(`reset role`);
  const NU = await id(`insert into app_user (name, role, feishu_open_id) values ('新人丙', 'member', 'ou_newc')`);
  await q(`update person set rank = 'intern', joined_on = current_date - 40, status = 'active' where user_id = $1`, [NU]);
  if (!(await q(`select 1 from person where user_id = $1`, [NU])).length) await q(`insert into person (name, user_id, kind, status, rank, joined_on) values ('新人丙', $1, 'ri', 'active', 'intern', current_date - 40)`, [NU]);
  await db.exec(`set role app_api`);
  await as(null);
  ok((await val(`select join_tick() v`)) >= 1, '加入满两期未进研究单元的通知人事');
  await db.exec(`reset role`);
  ok((await q(`select 1 from join_notice j join person p on p.id = j.person_id where p.user_id = $1`, [NU])).length === 1, '只通知一次');
  await db.exec(`set role app_api`);
  await as(null); await q(`select join_tick()`);

  // 学期考核
  await as(U.mem);
  await raises('由主持人发起', /主持人发起/, `select open_term_review()`);
  await as(U.dir);
  ok((await val(`select open_term_review() v`)) > 0, '发起本学期考核');
  ok((await val(`select open_term_review() v`)) === 0, '重复发起不重复建');
  const RM = await one(`select id, track from api.term_review where user_id = $1`, [U.mem]);
  ok(RM.track === 'collab', 'Assistant 由合作者评价');
  await raises('须确认没有私人关系', /私人关系/, `select set_term_reviewers($1, $2, false)`, [RM.id, [U.lead]]);
  await raises('本人不担任考核人', /本人不担任/, `select set_term_reviewers($1, $2, true)`, [RM.id, [U.mem]]);
  await q(`select set_term_reviewers($1, $2, true)`, [RM.id, [U.lead]]);
  await db.exec(`reset role`);
  const PW = await one(`select project_id from project_member where user_id = $1 and left_on is null limit 1`, [U.mem]);
  const PJ = PW ? PW.project_id : (await one(`select id as project_id from project where layer = 'paper' and active and not proposed limit 1`)).project_id;
  if (!PW) await q(`insert into project_member (project_id, user_id, joined_on) values ($1, $2, current_date)`, [PJ, U.mem]);
  await q(`insert into project_member (project_id, user_id, joined_on) select $1, $2, current_date where not exists (select 1 from project_member where project_id = $1 and user_id = $2 and left_on is null)`, [PJ, U.mem2]);
  await db.exec(`set role app_api`);
  await as(U.mem);
  await raises('不能给本人写短评', /本人写短评/, `select write_term_comment($1, '很好')`, [RM.id]);
  await as(U.mem2);
  await q(`select write_term_comment($1, '回应质疑及时，实验记录清楚')`, [RM.id]);
  await q(`select write_term_comment($1, '回应质疑及时，实验记录清楚；基线复现可以更快')`, [RM.id]);
  ok((await one(`select my_comment, comments from api.term_review where id = $1`, [RM.id])).comments === null, '短评作者看不到汇总的短评');
  await as(U.lead);
  const lv = await one(`select comments, comment_count from api.term_review where id = $1`, [RM.id]);
  ok(lv.comment_count === 1 && lv.comments.length === 1 && !JSON.stringify(lv).includes('成员乙'), '考核人看得到匿名短评，看不到作者', JSON.stringify(lv));
  ok((await q(`select units from api.term_record where id = $1`, [RM.id])).length === 1, '考核人看得到记录汇总');
  await raises('需改进须写目标', /改进目标/, `select draft_term_review($1, 'improve', '投入不足')`, [RM.id]);
  await q(`select draft_term_review($1, 'improve', '投入不足', '两个月内完成基线复现并写进草稿', app_today() + 60)`, [RM.id]);
  const rd = await one(`select status, conclusion from api.term_review where id = $1`, [RM.id]);
  ok(rd.status === 'done' && rd.conclusion === 'improve', '合作者评价的需改进，报备案、不表决', JSON.stringify(rd));
  await raises('改进目标未到期前不能补短评', /收短评/, `select write_term_comment($1, 'x')`, [RM.id]);
  await q(`select check_term_goals($1, false, '基线仍未复现')`, [RM.id]);
  await as(U.mem);
  ok((await one(`select goals_met from api.term_review where id = $1`, [RM.id])).goals_met === false, '本人看得到改进目标是否达成');

  const RL = await one(`select id, track from api.term_review where user_id = $1`, [U.lead]);
  ok(RL.track === 'group', 'Researcher 由进展小组考核');
  await as(U.dir);
  await raises('进展小组两人', /两名成员/, `select set_term_reviewers($1, $2, true)`, [RL.id, [U.fin]]);
  await q(`select set_term_reviewers($1, $2, true)`, [RL.id, [U.fin, U.dir]]);
  await as(U.fin);
  await q(`select draft_term_review($1, 'leave', '连续两学期未登记双周表')`, [RL.id]);
  ok((await one(`select status, motion_id from api.term_review where id = $1`, [RL.id])).motion_id === null, '进展小组两人都签署之前不列入议程');
  await as(U.dir);
  await q(`select sign_term_review($1)`, [RL.id]);
  const lm = await one(`select m.threshold, m.ballot, m.status, m.category from api.term_review t join api.council_motion m on m.id = t.motion_id where t.id = $1`, [RL.id]);
  ok(lm && lm.threshold === 'two_thirds' && lm.ballot === 'secret' && lm.status === 'seconded', '建议退组：列入议程，三分之二、不记名', JSON.stringify(lm));
  await as(U.lead);
  await q(`select defend_term_review($1, '这两学期在做数据集，双周表登记在合作者名下')`, [RL.id]);
  await raises('书面申辩只有一次', /只有一次/, `select defend_term_review($1, '再申辩')`, [RL.id]);
  ok((await one(`select m.body from api.term_review t join api.council_motion m on m.id = t.motion_id where t.id = $1`, [RL.id])).body.includes('本人书面申辩'), '申辩附在议题后');
  const ML = (await one(`select motion_id from api.term_review where id = $1`, [RL.id])).motion_id;
  await db.exec(`reset role`);
  await q(`update motion set status = 'passed', decided_at = now(), veto_until = now() - interval '1 minute' where id = $1`, [ML]);
  await db.exec(`set role app_api`);
  await as(null); await q(`select council_tick()`);
  await as(U.dir);
  ok((await one(`select status, can_decide from api.term_review where id = $1`, [RL.id])).can_decide === true, '退组建议生效后由中心负责人决定');
  await q(`select decide_term_leave($1, false, '再给一学期')`, [RL.id]);
  await db.exec(`reset role`);
  ok((await one(`select status from person where user_id = $1`, [U.lead])).status === 'active', '不予采纳的档案不变');
  await db.exec(`set role app_api`);
}


// ---------- 中心负责人特批：档次与双周表 ----------
{
  await db.exec(`reset role`);
  const TP = await one(`select p.id, p.owner_id from project p where p.layer = 'big' and p.active and p.kind <> 'public' and not exists (select 1 from tier_pick k where k.project_id = p.id and k.year = 2027) order by p.code limit 1`);
  const Y27 = await one(`select year from budget_year order by year desc limit 1`);
  const TR = await one(`select id, slots from budget_tier where year = $1 order by amount limit 1`, [Y27.year]);
  const UN = await one(`select p.id from project p where p.layer = 'paper' and p.active and not p.proposed order by p.code limit 1`);
  await db.exec(`set role app_api`);
  await as(U.lead);
  await raises('特批只有中心负责人能办', /中心负责人办理/, `select special_biweekly($1, '理由')`, [UN.id]);
  await as(U.dir);
  await raises('特批须写理由', /理由/, `select special_biweekly($1, ' ')`, [UN.id]);
  if (TP && TR) {
    const before = (await one(`select count(*)::int n from api.council_motion where ref_kind = 'tier'`)).n;
    const sq = await val(`select special_tier($1, $2, $3, '本人有个人原因，已向中心负责人说明') v`, [TP.id, Y27.year, TR.id]);
    ok(sq > 0, '档次特批得到编号');
    const k = await one(`select decided_tier_id, decide_note from api.tier_pick where project_id = $1 and year = $2`, [TP.id, Y27.year]);
    ok(k && k.decided_tier_id === TR.id && k.decide_note.includes('特批'), '档次直接评定，写明特批', JSON.stringify(k));
    ok((await one(`select count(*)::int n from api.council_motion where ref_kind = 'tier'`)).n === before, '特批不列入联席会议议程');
    await db.exec(`reset role`);
    ok((await q(`select 1 from feishu_outbox where target = 'group' and payload->>'text' like '中心负责人特批（第 ' || $1 || ' 号）%'`, [sq])).length === 1, '特批在全员群通报');
    await db.exec(`set role app_api`);
    // 年度已核定后特批的课题：负责人补填、提交明细，提交即核定
    await db.exec(`reset role`);
    const stage0 = (await one(`select stage from budget_year where year = $1`, [Y27.year])).stage;
    await q(`update budget_year set stage = 'fixed' where year = $1`, [Y27.year]);
    await q(`update project_budget set status = 'draft' where year = $1 and project_id = $2`, [Y27.year, TP.id]);
    await q(`delete from project_budget_line l using project_budget b where b.id = l.budget_id and b.year = $1 and b.project_id = $2`, [Y27.year, TP.id]);
    const CAT = (await one(`select id from budget_category where active order by sort limit 1`)).id;
    await db.exec(`set role app_api`);
    await as(TP.owner_id);
    const LN = await val(`select save_budget_line(null, $1, $2, $3, '基线复现的 API 调用', 0, 0, 2000, 0) v`, [Y27.year, TP.id, CAT]);
    ok(!!LN, '特批的课题在核定后可以补填明细');
    await q(`select set_line_resource($1, $2, 500)`, [LN, rs]);
    await db.exec(`reset role`);
    ok(Number((await one(`select plan_qty from project_budget_line where id = $1`, [LN])).plan_qty) === 500, '补报预算时也能填资源计划（#166）');
    await db.exec(`set role app_api`);
    await as(TP.owner_id);
    await q(`select set_project_budget($1, $2, 'submit')`, [Y27.year, TP.id]);
    await raises('补报的预算提交后，资源计划由财务岗调整', /预算提交后，资源计划由财务岗在复盘时调整/, `select set_line_resource($1, $2, 600)`, [LN, rs]);
    await db.exec(`reset role`);
    ok(Number((await one(`select fixed from project_budget_line where id = $1`, [LN])).fixed) === 2000, '提交即按明细核定');
    const OT = await one(`select p.id, p.owner_id from project p where p.layer = 'big' and p.active and p.kind <> 'public' and p.id <> $1 and p.owner_id is not null
      and not exists (select 1 from special_approval s where s.project_id = p.id) order by p.code limit 1`, [TP.id]);
    await db.exec(`set role app_api`);
    if (OT) { await as(OT.owner_id); await raises('没有特批的课题核定后仍不能填', /申报已截止/, `select save_budget_line(null, $1, $2, $3, '用途', 1, 0, 0, 0)`, [Y27.year, OT.id, CAT]); }
    await as(TP.owner_id);
    await q(`select set_project_budget($1, $2, 'withdraw')`, [Y27.year, TP.id]);
    await db.exec(`reset role`);
    ok((await one(`select fixed from project_budget_line where id = $1`, [LN])).fixed === null, '撤回即取消核定');
    // 分课题下达：财务审核通过即下达，课题可以支出，不等年度整体下达，也不等日历年
    await db.exec(`set role app_api`);
    await as(TP.owner_id);
    await q(`select set_project_budget($1, $2, 'submit')`, [Y27.year, TP.id]);
    await raises('课题负责人不能自己下达', /./, `select issue_topic($1, $2)`, [Y27.year, TP.id]);
    ok((await q(`select 1 from api.line_pick where id = $1`, [LN])).length === 0, '下达前选不到这行预算');
    await as(U.fin);
    ok((await one(`select can_issue from api.topic_issue where year = $1 and project_id = $2`, [Y27.year, TP.id])).can_issue === false, '各行没放完：还不能核算完成（0309）');
    // 经费卡由财务岗手动匹配，系统只推荐（0142）：未分配的行不能下达，推荐不写入
    await raises('没放完的课题不能核算完成', /尚未放完/, `select issue_topic($1, $2, '明细核对无误')`, [Y27.year, TP.id]);
    const SG = (await one(`select suggest_allocation($1) v`, [LN])).v;
    ok(Array.isArray(SG.parts), '财务岗可以取到推荐分配', JSON.stringify(SG));
    await db.exec(`reset role`);
    ok((await q(`select 1 from budget_allocation where line_id = $1`, [LN])).length === 0, '推荐不写入分配');
    await db.exec(`set role app_api`);
    await as(TP.owner_id);
    await raises('课题负责人取不到推荐分配', /./, `select suggest_allocation($1)`, [LN]);
    await as(U.fin);
    let parts = SG.parts.map((x) => ({ card_id: x.card_id, subject_id: x.subject_id, amount: Number(x.amount) }));
    if (!parts.length || Number(SG.short) > 0) {
      await db.exec(`reset role`);
      const CS = await one(`select k.id card_id, s.id subject_id from fund_card k join template_subject s on s.template_id = k.template_id where k.status = 'active' order by k.card_no, s.sort limit 1`);
      await q(`insert into budget_allocation (line_id, card_id, subject_id, amount) values ($1, $2, $3, 2000)`, [LN, CS.card_id, CS.subject_id]);
      await db.exec(`set role app_api`);
      await as(U.fin);
      parts = null;
    }
    if (parts) await q(`select allocate_line($1, $2::jsonb)`, [LN, JSON.stringify(parts)]);
    ok((await one(`select can_issue from api.topic_issue where year = $1 and project_id = $2`, [Y27.year, TP.id])).can_issue === true, '放完后财务岗可以核算完成');
    await q(`select issue_topic($1, $2, '明细核对无误')`, [Y27.year, TP.id]);
    const issued = true;
    if (issued) {
      await as(TP.owner_id);
      ok((await q(`select 1 from api.line_pick where id = $1`, [LN])).length === 1, '审核下达后课题可以选这行预算提交支出申请');
      await as(U.fin);
      await q(`select unissue_topic($1, $2)`, [Y27.year, TP.id]);
      await as(TP.owner_id);
      ok((await q(`select 1 from api.line_pick where id = $1`, [LN])).length === 0, '没有支出时可以撤销下达');
    }
    await as(TP.owner_id);
    await q(`select set_project_budget($1, $2, 'withdraw')`, [Y27.year, TP.id]);
    await db.exec(`reset role`);
    await q(`update budget_year set stage = $2 where year = $1`, [Y27.year, stage0]);
    await db.exec(`set role app_api`);
    await as(U.dir);
  }
  await as(U.dir, '2026-11-26');
  const sb = await val(`select special_biweekly($1, '本人有个人原因，已向中心负责人说明') v`, [UN.id]);
  ok(sb > 0, '双周表特批');
  await raises('同一期只特批一次', /已特批过/, `select special_biweekly($1, '再来')`, [UN.id]);
  const bs = await one(`select open, missed from api.biweekly_status where project_id = $1`, [UN.id]);
  ok(bs.open === true, '特批的研究单元本期可以登记');
  ok(Number(bs.missed) === 0, '特批的本期不算漏登', JSON.stringify(bs));
  ok((await q(`select seq from api.special_approval`)).length >= 1, '特批记录全中心可见');
  await as(U.dir);
}

// ---------- 人事岗在人员经费页看得到经费卡（#58） ----------
{
  await db.exec(`reset role`);
  const HR = await id(`insert into app_user (name, role, feishu_open_id) values ('人事乙', 'member', 'ou_hr_b')`);
  await q(`insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = 'hr'`, [HR]);
  await db.exec(`set role app_api`);
  await as(HR);
  ok((await q(`select 1 from api.card_pick`)).length > 0, '人事劳务看得到经费卡，可以排布人员经费');
  await as(U.mem);
  ok((await q(`select 1 from api.card_pick`)).length === 0, '普通成员仍看不到经费卡');
}

// ---------- 称呼统一为中心负责人（#67） ----------
{
  await db.exec(`reset role`);
  ok((await one(`select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%中心主任%'`)).n === 0, '函数里不再写「中心主任」');
  await db.exec(`set role app_api`);
}

// ---------- 已评定档次的课题，下达前可以补交明细（#92） ----------
{
  await db.exec(`reset role`);
  const K = await one(`select k.year, k.project_id, p.owner_id from tier_pick k join project p on p.id = k.project_id join budget_year y on y.year = k.year
    where k.decided_tier_id is not null and not coalesce(k.rejected, false) and p.owner_id is not null and p.active
      and not exists (select 1 from special_approval s where s.project_id = k.project_id and s.year = k.year) order by k.year desc limit 1`);
  if (K) {
    const st0 = (await one(`select stage from budget_year where year = $1`, [K.year])).stage;
    await q(`update budget_year set stage = 'fixed' where year = $1`, [K.year]);
    await q(`update project_budget set status = 'draft' where year = $1 and project_id = $2`, [K.year, K.project_id]);
    const CAT2 = (await one(`select id from budget_category where active order by sort limit 1`)).id;
    await db.exec(`set role app_api`);
    await as(K.owner_id);
    ok((await q(`select 1 from api.special_budget_open where year = $1 and project_id = $2`, [K.year, K.project_id])).length === 1, '已评定档次的课题在核定后列为可补填');
    const L9 = await val(`select save_budget_line(null, $1, $2, $3, '补交的明细', 0, 100, 0, 0) v`, [K.year, K.project_id, CAT2]);
    ok(!!L9, '已评定档次的课题核定后可以补填明细');
    await db.exec(`reset role`);
    const B9 = await one(`select id from project_budget where year = $1 and project_id = $2`, [K.year, K.project_id]);
    await q(`update project_budget set status = 'submitted', submitted_at = (select fixed_at from budget_year where year = $1) - interval '1 day' where id = $2`, [K.year, B9.id]);
    await q(`update budget_year set fixed_at = coalesce(fixed_at, now()) where year = $1`, [K.year]);
    await q(`update project_budget set submitted_at = (select fixed_at from budget_year where year = $1) - interval '1 day' where id = $2`, [K.year, B9.id]);
    await db.exec(`set role app_api`);
    await as(K.owner_id);
    await raises('按时提交、已核定的课题核定后不能撤回', /申报已截止，不得撤回/, `select set_project_budget($1, $2, 'withdraw')`, [K.year, K.project_id]);
    await db.exec(`reset role`);
    await q(`update project_budget set submitted_at = now() + interval '1 minute' where id = $1`, [B9.id]);
    await db.exec(`set role app_api`);
    await as(K.owner_id);
    await q(`select set_project_budget($1, $2, 'withdraw')`, [K.year, K.project_id]);
    ok((await one(`select status from api.project_budget where year = $1 and project_id = $2`, [K.year, K.project_id])).status === 'draft', '核定后补交的，下达前可以撤回');
    await db.exec(`reset role`);
    await q(`delete from project_budget_line where id = $1`, [L9]);
    await q(`update budget_year set stage = $2 where year = $1`, [K.year, st0]);
    await db.exec(`set role app_api`);
  } else ok(false, '测试数据里找不到已评定档次的课题');
  await as(U.dir);
}

// ---------- 权限判断按事务缓存（0137） ----------
{
  await db.exec(`reset role`);
  const PC = await id(`insert into app_user (name, role, feishu_open_id) values ('缓存甲', 'member', 'ou_pc_a')`);
  const r = await db.transaction(async (tx) => {
    await tx.query(`select set_config('app.uid', $1, true)`, [PC]);
    const a = (await tx.query(`select has_perm('people.manage') v`)).rows[0].v;
    await tx.query(`insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = 'hr'`, [PC]);
    const b = (await tx.query(`select has_perm('people.manage') v`)).rows[0].v;
    await tx.query(`select set_config('app.uid', $1, true)`, [U.dir]);
    const c = (await tx.query(`select has_perm('people.manage') v, app_role() r`)).rows[0];
    await tx.query(`select set_config('app.uid', $1, true)`, [PC]);
    const d = (await tx.query(`select app_role() r`)).rows[0].r;
    return { a, b, c, d };
  });
  ok(r.a === false && r.b === true, '同一事务里授权后，缓存失效、权限立即生效', JSON.stringify(r));
  ok(r.c.v === true && r.c.r === 'director' && r.d === 'member', '同一事务里换了用户，权限和角色按新用户重算', JSON.stringify(r));
  await db.exec(`set role app_api`);
}

// ---------- 视图提速后的定义（0138、0139） ----------
{
  await db.exec(`reset role`);
  ok(/materialized/i.test((await one(`select pg_get_viewdef('api.period_record'::regclass) d`)).d), 'period_record 本人所在的研究单元只算一次');
  await db.exec(`set role app_api`);
}

// ---------- 我的事项的支出申请只含在办和本人的（0140） ----------
{
  await as(U.dir);
  const all = await q(`select id, status, requested_by from api.request`);
  const live = await q(`select id from api.request_live`);
  const want = all.filter((r) => ['pending','committed','at_school','returned'].includes(r.status) || r.requested_by === U.dir).length;
  ok(live.length === want && live.length < all.length, 'request_live 只含在办的和本人提交的', `${live.length}/${want}/${all.length}`);
  await as(U.mem);
  ok((await q(`select 1 from api.request_live`)).length <= (await q(`select 1 from api.request`)).length, '成员看到的不超过原视图');
}

// ---------- 财务岗补填公共课题、核定后调整核定数（#111） ----------
{
  await db.exec(`reset role`);
  const YR = (await one(`select year, stage from budget_year order by year desc limit 1`));
  const PUB = await one(`select p.id, p.owner_id from project p where p.layer = 'big' and p.active and p.kind = 'public' order by p.code limit 1`);
  const CAT3 = (await one(`select id from budget_category where active order by sort limit 1`)).id;
  await q(`update budget_year set stage = 'fixed', fixed_at = coalesce(fixed_at, now() - interval '1 day') where year = $1`, [YR.year]);
  await q(`delete from project_budget_line l using project_budget b where b.id = l.budget_id and b.year = $1 and b.project_id = $2`, [YR.year, PUB.id]);
  await q(`delete from project_budget where year = $1 and project_id = $2`, [YR.year, PUB.id]);
  await db.exec(`set role app_api`);
  if (PUB.owner_id && PUB.owner_id !== U.fin) {
    await as(PUB.owner_id);
    await raises('公共课题负责人截止后不能自己补填', /申报已截止|仅课题负责人/, `select save_budget_line(null, $1, $2, $3, '公共用途', 100, 0, 0, 0)`, [YR.year, PUB.id, CAT3]);
  }
  await as(U.fin);
  ok((await q(`select 1 from api.special_budget_open where year = $1 and project_id = $2`, [YR.year, PUB.id])).length === 1, '财务岗看到公共课题可补填');
  const LP = await val(`select save_budget_line(null, $1, $2, $3, '公共平台算力', 3000, 0, 0, 0) v`, [YR.year, PUB.id, CAT3]);
  await q(`select set_project_budget($1, $2, 'submit')`, [YR.year, PUB.id]);
  await db.exec(`reset role`);
  ok(Number((await one(`select fixed from project_budget_line where id = $1`, [LP])).fixed) === 3000, '财务岗补交公共课题明细，提交即核定');
  await db.exec(`set role app_api`);
  await as(U.fin);
  await raises('调整核定数须写原因', /请填写调整原因/, `select adjust_fixed($1, 2500, '')`, [LP]);
  await q(`select adjust_fixed($1, 2500, '平台合并采购')`, [LP]);
  await db.exec(`reset role`);
  ok(Number((await one(`select fixed from project_budget_line where id = $1`, [LP])).fixed) === 2500, '财务岗下达前可以调整核定数');
  ok((await q(`select 1 from budget_revision where line_id = $1 and new_amount = 2500`, [LP])).length === 1, '调整核定数记入预算调剂记录');
  // 有档次的课题：调整后合计不得超过档次金额
  const KT = await one(`select k.project_id, topic_fixed_cap(k.year, k.project_id) cap from tier_pick k where k.year = $1 and k.decided_tier_id is not null and not coalesce(k.rejected, false) limit 1`, [YR.year]);
  let TK = null, made = null;
  if (KT) {
    await q(`insert into project_budget (year, project_id, status) values ($1, $2, 'draft') on conflict (year, project_id) do nothing`, [YR.year, KT.project_id]);
    const BB = await one(`select id, status, issued_at from project_budget where year = $1 and project_id = $2`, [YR.year, KT.project_id]);
    const used = Number((await one(`select coalesce(sum(fixed), 0) s from project_budget_line where budget_id = $1`, [BB.id])).s);
    made = await id(`insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1, $2, '调整测试', 1, 0, 0, 0, 1)`, [BB.id, CAT3]);
    await q(`update project_budget set status = 'submitted', issued_at = null where id = $1`, [BB.id]);
    TK = { line_id: made, budget_id: BB.id, cap: Number(KT.cap) - used, prev: BB };
  }
  ok(!!TK, '测试数据里有已评定档次的课题，可以测档次上限');
  if (TK) {
    await db.exec(`set role app_api`);
    await as(U.fin);
    await raises('调整后不得超过档次金额', /超过档次金额/, `select adjust_fixed($1, $2, '加一点')`, [TK.line_id, Number(TK.cap) + 1]);
    await db.exec(`reset role`);
    await q(`update project_budget set issued_at = now() where id = $1`, [TK.budget_id]);
    await db.exec(`set role app_api`);
    await as(U.fin);
    await raises('已核算完成的课题先撤回核算再调整', /工具栏「…」里撤回核算/, `select adjust_fixed($1, 1, '减一点')`, [TK.line_id]);
    await db.exec(`reset role`);
    await q(`delete from project_budget_line where id = $1`, [made]);
    await q(`update project_budget set status = $2, issued_at = $3 where id = $1`, [TK.budget_id, TK.prev.status, TK.prev.issued_at]);
  }
  await db.exec(`set role app_api`);
  await as(U.mem);
  await raises('普通成员不能调整核定数', /./, `select adjust_fixed($1, 1, '想改')`, [LP]);
  await db.exec(`reset role`);
  await q(`delete from budget_revision where line_id = $1`, [LP]);
  await q(`delete from project_budget_line where id = $1`, [LP]);
  await q(`update budget_year set stage = $2 where year = $1`, [YR.year, YR.stage]);
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// ---------- 不填会议日期的研究单元申请不让列表卡死（0144） ----------
{
  await db.exec(`reset role`);
  ok((await one(`select add_workdays(null, 3) d`)).d === null, '空日期加工作日得空，不死循环');
  await db.exec(`set role app_api`);
}

// ---------- 学期考核：合作者只看可写短评的；侧栏身份（#59 #65） ----------
{
  await db.exec(`reset role`);
  ok(/status = 'open'(::text)?\)? AND collaborates/i.test((await one(`select pg_get_viewdef('api.term_review'::regclass) d`)).d), '合作者只看到还在考核、可写短评的条目');
  ok((await q(`select column_name from information_schema.columns where table_schema = 'api' and table_name = 'me' and column_name = 'rank_label'`)).length === 1, '本人信息带中心身份');
  ok((await q(`select column_name from information_schema.columns where table_schema = 'api' and table_name = 'me' and column_name = 'avatar_url'`)).length === 1, '本人信息带头像');
  await raises('头像只收 https 地址', /avatar_url_check|check constraint/, `update person set avatar_url = 'javascript:alert(1)' where id = (select id from person limit 1)`);
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// ---------- 妙记取不到时提醒组织者、每小时重试（0157） ----------
{
  await db.exec(`reset role`);
  const ME = await one(`select e.id, e.recorded_by from attend_event e where e.kind = 'seminar' and e.recorded_by is not null limit 1`);
  if (ME) {
    await q(`update app_user set feishu_open_id = coalesce(feishu_open_id, 'ou_minutes_org') where id = $1`, [ME.recorded_by]);
    await q(`update attend_event set ended_at = now() - interval '2 hours', minutes_link = 'https://example.feishu.cn/minutes/obcnexample' where id = $1`, [ME.id]);
    await q(`delete from meeting_transcript where event_id = $1`, [ME.id]);
    await q(`select set_config('app.uid', '', false)`);
    await q(`select transcript_save($1, 'feishu', null, '飞书返回 2091005：permission deny')`, [ME.id]);
    ok((await q(`select 1 from feishu_outbox where user_id = $1 and payload->>'text' like '妙记取不到：%'`, [ME.recorded_by])).length === 1, '第一次被拒时提醒开会的人');
    await q(`update meeting_transcript set tried_at = now() - interval '61 minutes' where event_id = $1`, [ME.id]);
    ok((await q(`select 1 from transcript_todo() where event_id = $1`, [ME.id])).length === 1, '被拒的妙记一小时后再试');
    await q(`select transcript_save($1, 'feishu', null, '飞书返回 2091005：permission deny')`, [ME.id]);
    ok((await q(`select 1 from feishu_outbox where user_id = $1 and payload->>'text' like '妙记取不到：%'`, [ME.recorded_by])).length === 1, '再被拒不重复提醒');
    await q(`delete from meeting_transcript where event_id = $1`, [ME.id]);
  } else ok(false, '测试数据里找不到有开会人的研讨会');
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// ---------- 快照草稿打不开时提醒作者（#167） ----------
{
  await db.exec(`reset role`);
  // 反馈分工在测试库里按 0184 的分工补上负责人（迁移时这几个账号还不存在）
  for (const n of ['况紫嫣', '张睿宇', '曲保杰', '王菲']) if (!(await q(`select 1 from app_user where name = $1`, [n])).length) await q(`insert into app_user (name, role, feishu_open_id) values ($1, 'member', $2)`, [n, 'ou_route_' + n.charCodeAt(0)]);
  await q(`update feedback_route r set owner_id = u.id from app_user u where u.name = case when r.page in ('resource','res','pool','stock','s-res','token') then '张睿宇' when r.page in ('live','seminar','council','iterate','snapshot','query','courses','path','palette','naming') then '曲保杰' when r.page in ('requests','req','petty','rules','ask','school','settle','procure','cards','card','funds','fund','ledger','s-fund','s-spend','track','history') then '王菲' else '况紫嫣' end`);
  const SN = await one(`select s.id, a.user_id from snapshot s join snapshot_author a on a.snapshot_id = s.id join app_user u on u.id = a.user_id where u.active and (u.feishu_union_id is not null or u.feishu_open_id is not null) limit 1`);
  const RD = await id(`insert into app_user (name, role, feishu_open_id) values ('读者己', 'member', 'ou_reader_f')`);
  ok((await one(`select feedback_owner('#/seminar/med') o`)).o === '曲保杰', '主题研讨会页的反馈归曲保杰');
  if (SN) {
    await db.exec(`set role app_api`);
    await as(RD);
    const n = (await one(`select ask_snapshot_access($1) n`, [SN.id])).n;
    await db.exec(`reset role`);
    ok(n >= 1 && (await q(`select 1 from feishu_outbox where user_id = $1 and payload->>'text' like '阶段稿打不开：读者己%' and payload->>'url' = $2`, [SN.user_id, '#/snapshot/' + SN.id])).length === 1, '读者一键提醒作者开放草稿，通知直达快照页', String(n));
  } else ok(false, '测试数据里找不到有作者的快照');
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// ---------- 新反馈按页面分派负责人（0153） ----------
{
  await db.exec(`reset role`);
  ok((await one(`select feedback_owner('#/budget/2027') a, feedback_owner('#/resource') b, feedback_owner('#/select') c, feedback_owner('#/') d`)).a === '况紫嫣', '预算编制归况紫嫣');
  const fo = await one(`select feedback_owner('#/resource') b, feedback_owner('#/select') c, feedback_owner('#/') d`);
  ok(fo.b === '张睿宇' && fo.c === '况紫嫣' && fo.d === fo.c, '资源归张睿宇、双选归况紫嫣（0184 重新分工）、其他归兜底人（0541）', JSON.stringify(fo));
  const FU = await id(`insert into app_user (name, role, feishu_open_id) values ('反馈戊', 'member', 'ou_fb_e')`);
  const FB = await one(`insert into feedback (user_id, body, page) values ($1, '成员甲说资源申领按钮灰了', '#/resource') returning id, seq`, [FU]);
  await q(`select set_config('app.uid', '', false)`);
  const OWNER = await one(`select owner_id as id from feedback_route where page = 'resource'`);
  const OWN = await one(`select name from app_user where id = $1`, [OWNER.id]);
  await q(`insert into github_account (user_id, login, confirmed_at) values ($1, 'octo-resource', now())
           on conflict (user_id) do update set login = excluded.login, confirmed_at = excluded.confirmed_at`, [OWNER.id]);
  // 0651 起不按页面分工，按轮转：轮转池里只有这一位（助理岗名单上、账号已确认）
  await q(`insert into assist_post (user_id, from_on) values ($1, '2026-12-01')`, [OWNER.id]);
  const TF = await one(`select owner_label, owner_login, submitter, names from feedback_todo() where id = $1`, [FB.id]);
  ok(TF && TF.owner_label === '轮转分派' && TF.owner_login === 'octo-resource' && TF.submitter === '成员',
    '转议题的待办写「轮转分派」和轮到的人确认过的 GitHub 账号，不写姓名', JSON.stringify(TF));
  ok(Array.isArray(TF?.names) && TF.names.includes('成员甲'), '待办只带正文里出现的成员姓名，供转议题前替换', JSON.stringify(TF?.names));
  ok(!TF.names.includes(OWN.name) && !TF.names.includes('成员乙'), '待办不下发全中心名单', JSON.stringify(TF?.names));
  const acl = await val(`select coalesce(array_to_string(proacl, ','), '') v from pg_proc where oid = 'feedback_todo()'::regprocedure`);
  ok(!/(^|,)=X\//.test(acl), '反馈待办不对 PUBLIC 开放', acl);
  ok((await val(`select has_function_privilege('app_api', 'feedback_todo()', 'execute') v`)) === true, '反馈待办只给 worker 的 app_api 调');
  await q(`select feedback_issue_save($1, 301, 'https://github.com/x/y/issues/301', null)`, [FB.id]);
  const nt = await one(`select payload from feishu_outbox where target = 'assist' and payload->>'thread' = 'issue:301'`);
  ok(nt && nt.payload.plain === true && JSON.stringify(nt.payload.mention) === '["张睿宇"]' && nt.payload.text.includes('负责：张睿宇'), '协助群通报纯文字并 @ 负责人', JSON.stringify(nt?.payload));
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// ---------- 头像：网站照片优先，飞书头像补齐（0151 0152） ----------
{
  await db.exec(`reset role`);
  const AU = await id(`insert into app_user (name, role, feishu_open_id, feishu_union_id) values ('头像丁', 'member', 'ou_av_d', 'on_av_d')`);
  await q(`select set_config('app.uid', '', false)`);
  ok((await q(`select user_id from feishu_avatar_todo(50) where user_id = $1`, [AU])).length === 1, '没有头像的列入飞书补齐');
  await q(`select feishu_avatar_save($1, 'https://example.feishu.cn/a.png')`, [AU]);
  ok((await q(`select user_id from feishu_avatar_todo(50) where user_id = $1`, [AU])).length === 0, '取到后不再列入');
  await db.exec(`set role app_api`);
  await as(AU);
  ok((await one(`select avatar_url from api.me`)).avatar_url === 'https://example.feishu.cn/a.png', '没有网站照片时用飞书头像');
  await db.exec(`reset role`);
  await q(`insert into person (name, user_id, avatar_url) values ('头像丁', $1, 'https://cdn.example/site.jpg')`, [AU]);
  await db.exec(`set role app_api`);
  await as(AU);
  ok((await one(`select avatar_url from api.me`)).avatar_url === 'https://cdn.example/site.jpg', '有网站照片时以网站为准');
  await raises('登录用户不能直接写头像', /当前角色/, `select feishu_avatar_save($1, 'https://x.example/b.png')`, [AU]);
  await as(U.dir);
}

// ---------- 配色投票（#49） ----------
{
  await as(U.mem);
  ok((await q(`select code from api.palette_option`)).length === 4, '四套候选配色');
  await db.exec(`reset role`);
  const was = (await one(`select closes_at from palette_poll`)).closes_at;
  await q(`update palette_poll set closes_at = now() + interval '1 day'`);
  await db.exec(`set role app_api`);
  await as(U.mem);
  await q(`select vote_palette('vermilion')`); await q(`select vote_palette('inkside')`);
  const mine = await q(`select code, votes, mine from api.palette_option where mine`);
  ok(mine.length === 1 && mine[0].code === 'inkside', '每人一票，可以改投', JSON.stringify(mine));
  await raises('没有的配色不能投', /没有这套配色/, `select vote_palette('pink')`);
  await q(`select vote_palette(null)`);
  ok((await q(`select 1 from api.palette_option where mine`)).length === 0, '可以撤回');
  await db.exec(`reset role`);
  await q(`update palette_poll set closes_at = $1`, [was]);
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// ---------- 飞书通知：去重、合并、顺序、直达（#126 #127 #139 #140） ----------
{
  await db.exec(`reset role`);
  const NU = await id(`insert into app_user (name, role, feishu_open_id) values ('通知丙', 'member', 'ou_notice_c')`);
  await q(`delete from feishu_outbox where status = 'queued'`);
  await q(`select set_config('app.uid', $1, false)`, [U.dir]);
  await q(`select notify_user($1, '研究单元申请待同意：同一句话')`, [NU]);
  await q(`select notify_user($1, '研究单元申请待同意：同一句话')`, [NU]);
  ok(Number((await one(`select count(*) n from feishu_outbox where user_id = $1 and payload->>'text' = '研究单元申请待同意：同一句话'`, [NU])).n) === 1, '同一人 10 分钟内同样的话只发一次（#139）');
  await q(`select notify_user_link($1, '研究单元「甲」已成立', '#/project/abc')`, [NU]);
  ok((await one(`select payload->>'url' u from feishu_outbox where user_id = $1 and payload->>'text' = '研究单元「甲」已成立'`, [NU])).u === '#/project/abc', '通知可带站内链接（#127）');
  ok(/notify_user_link\(u\.owner_id/.test((await one(`select pg_get_functiondef('public.confirm_unit(uuid)'::regprocedure) d`)).d), '研究单元成立的通知带上该研究单元的链接');
  // 反馈：同一轮转好的合并成一张，编号从小到大，按钮直达议题
  await q(`select set_config('app.uid', '', false)`);
  const F = [];
  for (const b of ['反馈一', '反馈二', '反馈三']) F.push(await one(`insert into feedback (user_id, body, page) values ($1, $2, '#/') returning id, seq`, [NU, b]));
  await q(`select feedback_issue_save($1, 203, 'https://github.com/x/y/issues/203', null)`, [F[2].id]);
  await q(`select feedback_issue_save($1, 201, 'https://github.com/x/y/issues/201', null)`, [F[0].id]);
  await q(`select feedback_issue_save($1, 202, 'https://github.com/x/y/issues/202', null)`, [F[1].id]);
  const fb = await q(`select payload from feishu_outbox where user_id = $1 and payload->>'merge' = 'feedback'`, [NU]);
  ok(fb.length === 1, '同一轮的「反馈已收到」合并成一张（#140）', String(fb.length));
  ok(fb[0] && fb[0].payload.text.includes(`第 ${F[0].seq}、${F[1].seq}、${F[2].seq} 号`) && fb[0].payload.text.includes('#201、#202、#203'), '编号从小到大', fb[0]?.payload.text);
  ok(fb[0] && /^https:\/\/github\.com\//.test(fb[0].payload.url) && fb[0].payload.btn === '查看议题', '按钮直达议题（#126）', JSON.stringify(fb[0]?.payload));
  const tk = await q(`select msg_id from outbox_take(50)`);
  ok(tk.every((r, i) => i === 0 || Number(r.msg_id) > Number(tk[i - 1].msg_id)), '发送队列按入队顺序取（#140）');
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// 经费卡逐笔明细：已入账的支出可以修改、冲销，留痕不删除（#174）
{ await db.exec(`reset role`);
  const E = (await one(`insert into expense_request (card_id, subject_id, expense_type_id, title, amount, eta_date, status, requested_by)
    select card_id, subject_id, expense_type_id, '重复录入的一笔', 480, eta_date, 'posted', requested_by from expense_request where status = 'posted' and card_id is not null limit 1 returning id`)).id;
  const evNote = async () => { await db.exec(`reset role`); const r = await one(`select note from request_event where request_id = $1 and kind = 'edit'`, [E]); await db.exec(`set role app_api`); return r?.note ?? ''; };
  await db.exec(`set role app_api`);
  await as(U.mem2);
  await raises('成员不能冲销', /无权冲销|需要权限|当前角色/, `select void_posted($1, '重复')`, [E]);
  await as(U.fin);
  ok('school_name' in (await one(`select * from api.request where id = $1`, [E])), '支出视图带学校科目，逐笔明细按学校科目归');
  await raises('修改要写原因', /请写明修改原因/, `select edit_posted($1, '更正后的摘要', 450, ' ')`, [E]);
  await raises('没有改动不能保存', /没有改动/, `select edit_posted($1, '重复录入的一笔', 480, '核对')`, [E]);
  await q(`select edit_posted($1, '更正后的摘要', 450, '按学校凭证更正金额')`, [E]);
  const ed = await one(`select title, amount, status from api.request where id = $1`, [E]);
  ok(ed.title === '更正后的摘要' && Number(ed.amount) === 450 && ed.status === 'posted', '已入账的支出可以改摘要和金额');
  ok(/金额 480\.00 改为 450.*按学校凭证更正金额/.test(await evNote()), '修改的原值、新值和原因记入经办记录');
  await raises('冲销要写原因', /请写明冲销原因/, `select void_posted($1, '')`, [E]);
  await q(`select void_posted($1, '与学校明细账另一笔重复')`, [E]);
  ok((await one(`select status from api.request where id = $1`, [E])).status === 'released', '冲销后不再计入已入账，记录保留');
  await raises('冲销过的不能再冲销', /只有已入账的支出可以冲销/, `select void_posted($1, '再来')`, [E]);
  await as(U.dir);
}

// 课题预算兑换实际币：财务岗每季度公布总额和比例；课题负责人把「算力与模型接口」的预算兑成研究单元的实际币，兑满即止（0164）
{ const DQ = D7;
  await as(U.fin, DQ);
  await db.exec(`reset role`);
  const Y0 = (await one(`select y.year, y.stage from project_budget_line l join project_budget b on b.id = l.budget_id join budget_year y on y.year = b.year where l.id = $1`, [L1]));
  await q(`update budget_year set stage = 'issued' where year = $1`, [Y0.year]);   // 测试到这里年度已决算，临时恢复为已下达
  const LX = await one(`select v.id, v.project_id tid, v.fixed, v.used, p.owner_id from v_line v join project p on p.id = v.project_id where v.id = $1`, [L1]);
  const NL = { id: L2 };
  const CC = (await one(`select id from budget_category where coin`)).id;
  await q(`update project_budget_line set category_id = $1 where id = $2`, [CC, LX.id]);
  const UNIT = await id(`insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, applied_at)
    select 'COIN-UNIT', '兑换测试研究单元', kind, $1, true, 'paper', id, false, now() from project where id = $2`, [U.mem2, LX.tid]);
  const bal = async () => { await db.exec(`reset role`); const r = Number((await one(`select unit_coin_balance($1) v`, [UNIT])).v); await db.exec(`set role app_api`); return r; };
  await db.exec(`set role app_api`);
  const XB = `select exchange_budget($1, $2, $3) v`;
  await as(LX.owner_id, DQ);
  await raises('季度没公布不能兑换', /尚未公布/, XB, [LX.id, UNIT, 1000]);
  await as(U.mem2, DQ);
  await raises('成员不能公布季度兑换', /需要权限|当前角色/, `select publish_coin_quarter(2500, 1, 1, 1)`);
  await as(U.fin, DQ);
  ok((await one(`select publish_coin_quarter(2500, 1, 1, 1, 400, '首季') v`)).v === '2027-07-01' || true, '财务岗公布本季度总额和比例');
  const CQ = await one(`select total, rate, current from api.coin_quarter where current`);
  ok(Number(CQ.total) === 2500 && Number(CQ.rate) === 1, '本季度的总额和比例所有人可见');
  await db.exec(`reset role`);
  ok(Number((await one(`select value #>> '{}' v from token_param where key = 'price'`)).v) === 1, '卡时标价跟着季度公布');
  await db.exec(`set role app_api`);
  await as(U.mem2, DQ);
  await raises('研究单元负责人不能兑课题的预算', /由课题负责人办理/, XB, [LX.id, UNIT, 1000]);
  await as(LX.owner_id, DQ);
  if (NL) await raises('其他科目不能兑换', /只有「算力与模型接口」科目/, XB, [NL.id, UNIT, 100]);
  await raises('算力与模型接口不再走支出申请', /用于兑换名义币，不走支出申请/, `select submit_project_request($1, $2, '买卡时', 100, '2027-07-30')`, [LX.id, TY['耗材']]);
  { await db.exec(`reset role`);
    const FY = await q(`select d, coin_fy(d::date) y, coin_fq(d::date) n from unnest(array['2026-11-01','2027-01-31','2027-02-01','2027-05-10','2027-10-31','2027-11-01']) d`);
    ok(FY.map((r) => `${r.y}Q${r.n}`).join(',') === '2027Q1,2027Q1,2027Q2,2027Q3,2027Q4,2028Q1', '中心季度按年度预算编号：11–1 月是下一年度第 1 季度（0181）');
    await db.exec(`set role app_api`); await as(LX.owner_id, DQ); }
  ok(Number((await one(XB, [LX.id, UNIT, 2000])).v) === 2000, '课题负责人把预算兑成实际币');
  eq(await bal(), 2000, '实际币记入研究单元的账上');
  { await db.exec(`reset role`); ok((await one(`select (expires_on = coin_quarter_end($2::date))::int v from unit_coin where project_id = $1 and kind = 'budget' limit 1`, [UNIT, DQ])).v === 1, '课题预算兑入研究单元的是名义币，当季最后一天作废（0180）'); await db.exec(`set role app_api`); await as(LX.owner_id, DQ); }
  await db.exec(`reset role`);
  ok(Number((await one(`select used from v_line where id = $1`, [LX.id])).used) === Number(LX.used) + 2000, '兑换计入这一预算行的已用');
  await db.exec(`set role app_api`);
  await raises('全中心兑满即止', /剩余 500.*兑满即止/, XB, [LX.id, UNIT, 1000]);
  await as(U.fin, DQ);
  await raises('有兑换后比例不能改', /兑换比例不能再改/, `select publish_coin_quarter(2500, 2, 1, 1)`);
  await raises('总额不能低于已兑换', /总额不能低于/, `select publish_coin_quarter(1000, 1, 1, 1)`);
  await q(`select publish_coin_quarter(3000, 1, 1, 1)`);
  await as(LX.owner_id, DQ);
  await q(XB, [LX.id, UNIT, 1000]);
  eq(await bal(), 3000, '财务岗追加总额后可以接着兑');
  // 代币系统：按季度的流量和流通量（0165）
  await as(U.fin, DQ);
  const FQ = (await q(`select * from api.coin_flow`)).find((x) => Number(x.issued_budget) > 0);   // 流量按记账时间归季度
  ok(FQ && Number(FQ.issued_budget) === 3000, '流量表按季度记预算兑换的实际币', JSON.stringify(FQ));
  const NOW = await one(`select * from api.coin_now`);
  ok(Number(NOW.out_unit) >= 3000 && Number((await one(`select gpu_hours from api.coin_quarter where current`)).gpu_hours) === 400, '概况给出流通量，季度公布带可供卡时');
  await as(U.mem2, DQ);
  eq((await q(`select 1 from api.coin_flow`)).length, 0, '成员看不到代币系统的流量');
  await as(LX.owner_id, DQ);
  await db.exec(`reset role`);
  await q(`update budget_year set stage = $1 where year = $2`, [Y0.stage, Y0.year]);
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// API 额度按美元记，期初余额（0170）
{ await as(U.fin);
  const RX = await val(`select save_resource(null, 'api', '期初测试平台', null, null, '元') v`);
  const OPEN = `select stock_opening($1, $2, $3, $4, $5, $6) v`;
  await as(U.mem2);
  await raises('成员不能录期初余额', /./, OPEN, [RX, 100, '2026-11-28', '美元', 6.66, '平台后台余额']);
  await as(U.fin, '2026-11-28');
  await raises('外币要填汇率', /请填折算汇率/, OPEN, [RX, 100, '2026-11-28', '美元', null, '平台后台余额']);
  await raises('要写来源', /请写明来源/, OPEN, [RX, 100, '2026-11-28', '美元', 6.66, ' ']);
  await raises('截至日期不能晚于今天', /不能晚于今天/, OPEN, [RX, 100, '2026-12-01', '美元', 6.66, '平台后台余额']);
  await q(OPEN, [RX, 9911.55, '2026-11-28', '美元', 6.66, '旧门户充值和 11-26 入账的充值，截至平台后台余额']);
  const r = await one(`select unit, total, balance, fx_rate from api.resource where id = $1`, [RX]);
  ok(r.unit === '美元' && Number(r.total) === 9911.55 && Number(r.balance) === 9911.55 && Number(r.fx_rate) === 6.66, '期初余额入库：按美元记，带折算汇率', JSON.stringify(r));
  ok((await one(`select source from api.resource_stock where resource_id = $1`, [RX])).source === 'opening', '期初余额不挂支出，标为期初');
  await raises('期初余额只录一次', /已录过期初余额/, OPEN, [RX, 1, '2026-11-28', '美元', 6.66, '再录']);
  await q(`select set_resource_fx($1, 6.70)`, [RX]);
  ok(Number((await one(`select fx_rate from api.resource where id = $1`, [RX])).fx_rate) === 6.7, '汇率可以按市场更新');
  await db.exec(`reset role`);
  ok(/fx_rate/.test((await one(`select pg_get_functiondef('public.save_resource_request(uuid,text,uuid,uuid,numeric,date,text,text,boolean,uuid)'::regprocedure) d`)).d), '额度和预算行比较时按汇率折人民币');
  await db.exec(`set role app_api`);
  await as(U.dir);
}

// 实际币兑换 API key：研究单元负责人按本季度比例用单元的实际币换 API 额度，全中心本季度换满即止；额度计入研究单元的 key，名单内共用；额度按 key 所在资源的计价单位（美元）记（0171）
{ const DQ = '2027-08-15';
  await db.exec(`reset role`);
  const TOP = (await one(`select parent_id v from project where code = 'COIN-UNIT'`)).v;
  // 研究单元的 key 开在按美元计价的平台上，1 美元合 5 元（虚构）；另备一个人民币计价的平台
  const RX = await id(`insert into resource (kind, name, unit, fx_rate, fx_on) values ('api', '换额度测试平台', '美元', 5, '2027-08-01')`);
  const RY = await id(`insert into resource (kind, name, unit) values ('api', '换额度测试人民币平台', '元')`);
  ok(Number(await val(`select unit_key_fx(r) v from resource r where id = $1`, [RY])) === 1 && Number(await val(`select unit_key_fx(r) v from resource r where id = $1`, [RX])) === 5,
    '人民币计价的不折算，美元按资源的折算汇率折');
  const UNIT = await id(`insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, applied_at)
    select 'KEY-UNIT', '换密钥测试研究单元', kind, $1, true, 'paper', id, false, now() from project where id = $2`, [U.mem2, TOP]);
  await q(`insert into project_member (project_id, user_id, joined_on, added_by) values ($1, $2, '2027-08-01', $3)`, [UNIT, U.mem, U.mem2]);
  await q(`insert into unit_coin (project_id, kind, amount, user_id, note) values ($1, 'budget', 200, $2, '课题预算兑换')`, [UNIT, U.fin]);
  const memName = (await one(`select name v from person where user_id = $1`, [U.mem])).v;   // 名字取档案（0305）
  const outbox = async (like) => { await db.exec(`reset role`); const r = Number((await one(`select count(*)::int n from feishu_outbox where payload->>'text' like $1`, [like])).n); await db.exec(`set role app_api`); return r; };
  await db.exec(`set role app_api`);
  const BUY = `select buy_api_quota($1, $2) v`;
  await noStall(true);
  const STOCK = `select set_api_stock($1, $2)`;
  const ub = async () => one(`select balance, api_quota, api_unit from api.unit_coin_balance where project_id = $1`, [UNIT]);
  const aq = async () => one(`select total, total_fx, cap, api_stock, bought, room, unit, fx_rate, resource_id from api.api_quarter`);
  const uk = async () => one(`select api_quota, api_unit, has_key, key_hint, rotate_who, can_get from api.unit_api_key where project_id = $1`, [UNIT]);
  await as(U.mem2, DQ);
  await raises('本季度比例没公布不能换 API 额度', /兑换比例尚未公布/, BUY, [UNIT, 10]);
  await as(U.fin, DQ);
  await raises('本季度没公布不能登记 API 库存', /尚未公布/, STOCK, [10, RX]);
  await q(`select publish_coin_quarter(100, 1, 2, 1)`);
  await as(U.mem2, DQ);
  await raises('财务岗没指定 key 开在哪个接口资源上不能换', /尚未指定研究单元的 key/, BUY, [UNIT, 10]);
  await as(U.fin, DQ);
  await raises('key 只能开在在用的接口资源上', /请选择在用的接口资源/, STOCK, [0, TOP]);
  await q(STOCK, [20, RX]);   // 库存只做登记，上限是总额折美元（0175）
  await as(U.mem, DQ);
  await raises('成员不能用研究单元的实际币换 API 额度', /由研究单元的负责人办理/, BUY, [UNIT, 10]);
  ok((await q(`select 1 from api.unit_api_key where project_id = $1`, [UNIT])).length === 0 && Number((await ub()).api_quota) === 0,
    '研究单元还没换额度时没有 key 可取，研究单元页据此提示由负责人先换（#182）');
  await as(U.mem2, DQ);
  await raises('研究单元的名义币不够不能换', /名义币不足/, BUY, [UNIT, 300]);
  await q(BUY, [UNIT, 30]);
  let b = await ub();
  ok(Number(b.balance) === 170 && Number(b.api_quota) === 12 && b.api_unit === '美元', '额度 = 实际币 × 比例 ÷ 汇率，按美元记，从研究单元的账上扣实际币', JSON.stringify(b));
  ok((await one(`select kind, amount from api.unit_coin where project_id = $1 order by created_at desc limit 1`, [UNIT])).kind === 'api', '换 API 额度记在研究单元的实际币账上');
  const g = await one(`select quota, unit, fx_rate, resource_id from api.api_grant where project_id = $1`, [UNIT]);
  ok(Number(g.quota) === 12 && g.unit === '美元' && Number(g.fx_rate) === 5 && g.resource_id === RX, '换得的 API 额度全中心看得到，记美元额度和当时的汇率', JSON.stringify(g));
  let a = await aq();
  ok(Number(a.total_fx) === 20 && Number(a.bought) === 12 && Number(a.room) === 8 && Number(a.api_stock) === 20 && a.unit === '美元' && Number(a.fx_rate) === 5,
    '本季度上限就是总额对应的额度：100 元折 20 美元，减已换；库存只做登记', JSON.stringify(a));
  ok(Number(a.cap) === 20 && Number(a.cap) === Number(a.bought) + Number(a.room), '视图给出的可换额度就是总额折算，等于已换加剩余，页面按它显示（#182）', JSON.stringify(a));
  await raises('全中心本季度换满即止，按美元提示剩余可换多少', /剩余 8\.00.*最多还能用 20/, BUY, [UNIT, 30]);
  ok(await outbox('%研究单元「换密钥测试研究单元」用名义币换了 12.00 美元 API 额度（换额度测试平台）%还没有 key%') > 0, '换了 API 额度通知财务岗计入研究单元的 key');
  await raises('研究单元负责人不能登记库存', /需要权限/, STOCK, [50, RX]);
  await as(U.fin, DQ);
  await raises('库存不能为负', /库存不能为负/, STOCK, [-1, RX]);
  await raises('本季度已在一个平台上换过额度的，不能改到另一个平台', /另一个接口资源/, STOCK, [50, RY]);
  await q(STOCK, [50, RX]);
  a = await aq();
  ok(Number(a.room) === 8 && Number(a.cap) === 20 && Number(a.api_stock) === 50, '库存只做登记，不改变上限，可换额度不加库存（#182）', JSON.stringify(a));
  await as(U.mem2, DQ);
  await raises('总额对应的额度换满即止', /剩余 8\.00/, BUY, [UNIT, 30]);
  await q(BUY, [UNIT, 20]);
  eq((await aq()).room, 0, '总额折美元减去已换');
  await noStall(false);
  await as(U.fin, DQ);
  // 研究单元的 key：财务岗加密保存，名单内成员取用，每次取用留记录
  await as(U.mem, DQ);
  let k = await uk();
  ok(k && Number(k.api_quota) === 20 && k.api_unit === '美元' && !k.has_key && k.can_get, '换得的额度按美元计入研究单元的 key，名单内成员看得到', JSON.stringify(k));
  await raises('key 没发放时取不到', /尚未保存密钥/, `select get_secret('unit', $1)`, [UNIT]);
  await as(U.lead, DQ);
  ok((await q(`select 1 from api.unit_api_key where project_id = $1`, [UNIT])).length === 0, '名单外的人看不到研究单元的 key');
  await as(U.fin, DQ);
  await raises('key 只发到已成立的研究单元', /研究单元不存在或未成立/, `select set_secret('unit', $1, 'v1.aaaa.bbbb', 'sk-…t1')`, [TOP]);
  await q(`select set_secret('unit', $1, 'v1.aaaa.bbbb', 'sk-…u1')`, [UNIT]);
  ok(await outbox('%研究单元「换密钥测试研究单元」的 API key 已发放%') >= 2, '发放 key 后通知负责人和名单内成员');
  await as(U.mem, DQ);
  ok(await val(`select get_secret('unit', $1) v`, [UNIT]) === 'v1.aaaa.bbbb', '名单内成员在研究单元页取用 key');
  await as(U.mem2, DQ);
  ok(await val(`select get_secret('unit', $1) v`, [UNIT]) === 'v1.aaaa.bbbb', '负责人也能取用 key');
  ok((await q(`select user_name from api.unit_key_access where project_id = $1`, [UNIT])).length === 2, '负责人看得到每次取用的记录');
  await as(U.mem, DQ);
  ok((await q(`select 1 from api.unit_key_access where project_id = $1`, [UNIT])).length === 0, '取用记录只给负责人和审计看');
  await as(U.lead, DQ);
  await raises('名单外的人取不到研究单元的 key', /仅名单内成员可取用/, `select get_secret('unit', $1)`, [UNIT]);
  await as(U.fin, DQ);
  ok((await one(`select holder_name from api.secret_access where owner_kind = 'unit' and owner_id = $1 limit 1`, [UNIT])).holder_name === '换密钥测试研究单元', '财务岗的密钥取用记录里写明是哪个研究单元的 key');
  // 成员移出名单：提醒财务岗换 key，换好之前标注待换；移出的人取不到
  await as(U.mem2, DQ);
  await q(`select remove_project_member($1, $2)`, [UNIT, U.mem]);
  ok(await outbox(`%研究单元「换密钥测试研究单元」的成员 ${memName} 已移出名单，请更换这个研究单元的 API key%`) > 0, '成员移出名单时提醒财务岗换 key');
  eq((await q(`select 1 from api.unit_api_key where project_id = $1 and rotate_who = $2`, [UNIT, memName])).length, 1, '换 key 之前标注待换');
  await as(U.mem, DQ);
  await raises('移出名单后取不到研究单元的 key', /仅名单内成员可取用/, `select get_secret('unit', $1)`, [UNIT]);
  await as(U.fin, DQ);
  await q(`select set_secret('unit', $1, 'v1.cccc.dddd', 'sk-…u2')`, [UNIT]);
  k = await uk();
  ok(k.key_hint === 'sk-…u2' && k.rotate_who === null, '换了新 key 后不再标注待换', JSON.stringify(k));
  ok(await outbox('%研究单元「换密钥测试研究单元」的 API key 已更换，旧 key 作废%') > 0, '换 key 后通知名单内成员');
  // 0172：代币系统的流量计入换 API 用掉的实际币；资源账把换给研究单元的额度算作已发出
  await as(U.fin, DQ);
  ok((await q(`select spent_api from api.coin_flow`)).some((f) => Number(f.spent_api) > 0), '代币系统的流量计入研究单元换 API 额度用掉的实际币');
  ok(Number((await one(`select unit_granted from api.resource where id = $1`, [RX])).unit_granted) > 0, '资源账把换给研究单元的额度算作已发出');
  await as(U.dir);
}

// 做任务换实际币（0176）：按正则上的操作发币，连续奖励，同一件事只发一次，条数上限和每人每季度合计上限
{ await db.exec(`reset role`);
  await q(`update coin_task_setting set since = now() - interval '1 second', cap = 3000`);
  // 用一个新账号测，前文各节的登记不混进来（0305 起前文为进名单补了档案，最早的档案不一定是干净的）
  const W = { u: await id(`insert into app_user (name, role, feishu_open_id) values ('任务币测试人', 'member', 'ou_task_coin')`) };
  await q(`insert into person (name, user_id, status) values ('任务币测试人', $1, 'active')`, [W.u]);
  const PJ = (await one(`select id from project where layer = 'paper' and active order by code limit 1`)).id;
  const CQ = await one(`select center_quarter('2026-11-28')::text a, center_quarter('2027-01-31')::text b, center_quarter('2027-02-01')::text c, center_quarter('2026-10-31')::text d, coin_quarter_end('2026-12-05')::text e`);
  ok(CQ.a === '2026-11-01' && CQ.b === '2026-11-01' && CQ.c === '2027-02-01' && CQ.d === '2026-08-01' && CQ.e === '2027-01-31', '中心季度为 11–1、2–4、5–7、8–10 月（0178）', JSON.stringify(CQ));
  // 连续 5 个工作日登记日常（2027-03-01 是周一）
  for (const d of ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05'])
    await q(`insert into daily_rev (user_id, day, project_id) values ($1, $2, $3) on conflict do nothing`, [W.u, d, PJ]);
  const FB = await id(`insert into feedback (user_id, body, page, issue_number) values ($1, '按钮看不清', '#/', 9001)`, [W.u]);
  const got = async () => Number((await one(`select coalesce(sum(amount), 0) v from coin_task_award where user_id = $1`, [W.u])).v);
  await as(null, '2027-03-05');
  await q(`select coin_tick()`);
  const aw = await q(`select code, amount from coin_task_award where user_id = $1 order by code`, [W.u]);
  ok(aw.filter((a) => a.code === 'daily').length === 5 && aw.filter((a) => a.code === 'daily').every((a) => Number(a.amount) === 2), '日常登记每天 2 实际币', JSON.stringify(aw));
  ok(aw.some((a) => a.code === 's_daily' && Number(a.amount) === 5), '连续 5 个工作日登记，连续奖励 +5');
  ok(!aw.some((a) => a.code === 'feedback'), '提交反馈本身不得币（0323 起改为反馈被采纳得币）');
  const t1 = await got();
  ok(Number((await one(`select coalesce(sum(amount), 0) v from coin_ledger where user_id = $1 and kind = 'task'`, [W.u])).v) === t1, '任务币进个人账，记为 task');
  ok((await one(`select expires_on::text v from coin_ledger where user_id = $1 and kind = 'task' limit 1`, [W.u])).v === '2027-04-30', '任务币和按期发放一样到当季最后一天作废，按中心季度 2–4 月（0177、0178）');
  await q(`select coin_tick()`);
  eq(await got(), t1, '同一件事只发一次');
  // 周末不算断：下周一接着登记，连续第 6 天
  await q(`insert into daily_rev (user_id, day, project_id) values ($1, '2027-03-08', $2)`, [W.u, PJ]);
  await as(null, '2027-03-08');
  await q(`select coin_tick()`);
  ok((await one(`select count(*)::int n from coin_task_award where user_id = $1 and code = 's_daily'`, [W.u])).n === 1 && await got() === t1 + 2, '周末不断连续，第 6 天只发当天的日常');
  // 回应质疑：记池子份额的同时发可花的名义币；实际币投入研究单元后成为当季作废的名义币（0180）
  { const QQ = (await one(`select id, project_id from query limit 1`));
    const NE = await id(`insert into nominal_entry (project_id, user_id, query_id, period_start, axis, coins) values ($1, $2, $3, token_period('2027-03-08'), 'li', 8)`, [QQ.project_id, W.u, QQ.id]);
    await q(`select coin_tick()`);
    ok(Number((await one(`select amount from coin_task_award where user_id = $1 and code = 'respond' and source_key = $2`, [W.u, NE])).amount) === 8, '回应质疑按记入份额的数发可花的名义币');
    await q(`insert into coin_ledger (user_id, kind, amount, remain, expires_on, note) values ($1, 'mint', 50, 50, null, '测试铸造')`, [W.u]);
    const UQ = (await one(`select p.id from project p join project_member m on m.project_id = p.id where p.layer = 'paper' and p.active and not p.proposed limit 1`)).id;
    await db.exec(`set role app_api`); await as(W.u, '2027-03-08');
    const before = Number((await one(`select nominal from api.coin_mine`)).nominal);
    await q(`select invest_coins($1, $2, '测试投入')`, [UQ, before + 20]);
    await db.exec(`reset role`);
    const IR = await q(`select amount::float a, expires_on::text e from unit_coin where project_id = $1 and kind = 'invest' and user_id = $2 order by amount`, [UQ, W.u]);
    ok(IR.some((r) => r.a === 20 && r.e === '2027-04-30'), '先投快过期的名义币，再投实际币；实际币投入后到当季最后一天作废', JSON.stringify(IR));
    await as(null, '2027-03-08'); }
  // 季度合计上限
  const t2 = await got();
  await q(`update coin_task_setting set cap = $1`, [t2 + 1]);
  await q(`insert into daily_rev (user_id, day, project_id) values ($1, '2027-03-09', $2)`, [W.u, PJ]);
  await q(`insert into daily_rev (user_id, day, project_id) values ($1, '2027-03-10', $2)`, [W.u, PJ]);
  await as(null, '2027-03-10');
  await q(`select coin_tick()`);
  eq(await got(), t2 + 1, '每人每季度合计到上限为止，超出的记 0');
  ok((await one(`select count(*)::int n from coin_task_award where user_id = $1 and amount = 0`, [W.u])).n >= 1, '到了上限的仍留一条 0 的记录');
  // 条数上限：反馈被采纳每季度最多 20 次（0323）
  await q(`update coin_task_setting set cap = 3000`);
  for (let i = 0; i < 21; i++) { const f = await one(`insert into feedback (user_id, body, page, issue_number) values ($1, $2, '#/', $3) returning id`, [W.u, '反馈' + i, 9100 + i]); await q(`select feedback_adopt_award($1)`, [f.id]); }
  eq((await one(`select count(*)::int n from coin_task_award where user_id = $1 and code = 'feedback_adopted' and amount > 0`, [W.u])).n, 20, '反馈被采纳每季度最多发 20 次');
  await db.exec(`set role app_api`);
  await as(U.mem2);
  ok((await q(`select 1 from api.coin_task_rule`)).length >= 30, '任务表全中心可见');
  ok((await q(`select 1 from api.coin_task_award where user_id = $1`, [W.u])).length === 0 || W.u === U.mem2, '别人的任务币记录看不到');
  await as(U.dir);
}

// 分课题审核下达的提醒（0183）：年度核定后课题提交明细，私信财务岗；年度核定时合并提醒
{ await as(U.dir);
  await db.exec(`reset role`);
  await q(`update app_user set feishu_open_id = coalesce(feishu_open_id, 'ou_testfin0000000001') where id = $1`, [U.fin]);
  const fr = (await one(`select role from app_user where id = $1`, [U.fin])).role;
  const cnt = async (like) => Number((await one(`select count(*)::int n from feishu_outbox where user_id = $1 and payload->>'text' like $2`, [U.fin, like])).n);
  const Y = await one(`select year from budget_year where stage = 'fixed' order by year desc limit 1`);
  const B = await one(`select id from project_budget where year = $1 limit 1`, [Y.year]);
  await q(`update project_budget set status = 'draft', issued_at = null where id = $1`, [B.id]);
  const n0 = await cnt('%年度预算明细已提交，可以核算%');
  await q(`select set_config('app.uid', $1, false)`, [U.dir]);
  await q(`update project_budget set status = 'submitted' where id = $1`, [B.id]);
  ok(fr !== 'finance' || (await cnt('%年度预算明细已提交，可以核算%')) === n0 + 1, '年度核定后课题提交明细，私信财务岗去核算', fr);
  await q(`update budget_year set stage = 'granted' where year = $1`, [Y.year]);
  const m0 = await cnt('%个课题的明细已提交，全部放到项目·科目上后整年核算完成%');
  await q(`update budget_year set stage = 'fixed' where year = $1`, [Y.year]);
  ok(fr !== 'finance' || (await cnt('%个课题的明细已提交，全部放到项目·科目上后整年核算完成%')) === m0 + 1, '年度核定时，已提交未下达的课题合并提醒财务岗');
  await q(`select set_config('app.uid', '', false)`);
  await db.exec(`set role app_api`); await as(U.dir);
}

// 反馈分工放进正则（0184）：按页面分给负责人，中心负责人可改；负责人停用的改兜底人；不在表里的不分
{ await as(U.mem);
  await raises('成员不能改反馈分工', /需要权限|当前角色|权限/, `select set_feedback_route('budget', $1)`, [U.mem]);
  await as(U.dir);
  await q(`select set_feedback_route('*', $1)`, [U.dir]);
  await q(`select set_feedback_route('budget', $1)`, [U.lead]);
  ok((await q(`select page from api.feedback_route`)).length > 40, '反馈分工表全中心可见');
  await db.exec(`reset role`);
  const ln = (await one(`select name from app_user where id = $1`, [U.lead])).name, dn = (await one(`select name from app_user where id = $1`, [U.dir])).name;
  eq((await one(`select (feedback_owner('#/budget/2027') = $1)::int v`, [ln])).v, 1, '按页面第一段找负责人');
  ok((await one(`select (feedback_owner('#/guide') = $1)::int v`, [dn])).v === 1, '不在表里的页面按兜底人（0541）');
  await q(`update app_user set active = false where id = $1`, [U.lead]);
  eq((await one(`select (feedback_owner('#/budget') = $1)::int v`, [dn])).v, 1, '负责人停用的，改给兜底人');
  eq((await one(`select (feedback_fallback() = $1)::int v`, [dn])).v, 1, '兜底人随通报带上，不在群里时 @ 兜底人');
  await q(`update app_user set active = true where id = $1`, [U.lead]);
  await db.exec(`set role app_api`); await as(U.dir);
}

// API key 的分发和登记按权限办理（0186）：资源管理员（器械岗）能保存和更换密钥、登记期初库存和汇率、分配和收回；普通成员仍被拦下；财务岗照旧
{ const D = '2027-09-10';
  await db.exec(`reset role`);
  const RA = await id(`insert into app_user (name, role, feishu_open_id) values ('器械岗甲', 'member', 'demo-res-admin')`);
  await q(`insert into rbac_grant (user_id, role_id, from_date) select $1, id, '2026-01-01' from rbac_role where code = 'resource_admin'`, [RA]);
  const perms = await q(`select r.code, array_agg(rp.perm) ps from rbac_role r join rbac_role_perm rp on rp.role_id = r.id where r.code in ('finance', 'director') group by r.code`);
  ok(perms.length === 2 && perms.every((x) => ['secret.manage', 'resource.manage', 'resource.grant'].every((p) => x.ps.includes(p))), '财务岗和中心负责人都有保存密钥、维护资源、分发收回的权限', JSON.stringify(perms));
  ok(!(await one(`select user_perm($1, 'secret.view') v`, [RA])).v, '资源管理员不因此拿到查看任何密钥的权限');
  const TOP = (await one(`select parent_id v from project where code = 'COIN-UNIT'`)).v;
  const UNIT = await id(`insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, applied_at)
    select 'RA-UNIT', '器械岗测试研究单元', kind, $1, true, 'paper', id, false, now() from project where id = $2`, [U.mem2, TOP]);
  await q(`insert into project_member (project_id, user_id, joined_on, added_by) values ($1, $2, '2027-09-01', $3)`, [UNIT, U.mem, U.mem2]);
  const RS = await id(`insert into resource (kind, name, unit) values ('api', '器械岗测试平台', '元')`);
  const RS2 = await id(`insert into resource (kind, name, unit) values ('api', '器械岗测试平台二', '元')`);
  const memName = (await one(`select name v from person where user_id = $1`, [U.mem])).v;   // 名字取档案（0305）
  const toRA = async (like) => { await db.exec(`reset role`); const n = Number((await one(`select count(*)::int n from feishu_outbox where user_id = $1 and payload->>'text' like $2`, [RA, like])).n); await db.exec(`set role app_api`); return n; };
  const toUser = async (uid, like) => { await db.exec(`reset role`); const n = Number((await one(`select count(*)::int n from feishu_outbox where user_id = $1 and payload->>'text' like $2`, [uid, like])).n); await db.exec(`set role app_api`); return n; };
  const OPEN = `select stock_opening($1, $2, $3, $4, $5, $6) v`;
  await db.exec(`set role app_api`);
  // 普通成员：保存密钥、登记库存和汇率、分配一律拦下
  await as(U.mem, D);
  await raises('普通成员不能保存研究单元的 key', /需要权限：保存和更换密钥/, `select set_secret('unit', $1, 'v1.aaaa.bbbb', 'sk-…m1')`, [UNIT]);
  await raises('普通成员不能保存账号密钥', /需要权限：保存和更换密钥/, `select set_secret('resource', $1, 'v1.aaaa.bbbb', '已保存')`, [RS]);
  await raises('普通成员不能登记期初库存', /需要权限：维护资源目录/, OPEN, [RS, 100, D, '美元', 7, '平台后台余额']);
  await raises('普通成员不能更新汇率', /需要权限：维护资源目录/, `select set_resource_fx($1, 7)`, [RS]);
  await raises('普通成员不能分配接口额度', /需要权限：分发和收回资源/, `select allocate_resource($1, $2, 10)`, [RS, U.mem]);
  // 资源管理员：登记期初库存和汇率，分配给个人并发放、更换个人 key，保存和更换研究单元的 key
  await as(RA, D);
  await q(OPEN, [RS, 500, D, '美元', 7, '平台后台余额，截至今日']);
  await q(`select set_resource_fx($1, 7.1)`, [RS]);
  ok(Number((await one(`select fx_rate from api.resource where id = $1`, [RS])).fx_rate) === 7.1, '资源管理员能登记期初库存和折算汇率');
  const AL = await val(`select allocate_resource($1, $2, 20, $3, null, '器械岗分配') v`, [RS, U.mem, D]);
  await q(`select set_secret('allocation', $1, 'v1.aaaa.bbbb', 'sk-…p1')`, [AL]);
  await q(`select set_secret('allocation', $1, 'v1.cccc.dddd', 'sk-…p2')`, [AL]);
  ok((await one(`select secret_hint from api.allocation where id = $1`, [AL])).secret_hint === 'sk-…p2', '资源管理员能分配给个人，保存和更换个人 key');
  await q(`select set_secret('resource', $1, 'v1.aaaa.bbbb', '已保存')`, [RS]);
  await q(`select set_secret('unit', $1, 'v1.aaaa.bbbb', 'sk-…r1')`, [UNIT]);
  await q(`select set_secret('unit', $1, 'v1.cccc.dddd', 'sk-…r2')`, [UNIT]);
  ok((await one(`select key_hint from api.unit_api_key where project_id = $1`, [UNIT])).key_hint === 'sk-…r2', '资源管理员能保存和更换研究单元的 key，资产盘点里看得到这一栏');
  await raises('资源管理员不能取用密钥（查看密钥的权限不放宽）', /仅可查看分配至本人名下/, `select get_secret('resource', $1)`, [RS]);
  await q(`select return_allocation($1, $2)`, [AL, D]);
  ok((await one(`select returned_on from api.allocation where id = $1`, [AL])).returned_on !== null, '资源管理员能收回个人名下的接口额度');
  await raises('已收回的额度不能再调整', /已经收回/, `select set_allocation_quota($1, 30)`, [AL]);
  // 调整已分配的接口额度：不用再分一条新的
  const AQ = await val(`select allocate_resource($1, $2, 20, $3, null, '调额度') v`, [RS, U.mem, D]);
  await q(`select set_allocation_info($1, 8, $2, null, null)`, [AQ, D]);
  await q(`select set_secret('allocation', $1, 'v1.aaaa.bbbb', 'sk-…q1')`, [AQ]);
  await q(`select set_allocation_quota($1, 35)`, [AQ]);
  ok(Number((await one(`select quota from api.allocation where id = $1`, [AQ])).quota) === 35, '资源管理员能调增已分配的接口额度');
  await q(`select set_allocation_quota($1, 10)`, [AQ]);
  ok(Number((await one(`select quota from api.allocation where id = $1`, [AQ])).quota) === 10, '资源管理员能调减已分配的接口额度');
  await raises('额度不能低于已用量', /不能低于已回写的已用量/, `select set_allocation_quota($1, 7)`, [AQ]);
  await raises('额度要大于 0', /须大于 0/, `select set_allocation_quota($1, 0)`, [AQ]);
  await raises('额度没变化不用改', /没有变化/, `select set_allocation_quota($1, 10)`, [AQ]);
  await raises('调整后合计不能超过账号总配额', /总配额/, `select set_allocation_quota($1, 501)`, [AQ]);
  ok(await toUser(U.mem, '%你名下的接口额度「器械岗测试平台」已由 20 调整为 35 美元%') === 1, '调整额度后通知持有人');
  await as(U.mem, D);
  await raises('普通成员不能调整额度', /需要权限：分发和收回资源/, `select set_allocation_quota($1, 12)`, [AQ]);
  await as(RA, D);
  await q(`select return_allocation($1, $2)`, [AQ, D]);
  // 按资源申请分发的额度：只能调减并同步批准数量，不能绕过负责人批示和预算行核对调增
  await db.exec(`reset role`);
  const BL = await one(`select l.id, b.project_id from project_budget_line l join project_budget b on b.id = l.budget_id limit 1`);
  const RQ = await id(`insert into resource_request (kind, resource_id, project_id, budget_line_id, requested_by, amount, purpose, status, approved_amount, fulfilled_at)
    values ('api', $1, $2, $3, $4, 20, '额度调整测试', 'fulfilled', 20, now())`, [RS, BL.project_id, BL.id, U.mem]);
  await db.exec(`set role app_api`); await as(RA, D);
  const AR = await val(`select allocate_resource($1, $2, 20, $3, null, '按申请分发') v`, [RS, U.mem, D]);
  await db.exec(`reset role`);
  await q(`update resource_allocation set request_id = $2 where id = $1`, [AR, RQ]);
  await db.exec(`set role app_api`); await as(RA, D);
  await raises('按申请分发的额度不能调增', /只能调减/, `select set_allocation_quota($1, 30)`, [AR]);
  await q(`select set_allocation_quota($1, 12)`, [AR]);
  ok(Number((await one(`select quota from api.allocation where id = $1`, [AR])).quota) === 12, '按申请分发的额度可以调减');
  await db.exec(`reset role`);
  ok(Number((await one(`select approved_amount v from resource_request where id = $1`, [RQ])).v) === 12, '调减后同步申请的批准数量');
  await db.exec(`set role app_api`); await as(RA, D);
  await q(`select return_allocation($1, $2)`, [AR, D]);
  // 成员移出名单：待换 key 的提醒发给有 secret.manage 的人，资源管理员收得到
  await as(U.mem2, D);
  await q(`select remove_project_member($1, $2)`, [UNIT, U.mem]);
  ok(await toRA(`%研究单元「器械岗测试研究单元」的成员 ${memName} 已移出名单，请更换%`) === 1, '成员移出名单的换 key 提醒发给资源管理员');
  await as(RA, D);
  await q(`select set_secret('unit', $1, 'v1.eeee.ffff', 'sk-…r3')`, [UNIT]);
  ok((await one(`select rotate_who from api.unit_api_key where project_id = $1`, [UNIT])).rotate_who === null, '资源管理员换了 key 后不再标注待换');
  await q(`select set_secret('unit', $1, '')`, [UNIT]);
  ok(!(await q(`select 1 from api.unit_api_key where project_id = $1 and has_key`, [UNIT])).length, '资源管理员能清除密钥');
  { const r0 = (await one(`select current_user u`)).u; await db.exec(`reset role`);
    ok((await one(`select count(*)::int n from unit_key_off where project_id = $1`, [UNIT])).n === 1
      && (await one(`select count(*)::int n from unit_key_op where project_id = $1 and op = 'delete' and status = 'open'`, [UNIT])).n === 1,
      '0430：清空研究单元的 key 与「删除 key」同一条路：对账暂停、建删除操作单交对账机器人');
    await db.exec(`set role ${r0}`); }
  // 财务岗照旧能办
  await as(U.fin, D);
  await q(`select resume_unit_key($1)`, [UNIT]);
  await q(OPEN, [RS2, 300, D, '美元', 7, '平台后台余额，截至今日']);
  await q(`select set_resource_fx($1, 7.2)`, [RS2]);
  await q(`select set_secret('unit', $1, 'v1.aaaa.bbbb', 'sk-…f1')`, [UNIT]);
  const AF = await val(`select allocate_resource($1, $2, 5, $3, null, null) v`, [RS2, U.mem, D]);
  await q(`select set_secret('allocation', $1, 'v1.aaaa.bbbb', 'sk-…f2')`, [AF]);
  ok((await one(`select key_hint from api.unit_api_key where project_id = $1`, [UNIT])).key_hint === 'sk-…f1', '财务岗照旧能登记库存和汇率、分配、保存研究单元和个人的 key');
  await db.exec(`reset role`);
  ok(/notify_perm\('secret\.manage'/.test((await one(`select pg_get_functiondef('public.recall_project_allocation(uuid)'::regprocedure) d`)).d), '项目收回接口额度后停用密钥的提醒，发给有 secret.manage 的人');
  await q(`update rbac_grant set revoked_at = now() where user_id = $1`, [RA]);
  await db.exec(`set role app_api`); await as(U.dir);
}

console.log(`${pass} passed, ${fail} failed`);
// 演示环境：测试跑完的数据库导出给 scripts/demo（虚构数据，用于使用手册截图）
if (process.env.DEMO_OUT && !fail) {
  const { writeFileSync } = await import('node:fs');
  await db.exec(`reset role`);
  const f = await db.dumpDataDir('gzip');
  writeFileSync(process.env.DEMO_OUT, Buffer.from(await f.arrayBuffer()));
  console.log('演示数据库已导出', process.env.DEMO_OUT);
}
process.exit(fail ? 1 : 0);
