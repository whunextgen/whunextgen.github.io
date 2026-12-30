// 报告过的稿子还能改（0787，#100118）。只用虚构数据。核对：
//   一、报告以后还没开下一场：能交修改稿，编号、次数不变；已报告那一场的稿子、作者、PDF 保持当时的，再改也不动
//   二、会开着、这份稿在议程里：贴链接和从 Aldine 交都不能换；会收口以后可以
//   三、换下来的 PDF：报告当时用的不挪走、不清理；没报告过的那一版照常挪走
//   四、发币：换了人交修改稿，阶段稿和报告的币都不重发，报告的币归当时提交的人
//   五、飞书文档链接没换：重新导出；报告过的不能撤回；0787 可以重跑
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort(), sqlOf = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
const M = files.find((f) => f.startsWith('0787_')) ?? '0787';
for (const f of files) await db.exec(sqlOf(f));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, today = '2026-12-29', now = '2026-12-29T10:00:00+08';
const eq = (a, b, ...m) => { assert.deepEqual(a, b, ...m); n++; };
const at = (d, t = '10:00:00') => { today = d; now = `${d}T${t}+08`; };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today, now]);
const call = async (uid, sql, p = []) => { await ctx(uid); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); await ctx(null); } };
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, fn) => { let e = null; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当报错：${re}`); assert.match(e.message, re); n++; };
const user = async (name) => { const id = (await one('insert into app_user(name) values($1) returning id', [name])).id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const O = await user('虚构组织'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙');
await q("insert into seminar_organizer(seminar,user_id) values ('med',$1)", [O]);
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key in ('schedule_live_from','agenda_from')");
await q("update coin_task_setting set since = '2026-11-01T00:00:00+08'");
const T = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-R','虚构课题',$1,'big',true,false,'project') returning id", [O])).id;
const U = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-R-1','虚构单元',$1,'paper',$2,true,false,'project') returning id", [A, T])).id;
await q("insert into project_member(project_id,user_id,joined_on) values ($1,$2,'2026-11-01'),($1,$3,'2026-11-01')", [U, B, C]);
const sess = async (on) => (await one("insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,cfp_sent_at) values('seminar','med',$1,$2,$3,'2026-11-20T10:00:00+08') returning id", [on, `${on}T20:00:00+08`, `${on}T18:00:00+08`])).id;
const save = (u, link, authors, note = null) => val(u, 'select save_snapshot($1,$2,$3,$4)', [U, link, note, authors]);
const tick = () => call(null, 'select meeting_schedule_tick()');
const eventOf = async (s) => (await one('select event_id from meeting_session where id = $1', [s])).event_id;
const pitch = async (id) => (await call(A, 'select link, status, kept from api.snapshot_pitch where id = $1', [id]))[0];
const snap = async (u) => (await call(u, 'select id, seq, link, can_edit, in_meeting, authors from api.snapshot where project_id = $1', [U]))[0];
const pdfOf = (id) => val(B, 'select snapshot_pdf_file($1)', [id]);
const L = (k) => `https://demo.feishu.cn/docx/DemoReviseDoc${k}`;

// ---------- 一、11-26 报告，12-03 再报 ----------
const S1 = await sess('2026-11-26'), S2 = await sess('2026-12-03');
at('2026-11-25');
const sid = await save(A, L(1), [A], '第一版');
await q("update snapshot_pdf set status = 'done', file_token = 'DemoTokenV1', source = 'export' where snapshot_id = $1", [sid]);
const p1 = await val(A, 'select apply_submit($1,$2)', [S1, sid]);
await call(O, "select decide_pitch($1,true,null,'oral')", [p1]);
await call(A, 'select save_snapshot($1,$2,$3,$4)', [U, L(1), '第一版', [A]]);
eq((await pitch(p1)).kept, null, '还没报告过的，改稿不留存');
await q("update snapshot_pdf set status = 'done', file_token = 'DemoTokenV1', source = 'export' where snapshot_id = $1", [sid]);
at('2026-11-26', '20:00:00'); await tick();
eq((await snap(A)).in_meeting, true, '会开着');
await raises(/正在研讨会上用/, () => save(A, L(2), [B]));
await raises(/正在研讨会上用/, () => call(A, 'select * from aldine_snapshot_meta($1)', [U]));
await call(O, 'select close_pitch($1)', [p1]);
await raises(/正在研讨会上用/, () => save(A, L(2), [B]));      // 讨论完了、会还没收口
await call(null, 'select coin_task_tick()');
await q("update attend_event set ended_at = '2026-11-26T22:00:00+08' where id = $1", [await eventOf(S1)]);
eq([(await snap(A)).can_edit, (await snap(A)).in_meeting], [true, false], '会收口以后能改');
at('2026-11-28');
const p2 = await val(A, 'select apply_submit($1,$2)', [S2, sid]);
await raises(/撤回/, () => call(A, 'select withdraw_snapshot($1)', [sid]));
eq(await save(B, L(2), [B], '第二版'), sid, '还是同一份阶段稿');
let s = await snap(A);
eq([s.seq, s.link, s.authors.map((x) => x.name).sort()], [1, L(2), ['虚构乙', '虚构甲'].sort()], '现在的是新稿；报告过那一版的作者仍算这一期有改动');
eq((await one('select count(*)::int c from snapshot where project_id = $1', [U])).c, 1);
let k = await pitch(p1);
eq([k.link, k.kept.note, k.kept.submitted_by_name, k.kept.authors.map((x) => x.name), k.kept.pdf], [L(1), '第一版', '虚构甲', ['虚构甲'], true], '报告那一场保持当时的');
eq([(await pitch(p2)).link, (await pitch(p2)).kept], [L(2), null], '下一场用新稿');
eq([await pdfOf(p1), await pdfOf(p2), await pdfOf(sid)], ['DemoTokenV1', null, null], '新稿还在导出，报告当时的看得到');
const agenda = await val(O, 'select meeting_agenda($1)', [S1]);
assert.match(JSON.stringify(agenda), /"reporter":\s*"虚构甲"/); n++;
await save(C, L(3), [C], '第三版');
eq((await pitch(p1)).kept.note, '第一版', '再改一次，留存的不动');

// ---------- 三、PDF ----------
await q("update snapshot_pdf set status = 'done', file_token = 'DemoTokenV3', source = 'export' where snapshot_id = $1", [sid]);
eq([await pdfOf(p1), await pdfOf(p2)], ['DemoTokenV1', 'DemoTokenV3']);
await q("insert into snapshot_pdf_retire(file_token) values ('DemoTokenV1'),('DemoTokenOther')");
eq((await q('select file_token from snapshot_pdf_retire')).map((x) => x.file_token), ['DemoTokenOther'], '报告当时的不挪走');

// ---------- 五、同一个飞书链接重新导出 ----------
await save(A, L(3), [A], '第四版');
eq((await one('select status from snapshot_pdf where snapshot_id = $1', [sid])).status, 'queued', '链接没换也重新导出');

// ---------- 四、发币 ----------
await call(null, 'select coin_task_tick()'); await call(null, 'select coin_task_tick()');
const award = async (code, key) => (await q('select u.name from coin_task_award a join app_user u on u.id = a.user_id where a.code = $1 and a.source_key = $2 order by 1', [code, key])).map((x) => x.name);
eq([await award('oral', p1), (await award('snapshot', `${U}:2026-11-23`)).length], [['虚构甲'], 1], '只发一次，归当时提交的人');
await call(O, "select decide_pitch($1,true,null,'oral')", [p2]);
at('2026-12-03', '20:00:00'); await tick();
await raises(/正在研讨会上用/, () => save(A, L(5), [A]));
await save(A, L(3), [A], '第四版');                              // 会上还翻不了的：原链接再保存，重新导出
await q("update snapshot_pdf set status = 'done', file_token = 'DemoTokenV4', source = 'export' where snapshot_id = $1", [sid]);
await raises(/正在研讨会上用/, () => save(A, L(3), [A]));
await call(O, 'select close_pitch($1)', [p2]);
await q("update attend_event set ended_at = '2026-12-03T22:00:00+08' where id = $1", [await eventOf(S2)]);
at('2026-12-04'); await save(B, L(5), [B], '第五版');            // 还没跑发币就又换了人
await call(null, 'select coin_task_tick()');
eq([await award('oral', p2), (await award('snapshot', `${U}:2026-11-23`)).length], [['虚构甲'], 1], '第二场归第四版的提交人');
eq([(await pitch(p1)).link, (await pitch(p2)).link, (await snap(A)).link], [L(1), L(3), L(5)], '三版各归各');
eq((await q('select user_id from seminar_reporter($1)', [S2])).length >= 1, true);
await db.exec(sqlOf(M));
eq([(await pitch(p1)).link, (await pitch(p2)).kept.note], [L(1), '第四版'], '可以重跑');
await call(A, 'select 1');
await q('delete from snapshot_pitch where id = $1', [p1]);
eq((await q("select 1 from snapshot_pdf_retire where file_token = 'DemoTokenV1'")).length, 1, '报告没了，当时的 PDF 才挪走');

// ---------- 六、已接收的报告换成 Aldine 最新稿（会议页「更新到 Aldine 最新稿」）----------
await q('update snapshot_pdf set status = $2, file_token = $3 where snapshot_id = $1', [sid, 'done', 'DemoTokenV5']);
const S3 = await sess('2026-12-06');
const p3 = await val(B, 'select apply_submit($1,$2)', [S3, sid]);
await call(O, "select decide_pitch($1,true,null,'oral')", [p3]);
const ofAgenda = async (id) => (await val(C, 'select meeting_agenda($1)', [S3])).find((x) => x.pitch_id === id);
const v1 = (await ofAgenda(p3)).version_at, ald = (u, file, c) => val(u, 'select save_aldine_snapshot($1,$2,$3,$4,$5,$6,$7)', [U, 'demoald1', c.repeat(40), file, 1000, null, [u]]);
now = '2026-12-04T12:00:00+08';
assert.equal((await ald(C, 'DemoTokenA1', 'a')).id, sid); n++;
eq([await pdfOf(p3), (await ofAgenda(p3)).status, (await ofAgenda(p3)).version_at !== v1], ['DemoTokenA1', 'accepted', true], '接收过的报告直接换成新稿，不用再接收；交稿时间跟着变');
await raises(/只有研究单元的负责人和名单里的人/, () => ald(O, 'DemoTokenO1', 'b'));   // 主持人不能替别人换
// 过了这一期：再交是新的一份，原来的报告不变
await q('update meeting_session set held_on = $2, starts_at = $3 where id = $1', [S3, '2026-12-08', '2026-12-08T20:00:00+08']);
at('2026-12-07');
eq((await call(A, 'select can_edit from api.snapshot where id = $1', [sid]))[0].can_edit, false, '以前一期的不能改');
const sid2 = (await ald(A, 'DemoTokenA2', 'c')).id;
eq([sid2 === sid, await pdfOf(p3), await pdfOf(sid2)], [false, 'DemoTokenA1', 'DemoTokenA2'], '另成一份，已接收的报告仍放以前一期的稿');
console.log(`draft-after-report: ${n} ok`);
process.exit(0);
