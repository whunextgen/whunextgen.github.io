// 主线任务和职责逾期按学期计（0645）、第 16 号决议的职责（0646）。只用虚构数据
//   开关默认关、不追溯；第一次面谈、第二次下调一级（Intern 改为离开登记送审批）、同学期已下调的此后只面谈；新学期从零计；
//   长期不在岗标记不下达、不计；职责按记录判定（投票）、人工确认（课题预算）、岗位职责不算身份（满次数提出免去岗位）；
//   研究单元对 Intern 开放（同时负责不超过两个）
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
let clock = { today: '2026-12-14', now: '2026-12-14T10:00:00+08:00' };
const at = (today, time = '11:00') => { clock = { today, now: `${today}T${time}:00+08:00` }; };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = async (sql, p = []) => { await ctx(null); return q(sql, p); };
const tick = () => sys('select director_task_tick()');
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, kind, rank = 'intern', role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active',$3,$4)", [name, id, kind, rank]);
  return id;
};
const grantPerm = async (u, perm) => {
  const code = (await one("select r.code from rbac_role r join rbac_role_perm rp on rp.role_id = r.id where rp.perm = $1 and r.code <> 'director' limit 1", [perm])).code;
  await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [u, code]);
};
const pid = async (u) => (await one('select id from person where user_id = $1', [u])).id;
const rank = async (u) => (await one('select rank from person where user_id = $1', [u])).rank;
const texts = async (u) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1 order by id", [u])).map((r) => r.t ?? '');
const late = async (u) => q('select l.seq, l.action, l.term, t.title from dtask_late l join director_task_item i on i.id = l.item_id join director_task t on t.id = i.task_id where l.user_id = $1 order by l.created_at, l.seq', [u]);
const items = async (u) => (await one('select count(*)::int c from director_task_item where user_id = $1', [u])).c;

const D = await user('虚构中心负责人', 'teacher', 'director', 'director');
const HR = await user('虚构人事', 'teacher', 'researcher');
await grantPerm(HR, 'people.manage');
await grantPerm(HR, 'hr.manage');   // 0723 起登记离开由有 hr.manage 的人经办
const SEC = await user('虚构秘书', 'ra', 'assistant');
await grantPerm(SEC, 'budget.evaluate');
const OLD = await user('虚构博士旧', 'phd', 'researcher');
const RS = await user('虚构博士甲', 'phd', 'researcher');
const RI = await user('虚构硕士乙', 'master', 'intern');
const AW = await user('虚构博士丙', 'phd', 'assistant');
const LATE = await user('虚构博士丁', 'phd', 'assistant');

await q("update director_task set assigner_id = $1", [D]);
await q("update path_param set value = 'true' where key = 'director_task_on'");
const A = (await one("select id from director_task where code = 'thesis_unit'")).id;
await q("update director_task set due_at = '2026-12-15T10:00:00+08:00', title = '虚构任务甲' where id = $1", [A]);
const mkTask = async (title, due, kinds = '{phd,master}') => (await one("insert into director_task (title, assigner_id, kinds, cond, due_at, overdue, active) values ($1,$2,$4,'thesis_unit',$3,'meet',true) returning id", [title, D, due, kinds])).id;
const B = await mkTask('虚构任务乙', '2026-12-18T10:00:00+08:00');
await call(D, `select dmeet_set_slots('[{"dow":1,"start":540,"end":1020},{"dow":2,"start":540,"end":1020},{"dow":3,"start":540,"end":1020},{"dow":4,"start":540,"end":1020},{"dow":5,"start":540,"end":1020}]'::jsonb)`);
void B;

// ---------- 〇、默认关；长期不在岗标记；Intern 照常下 ----------
assert.equal((await one("select value from path_param where key = 'dtask_down_on'")).value, false, '开关默认关'); n++;
assert.equal((await one("select count(*)::int c from path_param where key like 'duty\\_%\\_on' and value = 'true'::jsonb")).c, 0, '职责开关都默认关'); n++;
assert.ok((await one("select count(*)::int c from rule_param_def where grp = '职责' and kind = 'bool'")).c >= 20, '每种职责一个开关，在规则参数里'); n++;
const pAW = await pid(AW);
await raises(/中心负责人/, () => call(HR, 'select set_person_away($1,true)', [pAW]));
await call(D, 'select set_person_away($1,true)', [pAW]);
assert.ok((await call(D, 'select away_since from api.person where id = $1', [pAW]))[0].away_since, '人员档案页读得到标记'); n++;
await tick();
assert.equal(await items(AW), 0, '标着的不下达'); n++;
assert.equal(await items(RI), 2, 'Intern 照常下'); n++;
assert.equal(await items(RS), 2); n++;

// ---------- 一、开关关着时逾期的不计，打开后也不追溯 ----------
await q('update director_task_item set due_at = $2 where task_id = $1 and user_id <> $3', [A, '2026-12-16T10:00:00+08:00', OLD]);
at('2026-12-15');
await tick();
assert.equal((await one('select status from director_task_item where user_id = $1 and task_id = $2', [OLD, A])).status, 'overdue'); n++;
await q("update path_param set value = 'true' where key = 'dtask_down_on'");
await tick();
assert.equal((await late(OLD)).length, 0, '打开前已逾期的不追溯、不计次数'); n++;
await call(D, 'select set_person_away($1,true)', [await pid(LATE)]);

// ---------- 二、本学期第一次：面谈，不下调 ----------
at('2026-12-16');
await tick();
assert.equal(await rank(RS), 'researcher', '第一次不下调'); n++;
assert.deepEqual((await late(RS)).map((r) => [r.seq, r.action, r.term]), [[1, 'meet', '2026秋']]); n++;
assert.equal((await one('select count(*)::int c from dmeet where guest_id = $1', [RS])).c, 1, '与中心负责人面谈'); n++;
assert.ok((await texts(RS)).some((s) => /本学期（2026 年秋季学期）第一次逾期/.test(s) && /再逾期一次，身份将下调一级/.test(s) && /北京时间/.test(s))); n++;
assert.equal((await late(LATE)).length, 0, '长期不在岗的不计'); n++;
assert.equal((await one('select count(*)::int c from dmeet where guest_id = $1', [LATE])).c, 0, '长期不在岗的不排面谈'); n++;
let dt = (await call(RS, 'select n, downed, term_label from api.dtask_term where user_id = $1', [RS]))[0];
assert.deepEqual(dt, { n: 1, downed: false, term_label: '2026 年秋季学期' }); n++;
assert.equal((await call(D, 'select term_late from api.person where user_id = $1', [RS]))[0].term_late, 1, '人员档案上有本学期次数'); n++;

// ---------- 三、第二次：下调一级；Intern 转离开登记 ----------
at('2026-12-18');
await tick();
assert.equal(await rank(RS), 'assistant', 'Researcher 下调为 Assistant'); n++;
const rc = await one('select from_rank, to_rank, basis, decided_by from rank_change where person_id = $1 order by decided_at desc limit 1', [await pid(RS)]);
assert.deepEqual([rc.from_rank, rc.to_rank, rc.decided_by], ['researcher', 'assistant', null]); n++;
assert.equal(rc.basis, '本学期第二次逾期（「虚构任务甲」、「虚构任务乙」），按培养路径第二十四条下调一级'); n++;
assert.equal((await one('select count(*)::int c from dmeet where guest_id = $1', [RS])).c, 1, '第二次不另排面谈'); n++;
assert.ok((await texts(D)).some((s) => /虚构博士甲 本学期（2026 年秋季学期）第二次逾期/.test(s)), '私信中心负责人'); n++;
assert.equal(await rank(OLD), 'researcher', '旧的那次不计：任务乙是第一次'); n++;
assert.deepEqual((await late(OLD)).map((r) => r.action), ['meet']); n++;
// Intern
assert.equal(await rank(RI), 'intern'); n++;
const x = await one("select id, state, via, approver_id, owner_id, public_note from hr_exit where person_id = $1", [await pid(RI)]);
assert.equal(x.state, 'pending'); assert.equal(x.via, 'leave');   // 0723 起离开都送中心负责人决定，不再单独找老师审批
assert.equal((await one("select count(*)::int c from center_decision where kind = 'removal' and ref_id = $1 and status = 'open'", [await pid(RI)])).c, 1); assert.equal(x.owner_id, HR); n++;
assert.match(x.public_note, /本学期第二次逾期.+按培养路径第二十四条办理离开/); n++;
assert.ok((await texts(RI)).some((s) => /离开办理通知/.test(s))); n++;
assert.equal((await one("select status from person where user_id = $1", [RI])).status, 'active', '审批前档案不动'); n++;
dt = (await call(RS, 'select n, downed from api.dtask_term where user_id = $1', [RS]))[0];
assert.deepEqual(dt, { n: 2, downed: true }); n++;

// ---------- 四、同学期第三次：只面谈 ----------
const C = await mkTask('虚构任务丙', '2026-12-19T10:00:00+08:00');
await tick();
at('2026-12-19');
await tick();
assert.equal(await rank(RS), 'assistant', '同学期不再下调'); n++;
assert.deepEqual((await late(RS)).map((r) => [r.seq, r.action]), [[1, 'meet'], [2, 'down'], [3, 'meet']]); n++;
assert.ok((await texts(RS)).some((s) => /本学期已下调过一次，此后逾期只安排面谈/.test(s))); n++;
assert.equal(await rank(OLD), 'assistant', '开关打开前那次不计：任务丙是第二次'); n++;
const itC = (await one('select id from director_task_item where user_id = $1 and task_id = $2', [RS, C])).id;
assert.equal((await sys('select dtask_late_take($1) r', [itC]))[0].r, null, '一条只计一次'); n++;

// ---------- 五、第 16 号决议的职责：投票（按记录、计币）、课题预算（人工确认）、秘书岗（不算身份） ----------
const VR = await user('虚构教师', 'teacher', 'researcher');
await mkTask('虚构任务丁', '2026-12-19T12:00:00+08:00', '{teacher}');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [HR])).id;
await q("update path_param set value = 'true' where key in ('duty_vote_on', 'duty_topic_budget_on', 'duty_sec_outcome_on')");
await q("update path_param set value = '1' where key = 'duty_post_removal_count'");
await q('alter table motion disable trigger council_closed');   // 历史议题：0713 起不再新增，这里只为照测机制
const mo = (await one("insert into motion (category,title,body,proposer_id,threshold,ballot,status,online,vote_open_at,vote_until) values ('other','虚构议题','虚构正文',$1,'majority','open','voting',true,$2,$3) returning id",
  [D, '2026-12-19T09:00:00+08:00', '2026-12-20T09:00:00+08:00'])).id;
await q('alter table motion enable trigger council_closed');
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,applied_at) values('DEMO-T-01','虚构单元',$1,'paper',$2,true,false,'project','2026-11-20',now()) returning id", [HR, topic])).id;
await q("insert into outcome (project_id, level, link, submitted_by, submitted_at) values ($1, 2, 'https://example.org/demo', $2, $3)", [unit, HR, '2026-12-19T10:00:00+08:00']);
await tick();
const dutyItems = async (code) => q('select i.user_id, i.status, i.coins, i.id from director_task_item i join director_task t on t.id = i.task_id where t.code = $1 order by i.issued_at', [code]);
assert.equal((await dutyItems('duty_vote')).length, 0, '投票职责随联席投票停用，开着参数也不下达（0712）'); n++;
// 机制照测：临时启用这一项
await q("update director_task set active = true where code = 'duty_vote'");
await tick();
assert.deepEqual((await dutyItems('duty_vote')).map((r) => r.user_id).sort(), [HR, VR].sort(), '投票下给有表决权的 Researcher 起'); n++;
assert.equal((await dutyItems('duty_topic_budget')).length, 1, '课题预算下给负责课题的'); n++;
assert.deepEqual((await dutyItems('duty_sec_outcome')).map((r) => r.user_id), [SEC], '成果核对下给秘书岗'); n++;
// 投票时刻按测试时钟写（表的默认值是数据库真实时间，过了测试里的截止日就会被算成逾期）
await q("insert into motion_vote (motion_id, round, user_id, choice, at) values ($1, 1, $2, 'abstain', $3)", [mo, HR, clock.now]);
await tick();
const hv = (await dutyItems('duty_vote')).find((r) => r.user_id === HR);
assert.equal(hv.status, 'done'); assert.equal(Number(hv.coins), 2, '弃权也算，按时计 2 名义币'); n++;
const tb = (await dutyItems('duty_topic_budget'))[0];
assert.equal((await call(D, "select count(*)::int c from api.my_todo where kind = 'w_dtask_confirm'"))[0].c, 1, '进中心负责人待办'); n++;
await raises(/中心负责人确认/, () => call(HR, 'select dtask_confirm($1,true)', [tb.id]));
await call(D, 'select dtask_confirm($1,true)', [tb.id]);
await tick();
assert.equal((await one('select status from director_task_item where id = $1', [tb.id])).status, 'done'); n++;
// 表决截止，没投的逾期；与同学期主线任务的逾期合计：第二次下调
at('2026-12-20');
await tick();
assert.equal((await dutyItems('duty_vote')).find((r) => r.user_id === VR).status, 'missed', '表决截止后补不了，记逾期未完成'); n++;
assert.deepEqual((await late(VR)).map((r) => r.action).sort(), ['down', 'meet'], '职责逾期与主线任务合计'); n++;
assert.equal(await rank(VR), 'assistant'); n++;
// 秘书岗：成果核对逾期不改身份，满次数提出免去岗位
at('2026-12-27');
await tick();
assert.equal((await dutyItems('duty_sec_outcome'))[0].status, 'overdue'); n++;
assert.equal(await rank(SEC), 'assistant', '岗位职责不改身份'); n++;
assert.deepEqual((await late(SEC)).map((r) => r.action), ['post']); n++;
assert.equal((await one("select count(*)::int c from center_decision where kind = 'post_removal' and ref_id = $1 and status = 'open'", [SEC])).c, 1, '免去岗位进中心负责人待办'); n++;
assert.equal((await call(SEC, 'select n from api.dtask_term where user_id = $1', [SEC]))[0].n, 0, '岗位职责不计入身份的次数'); n++;

// 人工确认的：到期没确认不算本人逾期，留在待确认；中心负责人标「未完成」后才计
const pp = (await one("select id from director_task where code = 'duty_pi_project'")).id;
const m1 = (await one("insert into director_task_item (task_id, key, user_id, due_at) values ($1, 'demo-m1', $2, '2026-12-26T00:00:00+08:00') returning id", [pp, HR])).id;
const m2 = (await one("insert into director_task_item (task_id, key, user_id, due_at) values ($1, 'demo-m2', $2, '2027-01-05T00:00:00+08:00') returning id", [pp, HR])).id;
await tick();
assert.equal((await one('select status from director_task_item where id = $1', [m1])).status, 'open', '到期未确认：不记逾期'); n++;
assert.equal((await late(HR)).filter((r) => r.title === '本学年新增项目').length, 0, '到期未确认：不计次数'); n++;
assert.ok((await call(D, "select title from api.my_todo where kind = 'w_dtask_confirm'")).some((r) => /本学年新增项目/.test(r.title)), '继续在职责待确认提醒'); n++;
await raises(/截止之后才能标为未完成/, () => call(D, 'select dtask_confirm($1,false)', [m2]));
await raises(/中心负责人确认/, () => call(HR, 'select dtask_confirm($1,false)', [m1]));
await call(D, 'select dtask_confirm($1,false)', [m1]);
assert.ok((await call(D, 'select not_done_at from api.director_task_item where id = $1', [m1]))[0].not_done_at); n++;
await tick();
assert.equal((await one('select status from director_task_item where id = $1', [m1])).status, 'missed', '标未完成后记逾期'); n++;
assert.deepEqual((await late(HR)).filter((r) => r.title === '本学年新增项目').map((r) => [r.seq, r.action]), [[2, 'down']], '标未完成后计入本学期次数（第二次，下调）'); n++;
await raises(/已办结/, () => call(D, 'select dtask_confirm($1,true)', [m1]));

await mkTask('虚构任务戊', '2027-02-03T10:00:00+08:00');
at('2027-02-02');
await tick();
at('2027-02-03');
await tick();
const rsE = (await late(RS)).filter((r) => r.title === '虚构任务戊');
assert.deepEqual(rsE.map((r) => [r.seq, r.action, r.term]), [[1, 'meet', '2027春']], '新学期第一次'); n++;
assert.equal(await rank(RS), 'assistant'); n++;

// ---------- 七、中心负责人同意离开（0723 起不再经老师审批） ----------
const lv = await one("select id from center_decision where kind = 'removal' and ref_id = $1 and status = 'open'", [await pid(RI)]);
await raises(/中心负责人/, () => call(HR, 'select decide_center($1,$2,$3)', [lv.id, true, '']));
await raises(/先和本人谈一次 1v1/, () => call(D, 'select decide_center($1,$2,$3)', [lv.id, true, '']));
await call(D, 'select log_center_talk($1,$2,$3)', [lv.id, '2027-02-03', '虚构记录']);
await call(D, 'select decide_center($1,$2,$3)', [lv.id, true, '']);
assert.equal((await one("select status from person where user_id = $1", [RI])).status, 'left', '同意后离开'); n++;

// ---------- 八、研究单元对 Intern 开放：同时负责不超过两个 ----------
const IN = await user('虚构硕士己', 'master', 'intern');
await call(IN, "select propose_unit(null,$1,'虚构单元一',null,null,'虚构说明',null)", [topic]);
await call(IN, "select propose_unit(null,$1,'虚构单元二',null,null,'虚构说明',null)", [topic]);
assert.equal((await one("select count(*)::int c from project where owner_id = $1 and layer = 'paper'", [IN])).c, 2, 'Intern 提出研究单元'); n++;
await raises(/Intern（RI） 同时负责的研究单元不超过两个/, () => call(IN, "select propose_unit(null,$1,'虚构单元三',null,null,'虚构说明',null)", [topic]));

// ---------- 九、每种职责：开关全开时下达、判定都跑得通（每种造一条条目试判定） ----------
await q("update path_param set value = 'true' where key like 'duty\\_%\\_on'");
await tick();
for (const t of await q("select id, code from director_task where code like 'duty\\_%' order by code")) {
  const key = t.code === 'duty_vote' ? `${mo}:1:${HR}` : t.code === 'duty_present' ? `${HR}:2027春` : t.code === 'duty_pi_student' ? `${HR}:2026` : `demo-${t.code}`;
  const it = (await one("insert into director_task_item (task_id, key, user_id, project_id, obj_id, period_start, due_at) values ($1,$2,$3,$4,$5,'2027-01-25','2027-03-01T00:00:00+08:00') on conflict (task_id, key) do update set due_at = excluded.due_at returning id",
    [t.id, key, HR, unit, t.code === 'duty_vote' ? mo : unit])).id;
  await sys('select dtask_item_done($1), dtask_item_valid($1)', [it]);
  n++;
}
await tick();

// 用语
for (const s of [...await texts(RS), ...await texts(RI), ...await texts(D), ...await texts(SEC), readFileSync('supabase/migrations/0645_dtask_overdue_downgrade.sql', 'utf8').replace('页面标「长期请假」', ''), readFileSync('supabase/migrations/0646_council16_duties.sql', 'utf8')]) assert.doesNotMatch(s, /请假|缺席|补看/);
n++;
console.log(`dtask-downgrade: ${n} 项通过`);
