// 财务人事会议（0324）。只用虚构人员、虚构经费卡和虚构的日历编号。核对：
// 一、参会人按角色算：几位中心负责人、财务岗、秘书岗都在，普通成员不在；只有参会人看得到这场会、能签到、能提交事项；
// 二、中心日历上「CLAIN-财务人事会议」同步进来是 finance 一类；
// 三、议程四部分齐全、顺序固定；数据区间是上次财务人事会议以来；空的类别写「无」；
// 四、交办事项：秘书岗和任一位中心负责人都能记，其他人不能；负责人收到私信，在本人任务里看得到；下一次会议第一部分列出执行情况
//     （进行中，计划 X 月 X 日完成 / 已逾期 N 天 / 已办结，办结的列一次）；
// 五、超过阈值的自动列入待决定，阈值改 path_param 即变；
// 六、会前提交在开会前 24 小时截止；
// 七、72 小时通知私信每位参会人（几位中心负责人都收到，不挑一位），附四部分议程；开会自动开、不指定开会人；签到得币；
//     散会后私信散会小结，写明交办事项几项、各由谁负责；通知里不出现请假、缺席、补看。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
await db.exec("update path_param set value = to_jsonb('2099-01-05'::date) where key in ('daily_from','snapshot_notice_from')");
await db.exec("update coin_task_setting set since = '2026-11-01T00:00:00+08'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
const tick = () => call(null, 'select meeting_schedule_tick() k');
const liveTick = () => call(null, 'select meeting_live_tick() k');
let seen = 0;
const fresh = async () => { const r = await q('select id, target, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
const BANNED = /请假|缺席|补看/;

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status,rank,joined_on) values($1,$2,'active',$3,'2026-01-01')", [name, id, rank]);
  return id;
};
const D1 = await user('虚构主任甲', 'director', 'director');
const D2 = await user('虚构主任乙', 'director', 'director');
const F = await user('虚构财务', 'finance', 'assistant');
const S = await user('虚构秘书', 'member', 'assistant');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='assistant'", [S]);
const M = await user('虚构成员', 'member', 'researcher');
const H = await user('虚构人事', 'member', 'assistant');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [H]);
const ROSTER = [D1, D2, F, S].sort();

// ---------- 一、参会人 ----------
at('2026-12-08T10:00:00+08:00');
const members = (await q('select id from app_user where finmeet_member(id) order by id')).map((r) => r.id);
assert.deepEqual(members, ROSTER); n++;                                                   // 两位中心负责人都在；人事岗、普通成员不在
assert.deepEqual((await call(D2, 'select user_id from api.finmeet_roster order by user_id')).map((r) => r.user_id), ROSTER); n++;
assert.deepEqual(await call(M, 'select * from api.finmeet_roster'), []); n++;
assert.equal((await call(M, 'select member from api.finmeet_navigation'))[0].member, false); n++;
assert.equal((await call(F, 'select member, recorder from api.finmeet_navigation'))[0].member, true); n++;
assert.equal((await call(F, 'select recorder from api.finmeet_navigation'))[0].recorder, false); n++;   // 财务岗参会，但不记交办事项
assert.equal((await call(D2, 'select recorder from api.finmeet_navigation'))[0].recorder, true); n++;
const posts = Object.fromEntries((await call(D1, 'select user_id, post from api.finmeet_roster')).map((r) => [r.user_id, r.post]));
assert.equal(posts[D1], '中心负责人'); assert.equal(posts[D2], '中心负责人'); assert.equal(posts[F], '财务岗'); assert.equal(posts[S], '秘书岗'); n++;

// ---------- 二、日历同步 ----------
const pull = (items) => call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify(items)]);
const ts = (iso) => Math.floor(Date.parse(iso) / 1000);
await pull([{ id: 'demo-cal-fin-1', summary: 'CLAIN-财务人事会议', start: ts('2026-12-10T18:00:00+08:00'), end: ts('2026-12-10T19:00:00+08:00'), url: 'https://vc.feishu.cn/j/123456789' },
            { id: 'demo-cal-fin-2', summary: 'CLAIN-财务人事会议', start: ts('2026-12-17T18:00:00+08:00'), end: ts('2026-12-17T19:00:00+08:00'), url: 'https://vc.feishu.cn/j/123456789' }]);
const sess = await q("select id, kind, held_on::text d, minutes, cal_url from meeting_session where cal_event_id like 'demo-cal-fin-%' order by starts_at");
assert.deepEqual(sess.map((s) => [s.kind, s.d, s.minutes]), [['finance', '2026-12-10', 60], ['finance', '2026-12-17', 60]]); n++;
const [S0, S1] = sess.map((s) => s.id);
// 只有参会人看得到
assert.equal((await call(M, 'select count(*)::int c from api.meeting_session where kind = $1', ['finance']))[0].c, 0); n++;
assert.equal((await call(M, 'select count(*)::int c from api.finmeet'))[0].c, 0); n++;
assert.equal((await call(F, 'select count(*)::int c from api.meeting_session where kind = $1', ['finance']))[0].c, 2); n++;
assert.equal((await call(M, "select count(*)::int c from api.calendar_mark where label = '财务人事会议'"))[0].c, 0); n++;
assert.equal((await call(S, "select count(*)::int c from api.calendar_mark where label = '财务人事会议'"))[0].c, 2); n++;

// ---------- 虚构的财务数据 ----------
const tpl = (await one("insert into card_template(code,name) values('DEMO-T','虚构模板') returning id")).id;
const sub = (await one("insert into template_subject(template_id,code,name) values($1,'demo-mat','虚构材料费') returning id", [tpl])).id;
const et = (await one("insert into expense_type(name) values('虚构耗材') returning id")).id;
const fp = (await one("insert into fund_project(name,template_id) values('虚构项目',$1) returning id", [tpl])).id;
const card = async (no, name, cutoff, rule) => (await one(`insert into fund_card(card_no,name,template_id,start_date,cutoff_date,end_rule,project_id,year,status,school_balance)
  values($1,$2,$3,'2026-01-01',$4,$5,$6,2026,'active',50000) returning id`, [no, name, tpl, cutoff, rule, fp])).id;
const C1 = await card('DEMO-1', '虚构卡甲', '2026-12-20', 'recall');   // 7 天内截止（以 12-14 算）
await card('DEMO-2', '虚构卡乙', '2027-06-30', 'carry');
const R1 = (await one(`insert into expense_request(code,card_id,subject_id,expense_type_id,title,amount,eta_date,status,created_at)
  values('DEMO-R1',$1,$2,$3,'虚构耗材采购',3200,'2026-12-30','pending','2026-11-20T10:00:00+08') returning id`, [C1, sub, et])).id;

// ---------- 上一场：12-10 开过；会上记交办事项 ----------
at('2026-12-10T18:00:30+08:00'); await tick();
const E0 = (await one('select event_id, status from meeting_session where id = $1', [S0]));
assert.equal(E0.status, 'open'); n++;
assert.equal((await one('select recorded_by from attend_event where id = $1', [E0.event_id])).recorded_by, null); n++;   // 不指定哪位中心负责人开会
await raises(/会前提交在开会前 24 小时截止/, F, 'select finmeet_submit($1,$2,null)', [S0, '虚构事项']);
const assign = (uid, s, title, owner, due) => call(uid, 'select finmeet_assign($1,$2,$3,$4,$5) id', [s, title, owner, due, null]).then((r) => r[0].id);
await fresh();
const A = await assign(S, S0, '虚构事项甲：核对备用金', F, '2026-12-15');
const B = await assign(D2, S0, '虚构事项乙：补齐劳务材料', D1, '2026-12-20');   // 第二位中心负责人也能记
await raises(/秘书岗或中心负责人/, F, 'select finmeet_assign($1,$2,$3,$4,$5)', [S0, '虚构', F, '2026-12-20', null]);
await raises(/秘书岗或中心负责人/, M, 'select finmeet_assign($1,$2,$3,$4,$5)', [S0, '虚构', F, '2026-12-20', null]);
await raises(/会上或会后/, S, 'select finmeet_assign($1,$2,$3,$4,$5)', [S1, '虚构', F, '2026-12-20', null]);   // 还没开的会不能记
await raises(/完成日期/, S, 'select finmeet_assign($1,$2,$3,$4,$5)', [S0, '虚构', F, null, null]);
let rows = await fresh();
const dmA = rows.filter((r) => r.user_id === F && /财务人事会议交给你办「/.test(r.payload.text));
assert.equal(dmA.length, 1); n++;
assert.match(dmA[0].payload.text, /「虚构事项甲：核对备用金」，12 月 15 日前完成/); n++;
assert.equal(dmA[0].payload.url, `#/tasks/${A}`); n++;
assert.ok(rows.some((r) => r.user_id === D1 && /虚构事项乙/.test(r.payload.text))); n++;
// 负责人在本人任务里看得到
assert.deepEqual((await call(F, 'select id, session_id from api.task where mine')).map((r) => [r.id, r.session_id]), [[A, S0]]); n++;
await q("update attend_event set ended_at = '2026-12-10T19:00:00+08' where id = $1", [E0.event_id]);
at('2026-12-10T19:10:00+08:00'); await liveTick();
assert.equal((await fresh()).filter((r) => /散会/.test(r.payload.text ?? '')).length, 0); n++;   // 散会后 30 分钟才发小结，留出记交办事项的时间
at('2026-12-10T19:31:00+08:00'); await liveTick();
rows = (await fresh()).filter((r) => /^财务人事会议散会：/.test(r.payload.text ?? ''));
assert.deepEqual(rows.map((r) => r.user_id).sort(), ROSTER); n++;
assert.match(rows[0].payload.text, /本次交办事项 2 项，(虚构财务 1 项、虚构主任甲 1 项|虚构主任甲 1 项、虚构财务 1 项)/); n++;
assert.match(rows[0].payload.text, /1\. 「虚构事项甲：核对备用金」：虚构财务，12 月 15 日前完成/); n++;
assert.ok(rows.every((r) => !BANNED.test(r.payload.text))); n++;

// ---------- 议程四部分 ----------
at('2026-12-14T10:00:00+08:00');
const parts = async (s, uid = S) => (await call(uid, 'select agenda_parts p from api.finmeet where id = $1', [s]))[0].p;
let p = await parts(S1);
assert.deepEqual(Object.keys(p).sort(), ['decide', 'finance', 'from', 'hr', 'prev', 'review', 'submit_until', 'to', 'window']); n++;
assert.equal(p.window, '上次财务人事会议（12月10日（周四）18:00）以来'); n++;
assert.deepEqual(p.review.map((x) => [x.task_id, x.state]), [[A, 'open'], [B, 'open']]); n++;
assert.equal(p.review[0].line, '「虚构事项甲：核对备用金」（虚构财务）：进行中，计划 12 月 15 日完成'); n++;
assert.deepEqual(p.finance.map((x) => x.key), ['budget', 'account', 'petty', 'pending', 'committed', 'at_school', 'returned', 'cards', 'expiry', 'salary', 'api', 'budget_wait', 'resource', 'settle', 'sync']); n++;   // 0327 加年度预算等
assert.equal(p.finance.find((x) => x.key === 'petty').line, '备用金：无'); n++;
assert.equal(p.finance.find((x) => x.key === 'at_school').line, '待报销：无'); n++;
assert.match(p.finance.find((x) => x.key === 'pending').line, /^待审批：1 笔 3,200 元，最久 24 天（「虚构耗材采购」24 天）$/); n++;
assert.match(p.finance.find((x) => x.key === 'expiry').line, /^30 天内到期的经费卡：1 张：「虚构卡甲」12-20 截止，余 50,000 元，到期回收$/); n++;
assert.match(p.finance.find((x) => x.key === 'account').line, /^公账收支：余额 100,000 元/); n++;
assert.equal(p.finance.find((x) => x.key === 'salary').line, '12 月工资：工资表还没建'); n++;
assert.deepEqual(p.hr.map((x) => x.key), ['join', 'exit', 'labor', 'recruit', 'assist', 'hr_approval', 'hr_reminder', 'review', 'parallel']); n++;
assert.equal(p.hr.find((x) => x.key === 'exit').line, '退出：无'); n++;
// 四、自动列入：支出申请开了 24 天（超过 14 天）、经费卡 12-20 截止（7 天内）
assert.deepEqual(p.decide.filter((x) => x.kind === 'auto').map((x) => x.ref), ['request', 'card', 'sync']); n++;   // 0327：虚构的经费卡没导入过学校明细账，也自动列入
assert.match(p.decide[0].line, /^自动列入：支出申请「虚构耗材采购」3,200 元，待审批已 24 天$/); n++;
assert.match(p.decide[1].line, /^自动列入：经费卡「虚构卡甲」12-20 截止，余 50,000 元，须定回收$/); n++;
// 阈值在 path_param：调成 30 天，这笔就不列
await q("update path_param set value = to_jsonb(30) where key = 'finmeet_request_days'");
p = await parts(S1);
assert.deepEqual(p.decide.filter((x) => x.kind === 'auto').map((x) => x.ref), ['card', 'sync']); n++;
await q("update path_param set value = to_jsonb(14) where key = 'finmeet_request_days'");
// 纯文字：四个标题
const txt = (await one('select session_agenda_text($1) t', [S1])).t;
assert.deepEqual(txt.split('\n').filter((l) => /^[一二三四]、/.test(l)), ['一、上次分工的执行情况', '二、财务', '三、人事', '四、决策与分工']); n++;
assert.ok(!BANNED.test(txt)); n++;

// ---------- 负责人更新进度、办结 ----------
await raises(/由负责人更新/, M, 'select finmeet_item_update($1,false,$2)', [A, '虚构进度']);
await call(F, 'select finmeet_item_update($1,false,$2)', [A, '已核对一半']);
at('2026-12-15T09:00:00+08:00');
await call(D1, 'select finmeet_item_update($1,true,$2)', [B, '材料已齐']);
p = await parts(S1);
assert.equal(p.review.find((x) => x.task_id === A).line, '「虚构事项甲：核对备用金」（虚构财务）：进行中，计划 12 月 15 日完成。已核对一半'); n++;
assert.equal(p.review.find((x) => x.task_id === B).line, '「虚构事项乙：补齐劳务材料」（虚构主任甲）：已办结（12-15）。材料已齐'); n++;

// ---------- 72 小时通知 ----------
// 12-14 18:00 是开会前 72 小时；当时测在 12-15，已过，直接发
await fresh();
await tick();
rows = await fresh();
const notice = rows.filter((r) => /^财务人事会议通知：/.test(r.payload.text ?? ''));
assert.deepEqual(notice.map((r) => r.user_id).sort(), ROSTER); n++;                       // 几位中心负责人都收到，不挑一位；成员、人事岗不收
assert.deepEqual(notice[0].payload.card.sections.map((x) => x.title), ['一、上次分工的执行情况', '二、财务', '三、人事', '四、决策与分工']); n++;
assert.ok(notice[0].payload.text.includes('会议链接：https://vc.feishu.cn/j/123456789')); n++;
assert.ok(notice[0].payload.text.includes('12月16日（周三）18:00（北京时间）以前到正则「财务人事会议」提交')); n++;
assert.equal(notice[0].payload.url, '#/finmeet'); n++;
const remind = rows.filter((r) => /^财务人事会议交办事项待更新：/.test(r.payload.text ?? ''));
assert.deepEqual(remind.map((r) => r.user_id), [F]); n++;                                 // 只有还开着的事项的负责人
assert.ok(rows.every((r) => !BANNED.test(r.payload.text ?? ''))); n++;

// ---------- 会前提交：开会前 24 小时截止 ----------
at('2026-12-16T17:59:00+08:00');
const T1 = (await call(F, 'select finmeet_submit($1,$2,$3) id', [S1, '虚构议题：下季度备用金额度', '虚构说明']))[0].id;
await raises(/中心负责人、财务岗和秘书岗/, M, 'select finmeet_submit($1,$2,null)', [S1, '虚构']);
assert.equal((await call(D2, 'select count(*)::int c from api.finmeet_topic where session_id = $1', [S1]))[0].c, 1); n++;
assert.equal((await call(M, 'select count(*)::int c from api.finmeet_topic'))[0].c, 0); n++;
at('2026-12-16T18:00:00+08:00');
await raises(/会前提交在开会前 24 小时截止/, D2, 'select finmeet_submit($1,$2,null)', [S1, '虚构晚到的事项']);
await raises(/已截止/, F, 'select finmeet_withdraw($1)', [T1]);
assert.equal((await call(F, 'select can_submit from api.finmeet where id = $1', [S1]))[0].can_submit, false); n++;
p = await parts(S1);
assert.deepEqual(p.decide.filter((x) => x.kind === 'topic').map((x) => x.line), ['会前提交：「虚构议题：下季度备用金额度」（虚构财务 提）：虚构说明']); n++;
// 逾期：12-16 看 12-15 到期的
assert.equal(p.review.find((x) => x.task_id === A).line, '「虚构事项甲：核对备用金」（虚构财务）：已逾期 1 天。已核对一半'); n++;
assert.equal(p.review.find((x) => x.task_id === A).state, 'overdue'); n++;

// ---------- 开会、签到、会上分工 ----------
at('2026-12-17T18:00:30+08:00'); await tick(); await fresh();
const E1 = (await one('select event_id from meeting_session where id = $1', [S1])).event_id;
await liveTick();
rows = await fresh();
const sign = rows.filter((r) => /^签到通知：财务人事会议已开始/.test(r.payload.text ?? ''));
assert.deepEqual(sign.map((r) => r.user_id).sort(), ROSTER); n++;
assert.ok(sign[0].payload.text.includes('今日议程：\n数据：') && sign[0].payload.text.includes('四、决策与分工')); n++;
assert.deepEqual(sign[0].payload.card.sections.map((x) => x.title).length, 4); n++;
assert.ok(!sign[0].payload.card.list); n++;
assert.ok(rows.every((r) => !BANNED.test(r.payload.text ?? ''))); n++;
// 签到：参会人能签，其他人不能
const code = (await one('select code from attend_event where id = $1', [E1])).code;
assert.equal((await call(F, 'select check_in($1) t', [code]))[0].t, '财务人事会议'); n++;
await raises(/中心负责人、财务岗和秘书岗/, M, 'select check_in($1)', [code]);
await raises(/中心负责人、财务岗和秘书岗/, M, 'select live_heartbeat($1,true)', [E1]);
assert.equal((await call(M, 'select count(*)::int c from api.meeting where id = $1', [E1]))[0].c, 0); n++;   // 会议现场页打不开
assert.equal((await call(S, 'select can_run from api.meeting where id = $1', [E1]))[0].can_run, true); n++;
assert.equal((await call(F, 'select can_run from api.meeting where id = $1', [E1]))[0].can_run, false); n++;
// 会上分工
const C = await assign(S, S1, '虚构事项丙：经费卡甲回收', F, '2026-12-24');
p = await parts(S1);
assert.deepEqual(p.decide.filter((x) => x.kind === 'assign').map((x) => x.line), ['本次分工：「虚构事项丙：经费卡甲回收」由 虚构财务 负责，12 月 24 日前完成']); n++;
// 签到得币
await q("update attend_event set ended_at = '2026-12-17T19:00:00+08' where id = $1", [E1]);
await call(null, 'select coin_task_tick()');
assert.equal((await one("select count(*)::int c from coin_task_award where user_id = $1 and code = 'attend' and source_key = $2", [F, E1])).c, 1); n++;
at('2026-12-17T19:30:30+08:00'); await liveTick();
rows = (await fresh()).filter((r) => /^财务人事会议散会：/.test(r.payload.text ?? ''));
assert.deepEqual(rows.map((r) => r.user_id).sort(), ROSTER); n++;
assert.match(rows[0].payload.text, /出席 1 人；本次交办事项 1 项，虚构财务 1 项。/); n++;

// ---------- 交办事项转到下一次 ----------
at('2026-12-18T10:00:00+08:00');
await pull([{ id: 'demo-cal-fin-3', summary: 'CLAIN-财务人事会议', start: ts('2026-12-24T18:00:00+08:00'), end: ts('2026-12-24T19:00:00+08:00') }]);
const S2 = (await one("select id from meeting_session where cal_event_id = 'demo-cal-fin-3'")).id;
p = await parts(S2);
assert.equal(p.window, '上次财务人事会议（12月17日（周四）18:00）以来'); n++;
// 甲还开着（逾期）、丙是上次会上新交的；乙在上次会议以前办结，已报告过，不再列
assert.deepEqual(p.review.map((x) => x.task_id), [A, C]); n++;
assert.equal(p.review[1].line, '「虚构事项丙：经费卡甲回收」（虚构财务）：进行中，计划 12 月 24 日完成'); n++;
assert.deepEqual(p.decide.filter((x) => x.kind !== 'auto'), []); n++;
// 交办事项一览：参会人看全部，负责人看自己的，其他人看不到
assert.equal((await call(D2, 'select count(*)::int c from api.finmeet_item'))[0].c, 3); n++;
assert.equal((await call(F, 'select count(*)::int c from api.finmeet_item where mine'))[0].c, 2); n++;
assert.equal((await call(M, 'select count(*)::int c from api.finmeet_item'))[0].c, 0); n++;
// 各视图整行读得出来（视图里直接调用的函数，app_api 有执行权限）
for (const v of ['finmeet', 'finmeet_item', 'finmeet_topic', 'finmeet_roster', 'finmeet_navigation', 'meeting_session', 'meeting', 'attend_event', 'calendar_mark', 'task']) {
  await call(S, `select * from api.${v}`); n++;
}
assert.match((await call(F, 'select line from api.finmeet_item where id = $1', [A]))[0].line, /^「虚构事项甲：核对备用金」（虚构财务）：已逾期 3 天/); n++;
// 没有上一次的：最近 7 天
// 到点没开的（missed）不算上一次，从上一次实开的会算起（u 线 0571）；参数 finmeet_prev_missed 打开才算
const SX = (await one("insert into meeting_session (kind, held_on, starts_at, minutes, status) values ('finance', '2026-12-20', '2026-12-20T18:00:00+08', 60, 'missed') returning id")).id;
at('2026-12-21T10:00:00+08:00');
assert.equal((await parts(S2)).window, '上次财务人事会议（12月17日（周四）18:00）以来'); n++;
await q("update path_param set value = 'true'::jsonb where key = 'finmeet_prev_missed'");
assert.equal((await parts(S2)).window, '上次财务人事会议（12月20日（周日）18:00）以来'); n++;
await q("update path_param set value = 'false'::jsonb where key = 'finmeet_prev_missed'");
await q('delete from meeting_session where id = $1', [SX]);
p = (await one('select finmeet_agenda_parts($1) p', [S0])).p;
assert.equal(p.window, '最近 7 天（12月3日（周四）19:00 起）'); n++;

console.log(`finance-meeting: ${n} 项通过`);
