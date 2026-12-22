// 联席会议的群消息只发联席会议群，不发全员大群（0289）：通知、改期、取消、签到卡片；没选联席会议群的私信有表决权的成员和中心负责人；
// 研讨会、讲座的通知对象不变。只用虚构人员和虚构群编号。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = 'false' where key = 'auto_cancel_empty_seminar'");
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
at('2026-11-30T10:00:00+08:00');
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const tick = () => call(null, 'select meeting_schedule_tick() k');
const live = () => call(null, 'select meeting_live_tick() k');
let seen = 0;
const fresh = async () => { const r = await q('select id, target, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
const texts = (rows, re) => rows.filter((r) => re.test(r.payload.text ?? ''));
const targets = (rows, re) => texts(rows, re).map((r) => r.target).sort();

let seq = 0;
const user = async (name, role = 'member', rank = null, open = true) => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, open ? `demo-open-${++seq}` : null]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',coalesce($3,'intern'))", [name, id, rank]);   // 账号一律有档案（0305）
  return id;
};
const D = await user('虚构主任', 'director'), V1 = await user('虚构研究员', 'member', 'researcher'), V2 = await user('虚构首席', 'member', 'pi');
const V3 = await user('虚构没登录的研究员', 'member', 'researcher', false);       // 没有飞书编号的私信不了，跳过
const M = await user('虚构助理员', 'member', 'assistant'), O = await user('虚构组织者'), H = await user('虚构人事');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [H]);
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1)", [O]);
const openOf = async (ids) => (await q('select feishu_open_id o from app_user where id = any($1) order by 1', [ids])).map((x) => x.o).sort();
const DM = await openOf([D, V1, V2]);
assert.equal(DM.length, 3); n++;
const CHAT = 'oc_democogchatxx', COUNCIL = 'oc_democouncilgrp';
await call(null, 'select feishu_chat_save($1::text::jsonb)', [JSON.stringify([{ chat_id: CHAT, name: '虚构认知群' }, { chat_id: COUNCIL, name: '虚构联席会议群' }])]);
await call(O, "select set_seminar_chat('cog',$1)", [CHAT]);

const council = (on, tm) => call(D, "select schedule_session('council',null,$1::date,$2,60,null,null,null,null) id", [on, tm]).then((r) => r[0].id);
const edit = (id, on, tm) => call(D, 'select edit_session($1,$2::date,$3,60,null,null,null,null)', [id, on, tm]);
await fresh();

// ---------- 没选联席会议群：不发全员群，私信有表决权的成员和中心负责人 ----------
assert.equal((await q('select council_chat() c'))[0].c, null); n++;
const C1 = await council('2026-12-01', '15:00');
await tick();
let rows = await fresh();
assert.deepEqual(targets(rows, /^联席会议通知：/), DM); n++;                                 // 72 小时通知（附议程）
assert.ok(texts(rows, /^联席会议通知：/).every((r) => [D, V1, V2].includes(r.user_id))); n++;   // 记下收件人，取件时按收件人重新定目标
assert.ok(!rows.some((r) => r.target === 'group')); n++;
// 没有飞书编号的成员私信收不到：页面上列出这些人的名字，不只在数据库日志里
assert.deepEqual((await call(D, 'select unreachable_names from api.council_info'))[0].unreachable_names, ['虚构没登录的研究员']); n++;
assert.ok(!(await openOf([M, O, H])).some((o) => rows.some((r) => r.target === o))); n++;   // 没有表决权的不发
assert.equal(texts(rows, /^联席会议通知：/)[0].payload.card.title, '联席会议 · 通知'); n++;
// 这几张卡片当作已经发出（原地改只改已发出的）
await q("update feishu_outbox set status = 'sent', sent_at = now() where id = any($1) and payload ? 'card'", [rows.map((r) => Number(r.id))]);
await edit(C1, '2026-12-01', '16:00');
rows = await fresh();
assert.deepEqual(targets(rows, /^联席会议时间更改：/), DM); n++;                             // 改期通知
assert.ok(!rows.some((r) => r.target === 'group')); n++;
// 改期时已发的私信卡片原地改：插入的改写条带 user_id，取件时按收件人现在的 union_id 重新定目标
const cardEdits = rows.filter((r) => r.payload.edit_of != null);
assert.equal(cardEdits.length, DM.length); n++;
assert.ok(cardEdits.every((r) => [D, V1, V2].includes(r.user_id))); n++;
const C2 = await council('2026-12-02', '15:00');
await tick(); await fresh();
await call(D, "select cancel_session($1,'虚构原因')", [C2]);
rows = await fresh();
assert.deepEqual(targets(rows, /^联席会议取消：/), DM); n++;                                 // 取消通知
assert.ok(!rows.some((r) => r.target === 'group')); n++;
at('2026-12-01T16:00:00+08:00'); await tick(); await live(); await live();
rows = await fresh();
assert.deepEqual(targets(rows, /^签到通知：联席会议/), DM); n++;                              // 开会签到卡片
assert.ok(!rows.some((r) => r.target === 'group')); n++;
assert.ok(!rows.some((r) => r.payload.live)); n++;                                          // 没选群的不发现场卡片（照旧）
at('2026-12-01T18:00:00+08:00'); await tick(); await live();
assert.equal((await q('select status from meeting_session where id=$1', [C1]))[0].status, 'done'); n++;
assert.ok(!(await fresh()).some((r) => r.target === 'group')); n++;

// ---------- 选了联席会议群：只发这个群 ----------
at('2026-12-01T18:30:00+08:00');
await call(D, 'select set_council_chat($1)', [COUNCIL]);
const C3 = await council('2026-12-03', '15:00');
await tick();
rows = await fresh();
assert.deepEqual(targets(rows, /^联席会议通知：/), [COUNCIL]); n++;
assert.equal(texts(rows, /^联席会议通知：/)[0].user_id, null); n++;
await edit(C3, '2026-12-03', '16:00');
assert.deepEqual(targets(await fresh(), /^联席会议时间更改：/), [COUNCIL]); n++;
const C4 = await council('2026-12-04', '10:00');
await tick(); await fresh();
await call(D, 'select cancel_session($1,null)', [C4]);
assert.deepEqual(targets(await fresh(), /^联席会议取消：/), [COUNCIL]); n++;
at('2026-12-03T16:00:00+08:00'); await tick(); await live(); await live();
rows = await fresh();
assert.deepEqual(targets(rows, /^签到通知：联席会议/), [COUNCIL]); n++;
assert.ok(!rows.some((r) => r.target === 'group')); n++;
assert.deepEqual(rows.filter((r) => r.payload.live_session === C3).map((r) => r.target), [COUNCIL]); n++;
at('2026-12-03T18:00:00+08:00'); await tick(); await live();
assert.deepEqual(targets(await fresh(), /^联席会议散会：/), [COUNCIL]); n++;

// ---------- 研讨会、讲座：通知对象不变 ----------
at('2026-12-03T19:00:00+08:00');
const S1 = (await call(O, "select schedule_session('seminar','cog','2026-12-05','20:00',60,'2026-12-05','18:00',null,null) id"))[0].id;
await tick();
assert.deepEqual(targets(await fresh(), /^研讨会征稿：/), [CHAT, 'group'].sort()); n++;
await call(O, 'select edit_session($1,$2::date,$3,60,$4::date,$5,null,null)', [S1, '2026-12-05', '20:30', '2026-12-05', '18:00']);
assert.deepEqual(targets(await fresh(), /^研讨会时间更改：/), [CHAT, 'group'].sort()); n++;
await call(O, 'select cancel_session($1,null)', [S1]);
assert.deepEqual(targets(await fresh(), /^研讨会取消：/), [CHAT, 'group'].sort()); n++;
await call(D, "select schedule_session('seminar','med','2026-12-05','09:00',60,'2026-12-05','07:00',null,null)");
await tick();
assert.deepEqual(targets(await fresh(), /^研讨会征稿：/), ['group']); n++;                    // 没选群的研讨会照旧只发大群
const L1 = (await call(H, "select schedule_session('lecture',null,'2026-12-06','20:00',60,null,null,null,null) id"))[0].id;
at('2026-12-05T10:05:00+08:00'); await tick();
assert.deepEqual(targets(await fresh(), /^讲座预告：/), ['group']); n++;
await call(H, "select edit_session($1,'2026-12-06','21:00',60,null,null,null,null)", [L1]);
assert.deepEqual(targets(await fresh(), /^讲座时间更改：/), ['group']); n++;
await call(H, 'select cancel_session($1,null)', [L1]);
assert.deepEqual(targets(await fresh(), /^讲座取消：/), ['group']); n++;
await call(H, "select schedule_session('lecture',null,'2026-12-05','20:00',60,null,null,null,null)");
at('2026-12-05T20:00:00+08:00'); await tick(); await live();
assert.deepEqual(targets(await fresh(), /^签到通知：周日讲座/), ['group']); n++;

// 选回「不选」：不报错，读出来是空（0673）；不是中心负责人的不能选
await assert.rejects(call(null, 'select set_council_chat(null)'), /由中心负责人选定/); n++;
await call(D, 'select set_council_chat($1)', [null]);
assert.equal((await q('select council_chat() c'))[0].c, null); n++;
await call(D, 'select set_council_chat($1)', [COUNCIL]);
assert.equal((await q('select council_chat() c'))[0].c, COUNCIL); n++;
console.log(`council-chat-only: ${n} assertions passed`);
