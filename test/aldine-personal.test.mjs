// 本人稿件、报告申请里的当场提交从 Aldine 交阶段稿（0294）：谁能交、记下什么、改回贴链接、当场提交连同报告申请一个事务。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, now = '2026-12-02T10:00:00+08';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-02',false), set_config('app.now',$2,false)", [uid || '', now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let seq = 0;
const user = async (name) => (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, 'member', `on_demoald${String(++seq).padStart(4, '0')}`]))[0].id;
const P = await user('虚构课题负责人'), A = await user('虚构甲'), B = await user('虚构乙'), X = await user('虚构旁人');
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [P]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [P, topic]))[0].id;
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit, B]);
const per = String((await q("select token_period('2026-12-02'::date) d"))[0].d);
const H1 = 'a'.repeat(40), H2 = 'b'.repeat(40), H3 = 'c'.repeat(40);
const savePer = (uid, o = {}) => val(uid, 'select save_aldine_personal_snapshot($1,$2,$3,$4,$5,$6,$7)',
  [o.topic ?? topic, o.title ?? '综述', o.aldine ?? 'demoproj11', o.commit ?? H1, o.file ?? 'DemoPdfTok11', o.size ?? 4096, o.note ?? null]);
const snap = async (sid) => (await q('select seq, person_id, title, link, aldine_project, aldine_commit from snapshot where id = $1', [sid]))[0];
const pdf = async (sid) => (await q('select status, file_token, link from snapshot_pdf where snapshot_id = $1', [sid]))[0];

// ---------- 一、本人稿件：上传之前的检查和起名 ----------
assert.deepEqual(Object.values((await call(A, 'select * from aldine_personal_meta($1,$2)', [topic, ' 综述 ']))[0]).map(String), ['虚构甲', '综述', '1', per]); n++;
await raises(/请先登录/, () => call(null, 'select * from aldine_personal_meta($1,$2)', [topic, '综述']));
await raises(/已立项的课题/, () => call(A, 'select * from aldine_personal_meta($1,$2)', [unit, '综述']));
await raises(/哪一项成果/, () => call(A, 'select * from aldine_personal_meta($1,$2)', [topic, '']));
await raises(/哪一项成果/, () => call(A, 'select * from aldine_personal_meta($1,$2)', [topic, '字'.repeat(61)]));

// ---------- 二、本人稿件：存，只有本人一个作者；飞书导出队列不碰它 ----------
await raises(/版本号/, () => savePer(A, { commit: 'abc' }));
await raises(/项目编号/, () => savePer(A, { aldine: '../x' }));
await raises(/文件不对/, () => savePer(A, { file: 'a/b.pdf' }));
await raises(/50MB/, () => savePer(A, { size: 51 * 1024 * 1024 }));
await raises(/已立项的课题/, () => savePer(A, { topic: unit }));
const r1 = await savePer(A, { note: '虚构的本期改动' });
assert.equal(r1.old, null); n++;
const ps = r1.id;
assert.deepEqual(await snap(ps), { seq: 1, person_id: A, title: '综述', link: 'https://clain-finance.pages.dev/nas/aldine/p/demoproj11', aldine_project: 'demoproj11', aldine_commit: H1 }); n++;
assert.deepEqual(await pdf(ps), { status: 'done', file_token: 'DemoPdfTok11', link: 'https://clain-finance.pages.dev/nas/aldine/p/demoproj11' }); n++;
assert.deepEqual((await q('select user_id from snapshot_author where snapshot_id = $1', [ps])).map((r) => r.user_id), [A]); n++;
// 视图带上 Aldine 项目和版本号；全中心可见、只有本人能改；PDF 登录即可读
const v = (await call(X, 'select aldine_project, aldine_commit, can_edit from api.snapshot where id = $1', [ps]))[0];
assert.deepEqual(v, { aldine_project: 'demoproj11', aldine_commit: H1, can_edit: false }); n++;
assert.equal((await call(A, 'select can_edit from api.snapshot where id = $1', [ps]))[0].can_edit, true); n++;
assert.equal(await val(X, 'select snapshot_pdf_file($1)', [ps]), 'DemoPdfTok11'); n++;

// 再交：换新版本号和 PDF，返回旧的；第几次不变
const r2 = await savePer(A, { commit: H2, file: 'DemoPdfTok12', title: '综述（修订）' });
assert.deepEqual([r2.id, r2.old], [ps, 'DemoPdfTok11']); n++;
assert.deepEqual([(await snap(ps)).seq, (await snap(ps)).title, (await snap(ps)).aldine_commit], [1, '综述（修订）', H2]); n++;
// 别人不能替本人交：B 交的是 B 自己的一份
const rb = await savePer(B, { file: 'DemoPdfTok13' });
assert.notEqual(rb.id, ps); n++;
assert.equal((await snap(rb.id)).person_id, B); n++;
// 改回贴链接：清掉 Aldine 项目和版本号，进飞书导出队列
await call(A, "select save_personal_snapshot($1,'综述','https://demo.feishu.cn/docx/DemoAldPer1',null)", [topic]);
assert.deepEqual([(await snap(ps)).aldine_project, (await snap(ps)).aldine_commit], [null, null]); n++;
assert.deepEqual([(await pdf(ps)).status, (await pdf(ps)).link], ['queued', 'https://demo.feishu.cn/docx/DemoAldPer1']); n++;
// 再从 Aldine 交回来：导出队列里的不再导出
const r3 = await savePer(A, { commit: H3, file: 'DemoPdfTok14' });
assert.deepEqual([r3.id, (await pdf(ps)).status, (await pdf(ps)).file_token], [ps, 'done', 'DemoPdfTok14']); n++;
// 讨论完的不能再改
await q("insert into snapshot_pitch(snapshot_id, seminar, status) values ($1,'cog','closed')", [ps]);
await raises(/讨论完毕/, () => call(A, 'select * from aldine_personal_meta($1,$2)', [topic, '综述']));
await raises(/讨论完毕/, () => savePer(A, { file: 'DemoPdfTok15' }));

// ---------- 三、报告申请里当场从 Aldine 提交 ----------
const sess = async (held, start, cfp) => (await q(`insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar','med',$1,$2,60,$3,'2026-12-01T10:00:00+08') returning id`, [held, start, cfp]))[0].id;
const S1 = await sess('2026-12-04', '2026-12-04T20:00:00+08', '2026-12-04T18:00:00+08');
const neu = (uid, o = {}) => val(uid, 'select apply_new_aldine($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [o.session ?? S1, o.unit ?? null, o.topic ?? null, o.title ?? null, o.aldine ?? 'demoproj21', o.commit ?? H1, o.file ?? 'DemoPdfTok21', o.size ?? 4096, o.note ?? null, o.authors ?? null]);
// 上传之前：这一场收不收、研究单元本期交没交
await call(B, 'select aldine_apply_check($1,$2)', [S1, unit]); n++;
await raises(/这一场不存在/, () => call(B, 'select aldine_apply_check($1,$2)', [topic, unit]));
await raises(/请选研究单元/, () => neu(B, { unit, topic, title: '综述' }));
await raises(/请选研究单元/, () => neu(B));
// 研究单元：名单里的人当场交，阶段稿和报告申请一起办
await raises(/有改动的人/, () => neu(B, { unit, authors: [X] }));
assert.equal((await q('select count(*)::int c from snapshot where project_id = $1', [unit]))[0].c, 0); n++;   // 不成的不留下
const u1 = await neu(B, { unit, authors: [B, P], note: '虚构' });
assert.deepEqual([(await snap(u1.id)).aldine_project, (await snap(u1.id)).aldine_commit, (await pdf(u1.id)).status], ['demoproj21', H1, 'done']); n++;
assert.equal((await q('select seminar from snapshot_pitch where id = $1 and snapshot_id = $2', [u1.pitch, u1.id]))[0].seminar, 'med'); n++;
await raises(/已经交了阶段稿/, () => call(B, 'select aldine_apply_check($1,$2)', [S1, unit]));
await raises(/已经交了阶段稿/, () => neu(B, { unit, file: 'DemoPdfTok22' }));
// 本人稿件：挂在课题之下当场交
const p1 = await neu(B, { topic, title: '方案报告', aldine: 'demoproj22', file: 'DemoPdfTok23' });
assert.deepEqual([(await snap(p1.id)).person_id, (await snap(p1.id)).title, (await snap(p1.id)).aldine_project], [B, '方案报告', 'demoproj22']); n++;
assert.ok(p1.pitch); n++;
// 同一份不重复申请同一个研讨会：整体回滚，PDF 没换
await raises(/已经提交过/, () => neu(B, { topic, title: '方案报告', aldine: 'demoproj22', commit: H2, file: 'DemoPdfTok24' }));
assert.deepEqual([(await snap(p1.id)).aldine_commit, (await pdf(p1.id)).file_token], [H1, 'DemoPdfTok23']); n++;
// 截止以后不收
now = '2026-12-04T18:30:00+08';
await raises(/截止/, () => call(A, 'select aldine_apply_check($1,null)', [S1]));
await raises(/截止/, () => neu(A, { topic, title: '开题稿', file: 'DemoPdfTok25' }));
// 只给接口层的角色：未登录的不能调
await raises(/请先登录/, () => call(null, 'select aldine_apply_check($1,null)', [S1]));

console.log(`aldine-personal: ${n} assertions passed`);
