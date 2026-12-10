// 会议排期、自动开会散会、征稿与签到通知、现场卡片、中心日历同步（0252）。只用虚构人员和虚构群编号。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = 'false' where key = 'auto_cancel_empty_seminar'");   // 本文件测的是别的；截止时自动取消另见 apply-deeplink.test.mjs
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
at('2026-11-30T10:00:00+08:00');
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const tick = () => call(null, 'select meeting_schedule_tick() k');
const live = () => call(null, 'select meeting_live_tick() k');
let seen = 0;
// 自上次取过之后新入队的消息
const fresh = async () => { const r = await q('select id, target, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
const texts = (rows, re) => rows.filter((r) => re.test(r.payload.text ?? ''));
let seq = 0;
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };

const D = await user('虚构主任', 'director'), O1 = await user('虚构组织甲'), O2 = await user('虚构组织乙'), M = await user('虚构成员'), H = await user('虚构人事'), P = await user('虚构汇报人');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [H]);
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1),('cog',$2)", [O1, O2]);
const CHAT = 'oc_democogchatxx', OTHER = 'oc_demoothergrpx';

// ---------- 群：定时任务存正则所在的群；研讨会的群由组织者或中心负责人选 ----------
await raises(/当前角色/, () => call(M, 'select feishu_chat_save($1::text::jsonb)', ['[]']));
assert.equal((await call(null, 'select feishu_chat_save($1::text::jsonb) k', [JSON.stringify([{ chat_id: CHAT, name: '虚构认知群' }, { chat_id: OTHER, name: '虚构别的群' }, { chat_id: 'bad', name: 'x' }])]))[0].k, 2); n++;
await raises(/组织者或中心负责人/, () => call(M, "select set_seminar_chat('cog',$1)", [CHAT]));
await raises(/组织者或中心负责人/, () => call(O1, "select set_seminar_chat('med',$1)", [CHAT]));
await raises(/正则不在这个群里/, () => call(O1, "select set_seminar_chat('cog','oc_demonotthere')"));
await call(O1, "select set_seminar_chat('cog',$1)", [CHAT]);
assert.equal((await call(M, "select chat_id, chat_name, has_chat from api.seminar where code='cog'"))[0].chat_id, null); n++;   // 群编号只给组织者看
assert.equal((await call(O2, "select chat_id from api.seminar where code='cog'"))[0].chat_id, CHAT); n++;
assert.equal((await call(M, 'select * from api.feishu_chat')).length, 0); n++;
assert.equal((await call(O1, 'select * from api.feishu_chat')).length, 2); n++;

// 上线保护：测试里把迁移时刻挪到早先，后面再单独测
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
// 中心日历的标题对照：预置核对过时间的四项，0260 起加上四个研讨会改名后的新名称，0324 起加上财务人事会议
const tmap = Object.fromEntries((await q('select pattern, kind, seminar from calendar_title_map')).map((x) => [x.pattern, x.seminar ?? x.kind]));
assert.deepEqual(tmap, { 'AI +金融项目会': 'fin', 'AI+医疗多模态': 'med', 'The Fin AI Webinar Series': 'lecture', '联席会议': 'council',
  '认知基础研讨会': 'cog', '人文社会研讨会': 'hum', '医疗研讨会': 'med', '金融研讨会': 'fin', '财务人事会议': 'finance' }); n++;
assert.deepEqual((await call(M, 'select code, on_calendar from api.seminar order by seq')).map((x) => [x.code, x.on_calendar]), [['cog', true], ['med', true], ['fin', true], ['hum', true]]); n++;

// ---------- 排期：只有组织者和中心负责人 ----------
const sched = (uid, sem, on, tm, mins, cfpOn, cfpTm, theme = null) =>
  call(uid, "select schedule_session('seminar',$1,$2::date,$3,$4,$5::date,$6,$7,null) id", [sem, on, tm, mins, cfpOn, cfpTm, theme]).then((r) => r[0].id);
await raises(/组织者/, () => sched(M, 'cog', '2026-12-03', '20:00', 90, '2026-12-02', '20:00'));
await raises(/组织者/, () => sched(O1, 'med', '2026-12-03', '20:00', 90, '2026-12-02', '20:00'));
await raises(/报告截止须早于/, () => sched(O1, 'cog', '2026-12-03', '20:00', 90, '2026-12-04', '18:00'));
await raises(/晚于现在/, () => sched(O1, 'cog', '2026-11-29', '19:00', 90, '2026-11-28', '18:00'));
const S1 = await sched(O1, 'cog', '2026-12-03', '20:00', 90, '2026-12-02', '20:00', '虚构主题');
await raises(/两小时内已排/, () => sched(O2, 'cog', '2026-12-03', '21:00', 60, '2026-12-02', '18:00'));
// 开会在 72 小时以后的，排期时不发征稿
let rows = await fresh();
assert.equal(texts(rows, /征稿/).length, 0); n++;
// 已不足 72 小时的当即发；中心负责人也能排；没选群的只发大群；征稿到截止不足 24 小时的不提醒
const S2 = await sched(D, 'med', '2026-12-02', '09:00', 60, '2026-12-01', '08:00');
rows = await fresh();
assert.deepEqual(texts(rows, /^研讨会征稿：/).map((r) => r.target), ['group']); n++;
const card2 = texts(rows, /^研讨会征稿：/)[0].payload.card;
assert.equal(card2.title, '医疗主题研讨会 · 征稿'); n++;
assert.deepEqual(card2.buttons.map((x) => [x.text, x.url]), [['提交报告申请', `#/iterate/apply/med/${S2}`]]); n++;   // 直达这一场（0275）
// 卡片不放空行（0254）：没填主题、说明的不放；还没有接收的报告，研讨会卡片不放这一块
assert.deepEqual(card2.fields.map((x) => x[0]), ['时间（北京时间）', '时长', '报告截止（北京时间）', '报告申请']); n++;
assert.equal(card2.fields[3][1], '点下方「提交报告申请」，选本期阶段稿（还没交的可以当场提交），截止 12月1日（周二）08:00'); n++;
assert.equal(card2.list, undefined); n++;
// 整理规则：空白的分项去掉；联席会议的空议程写一行淡色的「暂无已附议的议题」
const clean = async (c) => (await q('select session_card_clean($1::text::jsonb) c', [JSON.stringify(c)]))[0].c;
assert.deepEqual(await clean({ title: '联席会议 · 通知', fields: [['时长', '60 分钟'], ['说明', '  '], ['主题', null]], list: { title: '议程', items: [] } }),
  { title: '联席会议 · 通知', fields: [['时长', '60 分钟']], list: { title: '议程', items: ['暂无已附议的议题'], muted: true } }); n++;
assert.deepEqual(await clean({ title: '医疗主题研讨会 · 已开会，请签到', fields: [], list: { title: '今日议程', items: [] } }), { title: '医疗主题研讨会 · 已开会，请签到', fields: [] }); n++;   // 征稿只有「提交快照」一个按钮
// 72 小时内取消：通知同样的群；只有排期的岗位能取消
const S3 = await sched(D, 'hum', '2026-12-02', '19:00', 60, '2026-12-01', '18:00');
await fresh();
await raises(/排期的岗位/, () => call(M, 'select cancel_session($1,null)', [S3]));
await call(D, "select cancel_session($1,'虚构原因')", [S3]);
rows = await fresh();
assert.equal(texts(rows, /^研讨会取消：原定 12月2日（周三）19:00（北京时间）的「人文社会」主题研讨会取消。原因：虚构原因。/).length, 1); n++;
await raises(/不能再取消/, () => call(D, 'select cancel_session($1,null)', [S3]));
// 72 小时以外的排、改、取消都不发
const edit = (uid, id, on, tm, mins, cfpOn, cfpTm, theme = '虚构主题') => call(uid, 'select edit_session($1,$2::date,$3,$4,$5::date,$6,$7,null)', [id, on, tm, mins, cfpOn, cfpTm, theme]);
const S3b = await sched(D, 'hum', '2026-12-20', '19:00', 60, '2026-12-18', '18:00');
await edit(D, S3b, '2026-12-20', '20:00', 60, '2026-12-18', '18:00');
await call(D, 'select cancel_session($1,null)', [S3b]);
assert.equal((await fresh()).length, 0); n++;
await raises(/排期的岗位/, () => edit(M, S1, '2026-12-03', '20:00', 90, '2026-12-02', '20:00'));
await edit(O2, S1, '2026-12-03', '20:00', 90, '2026-12-02', '20:00');
assert.equal((await fresh()).length, 0); n++;
// 联席会议：中心助理或中心负责人排期；联席会议的群由中心负责人选
await raises(/中心助理/, () => call(M, "select schedule_session('council',null,'2026-12-04','15:00',60,null,null,null,null)"));
const C1 = (await call(D, "select schedule_session('council',null,'2026-12-04','15:00',60,null,null,null,null) id"))[0].id;
await raises(/中心负责人/, () => call(O1, 'select set_council_chat($1)', [OTHER]));
await call(D, 'select set_council_chat($1)', [OTHER]);
assert.equal((await call(D, 'select council_chat_name from api.center_calendar'))[0].council_chat_name, '虚构别的群'); n++;
const motion = (await q("insert into motion(category,title,body,proposer_id,threshold,ballot,status,seconded_at) values('research','虚构议题','虚构正文',$1,'majority','open','seconded',now()) returning id, seq", [M]))[0];
assert.equal((await fresh()).length, 0); n++;

// ---------- 征稿在开会前 72 小时发 ----------
at('2026-11-30T19:55:00+08:00'); await tick();
assert.equal(texts(await fresh(), /征稿/).length, 0); n++;
at('2026-11-30T20:00:00+08:00'); await tick(); await tick();
rows = await fresh();
assert.deepEqual(texts(rows, /^研讨会征稿：/).map((r) => r.target).sort(), [CHAT, 'group'].sort()); n++;
const cfp = texts(rows, /^研讨会征稿：/)[0].payload;
assert.match(cfp.text, /「认知基础」主题研讨会定于 12月3日（周四）20:00（北京时间）召开，时长 90 分钟。报告截止：12月2日（周三）20:00（北京时间）。主题：虚构主题。/); n++;
assert.match(cfp.text, /报告申请：点下方「提交报告申请」，选本期阶段稿（还没交的可以当场提交），截止 12月2日（周三）20:00。/); n++;
assert.equal(cfp.url, '#/seminar/cog'); n++;
assert.equal(cfp.card.title, '认知基础主题研讨会 · 征稿'); n++;
assert.deepEqual(cfp.card.fields.slice(0, 3), [['时间（北京时间）', '12月3日（周四）20:00'], ['时长', '90 分钟'], ['报告截止（北京时间）', '12月2日（周三）20:00']]); n++;

// ---------- 联席会议通知：开会前 72 小时只发联席会议群（0287），附议程 ----------
at('2026-12-01T15:00:00+08:00'); await tick(); await tick();
rows = await fresh();
const cn = texts(rows, /^联席会议通知：/);
assert.deepEqual(cn.map((r) => r.target), [OTHER]); n++;
assert.equal(cn[0].payload.card.title, '联席会议 · 通知'); n++;
assert.deepEqual(cn[0].payload.card.sections.map((x) => x.title), ['一、决议执行汇报（秘书岗）', '二、在线表决情况', '三、其他议程']); n++;   // 三部分议程（0317）
assert.deepEqual(cn[0].payload.card.sections[2].items, [`1. 第 ${motion.seq} 号议题「虚构议题」（过半数 · 记名）`]); n++;
assert.deepEqual(cn[0].payload.card.buttons.map((x) => x.text), ['查看议程']); n++;
assert.equal((await call(M, 'select agenda from api.meeting_session where id=$1', [C1]))[0].agenda[0].label, `第 ${motion.seq} 号「虚构议题」`); n++;

// ---------- 截止前约 24 小时提醒一次（征稿到截止超过 24 小时的） ----------
at('2026-12-01T19:00:00+08:00'); await tick();
assert.equal(texts(await fresh(), /征稿提醒/).length, 0); n++;
at('2026-12-01T20:00:00+08:00'); await tick();
rows = await fresh();
assert.deepEqual(texts(rows, /^研讨会征稿提醒：「认知基础」/).map((r) => r.target).sort(), [CHAT, 'group'].sort()); n++;
assert.equal(texts(rows, /「医疗」/).length, 0); n++;
await tick(); await tick();
assert.equal(texts(await fresh(), /征稿提醒/).length, 0); n++;

// ---------- 72 小时内改时间或截止：发更改通知 ----------
at('2026-12-01T21:00:00+08:00');
await edit(O2, S1, '2026-12-03', '20:00', 90, '2026-12-02', '21:00');
rows = await fresh();
assert.deepEqual(texts(rows, /^研讨会时间更改：「认知基础」主题研讨会改为 12月3日（周四）20:00（北京时间）召开.*报告截止 12月2日（周三）21:00.*原定 12月3日（周四）20:00 召开、12月2日（周三）20:00 截止/).map((r) => r.target).sort(), [CHAT, 'group'].sort()); n++;
at('2026-12-01T21:30:00+08:00'); await tick();
assert.equal(texts(await fresh(), /征稿提醒/).length, 0); n++;          // 改截止后距截止只剩 24 小时，不再提醒

// ---------- 议程：这个研讨会在开会那一期接收讨论的快照 ----------
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [P]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [P, topic]))[0].id;
const snap = (await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-11-23',1,'https://example.com/demo',$2) returning id", [unit, P]))[0].id;
await q('insert into snapshot_author(snapshot_id,user_id) values($1,$2)', [snap, P]);
const pitch = (await q("insert into snapshot_pitch(snapshot_id,seminar,status,format,minutes,decided_at) values($1,'cog','accepted','oral',10,now()) returning id", [snap]))[0].id;
const ag = (await call(M, 'select agenda from api.meeting_session where id=$1', [S1]))[0].agenda;
assert.deepEqual(ag.map((x) => [x.label, x.fmt]), [['虚构研究单元', '口头报告']]); n++;

// ---------- 周日讲座：人事岗按规则排，日历标出讲座 ----------
await raises(/人事岗/, () => call(M, "select save_meeting_series('lecture','2026-03-15','23:00',30,null,true)"));
await call(H, "select save_meeting_series('lecture','2026-03-15','23:00',30,null,true)");
const lec = await call(M, "select held_on::text d, starts_at from api.meeting_session where kind='lecture' order by held_on");
assert.deepEqual(lec.slice(0, 3).map((x) => x.d), ['2026-12-06', '2026-12-20', '2027-01-03']); n++;
const marks = await call(M, 'select held_on::text d, label from api.calendar_mark order by held_on, label');
assert.ok(marks.some((x) => x.d === '2026-12-06' && x.label === '讲座')); n++;
assert.ok(marks.some((x) => x.d === '2026-12-03' && x.label === '认知基础研讨会')); n++;
assert.ok(!marks.some((x) => x.d === '2026-12-02' && x.label === '人文社会研讨会')); n++;   // 取消的不标
assert.ok(marks.some((x) => x.d === '2026-12-04' && x.label === '联席会议')); n++;
// 改规则时间：没单独改过的各场跟着改
await call(H, "select save_meeting_series('lecture','2026-03-15','22:00',30,null,true)");
assert.equal((await q("select to_char(starts_at at time zone 'Asia/Shanghai','HH24:MI') t from meeting_session where kind='lecture' and held_on='2026-12-06'"))[0].t, '22:00'); n++;
await call(H, "select save_meeting_series('lecture','2026-03-15','23:00',30,null,true)");
assert.equal((await fresh()).length, 0); n++;                 // 72 小时以外的改动不发
await call(H, 'select cancel_session($1,null)', [(await q("select id from meeting_session where kind='lecture' and held_on='2027-01-03'"))[0].id]);
assert.equal((await fresh()).length, 0); n++;

// ---------- 到点自动开会（记在排期的人名下），重复跑不再开 ----------
at('2026-12-03T19:58:00+08:00'); await tick();
assert.equal((await q('select status from meeting_session where id=$1', [S1]))[0].status, 'scheduled'); n++;
at('2026-12-03T20:00:00+08:00'); await tick(); await tick();
const ev = await q("select e.id, e.recorded_by, e.code from attend_event e where e.kind='seminar' and e.seminar='cog'");
assert.equal(ev.length, 1); n++;
assert.equal(ev[0].recorded_by, O1); n++;
let s1 = (await q('select * from meeting_session where id=$1', [S1]))[0];
assert.equal(s1.status, 'open'); assert.equal(s1.event_id, ev[0].id); assert.equal(s1.auto_opened, true); n++;
// 签到通知：研讨会群和大群各一条，附现场页和议程，不含签到码；只发一次
await live(); await live();
rows = await fresh();
const sign = texts(rows, /^签到通知：/);
assert.deepEqual(sign.map((r) => r.target).sort(), [CHAT, 'group'].sort()); n++;
assert.equal(sign[0].payload.url, `#/live/${ev[0].id}`); n++;
assert.match(sign[0].payload.text, /今日议程：\n1\. 虚构研究单元（口头报告 10 分钟）/); n++;
assert.ok(!sign.some((r) => r.payload.text.includes(ev[0].code))); n++;
// 签到通知写明怎么签（#203，0271）：开着会议现场页满 10 分钟自动签到；签到码在共享屏幕第一页
assert.ok(sign.every((r) => r.payload.text.includes('打开正则的会议现场页满 10 分钟自动签到；也可以用共享屏幕第一页的签到码，在正则「我的待办」点「签到」输入'))); n++;
assert.ok(sign.every((r) => r.payload.card.fields.some((f) => f[0] === '签到' && f[1].startsWith('打开正则的会议现场页满 10 分钟自动签到；也可以用共享屏幕第一页的签到码')))); n++;
assert.ok(!sign.some((r) => JSON.stringify(r.payload).includes(ev[0].code))); n++;   // 卡片里也没有签到码
// 医疗那一场没人开过、时间已过：记为未开
assert.equal((await q('select status from meeting_session where id=$1', [S2]))[0].status, 'missed'); n++;

// ---------- 现场卡片：只发研讨会群；有变化、距上次至少一分钟才更新 ----------
const liveRows = () => q("select id, target, status, payload from feishu_outbox where payload ? 'live' order by id");
let lr = await liveRows();
assert.equal(lr.length, 1); assert.equal(lr[0].target, CHAT); n++;
assert.equal(lr[0].payload.live.cur.label, '虚构研究单元'); assert.equal(lr[0].payload.live.cur.phase, '报告'); assert.equal(lr[0].payload.live.cur.presenter, '虚构汇报人'); n++;
await q("insert into attend(event_id,user_id,status) values($1,$2,'present'),($1,$3,'present')", [ev[0].id, M, O2]);
at('2026-12-03T20:00:30+08:00'); await live();
lr = await liveRows();
assert.equal(lr.length, 1); assert.equal(lr[0].payload.live.present, 0); n++;            // 不到一分钟，不更新
at('2026-12-03T20:02:00+08:00'); await live();
lr = await liveRows();
assert.equal(lr.length, 1); assert.equal(lr[0].payload.live.present, 2); n++;            // 还没发出的那一条换成最新的
assert.deepEqual(lr[0].payload.live.queue, []); n++;                                    // 不再列发言顺序（0266 取消轮流点名）
await live(); assert.equal((await liveRows())[0].payload.live.present, 2); n++;
// 发出后记下消息编号；之后的更新原地改那一条
await q("update feishu_outbox set status='sent' where id=$1", [lr[0].id]);
await call(null, "select session_live_saved($1,'om_demo_live_1')", [S1]);
await q("insert into meeting_deck(event_id,pos) values($1, jsonb_build_object('key', 'queries:' || $2::text))", [ev[0].id, pitch]);   // 幻灯翻到质疑页（0266）
at('2026-12-03T20:04:00+08:00'); await live();
lr = await liveRows();
assert.equal(lr.length, 2); assert.equal(lr[1].payload.live_msg, 'om_demo_live_1'); assert.equal(lr[1].payload.live.cur.phase, '质疑'); n++;
await fresh();

// ---------- 超时自动散会；散会后卡片收尾、发散会小结，只一次 ----------
at('2026-12-03T22:29:00+08:00'); await tick();
assert.equal((await q('select ended_at from attend_event where id=$1', [ev[0].id]))[0].ended_at, null); n++;
at('2026-12-03T22:30:00+08:00'); await tick(); await tick();
s1 = (await q('select * from meeting_session where id=$1', [S1]))[0];
assert.equal(s1.status, 'done'); assert.equal(s1.auto_ended, true); n++;
assert.notEqual((await q('select ended_at from attend_event where id=$1', [ev[0].id]))[0].ended_at, null); n++;
await live(); await live();
rows = await fresh();
assert.deepEqual(texts(rows, /^研讨会散会：/).map((r) => r.target), [CHAT]); n++;
assert.match(texts(rows, /^研讨会散会：/)[0].payload.text, /出席 2 人/); n++;
lr = await liveRows();
assert.equal(lr.length, 2); assert.equal(lr[1].payload.live.ended, true); assert.equal(lr[1].payload.live_msg, 'om_demo_live_1'); n++;   // 没发出的那一条改成收尾

// ---------- 联席会议：到点自动开会，议题挂到这场会上；签到通知、现场卡片只发联席会议的群（0287） ----------
at('2026-12-04T15:00:00+08:00'); await tick(); await tick(); await live(); await live();
const cev = await q("select id, recorded_by from attend_event where kind='council'");
assert.equal(cev.length, 1); assert.equal(cev[0].recorded_by, D); n++;
assert.equal((await q('select meeting_id from motion where id=$1', [motion.id]))[0].meeting_id, cev[0].id); n++;
rows = await fresh();
const csign = texts(rows, /^签到通知：联席会议/);
assert.deepEqual(csign.map((r) => r.target), [OTHER]); n++;
assert.equal(csign[0].payload.card.title, '联席会议 · 已开会，请签到'); n++;
assert.deepEqual(csign[0].payload.card.buttons.map((x) => [x.text, x.url]), [['去签到', `#/live/${cev[0].id}`]]); n++;
const clive = rows.filter((r) => r.payload.live_session === C1);
assert.equal(clive.length, 1); assert.equal(clive[0].target, OTHER); assert.equal(clive[0].payload.live.cur.phase, '讨论'); n++;
at('2026-12-04T17:00:00+08:00'); await tick(); await live(); await live();
rows = await fresh();
assert.deepEqual(texts(rows, /^联席会议散会：/).map((r) => r.target), [OTHER]); n++;
assert.equal((await q('select status from meeting_session where id=$1', [C1]))[0].status, 'done'); n++;

// ---------- 讲座：前一天十点后发预告到大群，只一次；到点自动开会，签到通知只发大群 ----------
at('2026-12-05T09:50:00+08:00'); await tick();
assert.equal(texts(await fresh(), /讲座预告/).length, 0); n++;
at('2026-12-05T10:05:00+08:00'); await tick(); await tick();
rows = await fresh();
assert.deepEqual(texts(rows, /^讲座预告：周日讲座 12月6日（周日）23:00（北京时间）/).map((r) => r.target), ['group']); n++;
assert.deepEqual(texts(rows, /^讲座预告：/)[0].payload.card.buttons.map((x) => x.text), []); n++;
assert.deepEqual(texts(rows, /^讲座预告：/)[0].payload.card.fields.map((x) => x[0]), ['时间（北京时间）', '时长']); n++;   // 没有题目的不放「题目」
at('2026-12-06T23:00:00+08:00'); await tick(); await live();
const lev = await q("select recorded_by from attend_event where kind='lecture'");
assert.equal(lev.length, 1); assert.equal(lev[0].recorded_by, H); n++;
assert.deepEqual(texts(await fresh(), /^签到通知：周日讲座/).map((r) => r.target), ['group']); n++;
assert.equal((await liveRows()).filter((r) => /讲座/.test(r.payload.live.name)).length, 0); n++;
at('2026-12-07T00:31:00+08:00'); await tick();
assert.equal((await q("select status from meeting_session where kind='lecture' and held_on='2026-12-06'"))[0].status, 'done'); n++;

// ---------- 手动开会：前后两小时内有排期的挂上那一场；没有排期的照旧另开 ----------
at('2026-12-07T10:00:00+08:00');
const S4 = await sched(O1, 'cog', '2026-12-10', '19:00', 60, '2026-12-08', '18:00');
at('2026-12-10T18:00:00+08:00');
const man = (await call(O2, "select open_meeting('seminar','cog',null) id"))[0].id;
assert.equal((await q('select event_id, status from meeting_session where id=$1', [S4]))[0].event_id, man); n++;
assert.equal((await call(O1, "select open_meeting('seminar','cog',null) id"))[0].id, man); n++;      // 再点开会进同一场
at('2026-12-10T19:00:00+08:00'); await tick();
assert.equal((await q("select count(*)::int c from attend_event where kind='seminar' and seminar='cog' and ended_at is null"))[0].c, 1); n++;
await call(O1, 'select end_meeting($1)', [man]);                                                       // 组织者可以提前散会
assert.equal((await q('select status from meeting_session where id=$1', [S4]))[0].status, 'done'); n++;
const unsched = (await call(D, "select open_meeting('seminar','fin',null) id"))[0].id;
// 没有排期的（0381）：补建一场临时场次，签到通知、现场卡片照常
assert.deepEqual((await q('select source, status from meeting_session where event_id=$1', [unsched])).map((r) => [r.source, r.status]), [['adhoc', 'open']]); n++;
await call(D, 'select end_meeting($1)', [unsched]);

// ---------- 中心日历：正则排的写到日历（队列），日历上的读进正则 ----------
await call(D, "select set_center_calendar('demo-cal@group.calendar.feishu.cn')");
await call(D, "select save_calendar_title('虚构认知例会','seminar','cog')");
await call(D, "select save_calendar_title('虚构人文例会','seminar','hum')");
await fresh();
at('2026-12-11T10:00:00+08:00');
const S5 = await sched(O1, 'cog', '2026-12-13', '19:00', 60, '2026-12-12', '18:00');
assert.equal(texts(await fresh(), /^研讨会征稿：/).length, 0); n++;          // 等日历上的视频会议建好再发
await raises(/当前角色/, () => call(M, 'select * from calendar_push_todo()'));
await tick();                                                                  // 补写还没上日历的讲座
const todo = await call(null, 'select * from calendar_push_todo()');
const j5 = todo.find((x) => x.session_id === S5);
assert.equal(j5.act, 'upsert'); assert.equal(j5.summary, '认知基础主题研讨会'); assert.equal(j5.calendar_id, 'demo-cal@group.calendar.feishu.cn'); n++;
assert.equal(j5.owner_union_id, 'demo-open-2'); n++;                           // 没指定主持人的用排期的人
assert.ok(todo.some((x) => x.act === 'upsert' && /周日讲座/.test(x.summary))); n++;
for (const t of todo) await call(null, 'select calendar_push_done($1,true,null,$2,$3,$4,$5)', [t.job_id, `demo_evt_${t.session_id.slice(0, 8)}`, t.session_id === S5 ? 'https://vc.feishu.cn/j/123456789' : null, t.start_ts, t.end_ts]);
await tick();
rows = await fresh();
assert.match(texts(rows, /^研讨会征稿：/)[0].payload.text, /会议链接：https:\/\/vc\.feishu\.cn\/j\/123456789/); n++;
const E5 = `demo_evt_${S5.slice(0, 8)}`;
const pull = (items) => call(null, 'select * from calendar_pull_save($1::text::jsonb)', [JSON.stringify(items)]);
const ts = (iso) => Math.floor(Date.parse(iso) / 1000);
const lecIds = (await q("select cal_event_id, starts_at from meeting_session where kind='lecture' and cal_event_id is not null order by held_on")).map((x) => ({ id: x.cal_event_id, summary: '周日讲座', start: Math.floor(new Date(x.starts_at).getTime() / 1000), end: Math.floor(new Date(x.starts_at).getTime() / 1000) + 1800 }));
// 读回自己写的：没有变化，不发更改
await pull([{ id: E5, summary: '认知基础主题研讨会', start: ts('2026-12-13T19:00:00+08:00'), end: ts('2026-12-13T20:00:00+08:00') }, ...lecIds]);
assert.equal(texts(await fresh(), /更改/).length, 0); n++;
// 组织者在日历上把时间挪了：以日历为准，发更改通知；重复读不重复发
const moved = [{ id: E5, summary: '认知基础主题研讨会', start: ts('2026-12-13T20:00:00+08:00'), end: ts('2026-12-13T21:30:00+08:00') }, ...lecIds];
await pull(moved); await pull(moved);
assert.equal((await q("select to_char(starts_at at time zone 'Asia/Shanghai','HH24:MI') t, minutes from meeting_session where id=$1", [S5]))[0].t, '20:00'); n++;
assert.equal(texts(await fresh(), /^研讨会时间更改：/).length, 2); n++;
// 正则这边改了、还没写到日历时，读到的旧时间不覆盖
await edit(O1, S5, '2026-12-13', '19:30', 90, '2026-12-12', '18:00', null);
await pull(moved);
assert.equal((await q("select to_char(starts_at at time zone 'Asia/Shanghai','HH24:MI') t from meeting_session where id=$1", [S5]))[0].t, '19:30'); n++;
const pj = (await call(null, 'select * from calendar_push_todo()')).find((x) => x.session_id === S5);
assert.equal(pj.cal_event_id, E5); assert.equal(pj.own_event, true); n++;                 // 正则建的日程：改时连标题一起改
await call(null, 'select calendar_push_done($1,true,null,$2,null,$3,$4)', [pj.job_id, E5, pj.start_ts, pj.end_ts]);
await fresh();
// 日历上原有的每周例会（重复日程的每一次）：按对照表对上，新建；重复读不重复建；对照表外的不管
const weekly = [
  { id: 'demo_rec_med_1', summary: 'AI+医疗多模态', start: ts('2026-12-17T21:30:00+08:00'), end: ts('2026-12-17T22:30:00+08:00'), url: 'https://vc.feishu.cn/j/987654321' },
  { id: 'demo_rec_med_2', summary: 'AI+医疗多模态', start: ts('2026-12-24T21:30:00+08:00'), end: ts('2026-12-24T22:30:00+08:00') },
  { id: 'demo_rec_fin_1', summary: 'AI 金融项目会'.replace(' ', ' +'), start: ts('2026-12-18T20:00:00+08:00'), end: ts('2026-12-18T21:00:00+08:00') },
  { id: 'demo_rec_other', summary: '集群管理会议', start: ts('2026-12-16T10:00:00+08:00'), end: ts('2026-12-16T11:00:00+08:00') },
  { id: 'demo_rec_cog_1', summary: '虚构认知例会', start: ts('2026-12-24T17:00:00+08:00'), end: ts('2026-12-24T18:00:00+08:00') },
];
const pullAll = (extra = []) => pull([{ id: E5, summary: '认知基础主题研讨会', start: ts('2026-12-13T19:30:00+08:00'), end: ts('2026-12-13T21:00:00+08:00') }, ...lecIds, ...weekly, ...extra]);
await pullAll(); await pullAll();
const imp = await q("select seminar, source, cal_event_id, minutes, cal_url from meeting_session where source='calendar' order by cal_event_id");
assert.deepEqual(imp.map((x) => [x.cal_event_id, x.seminar]), [['demo_rec_cog_1', 'cog'], ['demo_rec_fin_1', 'fin'], ['demo_rec_med_1', 'med'], ['demo_rec_med_2', 'med']]); n++;
assert.equal((await q("select count(*)::int c from meeting_session where seminar='cog' and starts_at::date between '2026-12-12' and '2026-12-14' and status='scheduled'"))[0].c, 1); n++;   // 已对上的那一场不重复建
assert.equal(imp.find((x) => x.cal_event_id === 'demo_rec_med_1').minutes, 60); n++;
assert.equal((await q('select count(*)::int c from calendar_job where session_id in (select id from meeting_session where source=$1)', ['calendar']))[0].c, 0); n++;   // 日历上已有，不另建日程
// 正则排的一场落在日历上已有的那一次（定时任务先读日历、再写）：对上那一次，不另建日程
const S7 = await sched(O2, 'cog', '2026-12-31', '17:00', 60, '2026-12-29', '18:00');
await pullAll([{ id: 'demo_rec_cog_2', summary: '虚构认知例会', start: ts('2026-12-31T17:00:00+08:00'), end: ts('2026-12-31T18:00:00+08:00') }]);
assert.equal((await q('select cal_event_id from meeting_session where id=$1', [S7]))[0].cal_event_id, 'demo_rec_cog_2'); n++;
assert.equal((await q("select count(*)::int c from calendar_job where session_id=$1 and status='queued'", [S7]))[0].c, 0); n++;
// 读进来的例会也在开会前 72 小时才征稿，报告截止默认开会前 2 小时（0258）；读进来时不发
await tick();
assert.equal(texts(await fresh(), /^研讨会征稿：「(医疗|金融)」/).length, 0); n++;
at('2026-12-14T21:31:00+08:00'); await tick();
rows = await fresh();
assert.equal(texts(rows, /^研讨会征稿：「(医疗|金融)」/).length, 1); n++;   // 12-17 医疗；12-18 金融、12-24 医疗还早
assert.match(texts(rows, /^研讨会征稿：「医疗」/)[0].payload.text, /12月17日（周四）21:30.*报告截止：12月17日（周四）19:30.*会议链接：https:\/\/vc\.feishu\.cn\/j\/987654321/); n++;
assert.deepEqual(texts(rows, /^研讨会征稿：「医疗」/)[0].payload.card.buttons.map((x) => x.text), ['提交报告申请']); n++;
at('2026-12-15T20:01:00+08:00'); await tick();
assert.equal(texts(await fresh(), /^研讨会征稿：「金融」/).length, 1); n++;
// 日历上没有正则排的那一场的时间：在同一天、所对日程没读到的，当作改了时间对上（改了一次的例会）
const S6 = await sched(D, 'hum', '2026-12-22', '21:00', 60, '2026-12-20', '18:00');
const j6 = (await call(null, 'select * from calendar_push_todo()')).find((x) => x.session_id === S6);
await call(null, "select calendar_push_done($1,true,null,'demo_rec_hum_1',null,$2,$3)", [j6.job_id, j6.start_ts, j6.end_ts]);
await fresh();
await pullAll([{ id: 'demo_rec_hum_x', summary: '虚构人文例会', start: ts('2026-12-22T22:00:00+08:00'), end: ts('2026-12-22T23:00:00+08:00') }]);
const s6 = (await q("select cal_event_id, to_char(starts_at at time zone 'Asia/Shanghai','HH24:MI') t from meeting_session where id=$1", [S6]))[0];
assert.deepEqual([s6.cal_event_id, s6.t], ['demo_rec_hum_x', '22:00']); n++;
assert.equal((await q("select count(*)::int c from meeting_session where seminar='hum' and status='scheduled'"))[0].c, 1); n++;
// 日历上取消、删了的：取消对应的一场，发取消通知
await fresh();
const gone = await pull([{ id: E5, summary: '认知基础主题研讨会', start: ts('2026-12-13T19:30:00+08:00'), end: ts('2026-12-13T21:00:00+08:00') }, ...lecIds,
  ...weekly.filter((x) => x.id !== 'demo_rec_med_2' && x.id !== 'demo_rec_fin_1'), { ...weekly[2], status: 'cancelled' }, { id: 'demo_rec_cog_2', summary: '虚构认知例会', start: ts('2026-12-31T17:00:00+08:00'), end: ts('2026-12-31T18:00:00+08:00') }, { id: 'demo_rec_hum_x', summary: '虚构人文例会', start: ts('2026-12-22T22:00:00+08:00'), end: ts('2026-12-22T23:00:00+08:00') }]);
assert.equal((await q("select status from meeting_session where cal_event_id='demo_rec_fin_1' or (source='calendar' and seminar='fin')"))[0].status, 'cancelled'); n++;
assert.deepEqual(gone.map((x) => x.cal_event_id), ['demo_rec_med_2']); n++;            // 没读到的交定时任务去查
const med2 = (await q("select id from meeting_session where cal_event_id='demo_rec_med_2'"))[0].id;
await call(null, 'select calendar_event_gone($1)', [med2]);
assert.equal((await q('select status from meeting_session where id=$1', [med2]))[0].status, 'cancelled'); n++;
assert.equal(texts(await fresh(), /^研讨会取消：/).length, 0); n++;                    // 取消通知暂缓 30 分钟，日历上同一天重新出现的当作改期（0295）
at('2026-12-15T20:32:00+08:00'); await tick();
rows = await fresh();
assert.equal(texts(rows, /^研讨会取消：.*「金融」/).length, 1); n++;                   // 金融那一场发过征稿，取消要通知
assert.equal(texts(rows, /^研讨会取消：.*「医疗」/).length, 0); n++;                   // 12-24 那次还没征稿，不通知
// 正则取消的：日历上原有的例会（别人建的）不删，只取消正则这边（0381，与改期只动正则这边一致）
await call(O1, 'select cancel_session($1,null)', [S7]);
const d7 = (await call(null, 'select * from calendar_push_todo()')).find((x) => x.session_id === S7);
assert.equal(d7, undefined); n++;
assert.equal((await q('select status from meeting_session where id=$1', [S7]))[0].status, 'cancelled'); n++;
// 对照表由中心负责人维护
await raises(/中心负责人/, () => call(O1, "select save_calendar_title('虚构例会','seminar','cog')"));
await call(D, "select save_calendar_title('虚构例会','seminar','cog')");
assert.equal((await call(M, "select seminar from api.calendar_title where pattern='虚构例会'"))[0].seminar, 'cog'); n++;
// 主持人：中心负责人指定
await raises(/中心负责人/, () => call(O1, 'select set_calendar_vc_owner($1)', [O2]));
await call(D, 'select set_calendar_vc_owner($1)', [O2]);
assert.equal((await call(D, 'select vc_owner_name from api.center_calendar'))[0].vc_owner_name, '虚构组织乙'); n++;

// ---------- 上线保护：迁移后 30 分钟内开始的会不自动开、不发签到通知 ----------
const G = (await call(D, "select schedule_session('seminar','fin','2026-12-16','19:00',60,'2026-12-16','12:00',null,null) id"))[0].id;
await q("update path_param set value = to_jsonb('2026-12-16T19:10:00+08'::timestamptz) where key = 'schedule_live_from'");
at('2026-12-16T19:00:00+08:00'); await tick(); await live();
assert.equal((await q('select status, event_id from meeting_session where id=$1', [G]))[0].event_id, null); n++;
assert.equal(texts(await fresh(), /^签到通知：/).length, 0); n++;

// ---------- 报告截止默认开会前 2 小时（0258）；截止前约 24 小时提醒一次 ----------
await q("update path_param set value = 'null' where key = 'calendar_id'");
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
at('2026-12-20T10:00:00+08:00');
const S9 = (await call(D, "select schedule_session('seminar','hum','2027-01-05','19:00',60,null,null,null,null) id"))[0].id;
const bj2 = async (id) => (await q("select to_char(cfp_until at time zone 'Asia/Shanghai','MM-DD HH24:MI') c from meeting_session where id=$1", [id]))[0].c;
assert.equal(await bj2(S9), '01-05 17:00'); n++;                                                          // 空着的默认开会前 2 小时
await call(D, "select edit_session($1,'2027-01-05','20:00',60,null,null,null,null)", [S9]);
assert.equal(await bj2(S9), '01-05 18:00'); n++;                                                          // 改期时空着的同样
await fresh();
at('2027-01-02T20:00:00+08:00'); await tick();
rows = await fresh();
assert.match(texts(rows, /^研讨会征稿：「人文社会」/)[0].payload.text, /报告截止：1月5日（周二）18:00/); n++;   // 征稿仍在开会前 72 小时
at('2027-01-04T17:59:00+08:00'); await tick();
assert.equal(texts(await fresh(), /征稿提醒/).length, 0); n++;
at('2027-01-04T18:00:00+08:00'); await tick(); await tick();
assert.equal(texts(await fresh(), /^研讨会征稿提醒：「人文社会」/).length, 1); n++;                 // 截止前 24 小时（开会前 26 小时）提醒一次
// 补改：往后的研讨会里截止还是原来默认值（开会前 24 小时）的改为开会前 2 小时；组织者自己定的、已开过的不动；提醒过的不再提醒
const backfill = readFileSync('supabase/migrations/0258_cfp_two_hours.sql', 'utf8').match(/update meeting_session set cfp_until = starts_at - interval '2 hours'[^;]*;/)[0];
const mk = async (start, cfpHours, status = 'scheduled', reminded = false) => (await q(`insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,status,cfp_sent_at,remind_sent_at)
  values('seminar','fin',$1::timestamptz::date,$1::timestamptz,60,$1::timestamptz - make_interval(hours => $2),$3,now(),case when $4 then now() end) returning id`, [start, cfpHours, status, reminded]))[0].id;
const fut = new Date(Date.now() + 5 * 864e5).toISOString(), past = new Date(Date.now() - 2 * 864e5).toISOString();
const Bdef = await mk(fut, 24), Bown = await mk(new Date(Date.now() + 6 * 864e5).toISOString(), 30), Bpast = await mk(past, 24, 'missed'), Brem = await mk(new Date(Date.now() + 7 * 864e5).toISOString(), 24, 'scheduled', true);
await q(backfill);
const gap = async (id) => (await q("select extract(epoch from starts_at - cfp_until)/3600 h, remind_sent_at is not null r from meeting_session where id=$1", [id]))[0];
assert.deepEqual([(await gap(Bdef)).h, (await gap(Bown)).h, (await gap(Bpast)).h, (await gap(Brem)).h].map(Number), [2, 30, 24, 2]); n++;
assert.equal((await gap(Brem)).r, true); n++;                                                             // 提醒记录不清，不会再提醒

console.log(`seminar-schedule: ${n} assertions passed`);
