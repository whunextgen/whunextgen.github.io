// 阶段稿接入 Aldine（0293）：谁能交、版本号和 PDF 怎么记、飞书导出不碰它、改回贴链接、PDF 的读权限。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, today = '2026-11-30';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false)", [uid || '', today]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const userAccount = async (name) => (await q('insert into app_user(name) values($1) returning id', [name]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const P = await user('虚构负责人'), A = await user('虚构甲'), X = await user('虚构旁人');
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [P]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [P, topic]))[0].id;
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit, A]);
const H1 = 'a'.repeat(40), H2 = 'b'.repeat(40);
const save = (uid, o = {}) => val(uid, 'select save_aldine_snapshot($1,$2,$3,$4,$5,$6,$7)',
  [o.unit ?? unit, o.aldine ?? 'demoproj01', o.commit ?? H1, o.file ?? 'DemoPdfTok01', o.size ?? 2048, o.note ?? null, o.authors ?? null]);
const pdfRow = async (sid) => (await q('select status, file_token, link from snapshot_pdf where snapshot_id = $1', [sid]))[0];

// ---------- 一、上传之前：名单里的人能交，旁人、未登录的不能 ----------
assert.deepEqual(Object.values((await call(A, 'select * from aldine_snapshot_meta($1)', [unit]))[0]).map(String), ['虚构研究单元', '1', String((await q("select token_period('2026-11-30'::date) d"))[0].d)]); n++;
await raises(/名单里的人/, () => call(X, 'select * from aldine_snapshot_meta($1)', [unit]));
await raises(/请先登录/, () => call(null, 'select * from aldine_snapshot_meta($1)', [unit]));
await raises(/研究单元/, () => call(A, 'select * from aldine_snapshot_meta($1)', [topic]));

// ---------- 二、存：校验参数，记下项目、版本号和 PDF；飞书导出队列不碰它 ----------
await raises(/名单里的人/, () => save(X));
await raises(/版本号/, () => save(A, { commit: 'abc123' }));
await raises(/项目编号/, () => save(A, { aldine: '../etc' }));
await raises(/文件不对/, () => save(A, { file: 'snapshot/x.pdf' }));
await raises(/50MB/, () => save(A, { size: 60 * 1024 * 1024 }));
await raises(/有改动的人/, () => save(A, { authors: [X] }));
const r1 = await save(A, { authors: [A, P], note: '虚构的本期改动' });
assert.equal(r1.old, null); n++;
const sid = r1.id;
assert.deepEqual(Object.values((await q('select seq, link, aldine_project, aldine_commit from snapshot where id = $1', [sid]))[0]),
  [1, 'https://clain-finance.pages.dev/nas/aldine/p/demoproj01', 'demoproj01', H1]); n++;
assert.deepEqual(Object.values(await pdfRow(sid)), ['done', 'DemoPdfTok01', 'https://clain-finance.pages.dev/nas/aldine/p/demoproj01']); n++;
assert.deepEqual((await q('select user_id from snapshot_author where snapshot_id = $1 order by user_id', [sid])).map((r) => r.user_id), [A, P].sort()); n++;
assert.equal((await call(null, 'select count(*)::int c from snapshot_pdf_todo()'))[0].c, 0); n++;                      // 不进导出队列
// 视图带上项目和版本号
assert.deepEqual(Object.values((await call(X, 'select aldine_project, aldine_commit from api.snapshot where id = $1', [sid]))[0]), ['demoproj01', H1]); n++;

// ---------- 三、读 PDF：全中心可见（登录的成员），未登录的不行 ----------
assert.equal(await val(X, 'select snapshot_pdf_file($1)', [sid]), 'DemoPdfTok01'); n++;
await raises(/请先登录/, () => call(null, 'select snapshot_pdf_file($1)', [sid]));

// ---------- 四、更新阶段稿：同一期再交，换 PDF 和版本号，返回换下来的旧文件 ----------
const r2 = await save(P, { commit: H2, file: 'DemoPdfTok02', authors: [A] });
assert.deepEqual([r2.id, r2.old], [sid, 'DemoPdfTok01']); n++;
assert.deepEqual(Object.values((await q('select seq, aldine_commit from snapshot where id = $1', [sid]))[0]), [1, H2]); n++;
assert.equal((await pdfRow(sid)).file_token, 'DemoPdfTok02'); n++;
// 同一份文件再存一次不算换下
assert.equal((await save(P, { commit: H2, file: 'DemoPdfTok02', authors: [A] })).old, null); n++;

// ---------- 五、飞书导出的结果晚到：不覆盖 Aldine 的 PDF ----------
assert.equal(await val(null, "select snapshot_pdf_save($1,'done',null,null,null,'DemoLateExport1',null,false)", [sid]), null); n++;
assert.equal((await pdfRow(sid)).file_token, 'DemoPdfTok02'); n++;

// ---------- 六、改回贴链接：清掉项目和版本号，排上导出 ----------
await call(A, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoAldineBack1',null,$2)", [unit, [A]]);
assert.deepEqual(Object.values((await q('select aldine_project, aldine_commit from snapshot where id = $1', [sid]))[0]), [null, null]); n++;
assert.equal((await pdfRow(sid)).status, 'queued'); n++;
// 导出完成后换下的是 Aldine 的那份
assert.equal(await val(null, "select snapshot_pdf_save($1,'done',null,null,null,'DemoFeishuPdf1',null,false)", [sid]), 'DemoPdfTok02'); n++;
// 再改成 Aldine：换下飞书导出的那份
assert.equal((await save(A, { file: 'DemoPdfTok03' })).old, 'DemoFeishuPdf1'); n++;

// ---------- 七、讨论过的照样能交修改稿，报告当时的 PDF 不换下来（0785）；下一期是第 2 次 ----------
await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'cog','closed')", [sid]);
assert.equal(String((await call(A, 'select seq from aldine_snapshot_meta($1)', [unit]))[0].seq), '1'); n++;
const again = await save(A, { file: 'DemoPdfTok04' });
assert.deepEqual([again.id, again.old], [sid, null]); n++;
assert.equal((await q('select pdf_token from pitch_draft d join snapshot_pitch x on x.id = d.pitch_id where x.snapshot_id = $1', [sid]))[0].pdf_token, 'DemoPdfTok03'); n++;
today = '2026-12-07';
assert.equal(String((await call(A, 'select seq from aldine_snapshot_meta($1)', [unit]))[0].seq), '2'); n++;
const r3 = await save(A, { file: 'DemoPdfTok05' });
assert.notEqual(r3.id, sid); n++;
assert.equal((await q('select seq from snapshot where id = $1', [r3.id]))[0].seq, 2); n++;

// ---------- 八、从链接认 Aldine 项目 ----------
assert.deepEqual((await q("select aldine_link_project('https://clain-finance.pages.dev/nas/aldine/p/demoproj01') a, aldine_link_project('https://demo.feishu.cn/docx/x') b, aldine_link_project('https://x/nas/aldine/p/demoproj01/extra') c"))[0], { a: 'demoproj01', b: null, c: null }); n++;

console.log(`aldine-snapshot: ${n} ok`);
