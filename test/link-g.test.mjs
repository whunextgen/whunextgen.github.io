// 联动第二轮 g 线（migration 0430）：一个状态变化只经一个函数改。只用虚构数据。核对：
// 一、开卡三条路（open_card、save_card 散卡、register_school_issue 开新卡）都经 card_create，各写一次 opened 事件、通知项目负责人
// 二、执行期核定数只经调整申请（revise_fixed 直接调不行）；复盘结论写 budget_review 即发 topic.reviewed，通知课题负责人
// 三、年度预算旧步骤停用，停在旧步骤的年度只能退回申报；跨研究单元调剂删除
// 四、人员类别只写档案；账号启停与档案互校
// 五、建场次只有 session_create 一处；按规则生成的场次写 session.created
// 六、清空研究单元 key 与删除 key 同一条路；从预算行提交支出的通知改由事件发
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid ?? '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await (uid ? as(uid, () => q(sql, p)) : q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
let seq = 0;
const user = async (name, role = 'member', withPerson = true, status = 'active', active = true) => {
  const id = (await q('insert into app_user(name,role,feishu_open_id,active) values($1,$2,$3,$4) returning id', [name, role, `ou_testlinkg${String(++seq).padStart(2, '0')}`, active]))[0].id;
  if (withPerson) await q('insert into person(name,user_id,status) values($1,$2,$3)', [name, id, status]);
  return id;
};
const ev = async (kind, id, event) => Number((await one('select count(*) v from object_event where obj_kind = $1 and ($2::uuid is null or obj_id = $2) and event = $3', [kind, id, event])).v);
const outbox = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1", [uid])).filter((r) => re.test(r.t ?? '')).length;
const def = async (sig) => (await one('select pg_get_functiondef($1::regprocedure) d', [sig])).d;

await q("select set_config('app.today', '2027-03-10', false)");
const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), O = await user('虚构课题负责人', 'leader');

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('GT', '虚构模板')");
const S1 = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'G1', '虚构设备费', 1)", [T]);
const S2 = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'G2', '虚构材料费', 2)", [T]);
const fp = (name) => ins("insert into fund_project (name, template_id, status, end_rule, owner_id) values ($1, $2, 'active', 'carry', $3)", [name, T, O]);
const FA = await fp('虚构项目甲'), FB = await fp('虚构项目乙');
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed'), (2028, '2027-11-15', 'issued'), (2029, '2028-11-15', 'granted')");
const P1 = await ins("insert into project (code, name, owner_id, layer) values ('GP1', '虚构课题一', $1, 'big')", [O]);
await q("insert into project_budget (year, project_id, status) values (2028, $1, 'submitted')", [P1]);
await db.exec('set session_replication_role = origin');

// ---------- 一、开卡只有一条路 ----------
for (const sig of ['public.open_card(uuid, integer, text, numeric, date, date, date, text)',
  'public.save_card(uuid, text, text, uuid, uuid, date, date, date, text, text)',
  'public.register_school_issue(integer, uuid, uuid, jsonb, date, text, text, date, date)']) {
  const d = await def(sig);
  assert.ok(!/insert into fund_card/i.test(d) && /card_create\(/.test(d), `${sig} 不自己建卡，调 card_create`); n++;
}
const o0 = await outbox(O, /开出/);
const K1 = await as(F, () => one("select open_card($1, 2027, 'GK-1', 1000, '2027-01-05', '2027-12-20') v", [FA])).then((r) => r.v);
assert.equal(await ev('fund_card', K1, 'opened'), 1, '经费项目页开卡写一次 opened'); n++;
assert.equal(Number((await one('select count(*) v from budget_line where card_id = $1', [K1])).v), 2, '新卡按模板铺两个科目'); n++;
const K2 = await as(F, () => one("select save_card(null, 'GK-2', '虚构散卡', $1, null, '2027-02-01', '2027-12-20', null, 'recall') v", [T])).then((r) => r.v);
assert.equal(await ev('fund_card', K2, 'opened'), 1, '散卡也写 opened'); n++;
assert.ok((await one('select project_id from fund_card where id = $1', [K2])).project_id, '散卡由触发器挂一个自动项目'); n++;
await raises('同年同卡号不能再开', /2027 年已有卡号为「GK-1」的经费卡/, F, "select open_card($1, 2027, 'GK-1', null, '2027-02-01', '2027-12-20')", [FB]);
const iid = await as(F, () => one("select register_school_issue(2027, $1, null, null, '2027-03-01', 'GK-3', null, null, null) v", [FB])).then((r) => r.v);
const K3 = (await one('select card_id from budget_issue where id = $1', [iid])).card_id;
assert.equal(await ev('fund_card', K3, 'opened'), 1, '登记学校下达开的新卡也写 opened'); n++;
assert.equal(await outbox(O, /开出/) - o0, 2, '项目负责人收到两张项目卡的开卡通知（散卡另建自动项目，不通知）'); n++;

// ---------- 二、核定数与复盘 ----------
await raises('执行期直接调核定数不行', /须经联席会议表决/, D, "select revise_fixed(gen_random_uuid(), 1, '虚构')");
assert.ok(/app\.fixed_path', 'fixed_change'/.test(await def('public.execute_fixed_change(uuid)')), '决议生效后按决议调整走同一个 revise_fixed'); n++;
assert.ok(!/revise_fixed:/.test(readFileSync('worker/src/index.ts', 'utf8')) && !/'revise_fixed'/.test(readFileSync('web/src/pages/Review.tsx', 'utf8')), '页面和 MCP 不再直接调 revise_fixed'); n++;
const r0 = await outbox(O, /复盘结论/);
await as(F, () => q("select review_project(2028, 1, $1, '虚构：执行正常')", [P1]));
assert.equal(await ev('topic', P1, 'reviewed'), 1, '直接写复盘结论写一次 topic.reviewed'); n++;
assert.equal(await outbox(O, /虚构课题一」2028 年第 1 预算期的复盘结论：虚构：执行正常/) - r0, 1, '课题负责人收到复盘结论'); n++;
assert.ok(!/notify_/.test(await def('public.review_project(integer, integer, uuid, text)')), 'review_project 里不发通知'); n++;
// 联席决议写的（reviewed_by 为空）同样发事件；提交人不是课题负责人时告诉课题负责人
await q("insert into budget_review (year, quarter, project_id, note, reviewed_by) values (2028, 2, $1, '联席会议第 9 号决议通过', null)", [P1]);
assert.equal((await one("select data->>'source' s from object_event where obj_kind = 'topic' and obj_id = $1 and event = 'reviewed' order by id desc limit 1", [P1])).s, 'council', '联席决议写的复盘也发 topic.reviewed'); n++;
assert.equal(await outbox(O, /第 2 预算期的复盘结论/), 1, '联席决议写的复盘也通知课题负责人'); n++;

// ---------- 三、年度预算旧步骤、跨单元调剂 ----------
for (const a of ['close', 'approve', 'apply', 'grant', 'fix']) await raises(`旧步骤 ${a} 停用`, /旧的报批步骤已停用/, D, `select advance_budget_year(2027, '${a}', 1000)`);
await as(D, () => q("select advance_budget_year(2029, 'reopen')"));
assert.equal((await one('select stage from budget_year where year = 2029')).stage, 'declare', '停在旧步骤的年度退回申报'); n++;
assert.equal(await outbox(F, /2029 年度预算退回申报阶段：旧的报批步骤已停用/), 1, '退回申报通知财务岗'); n++;
assert.equal(Number((await one("select count(*) v from event_rule where obj_kind = 'budget_year' and event = 'tiers_unsettled' and handler = 'g_on_year_reopened'")).v), 1, '撤回评定与退回申报同一个通知'); n++;
await raises('没有档次的评定完成年度不能退回', /当前阶段不可撤回/, D, "select advance_budget_year(2027, 'reopen')");
assert.ok(/unsettle_tiers\(p_year\)/.test(await def('public.advance_budget_year(integer, text, numeric, date)')), '评定完成后的退回就是 unsettle_tiers'); n++;
assert.equal(Number((await one("select count(*) v from pg_proc where proname = 'move_budget'")).v), 0, '跨研究单元调剂删除'); n++;

// ---------- 四、人员类别与账号启停 ----------
const NP = await user('虚构无档案', 'member', false);
await raises('没有档案的账号不能直接改类别', /还没有人员档案/, F, "select set_user_kind($1, 'phd')", [NP]);
const M = await user('虚构成员');
await as(F, () => q("select set_user_kind($1, 'master')", [M]));
assert.deepEqual([(await one('select kind from person where user_id = $1', [M])).kind, (await one('select kind from app_user where id = $1', [M])).kind], ['master', 'master'], '类别写在档案上，账号跟着变'); n++;
assert.ok(!/update app_user/.test(await def('public.set_user_kind(uuid, text)')), 'set_user_kind 不直接写账号'); n++;
const L = await user('虚构已离开', 'member', true, 'left', false);
await raises('档案已离开的不能直接启用账号', /人员档案是已离开，不能直接启用账号/, D, "select set_user_role($1, 'member', true)", [L]);
await raises('档案已离开的经 save_user 也不能启用', /不能直接启用账号/, D, "select save_user($1, '虚构已离开', null, 'member', true)", [L]);
await raises('档案在岗的不能直接停用账号', /人员档案在岗，不能直接停用账号/, D, "select set_user_role($1, 'member', false)", [M]);
await as(D, () => q("select set_user_role($1, 'leader', true)", [M]));
assert.equal((await one('select role from app_user where id = $1', [M])).role, 'leader', '在岗的人改基础角色照常'); n++;
await as(D, () => q("select set_user_role($1, 'member', false)", [NP]));
assert.equal((await one('select active from app_user where id = $1', [NP])).active, false, '没有档案的账号照常停用'); n++;

// ---------- 五、建场次只有一处 ----------
const inserters = (await q("select proname from pg_proc where prosrc ~* 'insert into meeting_session' order by proname")).map((r) => r.proname);
assert.deepEqual(inserters, ['session_create'], `只有 session_create 写 meeting_session：${inserters}`); n++;
for (const f of ['schedule_session', 'series_materialize', 'calendar_pull_save', 'open_meeting']) {
  assert.ok((await one('select bool_or(prosrc ~ $2) v from pg_proc where proname = $1', [f, 'session_create\\('])).v, `${f} 调 session_create`); n++;
}
await q("insert into meeting_series (kind, anchor, minutes, title, active) values ('lecture', '2027-03-07', 120, '虚构讲座', true)");
const e0 = await ev('session', null, 'created');
const made = Number((await one('select series_materialize() v')).v);
assert.ok(made > 0, '按规则生成了场次'); n++;
assert.equal(await ev('session', null, 'created') - e0, made, '每个生成的场次写一次 session.created'); n++;
assert.equal(Number((await one('select series_materialize() v')).v), 0, '再跑一次不重建'); n++;
assert.ok(/calendar_enqueue\(v_id, 'upsert'\)/.test(await def('public.session_create(meeting_session, boolean)')), '排期和按规则生成的场次照旧排进写日历的队列');

// ---------- 六、单元 key、从预算行提交的通知 ----------
await db.exec('set session_replication_role = replica');
const U = await ins("insert into project (code, name, owner_id, layer, parent_id, active, proposed, recruiting) values ('GU1', '虚构研究单元', $1, 'paper', $2, true, false, false)", [O, P1]);
await q("insert into secret (owner_kind, owner_id, cipher, hint, set_by) values ('unit', $1, 'v1.aaaa.bbbb', 'sk-…g1', $2)", [U, F]);
await db.exec('set session_replication_role = origin');
const k0 = await outbox(O, /API key 已停用/);
await as(F, () => q("select set_secret('unit', $1, '')", [U]));
assert.equal(Number((await one("select count(*) v from secret where owner_kind = 'unit' and owner_id = $1", [U])).v), 0, '清空后 key 没了'); n++;
assert.equal(Number((await one('select count(*) v from unit_key_off where project_id = $1', [U])).v), 1, '清空即暂停对账'); n++;
assert.equal(Number((await one("select count(*) v from unit_key_op where project_id = $1 and op = 'delete'", [U])).v), 1, '建删除操作单交对账机器人'); n++;
assert.equal(await outbox(O, /API key 已停用/) - k0, 1, '通知研究单元负责人'); n++;
await as(F, () => q("select set_secret('unit', $1, '')", [U]));
assert.equal(Number((await one("select count(*) v from unit_key_op where project_id = $1 and op = 'delete'", [U])).v), 1, '没有 key 时再清空不重复建单'); n++;
const spr = await def('public.submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid, uuid)');
assert.ok(!/notify_/.test(spr) && /'line_submitted'/.test(spr), '从预算行提交支出不在函数里发通知，写 line_submitted 事件'); n++;
assert.equal(Number((await one("select count(*) v from event_rule where obj_kind = 'expense_request' and event = 'line_submitted' and handler = 'g_on_line_submitted' and active")).v), 1, '由订阅规则通知'); n++;

console.log(`link-g: ${n} passed`);
