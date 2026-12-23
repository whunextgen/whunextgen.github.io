// 徽章与称号（0625，docs/zhengze-badge-system.md）：个人九枚分阶、场次章、佩戴的称号、场次题字、研究单元的章、课题徽章墙。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const clock = { today: '2026-12-16', now: '2026-12-16T10:00:00+08:00' };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const ymd = (v) => v == null ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10);
const user = async (name, kind, role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind) values($1,$2,'active',$3)", [name, id, kind]);
  return id;
};
const D = await user('虚构中心负责人', 'teacher', 'director');
const A = await user('虚构博士甲', 'phd');
const B = await user('虚构博士乙', 'phd');
const C = await user('虚构硕士丙', 'master');
const mine = async (uid) => Object.fromEntries((await call(uid, 'select * from api.badge_mine order by seq')).map((r) => [r.code, { ...r, earned_on: ymd(r.earned_on) }]));

// ---------- 一、门槛表和空的徽章册 ----------
let t = await mine(A);
assert.deepEqual(Object.keys(t), ['draft', 'answer', 'four', 'steady', 'guide', 'lecture', 'seminar', 'speak', 'council'], '个人九枚，按顺序'); n++;
assert.deepEqual(Object.values(t).map((x) => [x.name, x.n, x.tier, x.next_need, x.earned_on]),
  [['入稿', 0, 0, 1, null], ['解惑', 0, 0, 1, null], ['四问', 0, 0, 1, null], ['守恒', 0, 0, 6, null], ['引路', 0, 0, 1, null],
   ['听讲', 0, 0, 5, null], ['研讨', 0, 0, 5, null], ['主讲', 0, 0, 1, null], ['议事', 0, 0, 6, null]], '都还没得，下一阶是一阶的门槛'); n++;
assert.equal(t.answer.t2, 10, '解惑二阶十条（应疑并进解惑，一阶从第一条起）'); n++;
assert.equal((await call(null, 'select count(*)::int c from api.badge_mine'))[0].c, 0, '未登录没有行'); n++;
await raises(/permission denied/, () => call(A, "update badge_tier set t1 = 2 where code = 'draft'"));
assert.equal((await one('select count(*)::int c from badge_tier')).c, 12, '门槛表：九枚个人、三枚研究单元分阶'); n++;

// ---------- 二、入稿、解惑、四问、引路 ----------
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,created_at) values('DEMO-T-01','虚构研究单元',$1,'paper',$2,true,false,'project','2026-09-01T10:00:00+08:00') returning id", [A, topic])).id;
const snapAt = async (u, per, seq, at, who) => {
  const id = (await one('insert into snapshot(project_id,period_start,seq,link,submitted_by,submitted_at) values($1,$2,$3,$4,$5,$6) returning id', [u, per, seq, `https://example.org/demo-${seq}`, who, at])).id;
  await q('insert into snapshot_author(snapshot_id,user_id) values($1,$2)', [id, who]);
  return id;
};
const s1 = await snapAt(unit, '2026-11-09', 1, '2026-11-12T23:30:00+08:00', A);
await db.exec('set session_replication_role = replica');
const entry = (uid, per, axis, at) => q('insert into nominal_entry(project_id,user_id,query_id,period_start,axis,coins,created_at) values ($1,$2,gen_random_uuid(),$3,$4,4,$5)', [unit, uid, per, axis, at]);
// 甲：十条，第十条 12-10；秋学期四问齐，第四问 12-03
const ax = ['li', 'li', 'ju', 'ti', 'li', 'yong', 'li', 'li', 'ju', 'li'];
for (let i = 0; i < 10; i++) await entry(A, '2026-11-23', ax[i], `2026-12-${String(i + 1).padStart(2, '0')}T09:00:00+08:00`);
const pa = (await one('select id from person where user_id = $1', [B])).id;
await q("insert into assessment(person_id,kind,period_start,status,mentor_id,decided_at) values($1,'ra','2026-06-22','passed',$2,'2026-06-30T23:30:00+08:00')", [pa, A]);
await db.exec('set session_replication_role = origin');
t = await mine(A);
assert.deepEqual([t.draft.n, t.draft.tier, t.draft.next_need, t.draft.earned_on], [1, 1, 10, '2026-11-12'], '入稿一阶：署名快照的提交日（北京时间）'); n++;
assert.deepEqual([t.answer.n, t.answer.tier, t.answer.next_need, t.answer.earned_on], [10, 2, 50, '2026-12-10'], '解惑二阶：第十条那天'); n++;
assert.deepEqual([t.four.n, t.four.tier, t.four.earned_on], [1, 1, '2026-12-06'], '四问一阶：一学期四问齐，第四问那天'); n++;
assert.deepEqual([t.guide.n, t.guide.tier, t.guide.earned_on], [1, 1, '2026-06-30'], '引路：所带的人通过考核'); n++;

// ---------- 三、讲座、研讨会、联席会议：到场、主讲、报告 ----------
const sess = async (kind, on, theme, seminar = null, status = 'done', speaker = null) => {
  const ev = (await one('insert into attend_event(kind,seminar,held_on,title,recorded_by) values($1,$2,$3,$4,$5) returning id', [kind === 'council' ? 'council' : kind, seminar, on, theme, D])).id;
  const st = `${on}T19:00:00+08:00`;
  const id = (await one(`insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,theme,status,event_id,speaker_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [kind, seminar, on, st, seminar ? `${on}T12:00:00+08:00` : null, theme, status, ev, speaker])).id;
  return { id, ev };
};
const present = (ev, uid, status = 'present') => q('insert into attend(event_id,user_id,status) values($1,$2,$3)', [ev, uid, status]);
const L = [];
for (const [i, th] of ['大模型的记忆机制', '可信评测的边界', '医学影像报告生成', '金融文本里的因果', '具身智能的任务基准', '长视频检索'].entries()) {
  L.push(await sess('lecture', `2026-${i < 3 ? '10' : '11'}-${String(4 + (i % 3) * 7).padStart(2, '0')}`, th, null, 'done', i === 4 ? A : null));
}
for (const x of L.slice(0, 5)) await present(x.ev, A);
// 第六讲没到场
await sess('lecture', '2026-12-27', '还没开的一讲', null, 'scheduled');
t = await mine(A);
assert.deepEqual([t.lecture.n, t.lecture.tier, t.lecture.next_need], [5, 1, 15], '听讲一阶：到场五场'); n++;
assert.deepEqual([t.speak.n, t.speak.tier], [1, 1], '主讲：讲座的主讲人'); n++;
let ev = await call(A, "select * from api.event_badge_mine where kind = 'lecture' order by held_on");
assert.equal(ev.length, 5, '场次章一场一枚，只有到场的；没到场的、还没开的不出现'); n++;
assert.deepEqual(ev.map((x) => x.no), [1, 2, 3, 4, 5], '第几讲按开过的讲座排'); n++;
assert.deepEqual(ev.map((x) => x.glyph), ['大', '可', '医', '金', '具'], '题字默认取题目里的第一个字（跳过虚词）'); n++;
assert.deepEqual(ev.map((x) => x.speaker), [false, false, false, false, true], '主讲人那一场是朱底版'); n++;
// 研讨会：到场两次，其中一次报告
await q("insert into seminar_organizer(seminar,user_id) values('cog',$1)", [C]);
const m1 = await sess('seminar', '2026-11-04', null, 'cog');
const m2 = await sess('seminar', '2026-12-02', '第六次', 'cog');
await present(m1.ev, A); await present(m2.ev, A); await present(m2.ev, B);
const s2 = await snapAt(unit, '2026-11-23', 2, '2026-11-30T10:00:00+08:00', A);
await q("insert into snapshot_pitch(snapshot_id,seminar,status,session_id,format) values($1,'cog','closed',$2,'oral')", [s2, m2.id]);
t = await mine(A);
assert.deepEqual([t.seminar.n, t.speak.n], [2, 2], '研讨两次；研讨会上报告记入主讲'); n++;
ev = await call(A, "select * from api.event_badge_mine where kind = 'seminar' order by held_on");
assert.deepEqual(ev.map((x) => [x.no, x.glyph, x.speaker, x.seminar_name]), [[1, '认', false, '认知基础'], [2, '认', true, '认知基础']], '研讨会第几次按各自的研讨会排；题字默认取研讨会名'); n++;
assert.deepEqual((await call(B, 'select speaker from api.event_badge_mine')).map((x) => x.speaker), [false], '乙只到场，不是报告人'); n++;
// 联席会议：只计入议事，不做一场一枚
await db.exec('alter table meeting_session disable trigger council_closed; alter table attend_event disable trigger council_closed');   // 以前开过的联席会议（0713 起不再新开）
for (let i = 0; i < 6; i++) { const c = await sess('council', `2026-0${3 + i}-10`, null); await present(c.ev, A); }
t = await mine(A);
assert.deepEqual([t.council.n, t.council.tier, t.council.earned_on], [6, 1, '2026-08-10'], '议事一阶：到场六次，第六次那天'); n++;
assert.equal((await call(A, "select count(*)::int c from api.event_badge_mine where kind not in ('lecture','seminar')"))[0].c, 0, '联席会议没有场次章'); n++;

// ---------- 四、题字 ----------
await raises(/排期的岗位/, () => call(A, 'select set_session_glyph($1,$2)', [m2.id, '知']));
await raises(/一个汉字/, () => call(C, 'select set_session_glyph($1,$2)', [m1.id, 'ab']));
await call(C, 'select set_session_glyph($1,$2)', [m1.id, '知']);
ev = await call(A, "select glyph from api.event_badge_mine where kind = 'seminar' order by held_on");
assert.deepEqual(ev.map((x) => x.glyph), ['知', '知'], '研讨会的组织者改了题字，后面各场沿用'); n++;
await call(D, 'select set_session_glyph($1,$2)', [L[0].id, '忆']);
assert.equal((await call(A, 'select glyph from api.event_badge_mine where session_id = $1', [L[0].id]))[0].glyph, '忆', '讲座题字由排期的岗位改'); n++;
await call(D, 'select set_session_glyph($1,null)', [L[0].id]);
assert.equal((await call(A, 'select glyph from api.event_badge_mine where session_id = $1', [L[0].id]))[0].glyph, '大', '清空即恢复默认'); n++;

// ---------- 五、佩戴的称号与可见范围 ----------
assert.equal((await call(B, 'select count(*)::int c from api.badge_mine'))[0].c, 9, '乙只读到本人的九行'); n++;
assert.ok((await call(B, 'select * from api.badge_mine')).every((r) => r.tier === 0 || r.code === 'seminar' || r.code === 'four'), '乙读到的是乙自己的'); n++;
let pt = Object.fromEntries((await call(B, 'select user_id, name, tier from api.person_title')).map((r) => [r.user_id, r]));
assert.deepEqual([pt[A].name, pt[A].tier], ['解惑', 2], '没设佩戴的，别人看到最近取得的一枚'); n++;
assert.equal(pt[C], undefined, '一枚都没得的不显示'); n++;
await raises(/本人已得/, () => call(A, 'select set_worn_badge($1)', ['steady']));
await raises(/本人已得/, () => call(A, 'select set_worn_badge($1)', ['push']));
await call(A, 'select set_worn_badge($1)', ['guide']);
pt = Object.fromEntries((await call(B, 'select user_id, name, tier from api.person_title')).map((r) => [r.user_id, r]));
assert.equal(pt[A].name, '引路', '佩戴后别人看到佩戴的'); n++;
assert.deepEqual((await call(A, 'select code from api.badge_mine where worn')).map((r) => r.code), ['guide'], '本人的徽章册标出佩戴的一枚'); n++;
assert.deepEqual(Object.keys((await call(B, 'select * from api.person_title limit 1'))[0]).sort(), ['code', 'name', 'tier', 'user_id'], '别人只读得到称号，读不到计数和日期'); n++;
assert.deepEqual((await call(B, 'select user_id from api.person_attr')).map((r) => r.user_id), [B], '声望只给本人：乙读不到别人的声望和称号'); n++;
assert.equal((await call(null, 'select count(*)::int c from api.person_attr'))[0].c, 0, '未登录读不到声望'); n++;
assert.ok((await call(D, 'select user_id from api.person_attr')).length >= 4, '中心负责人照惯例看全部'); n++;
await call(A, 'select set_worn_badge(null)');
assert.equal((await call(A, 'select count(*)::int c from api.badge_mine where worn'))[0].c, 0, '取消佩戴'); n++;

// ---------- 五之二、待办去重：办理中的任务只列一条 ----------
const tk = (await one("insert into task(title,assignee,due_date,created_by) values('执行虚构决议',$1,'2026-12-30',$2) returning id", [B, D])).id;
let tds = (await call(B, 'select kind, title from api.my_todo where obj_id = $1', [tk]));
assert.deepEqual(tds.map((r) => r.kind), ['task'], '办理中的任务在待办里只有一行（原来 task、f_task 各一行）'); n++;
await q("update task set status = 'returned' where id = $1", [tk]);
tds = (await call(B, 'select kind from api.my_todo where obj_id = $1', [tk]));
assert.deepEqual(tds.map((r) => r.kind), ['f_task_returned'], '退回重办的照旧列'); n++;

// ---------- 六、研究单元 ----------
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-09-01')", [unit, B]);
const ms = (kind, on, relation = 'self') => q('insert into milestone(project_id,kind,on_date,relation) values($1,$2,$3,$4)', [unit, kind, on, relation]);
await ms('kickoff', '2026-09-03'); await ms('submit', '2026-10-01'); await ms('submit', '2026-11-01'); await ms('submit', '2026-12-01'); await ms('submit', '2025-05-01', 'prior');
await ms('accept', '2026-12-10');
await q("insert into outcome(project_id,level,link,submitted_by,checked_by,checked_at) values($1,1,'https://example.org/demo-o1',$2,$3,'2026-12-14T09:00:00+08:00')", [unit, A, D]);
await q("insert into outcome(project_id,level,link,submitted_by,checked_by,checked_at,rejected) values($1,2,'https://example.org/demo-o2',$2,$3,'2026-12-15T09:00:00+08:00',true)", [unit, A, D]);
await q('update project set thesis = true where id = $1', [unit]);
const ub = async (uid) => Object.fromEntries((await call(uid, 'select * from api.unit_badge where project_id = $1 order by seq', [unit])).map((r) => [r.code, { ...r, earned_on: ymd(r.earned_on) }]));
let u = await ub(C);
assert.deepEqual(Object.keys(u), ['found', 'push', 'submit', 'accept', 'publish', 'o1', 'o2', 'o3', 'o4', 'close'], '研究单元十枚，单元页对能看单元的人都可见'); n++;
assert.deepEqual([u.found.tier, u.found.ch, u.found.earned_on], [1, '立', '2026-09-03'], '立项：进行中，取开题那天'); n++;
assert.deepEqual([u.submit.n, u.submit.tier, u.submit.next_need, u.submit.earned_on], [3, 2, 6, '2026-12-01'], '投稿二阶：三次（之前的投稿不算），第三次那天'); n++;
assert.deepEqual([u.accept.tier, u.publish.tier], [1, 0], '录用一阶；还没发表'); n++;
assert.deepEqual([u.o1.tier, u.o1.rings, u.o1.earned_on, u.o2.tier], [1, 1, '2026-12-14', 0], '成果一级核对通过即得；被退回的二级不发'); n++;
assert.deepEqual([u.close.tier, u.found.thesis], [0, true], '还没收官；毕业论文单元带「论」角标'); n++;
assert.deepEqual([u.push.tier, u.push.next_need], [0, 3], '推进还没有连续三期，未得的灰章带下一阶门槛'); n++;
const um = async (uid) => (await call(uid, 'select code from api.unit_badge_mine where project_id = $1 order by seq', [unit])).map((r) => r.code);
assert.deepEqual(await um(A), ['found', 'submit', 'accept', 'o1'], '负责人的徽章册收已得的章'); n++;
assert.deepEqual(await um(B), ['found', 'submit', 'accept', 'o1'], '名单内合作者也收'); n++;
assert.deepEqual(await um(C), [], '不在名单的不收'); n++;
await q("update project set active = false where id = $1", [unit]);
u = await ub(A);
assert.equal(u.close.tier, 1, '收官：单元结束，且至少有一级成果'); n++;
await q("update project set active = true where id = $1", [unit]);
const applying = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-02','虚构申请中单元',$1,'paper',$2,true,true,'project') returning id", [B, topic])).id;
assert.equal((await call(B, 'select count(*)::int c from api.unit_badge where project_id = $1', [applying]))[0].c, 0, '申请中的单元没有徽章'); n++;

// ---------- 七、课题徽章墙与年章 ----------
const tb = await call(D, 'select * from api.topic_badge where topic_id = $1 order by year', [topic]);
assert.deepEqual(tb.map((r) => [r.year, r.submits, r.accepts, r.founds, r.top_level, r.year_done]), [[2026, 1, 0, 1, null, true], [2027, 2, 1, 0, 1, false]],
  '按中心年度（11 月起，以结束那年命名）汇总：2026 年度已结束、没有成果不发年章；2027 年度进行中'); n++;

// ---------- 八、旧称号视图仍可用 ----------
assert.ok((await call(A, 'select name from api.title_mine where earned')).some((r) => r.name === '入稿'), '旧的 api.title_mine 保留兼容'); n++;

console.log(`badges: ${n} 项通过`);
