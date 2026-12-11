// 阶段稿不是飞书文档的上传本期 PDF（0296）：没有 PDF 不能提交；上传的记进 snapshot_pdf，现场幻灯取到这份；飞书文档照旧导出；
// 换下来的文件排去挪走；每期截止前提醒还没上传的作者一次。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, today = '2026-11-25', now = '2026-11-25T10:00:00+08';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', today, now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let seq = 0;
const userAccount = async (name) => (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, 'member', `on_demopdf${String(++seq).padStart(4, '0')}`]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const P = await user('虚构负责人'), A = await user('虚构成员'), Q = await user('虚构本人'), R = await user('虚构飞书作者'), X = await user('虚构旁人');
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [P]))[0].id;
const mkUnit = async (code, name, owner) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$2,$3,'paper',$4,true,false,'project') returning id", [code, name, owner, topic]))[0].id;
const unit = await mkUnit('DEMO-T-1', '虚构研究单元', P), unit2 = await mkUnit('DEMO-T-2', '虚构飞书单元', R);
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit, A]);
const OVL = 'https://www.overleaf.com/read/demoreadonly01', DOC = 'https://demo.feishu.cn/docx/DemoPdfDoc0001';
const pdfRow = async (s) => (await q('select status, source, file_token, link from snapshot_pdf where snapshot_id=$1', [s]))[0];
const stage = (uid, project, tok, title = null) => call(uid, 'select snapshot_upload_save($1,$2,$3,1000) id', [project, tok, `${title ?? 'draft'}.pdf`]).then((r) => r[0].id);

// ---------- 判断：与接口层 parseFeishuDoc 一致 ----------
const ex = async (l) => (await q('select feishu_exportable($1) e', [l]))[0].e;
assert.deepEqual([await ex(DOC), await ex('https://demo.feishu.cn/wiki/WikiNodeToken9'), await ex('https://demo.feishu.cn/docs/OldDocToken77'),
  await ex('https://demo.feishu.cn/sheets/SheetToken12'), await ex(OVL), await ex('https://www.overleaf.com/project/0123456789abcdef')], [true, true, true, false, false, false]); n++;

// ---------- 上传前：能不能传、起名 ----------
let m = (await call(P, 'select can_upload, label, title, seq, period_start::text as period_start from snapshot_upload_meta($1)', [unit]))[0];
assert.deepEqual([m.can_upload, m.label, m.title, m.seq, m.period_start], [true, '虚构研究单元', null, 1, '2026-11-23']); n++;
assert.equal((await call(A, 'select can_upload from snapshot_upload_meta($1)', [unit]))[0].can_upload, true); n++;   // 名单里的人
assert.equal((await call(X, 'select can_upload from snapshot_upload_meta($1)', [unit]))[0].can_upload, false); n++;  // 旁人不能
const GONE = /本人稿件已并入研究单元，请用研究单元编号/;
await raises(GONE, () => call(Q, "select * from snapshot_upload_meta($1,'综述')", [topic]));                          // 本人稿件已并入研究单元（0304）
await raises(GONE, () => stage(Q, topic, 'DemoUpTokQ000', '综述'));
await raises(/负责人和名单里的人/, () => stage(X, unit, 'DemoUpTokX001'));
await raises(/文件不对/, () => stage(P, unit, 'bad token'));
await raises(/50MB/, () => call(P, "select snapshot_upload_save($1,'DemoUpTokBig1','a.pdf',52428801)", [unit]));

// ---------- 非飞书链接：没有 PDF 不能提交 ----------
await raises(/不是飞书文档，请上传本期的 PDF.*Download PDF/, () => call(P, 'select save_snapshot($1,$2)', [unit, OVL]));
assert.equal((await q('select count(*)::int c from snapshot where project_id=$1', [unit]))[0].c, 0); n++;   // 什么都没留下
const up1 = await stage(P, unit, 'DemoUpTok0001');
await raises(/上传的 PDF 不对/, () => call(A, 'select save_snapshot($1,$2,null,null,$3)', [unit, OVL, up1]));   // 别人传的不能用
const snap = (await call(P, 'select save_snapshot($1,$2,null,$3,$4) id', [unit, OVL, [P, A], up1]))[0].id;
assert.deepEqual(await pdfRow(snap), { status: 'done', source: 'upload', file_token: 'DemoUpTok0001', link: OVL }); n++;
assert.equal((await q('select link from snapshot where id=$1', [snap]))[0].link, OVL); n++;                          // 原链接照样保存
// 现场幻灯、下载取到这份（登录的成员都能取，与导出的一致）；不进导出的待办
assert.equal((await call(X, 'select snapshot_pdf_file($1) t', [snap]))[0].t, 'DemoUpTok0001'); n++;
assert.deepEqual(Object.values((await call(X, 'select ready, source from api.snapshot_pdf where snapshot_id=$1', [snap]))[0]), [true, 'upload']); n++;
assert.ok(!(await call(null, 'select snapshot_id from snapshot_pdf_todo()')).some((t) => t.snapshot_id === snap)); n++;
await raises(/已经用过/, () => call(P, 'select save_snapshot($1,$2,null,null,$3)', [unit, OVL, up1]));
// 更新：本期已上传过的可以不再传；换了 Overleaf 链接也一样；再传即替换，换下来的排去挪走
await call(A, "select save_snapshot($1,$2,'改了第二节',$3)", [unit, 'https://www.overleaf.com/read/demoreadonly02', [P, A]]);
assert.deepEqual(await pdfRow(snap), { status: 'done', source: 'upload', file_token: 'DemoUpTok0001', link: 'https://www.overleaf.com/read/demoreadonly02' }); n++;
const up2 = await stage(A, unit, 'DemoUpTok0002');
await call(A, 'select save_snapshot($1,$2,null,$3,$4)', [unit, OVL, [P, A], up2]);
assert.equal((await pdfRow(snap)).file_token, 'DemoUpTok0002'); n++;
assert.deepEqual((await q('select file_token from snapshot_pdf_retire')).map((r) => r.file_token), ['DemoUpTok0001']); n++;

// ---------- 飞书文档：流程不变 ----------
await raises(/不用上传/, async () => { const u = await stage(R, unit2, 'DemoUpTokR001'); await call(R, 'select save_snapshot($1,$2,null,null,$3)', [unit2, DOC, u]); });
const snapF = (await call(R, 'select save_snapshot($1,$2) id', [unit2, DOC]))[0].id;
assert.deepEqual(await pdfRow(snapF), { status: 'queued', source: 'export', file_token: null, link: DOC }); n++;
assert.ok((await call(null, 'select snapshot_id from snapshot_pdf_todo()')).some((t) => t.snapshot_id === snapF)); n++;

// ---------- 自动导出 PDF 只是存档：不新建、不改动阶段稿（#206） ----------
// 作者在飞书云空间看到导出的一份 PDF，不是系统替他交了一份阶段稿
const snapBefore = (await q('select submitted_by, submitted_at, seq, link, period_start from snapshot where id=$1', [snapF]))[0];
const authorsBefore = (await q('select count(*)::int c from snapshot_author where snapshot_id=$1', [snapF]))[0].c;
const snapsBefore = (await q('select count(*)::int c from snapshot'))[0].c;
await call(null, "select snapshot_pdf_save($1,'done',null,null,null,'DemoPdfFile0001',null,false)", [snapF]);
assert.deepEqual((await q('select submitted_by, submitted_at, seq, link, period_start from snapshot where id=$1', [snapF]))[0], snapBefore); n++;
assert.equal((await q('select count(*)::int c from snapshot_author where snapshot_id=$1', [snapF]))[0].c, authorsBefore); n++;
assert.equal((await q('select count(*)::int c from snapshot'))[0].c, snapsBefore); n++;
assert.deepEqual(Object.values((await call(X, 'select ready, source from api.snapshot_pdf where snapshot_id=$1', [snapF]))[0]), [true, 'export']); n++;
// 换一份导出（同一份阶段稿重新导出）：仍是存档，阶段稿不变的还是那一份
await call(null, "select snapshot_pdf_save($1,'done',null,null,null,'DemoPdfFile0002',null,false)", [snapF]);
assert.equal((await q('select submitted_at from snapshot where id=$1', [snapF]))[0].submitted_at.toISOString(), snapBefore.submitted_at.toISOString()); n++;
assert.equal((await q('select count(*)::int c from snapshot'))[0].c, snapsBefore); n++;

// ---------- 原来交本人稿件的人：在自己的研究单元里交；当场提交并申请 ----------
await raises(GONE, () => call(Q, "select save_personal_snapshot($1,'综述',$2)", [topic, OVL]));
const unitQ = await mkUnit('DEMO-T-Q', '虚构本人单元', Q);
await raises(/请上传本期的 PDF/, () => call(Q, 'select save_snapshot($1,$2,null,$3)', [unitQ, OVL, [Q]]));
const upQ1 = await stage(Q, unitQ, 'DemoUpTokQ001');
const ps = (await call(Q, 'select save_snapshot($1,$2,null,$3,$4) id', [unitQ, OVL, [Q], upQ1]))[0].id;
assert.deepEqual(await pdfRow(ps), { status: 'done', source: 'upload', file_token: 'DemoUpTokQ001', link: OVL }); n++;
const S1 = (await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar','cog','2026-11-27','2026-11-27T20:00:00+08',60,'2026-11-27T18:00:00+08','2026-11-24T10:00:00+08') returning id"))[0].id;
const unit3 = await mkUnit('DEMO-T-3', '虚构第三单元', P);
await raises(/请上传本期的 PDF/, () => call(P, 'select apply_new($1,$2,null,null,$3,null,$4,true)', [S1, unit3, OVL, [P]]));
const wrong = await stage(P, unit, 'DemoUpTokW001');   // 传给别的研究单元的不能用
await raises(/不是这份阶段稿本期的/, () => call(P, 'select apply_new($1,$2,null,null,$3,null,$4,true,$5)', [S1, unit3, OVL, [P], wrong]));
assert.equal((await q('select count(*)::int c from snapshot where project_id=$1', [unit3]))[0].c, 0); n++;
const up3 = await stage(P, unit3, 'DemoUpTok0003');
const pitch = (await call(P, 'select apply_new($1,$2,null,null,$3,null,$4,true,$5) id', [S1, unit3, OVL, [P], up3]))[0].id;
assert.ok(pitch); n++;
const snap3 = (await q('select snapshot_id from snapshot_pitch where id=$1', [pitch]))[0].snapshot_id;
assert.equal((await call(X, 'select snapshot_pdf_file($1) t', [snap3]))[0].t, 'DemoUpTok0003'); n++;

// ---------- 换下来的文件：只由定时任务取；上传了一天还没用上的一并取走 ----------
await raises(/当前角色/, () => call(P, 'select * from snapshot_pdf_retire_take()'));
await q("update snapshot_upload set uploaded_at = now() - interval '2 days' where file_token = 'DemoUpTokR001'");
assert.deepEqual((await call(null, 'select file_token from snapshot_pdf_retire_take()')).map((r) => r.file_token).sort(), ['DemoUpTok0001', 'DemoUpTokR001']); n++;
assert.equal((await call(null, 'select count(*)::int c from snapshot_pdf_retire_take()'))[0].c, 0); n++;

// ---------- 每期提醒：下一期，截止前约 24 小时，非飞书链接、本期还没上传的作者一次 ----------
today = '2026-12-09'; now = '2026-12-09T10:00:00+08';
await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar','cog','2026-12-11','2026-12-11T20:00:00+08',60,'2026-12-11T18:00:00+08','2026-12-08T10:00:00+08')");
await raises(/当前角色/, () => call(P, 'select snapshot_pdf_remind_tick()'));
assert.equal((await call(null, 'select snapshot_pdf_remind_tick() k'))[0].k, 0); n++;   // 还没到报告截止前 24 小时
// 本期已经交了、上传了 PDF 的：不提醒
const upQ = await stage(Q, unitQ, 'DemoUpTokQ002');
await call(Q, 'select save_snapshot($1,$2,null,$3,$4)', [unitQ, OVL, [Q], upQ]);
now = '2026-12-10T20:00:00+08';
const before = (await q('select coalesce(max(id),0) m from feishu_outbox'))[0].m;
assert.equal((await call(null, 'select snapshot_pdf_remind_tick() k'))[0].k, 2); n++;
const sent = await q('select user_id, payload->>\'text\' t from feishu_outbox where id > $1 order by id', [before]);
assert.deepEqual(sent.map((r) => r.user_id).sort(), [P, A].sort()); n++;                      // 研究单元的作者；飞书文档的作者、已上传的不提醒
assert.ok(sent.find((r) => r.user_id === P).t.includes('虚构研究单元') && sent.find((r) => r.user_id === P).t.includes('虚构第三单元') && sent[0].t.includes('12月11日（周五）18:00') && sent[0].t.includes('Download PDF')); n++;
assert.equal((await call(null, 'select snapshot_pdf_remind_tick() k'))[0].k, 0); n++;     // 每期一次

// ---------- 与从 Aldine 提交并存（0293、0294）：Aldine 的已有编出的 PDF，不用上传、不提醒 ----------
const C1 = 'a'.repeat(40), C2 = 'b'.repeat(40);
const unit4 = await mkUnit('DEMO-T-4', '虚构 Aldine 单元', P);
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit4, A]);
const ald = (uid, project, commit, file) => call(uid, "select save_aldine_snapshot($1,'demoald1',$2,$3,1000,null,$4) r", [project, commit, file, [P]]).then((r) => r[0].r);
const a1 = await ald(P, unit4, C1, 'DemoAldTok001');
assert.deepEqual(await pdfRow(a1.id), { status: 'done', source: 'export', file_token: 'DemoAldTok001', link: 'https://clain-finance.pages.dev/nas/aldine/p/demoald1' }); n++;
assert.equal((await q('select aldine_commit from snapshot where id=$1', [a1.id]))[0].aldine_commit, C1); n++;
await raises(/不用上传/, async () => { const u = await stage(P, unit4, 'DemoUpTokAld1'); await call(P, 'select save_snapshot($1,$2,null,$3,$4)', [unit4, 'https://clain-finance.pages.dev/nas/aldine/p/demoald1', [P], u]); });
// 改成贴 Overleaf 链接：须上传；上传后清掉 Aldine 项目和版本号
await raises(/请上传本期的 PDF/, () => call(P, 'select save_snapshot($1,$2,null,$3)', [unit4, OVL, [P]]));
const up4 = await stage(P, unit4, 'DemoUpTok0004');
await call(P, 'select save_snapshot($1,$2,null,$3,$4)', [unit4, OVL, [P], up4]);
assert.deepEqual(await pdfRow(a1.id), { status: 'done', source: 'upload', file_token: 'DemoUpTok0004', link: OVL }); n++;
assert.equal((await q('select aldine_project from snapshot where id=$1', [a1.id]))[0].aldine_project, null); n++;
// 再改回从 Aldine 交：换下上传的那份（返回 old 由接口层挪走），不再算作上传
const a2 = await ald(A, unit4, C2, 'DemoAldTok002');
assert.equal(a2.old, 'DemoUpTok0004'); n++;
assert.deepEqual(await pdfRow(a1.id), { status: 'done', source: 'export', file_token: 'DemoAldTok002', link: 'https://clain-finance.pages.dev/nas/aldine/p/demoald1' }); n++;
// 下一期截止前：本期从 Aldine 交的不提醒；上一期贴 Overleaf 链接、本期还没交的照旧提醒（对照）
today = '2026-12-23'; now = '2026-12-23T10:00:00+08';
await ald(P, unit4, C1, 'DemoAldTok003');
now = '2026-12-24T20:00:00+08';
await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar','cog','2026-12-25','2026-12-25T20:00:00+08',60,'2026-12-25T18:00:00+08','2026-12-22T10:00:00+08')");
const before2 = (await q('select coalesce(max(id),0) m from feishu_outbox'))[0].m;
await call(null, 'select snapshot_pdf_remind_tick()');
const sent2 = await q("select user_id from feishu_outbox where id > $1 and payload->>'text' like '阶段稿 PDF 提醒%'", [before2]);
assert.deepEqual(sent2.map((r) => r.user_id), [Q]); n++;

// ---------- 指南和手册写明：自动存档的 PDF 不代表又交了一份阶段稿（#206） ----------
for (const f of ['web/src/guide.tsx', 'docs/manual/member.md', 'docs/manual/unit-owner.md']) {
  assert.ok(readFileSync(f, 'utf8').includes('不代表又交了一份阶段稿'), `${f} 写明自动存档不是新的提交`); n++;
}
console.log(`snapshot-pdf-upload: ${n} assertions passed`);
