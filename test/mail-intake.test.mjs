// 从简历邮件到面试（0730）：分信、按规则建申请人、约面试、先放着、成批不再考虑、读信的两个动作。姓名邮箱均为虚构
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (s, p = []) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const fail = (s, p, re) => assert.rejects(q(s, p), (e) => { assert.match(e.message, re); return true; });
const U = {};
for (const [k, role, kind] of [['dir', 'director', 'teacher'], ['hr', 'member', 'ra'], ['a', 'member', 'phd'], ['b', 'member', 'phd'], ['m', 'member', 'ra']]) {
  U[k] = (await one('insert into app_user(name,role,email) values($1,$2,$3) returning id', ['虚构' + k, role, k + '@inside.example.invalid'])).id;
  await q("insert into person(name,kind,status,user_id,joined_on) values($1,$2,'active',$3,'2026-09-01')", ['虚构' + k, kind, U[k]]);
}
const as = (k) => q("select set_config('app.uid',$1,false)", [U[k]]);
await as('dir');
const role = (await one("insert into rbac_role(code,name,builtin,locked,implicit,sort) values('fixture_hr','虚构人事',false,false,false,90) returning id")).id;
for (const p of ['hr.manage', 'recruit.manage', 'people.manage']) await q('insert into rbac_role_perm(role_id,perm) values($1,$2)', [role, p]);
await q('insert into rbac_grant(user_id,role_id,from_date) values($1,$2,current_date)', [U.hr, role]);
await as('hr');

let hist = 100, prev = {};
const pull = async (messages, box = 'fixture') => {
  const cursor = { history_id: String(++hist), page_token: null };
  const n = (await one('select hr_ingest_gmail_page($1,$2,$3) n', [box, JSON.stringify(prev), JSON.stringify({ messages, cursor })])).n;
  prev = cursor; return n;
};
const at = (d) => `2026-12-${String(d).padStart(2, '0')}T02:00:00Z`;
const pdf = (s) => ({ filename: s, mime: 'application/pdf', base64: Buffer.from('%PDF-1.4 ' + s).toString('base64') });
const mail = (key) => one('select * from hr_mail where message_key=$1', [key]);
const who = async (key) => one('select * from candidate where id=$1', [(await mail(key)).related_talent_id]);
const count = async () => (await one('select count(*)::int n from candidate')).n;

// 1. 直接来信：写明的都取到，附件跟着人；不派事项
await pull([{ key: '<m1>', sender: '林虚构 <lin@example.invalid>', subject: '林虚构-虚构大学-申请RA', body: '老师好，\n姓名：林虚构\n电话：13800000001\n学历：硕士\n研究方向：虚构推理', received_at: at(1), attachments: [pdf('lin.pdf')] }]);
let c = await who('<m1>');
assert.deepEqual([c.name, c.email, c.phone, c.edu, c.origin, c.direction, c.apply_kind, c.intake_kind, c.status], ['林虚构', 'lin@example.invalid', '13800000001', '硕士', '虚构大学', '虚构推理', '研究助理', 'ra', 'new']);
assert.equal((await mail('<m1>')).kind, 'apply');
assert.equal((await one('select count(*)::int n from hr_work_item')).n, 0);
const lin = c.id;
let card = (await one('select candidate_card($1) x', [lin])).x;
assert.equal(card.files.length, 1); assert.equal(card.mails[0].kind, 'apply');

// 2. 转发：取原信头里的人，不是转发的老师，也不是中心里的人
await pull([{ key: '<m2>', sender: '王老师 <wang@univ.example.invalid>', subject: 'Fw: 申请博士', body: '请看一下\n\n-----原始邮件-----\n发件人：虚构a <a@inside.example.invalid>\n主题：转发\n\n-----原始邮件-----\n发件人："陈虚构" <chen@example.invalid>\n发送时间：2026年12月1日\n主题：申请博士\n\n我想申请博士。', received_at: at(2), attachments: [pdf('chen.pdf')] }]);
c = await who('<m2>');
assert.deepEqual([c.name, c.email, c.apply_kind], ['陈虚构', 'chen@example.invalid', '博士']);
// 转发里有两位外面的人：分不清是谁，姓名邮箱空着，人照建
await pull([{ key: '<m2b>', sender: 'wang@univ.example.invalid', subject: 'Fwd: 两份材料', body: '---------- Forwarded message ----------\nFrom: 甲虚构 <jia@example.invalid>\n\nFrom: 乙虚构 <yi@example.invalid>\n附件请查收', received_at: at(2) }]);
c = await who('<m2b>'); assert.deepEqual([c.name, c.email, c.status], ['未填姓名', null, 'new']);

// 3. 回信：接在原来的往来上，不另建人；不看发件邮箱
let n = await count();
await pull([{ key: '<m3>', sender: 'lin-phone@example.invalid', subject: 'Re: 林虚构-虚构大学-申请RA', body: '好的，谢谢', in_reply_to: '<m1>', received_at: at(3) }]);
assert.equal(await count(), n); assert.equal((await mail('<m3>')).kind, 'reply'); assert.equal((await mail('<m3>')).related_talent_id, lin);

// 4. 系统通知：不建人；带简历的通知算申请，但不拿通知的地址当本人邮箱
await pull([{ key: '<m4>', sender: 'Google <no-reply@accounts.example.invalid>', subject: '安全提醒', body: '有新的登录', received_at: at(4) }, { key: '<m4b>', sender: '某期刊 <news@journal.example.invalid>', subject: '征稿', body: '欢迎投稿', auto: true, received_at: at(4) }]);
assert.equal(await count(), n); assert.equal((await mail('<m4>')).kind, 'other'); assert.equal((await mail('<m4b>')).kind, 'other');
await pull([{ key: '<m4c>', sender: 'noreply@jobs.example.invalid', subject: '新的投递', body: '姓名：周虚构\n邮箱：zhou@example.invalid', attachments: [pdf('zhou.pdf')], received_at: at(4) }]);
c = await who('<m4c>'); assert.deepEqual([c.name, c.email], ['周虚构', 'zhou@example.invalid']);

// 5. 同一人两封：归到同一位，空着的补上，写着的不动；有过结论的回到待处理
await q("update candidate set phone='13800000009' where id=$1", [lin]);
n = await count();
await pull([{ key: '<m5>', sender: 'LIN@example.invalid', subject: '补充简历', body: '电话：13800000002\n学历：博士', received_at: at(5), attachments: [pdf('lin2.pdf')] }]);
assert.equal(await count(), n); c = await who('<m5>');
assert.deepEqual([c.id, c.phone, c.edu, c.name], [lin, '13800000009', '硕士', '林虚构']);
assert.equal((await one('select candidate_card($1) x', [lin])).x.files.length, 2);
const zhou = (await who('<m4c>')).id;
await q("select set_candidate_status($1,'reject','虚构原因')", [zhou]);
await pull([{ key: '<m5b>', sender: 'zhou@example.invalid', subject: '再次申请', body: '再次申请', received_at: at(6) }]);
assert.equal((await who('<m5b>')).status, 'new'); assert.equal((await who('<m5b>')).id, zhou);

// 6. 读不出：照样建一位，原信附上，缺的空着
await pull([{ key: '<m6>', sender: 'x9@example.invalid', subject: '(无主题)', body: '', received_at: at(6) }]);
c = await who('<m6>'); assert.deepEqual([c.name, c.email, c.origin, c.apply_kind, c.intake_kind], ['未填姓名', 'x9@example.invalid', null, '其他', null]);
let list = (await one("select candidate_list('{\"status\":\"new\"}') x")).x;
assert.equal(list.rows.find((r) => r.id === c.id).letter, '(无主题)');

// 7. 改归类：同一组往来照改过的走
await pull([{ key: '<m7>', sender: '合作虚构 <coop@example.invalid>', subject: '合作洽谈', body: '想谈合作', thread_key: 'g:7', received_at: at(7) }]);
n = await count(); const m7 = await mail('<m7>'); assert.equal(m7.kind, 'apply');
await as('m'); await fail("select hr_mail_set_kind($1,'other')", [m7.id], /权限|管理/); await as('hr');
await q("select hr_mail_set_kind($1,'other')", [m7.id]);
assert.equal(await count(), n - 1); assert.equal((await mail('<m7>')).kind, 'other');
await pull([{ key: '<m7b>', sender: 'coop@example.invalid', subject: 'Re: 合作洽谈', body: '再谈谈', thread_key: 'g:7', received_at: at(8) }]);
assert.equal((await mail('<m7b>')).kind, 'other'); assert.equal(await count(), n - 1);
await q("select hr_mail_set_kind($1,'apply')", [m7.id]);
assert.equal(await count(), n); assert.equal((await mail('<m7b>')).related_talent_id, (await mail('<m7>')).related_talent_id);

// 8. 重复拉取：不重复进库、不重复建人
n = await count();
assert.equal(await pull([{ key: '<m1>', sender: '林虚构 <lin@example.invalid>', subject: '林虚构-虚构大学-申请RA', body: 'x', received_at: at(1) }]), 0);
assert.equal(await count(), n);
// 直接读信箱的那条路走同一套
await q('select hr_ingest_mail_batch($1)', [JSON.stringify({ mailbox: 'imap', uidvalidity: 1, expected_uid: 0, uid: 5, mail: { key: '<m8>', sender: '孙虚构 <sun@example.invalid>', subject: 'Re: hello', body: '补充', in_reply_to: '<m6>', received_at: at(9) }, attachments: [] })]);
assert.equal((await mail('<m8>')).kind, 'reply');

// 9. 约面试：面试官不足两位的方向不能约；够了，一步到面试；信照传进来的发；本人只选时间
const base = 'https://zhengze.example.invalid';
const invite = 'select candidate_invite($1,$2,$3,$4,$5,$6,$7,$8) x';
const human = (await one("select code from hr_direction where name='人文'")).code;
const rev = async (id) => (await one('select revision from candidate where id=$1', [id])).revision;
await fail(invite, [lin, await rev(lin), human, 'ra', '面试', '正文', base, true], /一面要两位.*面试官配置/s);
for (const k of ['a', 'b']) await q('select hr_set_interviewer($1,$2,true)', [U[k], human]);
await as('dir'); await q('select hr_set_recruit_settings($1,$2)', [U.dir, U.m]); await as('hr');
assert.deepEqual((await one('select interview_directions() x')).x.find((d) => d.code === human).judges, ['虚构a', '虚构b']);
let acts = (await one("select people_actions('candidate',$1) x", [lin])).x;
assert.ok(JSON.stringify(acts).includes('candidate_invite')); assert.ok(!JSON.stringify(acts).includes('开始筛选'));
await q(invite, [lin, await rev(lin), human, 'ra', '面试时间', '{{姓名}}你好，请在这里选时间：{{时间收集链接}}', base, true]);
assert.equal((await one('select status from candidate where id=$1', [lin])).status, 'interview');
const inv = await one('select v.* from hr_invitation v join hr_application a on a.id=v.application_id where a.candidate_id=$1', [lin]);
assert.equal(inv.state, 'queued'); assert.match(inv.body, /^林虚构你好，请在这里选时间：https:\/\/zhengze\.example\.invalid\/#\/hr-form\/\S+$/);
const token = inv.body.split('/hr-form/')[1];
const form = (await one('select hr_public_form($1) x', [token])).x;
assert.equal(form.direction.code, human);
await fail(invite, [lin, await rev(lin), human, 'ra', '面试', '正文', base, true], /不用再约/);
// 不发信：只给链接，没有信排队
const chen = (await who('<m2>')).id;
const got = (await one(invite, [chen, await rev(chen), human, 'phd', '', '', base, false])).x;
assert.ok(got.token); assert.equal((await one('select count(*)::int n from hr_invitation')).n, 1);
// 本人回我们发的信：对得上人
await pull([{ key: '<m9>', sender: 'other-lin@example.invalid', subject: '回复：面试时间', body: '已选', in_reply_to: `<hr-${inv.id}@mail.example.invalid>`, received_at: at(10) }]);
assert.equal((await mail('<m9>')).related_talent_id, lin);

// 10. 先放着：排到最后；又来信就不再放着
const x9 = (await who('<m6>')).id;
await q('select candidate_hold($1)', [zhou]);
list = (await one("select candidate_list('{\"status\":\"new\"}') x")).x; assert.equal(list.rows.at(-1).id, zhou); assert.equal(list.rows.at(-1).held, true);
await pull([{ key: '<m10>', sender: 'zhou@example.invalid', subject: '补充', body: '补充', received_at: at(11) }]);
assert.equal((await one('select held_at from candidate where id=$1', [zhou])).held_at, null);

// 11. 两个读信动作：默认关；开了只补空格，依据须在原文，人写的不覆盖，写回只认一次
assert.deepEqual((await one('select hr_mail_to_read(10) x')).x, []);
const m6 = (await mail('<m6>')).id;
await fail('select hr_mail_read_save($1,$2)', [m6, '{}'], /没有开/);
await q("insert into path_param(key,value) values('hr_mail_read','true') on conflict(key) do update set value='true'");
await as('m'); await fail('select hr_mail_to_read(10)', [], /权限|管理/); await fail('select hr_mail_read_save($1,$2)', [m6, '{}'], /权限|管理/); await as('hr');
const todo = (await one('select hr_mail_to_read(50) x')).x;
assert.ok(todo.some((x) => x.id === m6)); assert.ok(!todo.some((x) => x.subject === '安全提醒'));
const m10 = (await mail('<m10>')).id, file = (await one("select id from hr_attachment where filename='zhou.pdf'")).id, m4c = (await mail('<m4c>')).id;
const res = { model: '虚构模型', advice: 'interview', reason: '虚构理由', fields: { name: { value: '别的名字', quote: '姓名：周虚构' }, phone: { value: '13800000003', quote: '手机 13800000003' }, origin: { value: '虚构理工大学', quote: '原文里没有的话' }, edu: { value: '硕士', quote: '在读研究生' } }, texts: [{ id: file, text: '周虚构 手机 13800000003 在读研究生' }] };
const saved = (await one('select hr_mail_read_save($1,$2) x', [m4c, JSON.stringify(res)])).x;
assert.deepEqual([saved.filled.sort(), saved.dropped.sort()], [['edu', 'phone'], ['name', 'origin']]);
c = await one('select * from candidate where id=$1', [zhou]);
assert.deepEqual([c.name, c.phone, c.edu, c.origin, c.recommendation, c.status], ['周虚构', '13800000003', '硕士', null, 'interview', 'new']);
assert.equal((await one('select hr_mail_read_save($1,$2) x', [m4c, JSON.stringify(res)])).x.saved, false);
await fail('select hr_mail_read_save($1,$2)', [(await mail('<m4>')).id, JSON.stringify(res)], /待读/);
assert.ok(m10);

// 12. 成批不再考虑：只有中心负责人，写原因，不发信
await fail('select candidates_drop($1,$2)', [[x9, zhou], '久未联系'], /中心负责人/);
await as('dir'); await fail('select candidates_drop($1,$2)', [[x9, zhou], ' '], /原因/);
const before = await one("select (select count(*)::int from hr_invitation) i,(select count(*)::int from feishu_outbox) o");
await fail('select candidates_drop($1,$2)', [[x9, lin], '久未联系'], /刷新/);
assert.equal((await one('select candidates_drop($1,$2) n', [[x9, zhou], '久未联系'])).n, 2);
assert.deepEqual((await q('select status from candidate where id=any($1)', [[x9, zhou]])).map((r) => r.status), ['reject', 'reject']);
assert.deepEqual(await one("select (select count(*)::int from hr_invitation) i,(select count(*)::int from feishu_outbox) o"), before);

// 13. 再跑一次迁移：结果不变
n = await count(); await db.exec(readFileSync('supabase/migrations/0730_mail_to_interview.sql', 'utf8')); assert.equal(await count(), n);
console.log('PASS 分信、建申请人、改归类、约面试、先放着、不再考虑、读信两个动作');
await db.close();
