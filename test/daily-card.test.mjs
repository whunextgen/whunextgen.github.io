// 每日卡片（0262）：总开关默认关；9 点以后每人每天一张；停用、没有飞书账号、关掉的不发；中心负责人预览；内容各部分。只用虚构人员
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, NOW = '2026-12-05T08:00:00+08:00';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', new Date(Date.parse(NOW) + 8 * 3600e3).toISOString().slice(0, 10), NOW]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let seq = 0;
const user = async (name, role = 'member', oid = `ou_demouser${String(++seq).padStart(4, '0')}`) => (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, oid]))[0].id;
const D = await user('虚构主任', 'director'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构停用'), X = await user('虚构无飞书', 'member', null);
await q('update app_user set active = false where id = $1', [C]);
for (const u of [A, B]) await q("insert into person(name,user_id,status,rank) select name,id,'active','researcher' from app_user where id=$1", [u]);
// 虚构研究单元：甲负责，乙在名单里
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [A]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [A, topic]))[0].id;
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit, B]);
// 今天的会：认知基础研讨会 19:00（Zoom）、联席会议 15:00；报告截止在 48 小时内
await q(`insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at,cal_url,zoom_id,zoom_pwd) values
  ('seminar','cog','2026-12-05','2026-12-05T19:00:00+08',60,'2026-12-05T17:00:00+08',now(),'https://zoom.us/j/89971825322','89971825322','123456'),
  ('council',null,'2026-12-05','2026-12-05T15:00:00+08',60,null,null,'https://vc.feishu.cn/j/111222333',null,null),
  ('seminar','med','2026-12-06','2026-12-06T21:30:00+08',60,'2026-12-06T19:30:00+08',now(),null,null,null)`);
// 会外表决中的议题、派给乙的任务、乙昨天得的币
const m = (await q("insert into motion(category,title,body,proposer_id,threshold,ballot,status,online,vote_open_at) values('research','虚构议题','x',$1,'majority','open','voting',true,now()) returning id", [A]))[0].id;
await q("insert into task(title,assignee,created_by) values('虚构任务',$1,$2)", [B, A]);
await q("insert into coin_task_award(user_id,code,source_key,amount,q_start,created_at) values($1,'attend','demo-1',4,'2026-10-01','2026-12-04T10:00:00+08'),($1,'daily','demo-2',2,'2026-10-01','2026-12-04T22:00:00+08')", [B]);

// 预览：只给中心负责人
await raises(/中心负责人/, () => call(A, 'select preview_daily_card($1)', [B]));
const pv = (await call(D, 'select preview_daily_card($1) p', [B]))[0].p;
const card = pv.card;
assert.equal(card.title, '今日 · 12月5日（周六）'); n++;
assert.deepEqual(card.fields, [['昨天得名义币', '6'], ['本回合还剩', '2 天']]); n++;
const sec = Object.fromEntries(card.sections.map((s) => [s.title, s.items]));
assert.deepEqual(Object.keys(sec), ['当日三项', '今天的会（签到在会上）', '48 小时内截止', '待我办理']); n++;
assert.match(sec['当日三项'][0], /^修订稿件：还没登记（日常登记，记 2 名义币）$/); n++;
assert.deepEqual(sec['今天的会（签到在会上）'], ['15:00 · 联席会议 · 会议链接 https://vc.feishu.cn/j/111222333', '19:00 · 认知基础主题研讨会 · 会议链接 https://zoom.us/j/89971825322 · Zoom 会议号 89971825322，密码 123456']); n++;
assert.ok(sec['48 小时内截止'].includes('「认知基础」主题研讨会的报告申请 12月5日（周六）17:00 截止（北京时间）') && sec['48 小时内截止'].includes('「医疗」主题研讨会的报告申请 12月6日（周日）19:30 截止（北京时间）')); n++;
assert.ok(sec['48 小时内截止'].some((x) => /^本回合阶段稿 12月6日（周日）截止/.test(x))); n++;
assert.ok(sec['48 小时内截止'].includes('研究单元申请 12月7日（周一）：只在这一天办理')); n++;   // 明天是登记日
assert.deepEqual(sec['待我办理'], ['派给本人的任务 1 项', '待表决（会外）1 项']); n++;   // 与首页同一来源、同一排序（0342）
// 48 小时内截止、还没提交报告申请的：第二个按钮直达最早截止的那一场（0275）
const cogS = (await q("select id from meeting_session where seminar = 'cog'"))[0].id;
assert.deepEqual(card.buttons, [{ text: '打开我的待办', url: '#/', primary: true }, { text: '提交报告申请', url: `#/iterate/apply/cog/${cogS}` }]); n++;
assert.ok(!/请假|缺席|补看/.test(JSON.stringify(pv))); n++;
// 甲是负责人：还有双周表登记日；不在名单里的人（中心负责人自己）没有当日三项
const ca = (await call(D, 'select preview_daily_card($1) p', [A]))[0].p.card;
assert.ok(ca.sections.find((s) => s.title === '48 小时内截止').items.includes('双周表登记日 12月7日（周一）：只在这一天登记，不补登')); n++;
const cd = (await call(D, 'select preview_daily_card($1) p', [D]))[0].p.card;
assert.ok(!cd.sections.some((s) => s.title === '当日三项')); n++;

// 定时任务：总开关默认关，一条不发
assert.equal((await q("select value #>> '{}' v from path_param where key='daily_card'"))[0].v, 'off'); n++;
NOW = '2026-12-05T09:05:00+08:00';
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 0); n++;
await raises(/中心负责人/, () => call(A, 'select set_daily_card_running(true)'));
await call(D, 'select set_daily_card_running(true)');
// 9 点以前不发
NOW = '2026-12-05T08:59:00+08:00';
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 0); n++;
// 乙关掉了；停用的、没有飞书账号的不发
await call(B, 'select set_daily_card(false)');
assert.equal((await call(B, 'select "on" from api.daily_card_pref'))[0].on, false); n++;
NOW = '2026-12-05T09:05:00+08:00';
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 2); n++;              // 主任、甲
const sent = await q("select o.target, o.user_id, o.payload from feishu_outbox o join daily_card_sent d on d.outbox_id = o.id order by o.id");
assert.deepEqual(sent.map((x) => x.user_id).sort(), [D, A].sort()); n++;
assert.ok(sent.every((x) => /^ou_demouser/.test(x.target) && x.payload.card.title === '今日 · 12月5日（周六）' && /^每日：今日/.test(x.payload.text))); n++;
// 同一天不重发；乙打开后当天补发一张
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 0); n++;
await call(B, 'select set_daily_card(true)');
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 1); n++;
// 第二天照常；总开关关上即不发
NOW = '2026-12-06T09:00:00+08:00';
await call(D, 'select set_daily_card_running(false)');
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 0); n++;
await call(D, 'select set_daily_card_running(true)');
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 3); n++;
// 0639：中午 12 点以后不补发当天的；每轮最多 daily_card_batch 人，下一轮接着做
NOW = '2026-12-07T12:05:00+08:00';
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 0); n++;
await q("delete from path_param where key = 'daily_card_batch'");
await q("insert into path_param(key, value) values ('daily_card_batch', '2'::jsonb)");
NOW = '2026-12-07T09:10:00+08:00';
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 2); n++;
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 1); n++;
assert.equal((await call(null, 'select daily_card_tick() k'))[0].k, 0); n++;
console.log(`daily-card: ${n} assertions passed`);
