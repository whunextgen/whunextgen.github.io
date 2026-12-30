// 学校财务（议题 #270，migration 0599）。只用虚构数据。核对：
// 一、经费项目页的学校项目号：登记、改、清除、不许重复；
// 二、06 下达登记学校驳回或少给：登记、查看、一次一条、驳回顾客要求、权限；
// 三、明细账按学校报销单号先配对，同额行只配已送学校的申请，不配已批准待提交的申请；
// 四、页面入口与 worker 登记都在。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid ?? '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (what, re, uid, sql, p = []) => {
  let err = null;
  try { await (uid ? as(uid, () => q(sql, p)) : q(sql, p)); } catch (e) { err = e; }
  assert.ok(err, `${what}：应当报错`); assert.match(err.message, re, `${what}：${err.message}`); n++;
};
let seq = 0;
const user = async (name, role = 'member') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testschool_${String(++seq).padStart(4, '0')}`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  return id;
};
await q("select set_config('app.today', '2026-12-09', false)");
const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), O = await user('虚构课题负责人'), M = await user('虚构成员');

await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const T = await ins("insert into card_template (code, name) values ('XS', '虚构学校模板')");
const S = await ins("insert into template_subject (template_id, code, name, sort) values ($1, 'X1', '虚构差旅费', 1)", [T]);
const FP = await ins("insert into fund_project (name, template_id, status, end_rule) values ('虚构学校项目', $1, 'active', 'carry')", [T]);
const FP2 = await ins("insert into fund_project (name, template_id, status, end_rule) values ('虚构学校项目乙', $1, 'active', 'carry')", [T]);
const K = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('XS-01', '虚构学校卡', $1, $2, 2027, '2026-11-01', '2027-10-31', 'carry')", [T, FP]);
await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,0)', [K, S]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'fixed')");
await q('insert into budget_apply (year, fund_project_id, subject_id, amount, applied_on) values (2027, $1, $2, 10000, $3)', [FP, S, '2026-12-02']);
const ET = await ins("insert into expense_type (name) values ('虚构学校支出')");
await db.exec('set session_replication_role = origin');

// ---------- 一、学校项目号 ----------
await raises('成员不能登记学校项目号', /需要权限/, M, "select set_fund_project_school_no($1, 'X-001')", [FP]);
await raises('学校项目号不超过 60 个字符', /学校项目编号不超过 60 个字符/, F, 'select set_fund_project_school_no($1, $2)', [FP, 'N'.repeat(61)]);
await as(F, () => q("select set_fund_project_school_no($1, 'X-001')", [FP]));
assert.equal((await one('select school_no from api.fund_project where id = $1', [FP])).school_no, 'X-001', '学校项目号登记后在项目上'); n++;
assert.equal(Number((await one("select count(*) v from object_event where obj_kind = 'fund_project' and obj_id = $1 and event = 'school_no_set'", [FP])).v), 1, '登记写事件'); n++;
await raises('学校项目号不能重复', /已用在别的项目上/, F, "select set_fund_project_school_no($1, 'X-001')", [FP2]);
await as(F, () => q("select set_fund_project_school_no($1, 'X-002')", [FP]));
assert.equal((await one('select school_no from api.fund_project where id = $1', [FP])).school_no, 'X-002', '可以改成别的号'); n++;
await as(F, () => q('select set_fund_project_school_no($1, null)', [FP]));
assert.equal((await one('select school_no from api.fund_project where id = $1', [FP])).school_no, null, '留空即清除'); n++;

// ---------- 二、学校驳回或少给 ----------
await raises('成员不能登记学校驳回', /当前角色无权执行此操作/, M, "select register_school_reject(2027, $1, 'rejected', '虚构：不批')", [FP]);
await raises('要写原因', /请写明学校驳回或少给的原因/, F, "select register_school_reject(2027, $1, 'rejected', ' ')", [FP]);
await raises('少给要填学校同意的数', /少给的请填写学校同意的数/, F, "select register_school_reject(2027, $1, 'reduced', '虚构：只批一部分', null)", [FP]);
await raises('没报学校的不能登记', /还没有报学校/, F, "select register_school_reject(2027, $1, 'rejected', '虚构：不批')", [FP2]);
const RJ = (await as(F, () => one("select register_school_reject(2027, $1, 'reduced', '虚构：只批一部分', 6000) v", [FP]))).v;
const row = await one('select kind, note, amount, open, project_name from api.school_apply_reject where id = $1', [RJ]);
assert.deepEqual({ kind: row.kind, note: row.note, amount: Number(row.amount), open: row.open, project_name: row.project_name },
  { kind: 'reduced', note: '虚构：只批一部分', amount: 6000, open: true, project_name: '虚构学校项目' }, '驳回或少给登记后列出，还没了结'); n++;
assert.equal(Number((await one("select count(*) v from object_event where obj_kind = 'fund_project' and obj_id = $1 and event = 'school_rejected'", [FP])).v), 1, '登记写事件'); n++;
await raises('一条没处理完不能再登记', /已登记过一次，还没处理完/, D, "select register_school_reject(2027, $1, 'rejected', '虚构：再登记')", [FP]);
await q("select resolve_school_reject(2027, $1, '虚构：已重新报学校')", [FP]);
assert.equal((await one('select open from api.school_apply_reject where id = $1', [RJ])).open, false, '了结后不再是待处理'); n++;

// ---------- 三、明细账按报销单号配对、不配待提交的申请 ----------
const REQ = async (title, amount, status, reimb) => ins(
  "insert into expense_request (card_id, subject_id, expense_type_id, title, amount, eta_date, status, requested_by, school_reimb_no) values ($1,$2,$3,$4,$5,'2027-03-01',$6,$7,$8)",
  [K, S, ET, title, amount, status, O, reimb]);
const SENT = await REQ('虚构已送学校', 500, 'at_school', 'BX-100');
const SENT2 = await REQ('虚构已送学校乙', 500, 'at_school', null);
const WAIT = await REQ('虚构待送学校', 800, 'committed', null);
const WAIT2 = await REQ('虚构待送学校带号', 900, 'committed', 'BX-900');
const rowOf = (reimb, amount, title) => JSON.stringify([{ posted_on: '2027-03-05', voucher_no: 'PZ-270-1', reimb_no: reimb, amount, title }]);

let ir = (await as(F, () => one('select import_ledger($1, $2::jsonb, null, null, null) v', [K, rowOf('BX-100', 500, '虚构差旅')]))).v;
assert.deepEqual([ir.matched, ir.added], [1, 0], '按报销单号对上已送学校的申请'); n++;
assert.equal((await one('select status, school_reimb_no from expense_request where id = $1', [SENT])).status, 'posted', '对上的是带这个单号的申请'); n++;
assert.equal((await one('select status from expense_request where id = $1', [SENT2])).status, 'at_school', '同额的另一笔不动'); n++;

ir = (await as(F, () => one('select import_ledger($1, $2::jsonb, null, null, null) v', [K, rowOf(null, 500, '虚构差旅二')]))).v;
assert.deepEqual([ir.matched, ir.added], [1, 0], '没有单号时按金额对上已送学校的申请'); n++;
assert.equal((await one('select status from expense_request where id = $1', [SENT2])).status, 'posted', '同额行配给已送学校的申请'); n++;

ir = (await as(F, () => one('select import_ledger($1, $2::jsonb, null, null, null) v', [K, rowOf(null, 800, '虚构耗材')]))).v;
assert.deepEqual([ir.matched, ir.added], [0, 1], '同额行不配已批准待提交的申请，另记一笔'); n++;
assert.equal((await one('select status from expense_request where id = $1', [WAIT])).status, 'committed', '待送学校的申请留在原状态'); n++;
const stray = await one("select id, status, school_reimb_no from expense_request where card_id = $1 and title = '虚构耗材'", [K]);
assert.equal(stray.status, 'posted', '明细账这一行记成已入账'); n++;

// 已批准待提交的申请即使带了单号，也不按单号配走（单号只在送学校之后才有，这里防历史数据）
ir = (await as(F, () => one('select import_ledger($1, $2::jsonb, null, null, null) v', [K, rowOf('BX-900', 900, '虚构办公')]))).v;
assert.deepEqual([ir.matched, ir.added], [0, 1], '单号也不配待送学校的申请'); n++;
assert.equal((await one('select status from expense_request where id = $1', [WAIT2])).status, 'committed', '带号的待送申请也不动'); n++;

// ---------- 四、页面入口与 worker ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
assert.ok(/set_fund_project_school_no: \[\['id', 'uuid'\], \['school_no', 'text'\]\]/.test(worker), 'worker 开放 set_fund_project_school_no'); n++;
assert.ok(/register_school_reject: \[\['year', 'int'\], \['fund_project_id', 'uuid'\], \['kind', 'text'\], \['note', 'text'\], \['amount', 'numeric'\], \['scope', 'text'\]\]/.test(worker), 'worker 开放 register_school_reject'); n++;
assert.ok(worker.includes("'school_apply_reject'"), 'api.school_apply_reject 在 VIEWS 里'); n++;
const funds = readFileSync('web/src/native/finance/fields.tsx', 'utf8');
assert.ok(funds.includes("saveEdit('fund_project', p.id, fundNow(p), v)") && funds.includes("school_no: t('学校项目号')"), '经费项目页：填学校项目号的入口'); n++;
const school = readFileSync('web/src/pages/SchoolIssue.tsx', 'utf8');
assert.ok(school.includes("rpc('register_school_reject'") && school.includes("t('登记学校驳回或少给')"), '06 下达：登记学校驳回或少给的入口'); n++;
const led = readFileSync('web/src/pages/Ledger.tsx', 'utf8');
assert.ok(/报销单号/.test(led) && /reimb_no: x\.reimb/.test(led), '明细账导入页：从文件读学校报销单号传给 import_ledger'); n++;
const guide = readFileSync('web/src/guide.tsx', 'utf8');
assert.ok(guide.includes('登记学校驳回或少给') && guide.includes('学校项目号'), '使用指南写明入口'); n++;
const manual = readFileSync('docs/manual/finance.md', 'utf8');
assert.ok(manual.includes('登记学校驳回或少给') && manual.includes('学校项目号') && manual.includes('报销单号'), '财务手册写明入口和配对规则'); n++;

console.log(`school-reimb：${n} 项断言全部通过`);
