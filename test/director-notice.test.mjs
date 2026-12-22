// 中心负责人经正则发群通知、私信、撤回（0671，#408）：权限、草稿、@ 的人、发送时间、队列视图只给本人、撤回。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '']);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false), set_config('app.role_cache','',false)"); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ok = (c, m) => { assert.ok(c, m); n++; };
const user = async (name, role = 'member', feishu = true) => {
  const u = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, feishu ? 'demo-' + name : null])).id;
  const p = (await one("insert into person(name,user_id,status,rank) values($1,$2,'active','researcher') returning id", [name, u])).id;
  return { u, p };
};
const D = await user('虚构中心负责人', 'director'), F = await user('虚构财务', 'finance'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙', 'member', false);
const post = async (uid, o) => (await call(uid, 'select notice_post($1,$2,$3::jsonb,$4,$5,$6,$7,$8) r', [o.group, o.text ?? '虚构通知', o.mention === undefined ? null : JSON.stringify(o.mention), o.at ?? null, o.url ?? null, o.btn ?? null, o.title ?? null, o.draft ?? null]))[0].r;
const box = (id) => one('select * from feishu_outbox where id=$1', [id]);
const bj = (d) => new Date(new Date(d).getTime() + 8 * 3600e3).toISOString().slice(11, 16);
const iso = (ms) => new Date(Date.now() + ms).toISOString();

// 一、只有中心负责人能办
for (const u of [A.u, F.u, null]) {
  await assert.rejects(post(u, { group: 'assist' }), /只有中心负责人/); n++;
  await raises(/只有中心负责人/, u, 'select notify_person($1,$2)', [A.p, '虚构']);
  await raises(/只有中心负责人/, u, 'select notice_recall(1)');
}
eq(Number((await one("select count(*) c from feishu_outbox")).c), 0, '没有发出任何东西');

// 二、协助群 @ 两个人：缺省下一个早 9 点；队列视图写明去向、@ 了谁
let r = await post(D.u, { group: '协助群', text: '虚构：请两位核对', mention: [A.p, B.p], url: '#/tasks', title: '虚构标题' });
let o = await box(r.outbox_id);
eq([o.target, o.status, o.payload.mention.sort(), o.payload.mention_users.map((x) => x.id).sort()], ['assist', 'queued', ['虚构甲', '虚构乙'].sort(), [A.u, B.u].sort()]);
eq(bj(o.next_at), '09:00'); ok(new Date(o.next_at) > new Date() && new Date(o.next_at) - Date.now() <= 24 * 3600e3);
ok(/（北京时间）$/.test(r.send_at) && r.group === '协助群');
let v = (await call(D.u, 'select * from api.outbox where id=$1', [r.outbox_id]))[0];
eq([v.target, v.mention.split('、').sort(), v.recall_of, v.status, v.by_director], ['协助群', ['虚构甲', '虚构乙'].sort(), null, 'queued', true]);
eq((await call(F.u, 'select * from api.outbox')).length, 0, '财务岗看不到队列里的正文和收件人');
eq((await call(A.u, 'select * from api.outbox')).length, 0);
await q('select promotion_can_notice($1)', [D.u]);
eq((await call(D.u, 'select id from api.group_notice_log where id=$1', [r.outbox_id])).length, 1);
await assert.rejects(post(D.u, { group: 'assist', text: '虚构：请两位核对', title: '虚构标题' }), /没有重发/); n++;

// 三、参数检查
await assert.rejects(post(D.u, { group: 'x' }), /群只能是/); await assert.rejects(post(D.u, { group: 'council' }), /还没有选联席会议的群/);
await assert.rejects(post(D.u, { group: 'assist', mention: [C.p] }), /@ 不到：虚构丙/); await assert.rejects(post(D.u, { group: 'assist', mention: ['虚构甲'] }), /人员档案的编号/);
await assert.rejects(post(D.u, { group: 'assist', mention: 'everyone' }), /mention 写/); await assert.rejects(post(D.u, { group: 'assist', text: ' ' }), /请写通知正文/);
await assert.rejects(post(D.u, { group: 'assist', at: '2020-01-01 09:00' }), /已经过去/); await assert.rejects(post(D.u, { group: 'assist', at: '2026-12-23' }), /日期和时刻都要有/);
await assert.rejects(post(D.u, { group: 'assist', url: 'javascript:1' }), /按钮链接/); n += 9;
eq((await one("select bj_ts('2026-12-23 09:00') = '2026-12-23T01:00:00Z'::timestamptz and bj_ts('2026-12-23T09:00:00Z') = '2026-12-23T09:00:00Z'::timestamptz and bj_ts('2026-12-23T09:00+08:00') = '2026-12-23T01:00:00Z'::timestamptz x")).x, true, '不写时区按北京时间');

// 四、全员群缺省先存草稿，看过再发
r = await post(D.u, { group: 'group', text: '虚构全员通知', mention: 'all' });
ok(r.draft_id && !r.outbox_id && r.status === 'draft');
eq(Number((await one("select count(*) c from feishu_outbox where target='group'")).c), 0);
const dr = (await call(D.u, 'select * from api.notice_draft where id=$1', [r.draft_id]))[0];
eq([dr.body, dr.at_all, dr.group_name, dr.status], ['虚构全员通知', true, '全员群', 'draft']);
eq((await call(F.u, 'select * from api.notice_draft')).length, 0);
await raises(/只有中心负责人/, F.u, 'select notice_draft_send($1)', [r.draft_id]);
const s = (await call(D.u, 'select notice_draft_send($1) r', [r.draft_id]))[0].r;
o = await box(s.outbox_id); eq([o.target, o.payload.all, bj(o.next_at)], ['group', true, '09:00']);
await raises(/已发出/, D.u, 'select notice_draft_send($1)', [r.draft_id]);
r = await post(D.u, { group: 'group', text: '虚构作废' }); await call(D.u, 'select notice_draft_drop($1)', [r.draft_id]);
await raises(/已作废/, D.u, 'select notice_draft_send($1)', [r.draft_id]);
r = await post(D.u, { group: 'group', text: '虚构直接排队', draft: false }); ok(r.outbox_id);

// 五、私信；排到几天后的不会因为满 24 小时作废；没到时间不取
const at = iso(3 * 86400e3);
r = (await call(D.u, 'select notify_person($1,$2,$3) r', [A.p, '虚构私信', at]))[0].r;
o = await box(r.outbox_id); eq([o.user_id, o.target, r.to], [A.u, 'demo-虚构甲', '虚构甲']);
eq(Math.abs(new Date(o.next_at) - new Date(at)) < 1000, true);
await q("update feishu_outbox set created_at = now() - interval '2 days' where id=$1", [r.outbox_id]);
eq((await call(D.u, 'select target, status from api.outbox where id=$1', [r.outbox_id]))[0], { target: '虚构甲', status: 'queued' });
eq((await call(null, 'select * from outbox_take(50)')).length, 0, '都没到时间');
eq((await box(r.outbox_id)).status, 'queued');
await raises(/私信发不到/, D.u, 'select notify_person($1,$2)', [C.p, '虚构']);

// 六、撤回：没发的取消；已发的另排一条，由发送端撤
eq((await call(D.u, 'select notice_recall($1) r', [r.outbox_id]))[0].r.status, 'cancelled');
await q("update feishu_outbox set next_at = now() - interval '1 minute', requeued_at = now() where id=$1", [r.outbox_id]);
eq((await call(null, 'select * from outbox_take(50)')).length, 0, '取消的不再发');
await raises(/没有发出/, D.u, 'select notice_recall($1)', [r.outbox_id]);
r = (await call(D.u, 'select notify_person($1,$2,$3) r', [B.p, '虚构私信乙', iso(0)]))[0].r;
const took = await call(null, 'select * from outbox_take(50)'); eq(took.map((x) => String(x.msg_id)), [String(r.outbox_id)]);
await raises(/正在发送/, D.u, 'select notice_recall($1)', [r.outbox_id]);
await call(null, 'select outbox_done($1,true)', [r.outbox_id]);
await raises(/没有记下飞书的消息编号/, D.u, 'select notice_recall($1)', [r.outbox_id]);
await call(null, "select outbox_sent_msg($1,'om_demo')", [r.outbox_id]);
const rc = (await call(D.u, 'select notice_recall($1) r', [r.outbox_id]))[0].r; eq(rc.status, 'recalling');
await raises(/正在撤回/, D.u, 'select notice_recall($1)', [r.outbox_id]);
const tk = await call(null, 'select * from outbox_take(50)'); eq([tk.length, Number(tk[0].body.recall_of)], [1, Number(r.outbox_id)]);
eq((await call(null, 'select message_id from outbox_edit_target($1)', [r.outbox_id]))[0].message_id, 'om_demo');
await call(null, 'select outbox_done($1,true)', [rc.recall_id]);
eq((await call(D.u, 'select recall_state from api.outbox where id=$1', [r.outbox_id]))[0].recall_state, 'recalled');
eq(Number((await call(D.u, 'select recall_of from api.outbox where id=$1', [rc.recall_id]))[0].recall_of), Number(r.outbox_id));

// 七、发送失败：不往协助群报（会带出收件人），进中心负责人的没送达；别人不能重发
r = (await call(D.u, 'select notify_person($1,$2) r', [A.p, '虚构失败']))[0].r;
await q("update feishu_outbox set status='failed', last_error='虚构原因', updated_at=now() where id=$1", [r.outbox_id]);
eq((await call(null, 'select outbox_alert_tick() c'))[0].c, 0);
eq((await call(D.u, 'select recipient from api.notice_return'))[0].recipient, '虚构甲');
await raises(/只有中心负责人/, F.u, 'select outbox_resend($1)', [r.outbox_id]);
await call(D.u, 'select outbox_resend($1)', [r.outbox_id]); eq((await box(r.outbox_id)).status, 'queued');

// 八、操作记录：每次都记，不带正文和收件人
const lg = await q("select detail from audit_log where entity='feishu_outbox' and detail->>'op' <> 'resend'");
ok(['notice_post', 'notice_draft', 'notice_draft_drop', 'notify_person', 'notice_recall'].every((k) => lg.some((x) => x.detail.op === k)));
ok(!/虚构/.test(JSON.stringify(lg)), JSON.stringify(lg));
// 九、网页：任务页的栏按带 can_notice 的登录信息算，否则「群通知记录」一栏谁都看不到
ok(/<NativeItemPage me=\{r\.navMe\}/.test(readFileSync('web/src/native/registry.tsx', 'utf8')));
console.log(`director-notice: ${n} 项通过`);
