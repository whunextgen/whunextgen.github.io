// 组内宣传的附件（0687，#359）：写作材料和宣传材料分两类；谁能传、能删、能看；类型与大小；
// 审批通过选了「发通知」的，宣传材料跟在卡片后面逐个入队发到中心全员群，写作材料不发。只用虚构人名、虚构文件
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const fails = (uid, sql, p, re) => assert.rejects(() => call(uid, sql, p), re);
const D = (await q("insert into app_user(name,role,feishu_union_id) values('虚构主任','director','on_filedirector01') returning id"))[0].id;
const Q = (await q("insert into app_user(name,feishu_union_id) values('虚构审批人','on_fileapprover01') returning id"))[0].id;
const M = (await q("insert into app_user(name,feishu_union_id) values('虚构甲','on_filemembera001') returning id"))[0].id;
const O = (await q("insert into app_user(name,feishu_union_id) values('虚构乙','on_filememberb001') returning id"))[0].id;
await call(D, 'select set_promotion_approver($1)', [Q]);
const CHECK = 'select * from promotion_file_check($1,$2,$3,$4)';
const SAVE = 'select promotion_file_save($1,$2,$3,$4,$5) as id';
const MB = 1024 * 1024;

const s1 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构讲座宣传', false, null, '发通知']))[0].s;

// 核对：类别认中英文；扩展名取小写
const c1 = (await call(M, CHECK, [s1, '宣传材料', '虚构海报.PNG', 2 * MB]))[0];
assert.deepEqual([c1.seq, c1.kind, c1.ext], [s1, 'publicity', 'png']); n++;
assert.equal((await call(M, CHECK, [s1, 'writing', '虚构论文.pdf', 40 * MB]))[0].kind, 'writing'); n++;
// 类型和大小
await fails(M, CHECK, [s1, '其他', '虚构.pdf', 1], /写作材料.*宣传材料/); n++;
await fails(M, CHECK, [s1, 'publicity', '虚构论文.pdf', MB], /宣传材料只收图片/); n++;
await fails(M, CHECK, [s1, 'publicity', '虚构视频.mov', MB], /MP4/); n++;
await fails(M, CHECK, [s1, 'publicity', '虚构海报.jpg', 11 * MB], /图片每张不超过 10MB/); n++;
await fails(M, CHECK, [s1, 'publicity', '虚构视频.mp4', 31 * MB], /视频每个不超过 30MB/); n++;
await fails(M, CHECK, [s1, 'writing', '虚构程序.exe', MB], /写作材料只收/); n++;
await fails(M, CHECK, [s1, 'writing', '虚构资料.zip', 51 * MB], /写作材料每个不超过 50MB/); n++;
await fails(M, CHECK, [s1, 'writing', '虚构资料.zip', 0], /空的/); n++;
// 旁人看不到这条申请，也传不了
await fails(O, CHECK, [s1, 'writing', '虚构.pdf', MB], /没有这个宣传申请/); n++;

// 申请人传两类，审批人也能补传写作材料
const fw = (await call(M, SAVE, [s1, 'writing', '虚构论文.pdf', 3 * MB, 'DemoFileTokW001']))[0].id;
const fp1 = (await call(M, SAVE, [s1, 'publicity', '虚构海报.png', 2 * MB, 'DemoFileTokP001']))[0].id;
const fp2 = (await call(M, SAVE, [s1, 'publicity', '虚构短片.mp4', 20 * MB, 'DemoFileTokP002']))[0].id;
const fq = (await call(Q, SAVE, [s1, 'writing', '虚构采访记录.docx', MB, 'DemoFileTokW002']))[0].id;
await fails(M, SAVE, [s1, 'writing', '虚构.pdf', MB, 'bad token!'], /文件不对/); n++;

// 视图：申请人、审批人、中心负责人看得到，旁人看不到；分两类；能不能删
const mine = await call(M, 'select * from api.promotion_file order by uploaded_at, id');
assert.deepEqual(mine.map((r) => [r.kind, r.name, r.ext, r.uploaded_by_name]).sort(),
  [['publicity', '虚构海报.png', 'png', '虚构甲'], ['publicity', '虚构短片.mp4', 'mp4', '虚构甲'], ['writing', '虚构论文.pdf', 'pdf', '虚构甲'], ['writing', '虚构采访记录.docx', 'docx', '虚构审批人']].sort()); n++;
assert.equal(mine.find((r) => r.id === fq).can_remove, false); n++;   // 申请人删不了审批人传的
assert.equal(mine.find((r) => r.id === fw).can_remove, true); n++;
assert.ok((await call(Q, 'select * from api.promotion_file')).every((r) => r.can_remove)); n++;
assert.equal((await call(D, 'select * from api.promotion_file')).length, 4); n++;
assert.equal((await call(O, 'select * from api.promotion_file')).length, 0); n++;
assert.ok(!Object.keys(mine[0]).includes('file_token')); n++;   // 视图不给云空间的文件 token
assert.equal((await call(M, 'select file_can_add from api.promotion where seq = $1', [s1]))[0].file_can_add, true); n++;

// 下载：看得到的人才取得到文件
assert.deepEqual(Object.values((await call(D, 'select * from promotion_file_get($1)', [fp1]))[0]), ['DemoFileTokP001', '虚构海报.png', 'png']); n++;
await fails(O, 'select * from promotion_file_get($1)', [fp1], /没有这个附件/); n++;

// 删：申请人删不了审批人传的，删自己传的返回文件 token；旁人删不了
await fails(M, 'select promotion_file_remove($1)', [fq], /上传的人或审批人/); n++;
await fails(O, 'select promotion_file_remove($1)', [fw], /没有这个附件/); n++;
assert.equal((await call(M, 'select promotion_file_remove($1) as t', [fw]))[0].t, 'DemoFileTokW001'); n++;

// 被退回时申请人还能传；审批人不能
await call(Q, 'select decide_promotion($1,$2,$3,$4,$5)', [s1, 'return', null, null, '虚构：请补一张横版海报']);
await fails(Q, CHECK, [s1, 'writing', '虚构.pdf', MB], /现在是已退回/); n++;
await call(M, SAVE, [s1, 'publicity', '虚构横版海报.jpg', MB, 'DemoFileTokP003']);
await call(M, 'select resubmit_promotion($1,$2,$3,$4,$5)', [s1, '虚构讲座宣传（补了海报）', false, null, '发通知']);

// 通过并发通知：卡片一条，后面每份宣传材料一条，写作材料不发
await call(Q, 'select decide_promotion($1,$2,$3,$4,$5)', [s1, 'approve', '发通知,微信群', '【虚构通知】周五讲座', null]);
const card = (await q("select (published #>> '{feishu,outbox_id}')::bigint as id from promotion where seq = $1", [s1]))[0].id;
const after = await q("select id, target, payload from feishu_outbox where target = 'group' and id > $1 order by id", [card]);
assert.deepEqual(after.map((r) => [r.payload.promo_file.name, r.payload.promo_file.ext, r.payload.promo_file.token]),
  [['虚构海报.png', 'png', 'DemoFileTokP001'], ['虚构短片.mp4', 'mp4', 'DemoFileTokP002'], ['虚构横版海报.jpg', 'jpg', 'DemoFileTokP003']]); n++;
assert.ok(after.every((r) => r.target === 'group' && r.payload.text.startsWith('宣传材料：') && !r.payload.card)); n++;
assert.ok(after.every((r) => r.id > card)); n++;   // 排在卡片后面
const sent = await call(M, "select name, send_state from api.promotion_file where kind = 'publicity' order by name");
assert.ok(sent.every((r) => r.send_state === 'queued')); n++;
assert.equal((await call(M, "select send_state from api.promotion_file where kind = 'writing'"))[0].send_state, null); n++;
// 通过以后不能再传、不能再删
await fails(M, CHECK, [s1, 'publicity', '虚构.png', MB], /现在是已通过/); n++;
await fails(Q, 'select promotion_file_remove($1)', [fp1], /上传的人或审批人/); n++;
assert.equal((await call(M, 'select file_can_add from api.promotion where seq = $1', [s1]))[0].file_can_add, false); n++;

// 只选微信群的：宣传材料不入队，审批人下载后人工发
const s2 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构第二条', true, '虚构通知二', null]))[0].s;
await call(M, SAVE, [s2, 'publicity', '虚构图.webp', MB, 'DemoFileTokP004']);
const before = (await q("select count(*)::int c from feishu_outbox where target = 'group'"))[0].c;
await call(Q, 'select decide_promotion($1,$2,$3)', [s2, 'approve', 'wechat']);
assert.equal((await q("select count(*)::int c from feishu_outbox where target = 'group'"))[0].c, before); n++;

// 直接发的通知没有附件
const s3 = (await call(Q, 'select post_promotion_notice($1,$2,$3,$4,$5) as s', ['虚构公告', '虚构公告正文', null, null, false]))[0].s;
await fails(Q, CHECK, [s3, 'publicity', '虚构.png', MB], /附件由申请人/); n++;

// 一条最多 20 个
const s4 = (await call(M, 'select submit_promotion($1,$2,$3,$4) as s', ['虚构第四条', true, '虚构通知四', null]))[0].s;
for (let i = 0; i < 20; i++) await call(M, SAVE, [s4, 'writing', `虚构材料${i}.txt`, 10, `DemoFileTokX${String(i).padStart(3, '0')}`]);
await fails(M, CHECK, [s4, 'writing', '虚构材料21.txt', 10], /最多 20 个/); n++;

// 云空间的「组内宣传」文件夹可以记下（接口层以系统身份记，不带登录的人）
await q("select set_config('app.uid','',false)");
assert.equal((await q("select drive_folder_claim('drive_promotion', 'DemoFolderTok01') as t"))[0].t, 'DemoFolderTok01'); n++;
for (const k of ['drive_apply', 'drive_folder:accepted']) { assert.equal((await q('select drive_folder_claim($1, $2) as t', [k, 'DemoFolderTok02']))[0].t, 'DemoFolderTok02'); n++; }

// 接口层和页面接上了
const worker = readFileSync('worker/src/index.ts', 'utf8');
assert.match(worker, /'promotion_file'/); n++;
assert.match(worker, /promotion_file_save/); n++;
assert.match(readFileSync('web/src/pages/Promotion.tsx', 'utf8'), /写作材料[\s\S]*宣传材料/); n++;
console.log(`promotion-file: ${n} assertions passed`);
