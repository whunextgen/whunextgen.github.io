// 研究单元申请带附件（0785，#100104）。只用虚构数据。核对：
//   一、先传后交；谁看得到；二、类型、大小、个数的限制，别人传的带不进来；
//   三、退回重交附件还在，可以增删；不带附件参数的旧调用不动附件；毕业论文研究单元一样
//   四、去掉的、撤回申请的、传了一天没交的进清理名单，只有接口层取得走；五、成立以后不能再改
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort(), sqlOf = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
const M = files.find((f) => f.startsWith('0785_')) ?? '0785';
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
const user = async (name, role = 'member', kind = 'ra', rank = 'assistant') => { const id = (await one('insert into app_user(name,role,kind) values($1,$2,$3) returning id', [name, role, kind])).id; await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active',$3,$4)", [name, id, kind, rank]); return id; };
const D = await user('虚构中心负责人', 'director', 'teacher', 'director'), T = await user('虚构课题负责人', 'member', 'teacher', 'researcher'), A = await user('虚构申请人'), O = await user('虚构旁人'), G = await user('虚构博士生', 'member', 'phd');
const P = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('P-31','虚构课题',$1,'big',true,false,'project') returning id", [T])).id;
let k = 0;
const up = (u, name = '虚构方案.pdf', kind = 'pdf', size = 1000) => val(u, 'select unit_file_save($1,$2,$3,$4)', [`DemoUnitFile${++k}`, name, kind, size]);
const put = (u, id, fs, name = '虚构长文本推理的错误传播机制') => val(u, 'select propose_unit($1,$2,$3,null,null,$4,null,$5)', [id, P, name, '虚构说明：研究内容和经费', fs]);
const filesOf = async (u, id) => (await call(u, 'select files from api.unit_apply where id = $1', [id]))[0]?.files.map((x) => x.name);
const see = async (u, f) => (await call(u, 'select name, kind from unit_file_get($1)', [f])).length;
const openId = async (id) => (await one("select id from center_decision where kind = 'unit' and ref_id = $1 and status = 'open'", [id])).id;

const f1 = await up(A), f2 = await up(A, '虚构论文图.png', 'png');
eq([await see(A, f1), await see(D, f1), await see(O, f1)], [1, 0, 0], '没提交的只有自己看得到');
const u = await put(A, null, `${f1},${f2}`);
eq(await filesOf(A, u), ['虚构方案.pdf', '虚构论文图.png']);
eq([await see(A, f1), await see(D, f1), await see(T, f1), await see(O, f1)], [1, 1, 1, 0], '与申请同一可见范围');
eq((await filesOf(O, u)), undefined);

await raises(/只收/, () => up(A, 'x.docx', 'docx')); await raises(/20MB/, () => up(A, 'x.pdf', 'pdf', 20971521));
const theirs = await up(O);
await raises(/失效/, () => put(A, u, `${f1},${theirs}`));
await raises(/编号有误/, () => put(A, u, 'abc'));
const many = []; for (let i = 0; i < 6; i++) many.push(await up(A, `虚构${i}.jpg`, 'jpg'));
await raises(/至多 5 个/, () => put(A, u, many.join(',')));
eq((await filesOf(A, u)).length, 2, '不成的什么都没动');
await raises(/申请人/, () => put(O, u, theirs));

// 内容没变、只加附件也算数
const f3 = await up(A, '虚构补充.pdf');
await put(A, u, `${f1},${f2},${f3}`); eq((await filesOf(A, u)).length, 3);
eq((await one("select count(*)::int c from center_decision where ref_id = $1 and status = 'open'", [u])).c, 1);
// 退回重交
await call(D, 'select decide_center($1,false,$2)', [await openId(u), '虚构原因']);
eq((await filesOf(A, u)).length, 3, '退回后还在');
await val(A, 'select propose_unit($1,$2,$3,null,null,$4,null)', [u, P, '虚构长文本推理的错误传播与修正', '虚构说明：改过']);
eq((await filesOf(A, u)).length, 3, '旧调用不动附件');
await put(A, u, `${f1},${f3}`, '虚构长文本推理的错误传播与修正'); eq(await filesOf(D, u), ['虚构方案.pdf', '虚构补充.pdf']);

// 清理
const trash = async () => (await call(null, 'select file_token from unit_file_trash_take()')).map((x) => x.file_token);
await raises(/不能执行/, () => call(A, 'select * from unit_file_trash_take()'));
eq(await trash(), ['DemoUnitFile2']); eq(await trash(), []);
await q("update unit_apply_file set uploaded_at = now() - interval '2 days' where id = any($1::uuid[])", [many]);
eq((await trash()).length, 6, '传了一天没交的');
await put(A, u, 'none', '虚构长文本推理的错误传播与修正'); eq(await filesOf(A, u), []); eq((await trash()).length, 2);
const f4 = await up(A); await put(A, u, f4, '虚构长文本推理的错误传播与修正');
await call(D, 'select decide_center($1,true,null)', [await openId(u)]);
eq(await filesOf(O, u), ['虚构方案.pdf'], '成立以后全中心可见，和申请一样');
const f5 = await up(A);
await raises(/./, () => put(A, u, f5, '虚构长文本推理的错误传播与修正'));

// 毕业论文研究单元
const g = await up(G), th = await val(G, 'select propose_thesis_unit($1,$2,null,null,$3,null,$4)', [P, '虚构大模型推理的可解释性研究', '虚构说明', g]);
eq(await filesOf(G, th), ['虚构方案.pdf']);
await call(G, 'select withdraw_unit($1)', [th]); eq((await trash()).length, 1, '撤回申请，文件一并清掉');
await db.exec(sqlOf(M)); eq((await filesOf(A, u)).length, 1, '可以重跑');
console.log(`unit-apply-files: ${n} ok`);
process.exit(0);
