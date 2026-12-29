// 联动修补第三轮 q 线（0540–0542）：经费卡待办上每日卡片；离开人员的交接事项待指定接手人；通知没送达回到发起人、可重发；
// 收件人没有飞书身份时留着、有了再补发，定时提醒送达后才算；99992361 提示重新登录；反馈负责人存在反馈上、新页面按兜底人、按账号 @；
// 采纳币只在真采纳时发；会议设置进规则参数并记事件；投票结果写回设置；首次登录按邮箱对上入职办理。只用虚构人员。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0;
const TODAY = '2026-12-11';
const user = async (name, appRole = 'member', feishu = true) => {
  const id = (await q('insert into app_user(name,feishu_open_id,feishu_union_id,role) values($1,$2,$3,$4) returning id',
    [name, feishu ? `ou_testq${String(++seq).padStart(6, '0')}` : null, feishu ? `on_testq${String(seq).padStart(6, '0')}` : null, appRole]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false)", [uid || '', TODAY]);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
// 以某人身份、不切换角色（调内部函数用）
const su = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false)", [uid || '']); try { return await q(sql, p); } finally { await q("select set_config('app.uid','',false)"); } };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const ok = (v, why) => { assert.ok(v, why); n++; };
await q("select set_config('fp.level','system:urgent',false)");   // 0781：没标级别的只留记录；这里测的是发送通道，直接写的通知都按马上发
const todo = async (uid, kind) => (await one('select count(*)::int c from my_todo_all where user_id=$1 and kind=$2', [uid, kind])).c;
await q("select set_config('app.today',$1,false)", [TODAY]);

const dir = await user('虚构中心负责人', 'director');
const hr = await user('虚构人事岗');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [hr]).catch(() => {});
const actor = await user('虚构办事人');
const peer = await user('虚构同事');
const nofs = await user('虚构无飞书', 'member', false);

// ---------- 一、经费卡待办上每日卡片 ----------
for (const k of ['card_over', 'card_node_due', 'card_node', 'card_risk', 'card_cutoff']) {
  ok((await one('select daily from todo_kind where kind=$1', [k])).daily?.includes('{n}'), `${k} 有每日卡片写法`);
}

// ---------- 二、离开人员的交接事项 ----------
{
  const leaver = await user('虚构离开者');
  const pid = (await one('select id from person where user_id=$1', [leaver])).id;
  const x = (await one("insert into hr_exit(person_id,owner_id,approver_id,kind,effective_on,public_note,state) values($1,$2,$2,'voluntary','2026-12-01','虚构','approved') returning id", [pid, hr])).id;
  await q("insert into hr_handover(exit_id,title,assignee_id,obj_kind,obj_key) values($1,'研究单元「虚构单元」的负责人',null,'unit','u1')", [x]);
  ok(await todo(hr, 'handover_assign') === 0, '人还在岗时不列');
  await q("with c as materialized (select status_ctx('test')) update person set status='left' where id=$1 and (select count(*) from c) = 1", [pid]);
  await q('update app_user set active=false where id=$1', [leaver]);
  ok(await todo(hr, 'handover_assign') === 1, '离开后未指定接手人的交接事项进经办人待办');
  await q('update hr_handover set assignee_id=$1 where exit_id=$2', [peer, x]);
  ok(await todo(hr, 'handover_assign') === 0, '指定接手人后消失');
}

// ---------- 三、通知没送达回到发起人 ----------
{
  await su(actor, "select notify_user($1,'虚构通知：请核对')", [peer]);
  const o = await one("select id, payload from feishu_outbox where user_id=$1 order by id desc limit 1", [peer]);
  ok(o.payload.sender === actor, '入队时记下发起人');
  await q("update feishu_outbox set status='failed', last_error='飞书返回 230001' where id=$1", [o.id]);
  ok(await todo(actor, 'notice_return') === 1, '发送失败进发起人待办');
  const rows = await call(actor, 'select * from api.notice_return');
  ok(rows.length === 1 && rows[0].can_resend && rows[0].recipient === '虚构同事', '发起人看得到、可以重发');
  await call(actor, 'select outbox_resend($1)', [o.id]);
  ok(await todo(actor, 'notice_return') === 0, '重发后待办消失');
  ok((await one('select status from feishu_outbox where id=$1', [o.id])).status === 'queued', '重新排队');
  // 系统自动发的不记发起人
  await su(null, "select notify_sys($1,'虚构系统提醒')", [peer]);
  ok(!(await one("select payload from feishu_outbox where user_id=$1 order by id desc limit 1", [peer])).payload.sender, '系统自动发的不记发起人');
}

// ---------- 四、收件人没有飞书身份：留着、补发；送达后防重记录才算 ----------
{
  await su(actor, "select notify_user($1,'虚构通知：给没有飞书的人')", [nofs]);
  const u = await one("select * from notice_undelivered where user_id=$1", [nofs]);
  ok(u && !u.delivered_at, '记进待补发');
  ok(await todo(actor, 'notice_return') === 1, '收件人收不到也回到发起人');
  await su(actor, "select notify_user($1,'虚构通知：给没有飞书的人')", [nofs]);
  ok((await one("select count(*)::int c, max(times) t from notice_undelivered where user_id=$1", [nofs])).t === 2, '同样的内容不另记一条');
  // 定时提醒：防重记录跟着留下
  const np = (await one('select id from person where user_id=$1', [nofs])).id;
  await db.exec(`begin; insert into join_notice(person_id,kind) values('${np}','no_unit'); select notify_sys('${nofs}','虚构定时提醒：还没进研究单元'); commit;`);
  const h = await one("select held from notice_undelivered where user_id=$1 and payload->>'text' like '虚构定时提醒%'", [nofs]);
  ok(h.held?.t === 'join_notice', '防重记录跟着留下');
  // 有了飞书身份：补发
  await q("update app_user set feishu_union_id='on_testqrelease01' where id=$1", [nofs]);
  ok((await one("select count(*)::int c from feishu_outbox where user_id=$1 and payload->>'text' like '%现补发%'", [nofs])).c === 2, '有了飞书身份后补发');
  ok((await one("select count(*)::int c from notice_undelivered where user_id=$1 and delivered_at is null", [nofs])).c === 0, '标为已补发');
  ok(await todo(actor, 'notice_return') === 0, '补发后发起人的待办消失');
  ok((await one('select count(*)::int c from join_notice where person_id=$1', [np])).c === 1, '送达后防重记录保留，算提醒过');
  // 留满期限仍送不到：放开防重记录
  const nofs2 = await user('虚构一直没飞书', 'member', false);
  const np2 = (await one('select id from person where user_id=$1', [nofs2])).id;
  await db.exec(`begin; insert into join_notice(person_id,kind) values('${np2}','no_unit'); select notify_sys('${nofs2}','虚构定时提醒二'); commit;`);
  await q("update notice_undelivered set created_at = now() - interval '15 days' where user_id=$1", [nofs2]);
  await su(null, 'select q_notice_tick()');
  ok((await one('select count(*)::int c from join_notice where person_id=$1', [np2])).c === 0, '送不到的放开防重记录，下一轮重新判断');
}

// ---------- 五、99992361：提示重新登录 ----------
{
  const cross = await user('虚构别的应用');
  await q('update app_user set feishu_union_id=null where id=$1', [cross]);
  await su(null, "select notify_sys($1,'虚构提醒')", [cross]);
  const o = await one('select id from feishu_outbox where user_id=$1 order by id desc limit 1', [cross]);
  await su(null, "select outbox_fail($1,'这位成员的飞书编号来自别的应用，须重新登录一次正则（飞书返回 99992361）')", [o.id]);
  ok(await todo(cross, 'feishu_relogin') === 1, '进本人待办，提示重新登录');
  ok((await one("select link from my_todo_all where user_id=$1 and kind='feishu_relogin'", [cross])).link === '/auth/feishu/login', '链接直达飞书登录');
  await q("update app_user set feishu_union_id='on_testqcross0001' where id=$1", [cross]);
  ok(await todo(cross, 'feishu_relogin') === 0, '重新登录补上 union_id 后消失');
}

// ---------- 六、群汇总用 unit_stall ----------
ok(/unit_stall\(p\.id\)/.test((await one("select prosrc from pg_proc where proname='group_digest_tick'")).prosrc), '登记日群汇总的停滞名单与 unit_stall_tick 同一判定');

// ---------- 七、反馈负责人（0651 起按轮转分派，不再按页面分工） ----------
const own1 = await user('虚构负责人甲');
const own2 = await user('虚构负责人乙');
const same1 = await user('虚构重名');
const fb = await user('虚构兜底人');
for (const [u, l] of [[own1, 'octo-q1'], [own2, 'octo-q2']]) {
  await q('insert into github_account(user_id,login,confirmed_at) values($1,$2,now())', [u, l]);
  await call(dir, 'select assist_post_add($1, null)', [u]);
}
await q("insert into gh_issue(number,title,state,assignee) values(900,'虚构在手议题','open','octo-q1')");
await q("insert into assist_item(issue,login,started_at) values(900,'octo-q1',now())");
await q("update feedback_route set owner_id=$1 where page='budget'", [fb]);
const fid = (await one("insert into feedback(user_id,body,page,page_title) values($1,'虚构反馈一','#/budget/2027','预算编制') returning id", [peer])).id;
ok((await one('select owner_id from feedback where id=$1', [fid])).owner_id === null, '提交时不再按页面分工定负责人');
await su(null, 'select * from feedback_todo()');
ok((await one('select owner_id, owner_via from feedback where id=$1', [fid])).owner_id === own2, '转议题时按轮转定下手上议题少的人，不看分工表');
await call(dir, "select set_feedback_route('budget',$1)", [own1]);
ok((await one('select feedback_owner_of($1) o', [fid])).o === own2, '改分工表不影响负责人');
ok(await todo(own2, 'feedback_reply') === 1 && await todo(fb, 'feedback_reply') === 0, '待回复在轮转定下的负责人名下');
const fid2 = (await one("insert into feedback(user_id,body,page,page_title) values($1,'虚构反馈二','#/brandnew/x','新页面') returning id", [peer])).id;
await su(null, 'select * from feedback_todo()');
ok((await one('select owner_id from feedback where id=$1', [fid2])).owner_id === own1, '一样多时最近一次指派早的先');
ok((await one("select count(*)::int c from feedback_route where page='brandnew'")).c === 0, '新页面不再补进分工表');
await q('update app_user set active=false where id=$1', [own1]);
ok((await one('select feedback_owner_of($1) o', [fid2])).o === null, '负责人停用后由中心负责人兜底');
// 按账号 @：负责人和别人重名也能 @ 到
await q("update app_user set name='虚构重名' where id=$1", [own2]);
await su(null, "select feedback_issue_save($1,101,'https://github.com/example/repo/issues/101',null)", [fid]);
const post = await one("select payload from feishu_outbox where target='assist' order by id desc limit 1");
ok(post.payload.mention_users?.[0]?.id === own2, '协助群 @ 按账号带编号，重名不影响');
ok(readFileSync('worker/src/index.ts', 'utf8').match(/\*\*负责\*\*：\$\{f\.owner_label \|\| '([^']*)'\}/)?.[1] === '中心负责人', '议题正文没人可派时写中心负责人，不写人名');
void same1;

// ---------- 八、采纳币只在真采纳时发 ----------
{
  const coins = async (uid) => Number((await one("select coalesce(sum(amount),0) s from coin_ledger where user_id=$1", [uid])).s);
  const before = await coins(peer);
  await su(null, `select assist_issue_event('{"number":101,"action":"closed","state":"closed","state_reason":"completed","title":"虚构"}'::jsonb)`);
  await su(null, 'select event_queue_tick()').catch(() => {});
  const f = await one('select status, close_kind, adopt_state from feedback where id=$1', [fid]);
  ok(f.status === 'closed' && f.close_kind === null && f.adopt_state !== 'paid', '没有合并 PR 的完成关闭：只关闭、不记关闭方式、不发币');
  ok(await coins(peer) === before, '没发采纳币');
  ok(await todo(own2, 'feedback_kind') === 1, '负责人待办：选关闭方式');
  await raises(/负责人和中心负责人/, () => call(actor, "select feedback_set_close_kind($1,'adopted')", [fid]));
  await call(own2, "select feedback_set_close_kind($1,'adopted')", [fid]);
  await su(null, 'select event_queue_tick()').catch(() => {});
  ok((await one('select adopt_state from feedback where id=$1', [fid])).adopt_state === 'paid', '选已采纳后发采纳币');
  ok(await todo(own2, 'feedback_kind') === 0, '选过后待办消失');
  // 有关联且已合并的 PR：记已修复
  await su(null, "select feedback_issue_save($1,102,'https://github.com/example/repo/issues/102',null)", [fid2]);
  await q("insert into gh_pr(number,title,state,merged_at,issues) values(500,'虚构修复','closed',now(),'{102}')");
  await su(null, `select assist_issue_event('{"number":102,"action":"closed","state":"closed","state_reason":"completed","title":"虚构"}'::jsonb)`);
  await su(null, 'select event_queue_tick()').catch(() => {});
  const f2 = await one('select close_kind, adopt_state from feedback where id=$1', [fid2]);
  ok(f2.close_kind === 'fixed' && f2.adopt_state === 'paid', '有合并 PR 的记已修复并发币');
}

// ---------- 九、会议与卡片设置进规则参数 ----------
{
  const g = await call(dir, "select key, value from api.guide_param where key in ('session_notice_hours','live_signin_minutes')");
  ok(g.length === 2, '指南读得到会议设置');
  ok((await one("select session_soon(now() + interval '70 hours') v")).v === true, '默认 72 小时');
  await call(dir, "select set_rule_param('session_notice_hours','48'::jsonb)");
  ok((await one("select session_soon(now() + interval '70 hours') v")).v === false, '改成 48 小时后按新数');
  ok((await one("select count(*)::int c from object_event where obj_kind='rule_param' and data->>'key'='session_notice_hours'")).c === 1, '改规则参数只记一次事件');
  await call(dir, 'select set_live_signin_minutes(15)');
  ok((await one("select count(*)::int c from object_event where obj_kind='rule_param' and data->>'key'='live_signin_minutes'")).c === 1, '直接改设置的函数也记事件');
  const keys = [...readFileSync('web/src/guide.tsx', 'utf8').matchAll(/\{p:([\w.]+)\}/g)].map((m) => m[1]);
  ok(keys.includes('session_notice_hours') && keys.includes('live_signin_minutes'), '指南里会议通知和自动签到读参数');
}

// ---------- 十、投票结果写回设置 ----------
{
  await q("update palette_poll set closes_at = now() - interval '1 day'");
  await q('delete from palette_vote');
  await q("insert into palette_vote(user_id,code) values($1,'night'),($2,'night'),($3,'ochre')", [actor, peer, hr]);
  await raises(/中心负责人/, () => call(actor, "select adopt_poll('palette',null)"));
  ok((await call(dir, "select adopt_poll('palette',null) v"))[0].v === 'night', '采用得票最多的配色');
  ok((await call(actor, 'select palette from api.site_setting'))[0].palette === 'night', '全站设置读到新配色');
  ok((await one("select count(*)::int c from object_event where obj_kind='rule_param' and data->>'key'='site_palette'")).c === 1, '采用结果记事件');
}

// ---------- 十一、首次登录按邮箱对上入职办理（姓名不同也行） ----------
{
  await q("insert into rbac_role_perm(role_id,perm) select id,'hr.manage' from rbac_role where code='finance' on conflict do nothing");
  const hrm = (await one("insert into app_user(name,role) values('虚构入职经办','finance') returning id")).id;
  await q("insert into person(name,user_id,kind) values('虚构入职经办',$1,'ra')", [hrm]);
  const p = (await one("insert into person(name,kind,status) values('虚构新人正式名','ra','active') returning id")).id;
  const js = []; for (let i = 0; i < 3; i++) js.push((await one("insert into app_user(name) values($1) returning id", ['虚构处理人' + i])).id);
  const a = (await one("insert into hr_application(candidate_name,email,kind,owner_id,second_manager_id,approver_id,judge1_id,judge2_id,state,person_id) values('虚构新人正式名','newbie@example.invalid','ra',$1,$2,$2,$3,$4,'completed',$5) returning id", [hrm, js[0], js[1], js[2], p])).id;
  await q("insert into hr_onboarding(application_id,person_id,owner_id,stage) values($1,$2,$3,'accounts')", [a, p, hrm]);
  await q("select set_config('app.uid','',false)");
  const u = await one("select (login_feishu('ou_testqnewbie01','飞书昵称不同','newbie@example.invalid','on_testqnewbie01')).*");
  ok((await one('select user_id from person where id=$1', [p])).user_id === u.id, '按申请邮箱关联，姓名不同也对上');
}

// ---------- 十二、汇总页读大表 ----------
{
  const w = readFileSync('worker/src/index.ts', 'utf8'), a = readFileSync('web/src/api.ts', 'utf8');
  ok(/VIEW_CAP_ALL = 20000/.test(w) && /_all=1/.test(a), '截断的视图带 _all=1 取全量');
}

console.log(`link3-q: ${n} 项通过`);
