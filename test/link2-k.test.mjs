// 招聘一条线（第二轮 k 线，0470）：人才库、招聘候选人、面试申请三处状态同步；按邮箱查重并关联；婉拒和未通过发结果信；
// 面试时间和会议链接发给候选人；回退私信原面试官；关闭面试同步；发信失败待办并私信；二面通过自动转加入；加入申请不予接收同步候选人；
// 面试官参与记事件。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = jsonb_set(value, '{body}', value->'draft') where key in ('hr_mail_tpl_decline','hr_mail_tpl_fail','hr_mail_tpl_schedule')");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const u = {};
const as = async (k) => q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [u[k] ?? '']);
const raises = async (re, sql, p = []) => { let e = null; try { await q(sql, p); } catch (x) { e = x; } assert.ok(e, `应当报错：${sql}`); assert.match(e.message, re); n++; };
const msgs = async (k) => (await q("select payload->>'text' t from feishu_outbox where user_id=$1 order by id", [u[k]])).map((r) => r.t);
const ev = async (kind, id, event) => (await q('select * from object_event where obj_kind=$1 and obj_id=$2 and event=$3 order by id', [kind, id, event]));
const mails = async (where, p = []) => q(`select * from hr_invitation where ${where} order by created_at, id`, p);
await q("select set_config('app.today','2026-12-10',false)");

let seq = 0;
for (const [k, kind, grant] of [['hr', 'ra', 'hr'], ['t', 'teacher', null], ['j1', 'phd', null], ['j2', 'phd', null], ['s', 'ra', null]]) {
  u[k] = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', ['虚构' + k, 'member', `ou_testlinkk${String(++seq).padStart(4, '0')}`])).id;
  await q("insert into person(name,user_id,kind,status) values($1,$2,$3,'active')", ['虚构' + k, u[k], kind]);
  if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [u[k], grant]);
}
await as('hr');
await q('select hr_set_recruit_settings($1,$2)', [u.t, u.s]);
const saveCand = (name, email, id = null) => one("select save_candidate($1,$2,$3,null,'本科',null,'虚构大学',null,null,'研究助理','本人投递',null,null,null,null) id", [id, name, email]);
const rev = async (id) => (await one('select revision from hr_talent where id=$1', [id])).revision;
const talentCreate = async (name, email, kind = 'ra') => (await one("select hr_talent_action('create',null,$1,0) id", [JSON.stringify({ name, email, kind })])).id;

// ---------- 一、按邮箱查重并关联 ----------
const c1 = (await saveCand('虚构候选甲', 'Cand.A@Example.invalid')).id;
await raises(/此邮箱已有候选人「虚构候选甲」/, "select save_candidate(null,'虚构重复',' cand.a@example.invalid ',null,null,null,null,null,null,'研究助理',null,null,null,null,null)");
const c2 = (await saveCand('虚构候选乙', 'cand.b@example.invalid')).id;
await raises(/此邮箱已有候选人/, "select save_candidate($1,'虚构候选乙','CAND.A@example.invalid',null,null,null,null,null,null,'研究助理',null,null,null,null,null)", [c2]);
assert.ok((await ev('candidate', c1, 'created')).length === 1, '登记候选人记事件'); n++;

const tA = await talentCreate('虚构人才甲', 'talent.a@example.invalid');
await raises(/人才库里已有使用此邮箱的记录/, "select hr_talent_action('create',null,$1,0)", [JSON.stringify({ name: '虚构重复人才', email: ' TALENT.A@example.invalid', kind: 'ra' })]);
// 候选人后登记：按邮箱关联到已有人才
const cA = (await saveCand('虚构人才甲', 'talent.a@example.invalid')).id;
assert.equal((await one('select candidate_id from hr_talent where id=$1', [tA])).candidate_id, cA, '登记候选人时按邮箱关联人才库'); n++;
// 人才后建：按邮箱关联已有候选人
const tB = await talentCreate('虚构候选乙', 'Cand.B@example.invalid');
assert.equal((await one('select candidate_id from hr_talent where id=$1', [tB])).candidate_id, c2, '新建人才时按邮箱关联候选人'); n++;
// 进人事招录：人才库里已有同一邮箱但没关联的，直接关联，不另建
const tC = (await one("insert into hr_talent(name,email,kind,owner_id) values('虚构候选甲','cand.a@example.invalid','ra',$1) returning id", [u.hr])).id;
assert.equal((await one('select hr_open_candidate_intake($1) id', [c1])).id, tC, '进人事招录按邮箱对上已有人才'); n++;
assert.equal((await one('select candidate_id from hr_talent where id=$1', [tC])).candidate_id, c1); n++;
assert.equal((await one('select count(*)::int n from hr_talent where lower(email)=$1', ['cand.a@example.invalid'])).n, 1, '没有另建'); n++;

// ---------- 二、婉拒：候选人同步、发结果信、记事件 ----------
await q("select hr_talent_action('decline',$1,'{}',$2)", [tB, await rev(tB)]);
assert.equal((await one('select state from hr_talent where id=$1', [tB])).state, 'declined'); n++;
assert.equal((await one('select status from candidate where id=$1', [c2])).status, 'reject', '婉拒同步候选人为不录用'); n++;
assert.ok((await ev('hr_talent', tB, 'declined')).length === 1, '婉拒记事件'); n++;
let m = await mails("purpose='result' and talent_id=$1", [tB]);
assert.ok(m.length === 1 && m[0].state === 'queued' && m[0].recipient === 'Cand.B@example.invalid' && m[0].subject === '申请结果通知' && m[0].body.startsWith('虚构候选乙您好'), '婉拒结果信进招聘邮箱发信队列'); n++;
assert.equal(m[0].application_id, null, '结果信不挂面试申请'); n++;
assert.ok((await q("select purpose from api.hr_invitation where id=$1", [m[0].id])).length === 1, '发信记录视图带用途'); n++;

// ---------- 三、候选人暂缓、不录用：人才和面试申请同步，发结果信 ----------
await q("select hr_talent_action('approve_offline',$1,$2,$3)", [tA, JSON.stringify({ base_url: 'http://127.0.0.1:5181' }), await rev(tA)]);
const appA = (await one('select application_id from hr_talent where id=$1', [tA])).application_id;
assert.equal((await one('select candidate_id from hr_application where id=$1', [appA])).candidate_id, cA, '面试申请继承候选人'); n++;
await q("select set_candidate_status($1,'hold','虚构：等名额')", [cA]);
assert.equal((await one('select pause_invite from hr_application where id=$1', [appA])).pause_invite, true, '暂缓：暂停邀约'); n++;
await q("select set_candidate_status($1,'new',null)", [cA]);
assert.equal((await one('select pause_invite from hr_application where id=$1', [appA])).pause_invite, false, '改回待处理：恢复邀约'); n++;
await q("select set_candidate_status($1,'reject','虚构：方向不合')", [cA]);
let a = await one('select * from hr_application where id=$1', [appA]);
assert.ok(a.state === 'rejected' && a.closed_at, '不录用：面试申请关闭'); n++;
assert.equal((await one('select state from hr_talent where id=$1', [tA])).state, 'declined', '不录用：人才改为未通过'); n++;
assert.ok((await ev('hr_application', appA, 'closed')).length === 1 && (await ev('candidate', cA, 'status_changed')).length === 3, '记事件'); n++;
assert.equal((await mails("purpose='result' and candidate_id=$1", [cA])).length, 1, '不录用发一封结果信'); n++;
// 候选人放弃：不发信
const cW = (await saveCand('虚构放弃', 'withdraw@example.invalid')).id;
const tW = (await one('select hr_open_candidate_intake($1) id', [cW])).id;
await q("select set_candidate_status($1,'withdrawn','虚构：已去别处')", [cW]);
assert.equal((await one('select state from hr_talent where id=$1', [tW])).state, 'declined', '放弃：人才同步'); n++;
assert.equal((await mails("lower(recipient)='withdraw@example.invalid'")).length, 0, '放弃不发结果信'); n++;

// ---------- 四、关闭面试：人才和候选人同步 ----------
const cK = (await saveCand('虚构关闭', 'close@example.invalid')).id;
const tK = (await one('select hr_open_candidate_intake($1) id', [cK])).id;
await q("select hr_talent_action('approve_offline',$1,$2,$3)", [tK, JSON.stringify({ base_url: 'http://127.0.0.1:5181' }), await rev(tK)]);
a = await one('select a.* from hr_application a join hr_talent t on t.application_id=a.id where t.id=$1', [tK]);
await q("select hr_close_interview($1,$2,'虚构：联系不上')", [a.id, a.revision]);
assert.equal((await one('select state from hr_talent where id=$1', [tK])).state, 'declined', '关闭面试：人才改为未通过（不再改回已进入招录）'); n++;
const ck = await one('select status, decision_note from candidate where id=$1', [cK]);
assert.ok(ck.status === 'reject' && /联系不上/.test(ck.decision_note), '关闭面试：候选人同步'); n++;

// ---------- 五、发信失败：原待办办结，经办人待办并私信；取消、重发都收掉 ----------
const tpl = (await one("select id from hr_template where kind='ra' order by name limit 1")).id;
const tF = await talentCreate('虚构发信失败', 'fail@example.invalid');
await q("select hr_talent_action('approve_invite',$1,$2,0)", [tF, JSON.stringify({ template_id: tpl, base_url: 'http://127.0.0.1:5181' })]);
let sending;
while ((sending = await one('select * from hr_take_invitation()')) && sending.recipient !== 'fail@example.invalid') await q("select hr_finish_invitation($1,true,'虚构')", [sending.id]);
const before = (await msgs('hr')).length;
await q("select hr_finish_invitation($1,false,'虚构：未确认送达')", [sending.id]);
assert.equal((await one("select count(*)::int n from hr_work_item where object_kind='talent' and object_id=$1 and text='发送并核对人才邀约' and state='open'", [tF])).n, 0, '原待办办结'); n++;
assert.equal((await one("select count(*)::int n from hr_work_item where object_kind='talent' and object_id=$1 and text like '邮件未确认送达%' and state='open' and assignee_id=$2", [tF, u.hr])).n, 1, '经办人待办'); n++;
assert.ok((await msgs('hr')).slice(before).some((x) => /邮件未确认送达/.test(x)), '私信经办人'); n++;
assert.ok((await ev('hr_invitation', sending.id, 'failed')).length === 1, '记事件'); n++;
await q("select hr_cancel_invitation($1,'虚构：核对后取消')", [sending.id]);
assert.equal((await one("select count(*)::int n from hr_work_item where object_kind='talent' and object_id=$1 and text like '邮件未确认送达%' and state='open'", [tF])).n, 0, '取消后失败待办办结'); n++;
// 结果信失败、重发
const tR = await talentCreate('虚构结果信失败', 'resultfail@example.invalid');
await q("select hr_talent_action('decline',$1,'{}',$2)", [tR, await rev(tR)]);
while ((sending = await one('select * from hr_take_invitation()')) && sending.purpose === 'invite') await q("select hr_finish_invitation($1,true,'虚构')", [sending.id]);
assert.equal(sending.purpose, 'result', '结果信由同一个发信进程取走'); n++;
await q("select hr_finish_invitation($1,false,'虚构：未确认送达')", [sending.id]);
const ftid = sending.talent_id;
assert.equal(ftid, tR); n++;
assert.equal((await one("select count(*)::int n from hr_work_item where object_kind='talent' and object_id=$1 and text like '邮件未确认送达%' and state='open'", [ftid])).n, 1, '结果信失败也进待办'); n++;
const again = (await one('select hr_resend_invitation($1,true) id', [sending.id])).id;
assert.equal((await one('select state from hr_invitation where id=$1', [again])).state, 'queued'); n++;
assert.equal((await one("select count(*)::int n from hr_work_item where object_kind='talent' and object_id=$1 and text like '邮件未确认送达%' and state='open'", [ftid])).n, 0, '重发后失败待办办结'); n++;
await raises(/已有重发/, 'select hr_resend_invitation($1,true)', [sending.id]);
while ((sending = await one('select * from hr_take_invitation()'))) await q("select hr_finish_invitation($1,true,'虚构')", [sending.id]);

// ---------- 六、面试流程：面试官参与记事件；面试时间发给候选人；回退私信原面试官 ----------
const act = async (kind, id, action, p = {}, v = 0) => (await one('select hr_action($1,$2,$3,$4::jsonb,$5) id', [kind, id, action, JSON.stringify(p), v])).id;
const newApp = async (name, kind, email) => {
  await as('hr');
  const id = await act('application', null, 'create', { candidate_name: name, kind, judge1_id: u.j1, judge2_id: u.j2 });
  await q('update hr_application set email=$2 where id=$1', [id, email]);
  return id;
};
const app = async (id) => one('select * from hr_application where id=$1', [id]);
const toSecond = async (id) => {
  await q("update hr_application set state='scoring',confirmed_start=now()-interval '1 hour',confirmed_end=now()-interval '1 minute' where id=$1", [id]);
  for (const k of ['j1', 'j2']) { await as(k); await act('score', null, 'submit', { application_id: id, overall: 4, dimensions: { a: 4, b: 4, c: 4, d: 4 }, reason: '虚构' }); }
  await as('t'); const ap = await one("select * from hr_approval where object_id=$1 and state='pending'", [id]); await act('approval', ap.id, 'decide', { decision: 'approved' }, ap.revision);
  await as('s'); await act('application', id, 'second_schedule', { start: new Date(Date.now() + 3600000).toISOString(), end: new Date(Date.now() + 7200000).toISOString() }, (await app(id)).revision);
  await as('hr'); await act('application', id, 'second_finish', {}, (await app(id)).revision);
};
// 回退
const appR = await newApp('虚构回退', 'ri', 'rollback@example.invalid');
await q("update hr_application set state='scoring',confirmed_start=now()-interval '1 hour',confirmed_end=now()-interval '1 minute' where id=$1", [appR]);
const j1Before = (await msgs('j1')).length, j2Before = (await msgs('j2')).length;
await act('application', appR, 'rollback', { target: 'judge1' }, (await app(appR)).revision);
assert.ok((await msgs('j1')).slice(j1Before).some((x) => /虚构回退」的招录申请已由人事回退到「第一位面试官选时段」/.test(x))
  && (await msgs('j2')).slice(j2Before).some((x) => /已由人事回退/.test(x)), '回退私信原面试官'); n++;
assert.ok((await ev('hr_application', appR, 'rolled_back')).length === 1, '回退记事件'); n++;

// 面试时间和会议链接发给候选人
const appM = await newApp('虚构排期', 'ri', 'schedule@example.invalid');
const st = new Date(Date.UTC(2026, 11, 20, 2, 0)), en = new Date(Date.UTC(2026, 11, 20, 2, 30));
await q("update hr_application set state='scheduled',confirmed_start=$2,confirmed_end=$3 where id=$1", [appM, st.toISOString(), en.toISOString()]);
const job = await one("select id from hr_calendar_job where application_id=$1 and round='first' and status='queued'", [appM]);
assert.ok(job, '初面时间排进日历待办'); n++;
await q("select set_config('app.uid','',false)");
await q("select hr_calendar_meeting($1,'https://vc.example.test/j/100200300')", [job.id]);
await q("select hr_calendar_meeting($1,'https://vc.example.test/j/100200300')", [job.id]);
assert.equal((await app(appM)).first_meeting_url, 'https://vc.example.test/j/100200300', '回写会议链接'); n++;
m = await mails("purpose='schedule' and application_id=$1", [appM]);
assert.ok(m.length === 1 && /2026-12-20 10:00–10:30/.test(m[0].body) && m[0].body.includes('https://vc.example.test/j/100200300') && m[0].subject === '初面时间确认', '时间和会议链接发给候选人，同一时间只发一次'); n++;
await as('hr');
await raises(/当前角色不能/, "select hr_calendar_meeting($1,null)", [job.id]);

// 二面未通过：通知结果后发结果信；面试官参与记事件
const appX = await newApp('虚构未通过', 'ri', 'secondfail@example.invalid');
await toSecond(appX);
assert.equal((await ev('hr_application', appX, 'interviewer_participated')).length, 2, '两位面试官提交评价各记一条参与事件'); n++;
assert.deepEqual((await ev('hr_application', appX, 'interviewer_participated')).map((e) => e.data.user_id).sort(), [u.j1, u.j2].sort()); n++;
await as('t'); await act('application', appX, 'second_conclusion', { result: 'fail' }, (await app(appX)).revision);
await as('hr'); await act('application', appX, 'announce_result', {}, (await app(appX)).revision);
m = await mails("purpose='result' and application_id=$1", [appX]);
assert.ok(m.length === 1 && m[0].subject === '面试结果通知' && m[0].recipient === 'secondfail@example.invalid', '二面未通过发结果信'); n++;

// ---------- 七、二面通过：自动转招聘候选人和加入申请；加入申请不予接收同步候选人 ----------
const cPre = (await saveCand('虚构通过', 'SecondPass@example.invalid')).id;
const appP = await newApp('虚构通过', 'ri', 'secondpass@example.invalid');
await toSecond(appP);
await as('t'); await act('application', appP, 'second_conclusion', { result: 'pass' }, (await app(appP)).revision);
assert.ok((await ev('hr_application', appP, 'second_passed')).length === 1, '二面通过记事件'); n++;
await q("select set_config('app.uid','',false)");
await q('select event_queue_tick(50)');
a = await app(appP);
const cP = await one('select * from candidate where id=$1', [a.candidate_id]);
assert.ok(cP && cP.status === 'offer' && cP.admission_id, '自动转招聘候选人并提交加入申请'); n++;
assert.equal(cP.id, cPre, '按邮箱对上已登记的招聘候选人，不另建'); n++;
const adm = await one('select * from admission where id=$1', [cP.admission_id]);
assert.ok(adm.recommender === u.hr && adm.status === 'pending', '以经办人名义推荐'); n++;
assert.equal((await one("select count(*)::int n from hr_work_item where object_kind='application' and object_id=$1 and state='open'", [appP])).n, 0, '经办人的「二面通过」待办办结'); n++;
assert.equal(await q("select current_setting('app.uid', true) v").then((r) => r[0].v), '', '处理完恢复原身份'); n++;
// 不予接收
await as('hr');
await q("select confirm_admission($1,false,'虚构：不符合条件')", [adm.id]);
assert.equal((await one('select status from candidate where id=$1', [cP.id])).status, 'reject', '不予接收：候选人改为不录用'); n++;
a = await app(appP);
assert.ok(a.closed_at && a.state === 'rejected', '不予接收：面试申请关闭'); n++;

// 自动转办不成（研究助理没有年度名额）：私信经办人，待办留着
const appQ = await newApp('虚构无名额', 'ra', 'noquota@example.invalid');
await toSecond(appQ);
await as('t'); await act('application', appQ, 'second_conclusion', { result: 'pass' }, (await app(appQ)).revision);
const hrBefore = (await msgs('hr')).length;
await q("select set_config('app.uid','',false)");
await q('select event_queue_tick(50)');
assert.ok((await msgs('hr')).slice(hrBefore).some((x) => /「虚构无名额」二面通过，自动转加入申请没有办成：.*名额/.test(x)), '办不成私信经办人并写明原因'); n++;
assert.equal((await one("select count(*)::int n from hr_work_item where object_kind='application' and object_id=$1 and state='open'", [appQ])).n, 1, '待办留着手动办'); n++;
assert.equal((await one("select status from event_queue where handler='k_on_second_passed' and event_id=(select max(id) from object_event where obj_id=$1 and event='second_passed')", [appQ])).status, 'done', '异步处理不反复重试'); n++;
// 开关关上就不自动转
await q("update path_param set value='false' where key='hr_auto_admit_on_pass'");
const appO = await newApp('虚构手动', 'ri', 'manual@example.invalid');
await toSecond(appO);
await as('t'); await act('application', appO, 'second_conclusion', { result: 'pass' }, (await app(appO)).revision);
await q("select set_config('app.uid','',false)");
await q('select event_queue_tick(50)');
assert.equal((await app(appO)).candidate_id, null, '开关关上不自动转'); n++;

// 模板留空就不发
await as('hr');
await q("update path_param set value='null' where key='hr_mail_tpl_decline'");
const tN = await talentCreate('虚构不发信', 'nomail@example.invalid');
await q("select hr_talent_action('decline',$1,'{}',0)", [tN]);
assert.equal((await mails("lower(recipient)='nomail@example.invalid'")).length, 0, '模板留空不发'); n++;

console.log(`link2-k：${n} 项断言全部通过`); await db.close();
