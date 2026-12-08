// 会议幻灯（0266）：质疑卡（可不归类、带页码）、整理（改归类、合并、删、当场回应）、结束讨论默认记入、幻灯位置、报告材料、快照 PDF。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-30',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const userAccount = async (name) => (await q("insert into app_user(name) values($1) returning id", [name]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const O = await user('虚构组织'), P = await user('虚构汇报人'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙'), X = await user('虚构旁人');
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1)", [O]);
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [P]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [P, topic]))[0].id;
const snap = (await call(P, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoDocToken123') id", [unit]))[0].id;
// 交快照即排上导出 PDF
assert.deepEqual(Object.values((await q('select status, link from snapshot_pdf where snapshot_id=$1', [snap]))[0]), ['queued', 'https://demo.feishu.cn/docx/DemoDocToken123']); n++;
const pitch = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','pending') returning id", [snap]))[0].id;

// 报告材料：接收以前报告人不能传；组织者随时；旁人不能
const can = (uid) => call(uid, 'select material_can_upload($1) c', [pitch]).then((r) => r[0].c);
assert.deepEqual([await can(P), await can(O), await can(X)], [false, true, false]); n++;
await call(O, "select decide_pitch($1, true, null, 'oral')", [pitch]);
assert.deepEqual([await can(P), await can(X)], [true, false]); n++;
// 存的是飞书云空间的文件 token（0267）
await raises(/报告人|组织者/, () => call(X, "select material_save($1,'DemoFileTok01','报告.pdf','pdf',1000)", [pitch]));
await raises(/文件不对/, () => call(P, "select material_save($1,'material/x/y.pdf','报告.pdf','pdf',1000)", [pitch]));
assert.equal((await call(P, "select material_save($1,'DemoFileTok01','报告.pdf','pdf',1000) o", [pitch]))[0].o, null); n++;
assert.equal((await call(O, "select material_save($1,'DemoFileTok02','新报告.pptx','pptx',2000) o", [pitch]))[0].o, 'DemoFileTok01'); n++;   // 换掉的旧文件交接口层挪到「已替换」
assert.equal((await call(O, "select material_save($1,'DemoFileTok02','新报告.pptx','pptx',2000) o", [pitch]))[0].o, null); n++;           // 同一个文件不算换掉
assert.deepEqual(Object.values((await call(X, 'select * from material_file($1)', [pitch]))[0]), ['DemoFileTok02', '新报告.pptx', 'pptx']); n++;
// 上传前取起名要的：研究单元或报告人、题目、第几次快照、哪一期
const um = (await call(X, 'select * from material_upload_meta($1)', [pitch]))[0];
assert.deepEqual([um.can_upload, um.label, um.title, um.seq], [false, '虚构研究单元', null, 1]); n++;
assert.equal((await call(O, 'select can_upload from material_upload_meta($1)', [pitch]))[0].can_upload, true); n++;
const pm = (await call(X, 'select * from api.pitch_material where pitch_id=$1', [pitch]))[0];
assert.ok(pm.name === '新报告.pptx' && pm.can_upload === false && !('path' in pm)); n++;

// 质疑卡：可以不归类，带页码
await raises(/归类不对/, () => call(A, "select submit_query_card($1,'xx','虚构质疑',3)", [pitch]));
const c1 = (await call(A, "select submit_query_card($1,null,'为什么这个问题重要',3) id", [pitch]))[0].id;
const c2 = (await call(B, "select submit_query_card($1,'ju','证据不足',5) id", [pitch]))[0].id;
const c3 = (await call(C, "select submit_query_card($1,null,'证据似乎不够',5) id", [pitch]))[0].id;
const c4 = (await call(C, "select submit_query_card($1,'yong','对谁有用',7) id", [pitch]))[0].id;
const c5 = (await call(A, "select submit_query_card($1,null,'没归类的一条',9) id", [pitch]))[0].id;
for (const [k, id] of [c1, c2, c3, c4, c5].entries()) await q("update query_draft set created_at = timestamptz '2026-11-30T10:00:00+08' + make_interval(mins => $2) where id = $1", [id, k]);   // 先后有别
let mine = await call(A, 'select id, page, axis from api.query_draft order by created_at');
assert.deepEqual(mine.map((x) => [x.page, x.axis]), [[3, null], [9, null]]); n++;                   // 本人只看到自己的
assert.equal((await call(X, 'select cards from api.pitch_card_count where pitch_id=$1', [pitch]))[0].cards, 5); n++;   // 投屏只给条数
// 模型建议归类（定时任务）
await raises(/当前角色/, () => call(O, 'select * from drafts_to_suggest()'));
assert.equal((await call(null, 'select * from drafts_to_suggest()')).length, 3); n++;
await call(null, "select draft_suggest($1,'li')", [c1]);
// 整理：只由组织者
await raises(/组织者/, () => call(A, "select draft_set_axis($1,'ti')", [c3]));
await call(O, "select draft_set_axis($1,'ju')", [c3]);
// 合并：留 c3 的文字，记在最先提的人（乙，c2 先提）名下；丙记在卡片上
await call(O, 'select draft_merge($1,$2)', [c3, [c2]]);
const kept = (await call(O, 'select author_id, status, axis, merged_names from api.query_draft where id=$1', [c3]))[0];
assert.deepEqual([kept.author_id, kept.status, kept.axis, kept.merged_names], [B, 'pending', 'ju', ['虚构丙']]); n++;
assert.equal((await call(O, 'select status from api.query_draft where id=$1', [c2]))[0].status, 'merged'); n++;
await call(O, 'select draft_delete($1)', [c4]);
await call(O, "select draft_mark($1,'live')", [c1]);
await raises(/两种/, () => call(O, "select draft_mark($1,'xx')", [c3]));

// 结束讨论：剩下的卡默认记入（模型建议的归类也算）；当场回应的另记；没归类的留着
await call(O, 'select close_pitch($1)', [pitch]);
const qs = await q('select body, axis, raised_by, answered_on_site from query where pitch_id=$1 order by recorded_at, body', [pitch]);
assert.deepEqual(qs.map((x) => [x.body, x.axis, x.raised_by, x.answered_on_site]).sort(), [
  ['为什么这个问题重要', 'li', A, true], ['证据似乎不够', 'ju', B, false]].sort()); n++;
const left = await call(O, 'select id, status from api.query_draft where pitch_id=$1 order by created_at', [pitch]);
assert.deepEqual(left.map((x) => x.status), ['accepted', 'merged', 'accepted', 'dropped', 'pending']); n++;
// 没归类的：归类后七天内仍可记入
await raises(/理、据、体、用/, () => call(O, 'select accept_query_draft($1,true)', [c5]));
await q("update query_draft set axis = 'ti' where id = $1", [c5]);
await call(O, 'select accept_query_draft($1,true)', [c5]);
assert.equal((await q('select raised_by from query where body = $1', ['没归类的一条']))[0].raised_by, A); n++;

// 幻灯位置：开会的人翻页，登录的人都读得到
const ev = (await call(O, "select open_meeting('seminar','cog',null) id"))[0].id;
await raises(/开会的人/, () => call(A, "select deck_set($1,'{\"key\":\"agenda\"}'::jsonb)", [ev]));
await call(O, "select deck_set($1,'{\"key\":\"pages:x\",\"page\":3}'::jsonb)", [ev]);
assert.deepEqual((await call(A, 'select pos from api.meeting_deck where event_id=$1', [ev]))[0].pos, { key: 'pages:x', page: 3 }); n++;
await raises(/位置不对/, () => call(O, "select deck_set($1,'[1]'::jsonb)", [ev]));

// 研讨会群的现场卡片跟着幻灯：正在讲的那一份、阶段按页
const unit2 = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-2','虚构第二单元',$1,'paper',$2,true,false,'project') returning id", [P, topic]))[0].id;
const snap2 = (await call(P, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoDocToken789') id", [unit2]))[0].id;
const pitch2 = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','pending') returning id", [snap2]))[0].id;
await call(O, "select decide_pitch($1, true, null, 'oral')", [pitch2]);
let ses = (await q('select id from meeting_session where event_id=$1', [ev]))[0]?.id;
if (!ses) ses = (await q("insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,minutes,status,event_id) values('seminar','cog','2026-11-30','2026-11-30T20:00:00+08','2026-11-30T18:00:00+08',120,'open',$1) returning id", [ev]))[0].id;
await call(O, 'select deck_set($1,$2::jsonb)', [ev, JSON.stringify({ key: `pages:${pitch2}`, page: 2 })]);
let st = (await q('select session_live_state($1) s', [ses]))[0].s;
assert.deepEqual([st.cur.label, st.cur.phase, st.queue], ['虚构第二单元', '报告', []]); n++;
await call(A, "select submit_query_card($1,null,'第二份的质疑',2)", [pitch2]);
await call(O, 'select deck_set($1,$2::jsonb)', [ev, JSON.stringify({ key: `queries:${pitch2}` })]);
st = (await q('select session_live_state($1) s', [ses]))[0].s;
assert.deepEqual([st.cur.phase, st.cur.queries], ['质疑', 1]); n++;

// 快照 PDF：定时任务取、存；没开放阅读的标出来；导出成了给下载位置
await raises(/当前角色/, () => call(A, 'select * from snapshot_pdf_todo()'));
const t = await call(null, 'select * from snapshot_pdf_todo()');
assert.ok(t.some((x) => x.snapshot_id === snap && x.label === '虚构研究单元' && x.seq === 1 && x.period_start)); n++;   // 带上起名要的
assert.ok(t.some((x) => x.snapshot_id === snap)); n++;
await call(null, "select snapshot_pdf_save($1,'failed',null,'DemoDocToken123','docx',null,'正则读不到这份文档（飞书返回 1069902）',true)", [snap]);
assert.deepEqual(Object.values((await call(P, 'select status, perm_denied, ready from api.snapshot_pdf where snapshot_id=$1', [snap]))[0]), ['failed', true, false]); n++;
// 开放阅读后原样重新保存快照，重新排；正在导出的，原样保存不打断
const st2 = async () => (await q('select status from snapshot_pdf where snapshot_id=$1', [snap2]))[0].status;
await call(null, "select snapshot_pdf_save($1,'failed',null,null,null,null,'读不到',true)", [snap2]);
await call(P, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoDocToken789')", [unit2]);
assert.equal(await st2(), 'queued'); n++;
await call(null, "select snapshot_pdf_save($1,'running','tk',null,null,null,null,false)", [snap2]);
await call(P, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoDocToken789')", [unit2]);
assert.equal(await st2(), 'running'); n++;
await q("update snapshot set link = 'https://demo.feishu.cn/docx/DemoDocToken456' where id = $1", [snap]);   // 改链接重新排
assert.equal((await q('select status, perm_denied from snapshot_pdf where snapshot_id=$1', [snap]))[0].status, 'queued'); n++;
await call(null, 'select * from snapshot_pdf_todo()');
await raises(/文件不对/, () => call(null, "select snapshot_pdf_save($1,'done',null,null,null,'snapshot/x.pdf',null,false)", [snap]));
assert.equal((await call(null, "select snapshot_pdf_save($1,'done',null,null,null,'DemoPdfTok001',null,false) o", [snap]))[0].o, null); n++;
assert.equal((await call(X, 'select snapshot_pdf_file($1) p', [snap]))[0].p, 'DemoPdfTok001'); n++;
assert.equal((await call(null, "select snapshot_pdf_save($1,'done',null,null,null,'DemoPdfTok002',null,false) o", [snap]))[0].o, 'DemoPdfTok001'); n++;   // 重新导出的，旧文件交接口层挪走

// 云空间的文件夹：只由定时任务和接口层（系统身份）记；同时建的以先记下的为准；被删了的忘掉
await raises(/当前角色/, () => call(O, "select drive_folder_claim('drive_root','DemoFolder01')"));
await raises(/文件夹不对/, () => call(null, "select drive_folder_claim('daily_from','DemoFolder01')"));
assert.equal((await call(null, "select drive_folder_claim('drive_root','DemoFolder01') t"))[0].t, 'DemoFolder01'); n++;
assert.equal((await call(null, "select drive_folder_claim('drive_root','DemoFolder02') t"))[0].t, 'DemoFolder01'); n++;
assert.equal((await call(null, "select drive_folder_claim('drive_folder:2026-11-23','DemoFolder03') t"))[0].t, 'DemoFolder03'); n++;
assert.equal((await call(null, "select drive_folder_get('drive_folder:2026-11-23') t"))[0].t, 'DemoFolder03'); n++;
assert.equal((await call(null, "select drive_folder_get('daily_from') t"))[0].t, null); n++;           // 别的参数读不到
await call(null, "select drive_folder_forget('drive_root','DemoFolder02')");                             // 不是记下的那个，不动
assert.equal((await call(null, "select drive_folder_get('drive_root') t"))[0].t, 'DemoFolder01'); n++;
await call(null, "select drive_folder_forget('drive_root','DemoFolder01')");
assert.equal((await call(null, "select drive_folder_get('drive_root') t"))[0].t, null); n++;
console.log(`meeting-deck: ${n} assertions passed`);
