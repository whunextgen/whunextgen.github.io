// 研究单元的基本项（0300）：三个状态由待批、停用算出，在招募开关接上双选，主 Aldine 项目、代码仓库、目标会议，结束研究单元，
// 申请中、已结束的不进本期统计和催交。回填用 0300 之前的库跑一遍。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort();
for (const f of files.filter((f) => f < '0300')) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0; const today = '2026-12-07';   // 登记日（每期第一天）
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.role_cache','',false)", [uid || '', today]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const P = await user('虚构负责人'), A = await user('虚构甲'), X = await user('虚构旁人'), D = await user('虚构中心负责人', 'director'), Q = await user('虚构申请人');
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [D]))[0].id;
const mk = async (code, owner, proposed) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values($1,$1,$2,'paper',$3,true,$4,'project','2026-11-20') returning id", [code, owner, topic, proposed]))[0].id;
const unit = await mk('DEMO-T-01', P, false), unit2 = await mk('DEMO-T-02', P, false), applying = await mk('DEMO-T-03', Q, true);
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit, A]);
// 0300 之前的阶段稿：DEMO-T-01 先从 Aldine 交、后一期贴链接，回填取最近一份从 Aldine 交的
await q("insert into snapshot(project_id,period_start,seq,link,submitted_by,aldine_project,aldine_commit) values($1,'2026-11-23',1,'https://clain-finance.pages.dev/nas/aldine/p/demoold01',$2,'demoold01',repeat('a',40))", [unit, P]);
await q("insert into snapshot(project_id,period_start,seq,link,submitted_by,aldine_project,aldine_commit) values($1,'2026-12-07',2,'https://clain-finance.pages.dev/nas/aldine/p/demomain01',$2,'demomain01',repeat('b',40))", [unit, P]);
await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-12-07',1,'https://example.com/draft',$2)", [unit2, P]);

for (const f of files.filter((f) => f >= '0300')) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const row = async (id) => (await q('select unit_status, recruiting, aldine_main, repo_url, target_venue, active from project where id = $1', [id]))[0];

// ---------- 一、回填 ----------
assert.deepEqual(Object.values(await row(unit)).slice(0, 3), ['active', true, 'demomain01']); n++;
assert.deepEqual(Object.values(await row(unit2)).slice(0, 3), ['active', true, null]); n++;          // 只贴过链接的没有主 Aldine 项目
assert.deepEqual(Object.values(await row(applying)).slice(0, 2), ['applying', true]); n++;
assert.deepEqual(Object.values((await q('select unit_status, recruiting from project where id = $1', [topic]))[0]), [null, null]); n++;   // 课题没有这几项
await raises(/generated|生成|only be updated to DEFAULT/, () => q("update project set unit_status = 'ended' where id = $1", [unit]));   // 状态不能直接写
await q("update project set repo_url = 'https://x.example' where id = $1", [topic]);
assert.equal((await q('select repo_url from project where id = $1', [topic]))[0].repo_url, null); n++;   // 课题不记基本项

// ---------- 二、批准即进行中；停用即已结束 ----------
await q('update project set proposed = false where id = $1', [applying]);
assert.equal((await row(applying)).unit_status, 'active'); n++;
await q('update project set proposed = true where id = $1', [applying]);

// ---------- 三、基本项：负责人、名单里的人、中心负责人改；旁人不行；格式校验 ----------
const basic = (uid, f, v, u = unit) => call(uid, 'select set_unit_basic($1,$2,$3)', [u, f, v]);
await basic(A, 'repo_url', ' https://github.com/demo/repo ');
await basic(P, 'target_venue', 'ACL 2027');
await basic(D, 'aldine_main', 'DemoMain02');
assert.deepEqual(Object.values(await row(unit)).slice(2, 5), ['demomain02', 'https://github.com/demo/repo', 'ACL 2027']); n++;
await raises(/负责人、名单里的人和中心负责人/, () => basic(X, 'target_venue', 'NeurIPS'));
await raises(/请先登录/, () => basic(null, 'target_venue', 'NeurIPS'));
await raises(/https:\/\//, () => basic(A, 'repo_url', 'http://github.com/demo/repo'));
await raises(/https:\/\//, () => basic(A, 'repo_url', 'https://github.com/demo repo'));
await raises(/4 到 20 位/, () => basic(P, 'aldine_main', '../etc'));
await raises(/负责人或中心负责人设定/, () => basic(A, 'aldine_main', 'demomain03'));   // 绑定只由负责人、中心负责人改（0370）
await raises(/100 个字/, () => basic(A, 'target_venue', 'x'.repeat(101)));
await raises(/只能改/, () => basic(A, 'name', '别的名字'));
await raises(/研究单元不存在/, () => basic(D, 'target_venue', 'ACL', topic));
await basic(A, 'target_venue', '');                                                              // 空的即清掉
assert.equal((await row(unit)).target_venue, null); n++;
await basic(Q, 'target_venue', 'EMNLP 2027', applying);                                           // 申请中也能填
const pv = async (uid, id) => (await call(uid, 'select unit_status, recruiting, aldine_main, repo_url, target_venue, can_edit_basics, can_manage_unit from api.project where id = $1', [id]))[0];
assert.deepEqual(await pv(A, unit), { unit_status: 'active', recruiting: true, aldine_main: 'demomain02', repo_url: 'https://github.com/demo/repo', target_venue: null, can_edit_basics: true, can_manage_unit: false }); n++;
assert.deepEqual([(await pv(P, unit)).can_manage_unit, (await pv(D, unit)).can_manage_unit, (await pv(X, unit)).can_edit_basics], [true, true, false]); n++;
// 绑定 Aldine 项目（0603）：填编号或直接贴项目地址，都取 /p/ 后面那一段；不是项目地址的给出去哪新建、编号在哪的提示
await basic(P, 'aldine_main', ' https://clain-finance.pages.dev/nas/aldine/p/DemoMain05/ ');
assert.equal((await row(unit)).aldine_main, 'demomain05'); n++;
await basic(P, 'aldine_main', 'https://clain-finance.pages.dev/nas/aldine/p/demomain06');
assert.equal((await row(unit)).aldine_main, 'demomain06'); n++;
await raises(/在 Aldine 里新建项目/, () => basic(P, 'aldine_main', 'https://example.com/project/demo01'));
await basic(P, 'aldine_main', 'DemoMain02');

// ---------- 四、在招募：负责人或中心负责人开关；关上的不收新的意向，旁人在双选里看不到 ----------
await raises(/负责人或中心负责人/, () => call(A, 'select set_unit_recruiting($1,false)', [unit]));
await call(P, 'select set_unit_recruiting($1,false)', [unit]);
assert.equal((await row(unit)).recruiting, false); n++;
await raises(/现在不招募/, () => call(X, "select express_interest($1,'虚构的兴趣')", [unit]));
const rec = async (uid) => (await call(uid, 'select id, recruiting from api.recruit')).filter((r) => r.id === unit);
assert.equal((await rec(X)).length, 0); n++;
assert.deepEqual((await rec(P)).map((r) => r.recruiting), [false]); n++;                        // 负责人照样看得到（处理已有的意向、开试做期）
assert.equal((await rec(A)).length, 1); n++;
assert.equal((await call(X, 'select recruiting from api.recruit where id = $1', [topic]))[0].recruiting, true); n++;   // 课题照旧
await call(D, 'select set_unit_recruiting($1,true)', [unit]);
assert.ok(await call(X, "select express_interest($1,'虚构的兴趣')", [unit])); n++;
assert.equal((await rec(X)).length, 1); n++;

// ---------- 五、结束：负责人或中心负责人；申请中的不用结束；结束即停用，不再催交、不进本期分母 ----------
const bw = async () => (await call(P, 'select project_id from api.biweekly_status')).map((r) => r.project_id);
assert.ok((await bw()).includes(unit) && !(await bw()).includes(applying)); n++;
await raises(/负责人或中心负责人/, () => call(A, 'select end_unit($1)', [unit2]));
await raises(/申请中/, () => call(Q, 'select end_unit($1)', [applying]));
await call(P, 'select end_unit($1)', [unit2]);
assert.deepEqual([(await row(unit2)).unit_status, (await row(unit2)).active], ['ended', false]); n++;
await raises(/已经结束/, () => call(P, 'select end_unit($1)', [unit2]));
await raises(/已结束/, () => call(P, 'select set_unit_recruiting($1,true)', [unit2]));
await raises(/已结束/, () => basic(P, 'target_venue', 'ACL', unit2));
assert.ok(!(await bw()).includes(unit2)); n++;                                                    // 双周表登记情况、首页待办
assert.ok(!(await call(P, 'select project_id from api.unit_status')).some((r) => r.project_id === unit2)); n++;   // 停滞
await raises(/尚未成立或已停用/, () => call(P, "select save_biweekly_report($1,$2,null,'问题','完成','判断',null,null,'下一步')", [unit2, today]));
await raises(/已成立的研究单元/, () => call(P, "select save_snapshot($1,'https://example.com/d2')", [unit2]));
assert.ok(!(await call(X, 'select id from api.recruit')).some((r) => r.id === unit2)); n++;
// 已结束的：负责人、中心负责人还看得到，旁人看不到
assert.equal((await pv(P, unit2)).unit_status, 'ended'); n++;
assert.equal((await pv(D, unit2)).unit_status, 'ended'); n++;
assert.equal(await pv(X, unit2), undefined); n++;
// 停滞提醒（定时任务）只看进行中的
const stalled = (await q("select count(*)::int c from project where layer = 'paper' and active and not proposed"))[0].c;
assert.equal(stalled, 1); n++;

// ---------- 六、重新开始：只由中心负责人 ----------
await raises(/中心负责人/, () => call(P, 'select reopen_unit($1)', [unit2]));
await call(D, 'select reopen_unit($1)', [unit2]);
assert.deepEqual([(await row(unit2)).unit_status, (await row(unit2)).recruiting], ['active', true]); n++;
await raises(/没有结束/, () => call(D, 'select reopen_unit($1)', [unit2]));
// 财务岗在课题管理里取消「在用」、联席会议决议停用，同样记为已结束
await q('update project set active = false where id = $1', [unit2]);
assert.equal((await row(unit2)).unit_status, 'ended'); n++;

// ---------- 七、新申请默认在招募 ----------
const fresh = await mk('DEMO-T-04', Q, true);
assert.deepEqual(Object.values(await row(fresh)).slice(0, 2), ['applying', true]); n++;

console.log(`unit-basics: ${n} assertions passed`);
