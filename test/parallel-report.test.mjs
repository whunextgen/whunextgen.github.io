// 平行投稿合作报备（0277）：成员提交 → 受理人（有 budget.evaluate 的科研助理、中心负责人）受理登记或退回 → 退回后改完重新提交；
// 受理前本人可改、可撤回，受理后不能改；本人、受理人和中心负责人能看，其他人看不到。只用虚构人名和链接
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-01',false), set_config('app.now','2026-12-01T10:00:00+08:00',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const fails = (uid, sql, p, re) => assert.rejects(() => call(uid, sql, p), re);
const D = (await q("insert into app_user(name,role,feishu_union_id) values('虚构主任','director','on_parrepdirector1') returning id"))[0].id;
const S = (await q("insert into app_user(name,feishu_union_id) values('虚构助理','on_parrepassistnt1') returning id"))[0].id;
const A = (await q("insert into app_user(name,feishu_union_id) values('虚构学生甲','on_parrepstudenta1') returning id"))[0].id;
const B = (await q("insert into app_user(name,feishu_union_id) values('虚构学生乙','on_parrepstudentb1') returning id"))[0].id;
const X = (await q("insert into app_user(name,feishu_union_id,active) values('虚构停用','on_parrepinactive1',false) returning id"))[0].id;
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='assistant'", [S]);
const out = async (target) => (await q('select payload from feishu_outbox where target = $1 order by id', [target])).map((r) => r.payload.text);
const row = async (uid, seq) => (await call(uid, 'select * from api.parallel_report where seq = $1', [seq]))[0];
const SUBMIT = 'select submit_parallel_report($1,$2,$3,$4,$5,$6,$7) as s';
const UPDATE = 'select update_parallel_report($1,$2,$3,$4,$5,$6,$7,$8)';
const form = ['虚构合作项目', '虚构大学实验室', true, '共同通讯', '虚构学生甲, 虚构合作者, 虚构导师', 'https://example.feishu.cn/docx/fakedoc1', 'https://example.com/a.pdf\nhttps://example.com/b.zip  https://example.com/a.pdf'];

// 通讯归属的选项在一处给出；必填项、选项、链接都在服务端校验；停用账号不能提交
const opts = await call(B, 'select label from api.parallel_report_option order by sort');
assert.deepEqual(opts.map((o) => o.label), ['中心成员为通讯作者', '合作单位成员为通讯作者', '共同通讯']); n++;
await fails(A, SUBMIT, ['', ...form.slice(1)], /请填项目名称/); n++;
await fails(A, SUBMIT, [form[0], ' ', ...form.slice(2)], /请填合作单位/); n++;
await fails(A, SUBMIT, [...form.slice(0, 2), null, ...form.slice(3)], /是否使用中心资源/); n++;
await fails(A, SUBMIT, [...form.slice(0, 3), '第一作者', ...form.slice(4)], /通讯归属情况/); n++;
await fails(A, SUBMIT, [...form.slice(0, 4), '', ...form.slice(5)], /完整作者列表/); n++;
await fails(A, SUBMIT, [...form.slice(0, 5), 'not-a-link', null], /项目文档链接/); n++;
await fails(A, SUBMIT, [...form.slice(0, 6), 'ftp://example.com/x'], /项目文件链接/); n++;
await fails(X, SUBMIT, form, /请先登录/); n++;

// 提交：任何在用的成员都可以；项目文件链接可填多个、去重；私信所有能受理的人（科研助理、中心负责人），不发给别人
const s1 = (await call(A, SUBMIT, form))[0].s;
let r = await row(A, s1);
assert.deepEqual([r.status, r.status_label, r.project_name, r.partner, r.uses_center, r.corr, r.user_name, r.mine, r.can_edit, r.can_accept],
  ['pending', '待受理', '虚构合作项目', '虚构大学实验室', true, '共同通讯', '虚构学生甲', true, true, false]); n++;
assert.deepEqual(r.file_urls, ['https://example.com/a.pdf', 'https://example.com/b.zip']); n++;
assert.equal(r.doc_url, 'https://example.feishu.cn/docx/fakedoc1'); n++;
for (const t of ['on_parrepdirector1', 'on_parrepassistnt1']) {
  const m = await out(t);
  assert.equal(m.length, 1); assert.match(m[0], new RegExp(`^平行投稿报备第 ${s1} 号：`)); assert.match(m[0], /虚构学生甲/);
}
n++;
assert.equal((await out('on_parrepstudentb1')).length, 0); n++;
assert.equal((await out('on_parrepinactive1')).length, 0); n++;

// 可见范围：本人、受理人、中心负责人能看；其他成员看不到
assert.equal((await row(S, s1)).can_accept, true); n++;
assert.equal((await row(D, s1)).can_accept, true); n++;
assert.equal(await row(B, s1), undefined); n++;
assert.equal((await call(B, 'select * from api.parallel_report')).length, 0); n++;

// 受理前本人可改；改待受理的不另发通知；别人改不了
await fails(B, UPDATE, [s1, ...form], /不是你提交的/); n++;
await fails(S, UPDATE, [s1, ...form], /不是你提交的/); n++;
await call(A, UPDATE, [s1, '虚构合作项目（改）', ...form.slice(1, 5), null, null]);
r = await row(A, s1);
assert.deepEqual([r.project_name, r.doc_url, r.file_urls, r.status], ['虚构合作项目（改）', null, [], 'pending']); n++;
assert.equal((await out('on_parrepassistnt1')).length, 1); n++;

// 非受理人不能受理、不能退回；退回须写原因
await fails(A, 'select accept_parallel_report($1)', [s1], /科研助理或中心负责人/); n++;
await fails(B, 'select return_parallel_report($1,$2)', [s1, '补材料'], /科研助理或中心负责人/); n++;
await fails(S, 'select return_parallel_report($1,$2)', [s1, '  '], /写明原因/); n++;

// 退回：私信提交人原因；退回后提交人改完即重新提交，回到待受理，再私信受理人
await call(S, 'select return_parallel_report($1,$2)', [s1, '请补全作者单位']);
r = await row(A, s1);
assert.deepEqual([r.status, r.note, r.decided_by_name, r.can_edit], ['returned', '请补全作者单位', '虚构助理', true]); n++;
let m = await out('on_parrepstudenta1');
assert.equal(m.length, 1); assert.match(m[0], /被退回/); assert.match(m[0], /请补全作者单位/); n++;
await fails(S, 'select accept_parallel_report($1)', [s1], /不在待受理/); n++;   // 退回的要等重新提交
await call(A, UPDATE, [s1, '虚构合作项目（改）', '虚构大学实验室', false, '中心成员为通讯作者', '虚构学生甲（虚构单位）, 虚构合作者（虚构大学）', null, 'https://example.com/c.pdf']);
r = await row(A, s1);
assert.deepEqual([r.status, r.uses_center, r.corr, r.file_urls], ['pending', false, '中心成员为通讯作者', ['https://example.com/c.pdf']]); n++;
for (const t of ['on_parrepdirector1', 'on_parrepassistnt1']) {
  const x = await out(t);
  assert.equal(x.length, 2); assert.match(x[1], /改好重交/); assert.match(x[1], /请补全作者单位/);
}
n++;

// 受理登记：私信提交人；受理后不能改、不能撤回、不能再退回
await call(D, 'select accept_parallel_report($1)', [s1]);
r = await row(A, s1);
assert.deepEqual([r.status, r.status_label, r.decided_by_name, r.can_edit, r.can_accept], ['accepted', '已受理', '虚构主任', false, false]); n++;
m = await out('on_parrepstudenta1');
assert.equal(m.length, 2); assert.match(m[1], /已受理登记/); n++;
await fails(A, UPDATE, [s1, ...form], /已受理的报备不能再改/); n++;
await fails(A, 'select withdraw_parallel_report($1)', [s1], /已受理的报备不能撤回/); n++;
await fails(S, 'select return_parallel_report($1,$2)', [s1, '再补'], /不在待受理/); n++;

// 撤回：待受理、已退回的本人可撤回；别人撤不了；撤回后不能受理、不能再改
const s2 = (await call(B, SUBMIT, ['虚构项目二', '虚构研究院', false, '合作单位成员为通讯作者', '虚构学生乙', null, null]))[0].s;
await fails(A, 'select withdraw_parallel_report($1)', [s2], /不是你提交的/); n++;
await call(B, 'select withdraw_parallel_report($1)', [s2]);
assert.equal((await row(B, s2)).status, 'withdrawn'); n++;
await fails(S, 'select accept_parallel_report($1)', [s2], /不在待受理/); n++;
await fails(B, UPDATE, [s2, ...form], /已撤回的报备不能再改/); n++;
const s3 = (await call(B, SUBMIT, ['虚构项目三', '虚构研究院', true, '共同通讯', '虚构学生乙', null, null]))[0].s;
await call(S, 'select return_parallel_report($1,$2)', [s3, '缺合作协议链接']);
await call(B, 'select withdraw_parallel_report($1)', [s3]);
assert.equal((await row(B, s3)).status, 'withdrawn'); n++;

// 受理人看全部、可按状态筛选；本人只看自己的
assert.deepEqual((await call(S, 'select seq from api.parallel_report order by seq')).map((x) => x.seq), [s1, s2, s3]); n++;
assert.deepEqual((await call(D, "select seq from api.parallel_report where status = 'withdrawn' order by seq")).map((x) => x.seq), [s2, s3]); n++;
assert.deepEqual((await call(A, 'select seq from api.parallel_report')).map((x) => x.seq), [s1]); n++;
assert.deepEqual((await call(B, 'select seq from api.parallel_report order by seq')).map((x) => x.seq), [s2, s3]); n++;
console.log(`parallel-report: ${n} assertions passed`);
