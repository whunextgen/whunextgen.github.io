// 课题的钱（0302；web/src/pages/Project.tsx「执行按研究单元分列」「兑给研究单元的币」、设备在用的研究单元）。只用虚构数据。核对：
// 一、支出申请的研究单元选填：不指明即课题自身的开销，记在课题名下；指明的照旧核对；不在名单里的照旧拦；资源申领不动；
// 二、api.topic_unit_exec：每个研究单元一行、课题自身一行，按年度加总与课题的预算执行（api.line_exec）一致；兑成名义币的算已入账、记在兑给的单元；
//     只挂经费卡、没有预算行的支出（2026 年那些）不进来；
// 三、可见性不放宽：合计与 line_exec 同一规则，视图不带逐笔的列；逐笔（api.request）照旧；
// 四、兑给研究单元的币：取 api.budget_coin_exchange，按季度、研究单元列，兑换的函数不动；
// 五、设备在用的研究单元：入库时记到课题、在用单元默认填申请所记的研究单元；只能选本课题下的研究单元；课题负责人、财务岗可改，别人不能；
// 六、页面与 Worker：课题页、研究单元主页取的视图都在白名单里。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
// 以某人的身份调内部函数（不切换数据库角色，只设当前用户）
const asUser = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid || '']); return q(sql, p); };
const fails = async (uid, sql, p, re, msg) => { await assert.rejects(() => asUser(uid, sql, p), re, msg); n++; };
const failsApi = async (uid, sql, p, re, msg) => { await assert.rejects(() => call(uid, sql, p), re, msg); n++; };

const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const TO = await user('虚构课题负责人'), P1 = await user('虚构单元负责人甲'), P2 = await user('虚构单元负责人乙'), A = await user('虚构成员甲');
const T = await user('虚构课题成员'), X = await user('虚构旁人'), F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director');
const project = async (code, name, owner, layer = 'big', parent = null, extra = {}) => (await q(
  "insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$2,$3,$4,$5,$6,$7,$8) returning id",
  [code, name, owner, layer, parent, extra.active ?? true, extra.proposed ?? false, extra.kind ?? 'project']))[0].id;
const topic = await project('DEMO-M', '虚构课题', TO);
const U1 = await project('DEMO-M-01', '虚构单元一', P1, 'paper', topic), U2 = await project('DEMO-M-02', '虚构单元二', P2, 'paper', topic);
const UP = await project('DEMO-M-03', '虚构申请中', P1, 'paper', topic, { proposed: true });
const other = await project('DEMO-N', '虚构另一课题', D), UO = await project('DEMO-N-01', '虚构别家单元', D, 'paper', other);
const pub = await project('DEMO-G', '虚构公共开支', D, 'big', null, { kind: 'public' });
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01'), ($3,$2,'2026-11-01'), ($4,$5,'2026-11-01')", [U1, A, U2, topic, T]);

// ---------- 一、支出申请：研究单元选填 ----------
const owner = async (uid, unit) => (await asUser(uid, 'select expense_owner($1, $2) v', [topic, unit]))[0].v;
assert.equal(await owner(A, null), topic, '不指明研究单元：课题自身的开销'); n++;           // 原来在两个单元名单里须指明，现在不指明就是课题自身
assert.equal(await owner(A, U1), U1); n++;
assert.equal(await owner(A, topic), topic); n++;
assert.equal(await owner(T, null), topic); n++;                                                // 课题名单里的人
assert.equal(await owner(TO, null), topic); n++;                                               // 课题负责人
assert.equal(await owner(F, null), topic); n++;                                                // 财务岗
// 只在一个研究单元名单里的人，原来不指明会被自动记到那个单元；现在也是课题自身
const solo = await user('虚构只在单元一');
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [U1, solo]);
assert.equal(await owner(solo, null), topic, '只在一个研究单元名单里，不指明也不再自动记到那个单元'); n++;
await fails(X, 'select expense_owner($1, $2)', [topic, null], /本人不在该课题及其研究单元的成员名单内/, '旁人照旧拦');
await fails(X, 'select expense_owner($1, $2)', [topic, U1], /本人不在该研究单元成员名单内/, '指明了研究单元、本人不在名单里的照旧拦');
await fails(A, 'select expense_owner($1, $2)', [topic, UO], /所选研究单元不属于该预算行所在的课题/, '指明的研究单元须属于该课题');
await fails(P1, 'select expense_owner($1, $2)', [topic, UP], /尚未成立或已停用/, '申请中的研究单元不能记');
await fails(X, 'select expense_owner($1, $2)', [pub, null], /暂不能从中心公共开支申请/, '公共课题照旧');
assert.equal((await asUser(A, 'select expense_owner($1, null) v', [pub]))[0].v, pub, '公共课题：在任一名单里的人照旧可以'); n++;
// 提交支出申请、备用金都改用 expense_owner；资源申领（接口额度、设备申领）照旧用 request_owner
const def = async (sig) => (await q('select pg_get_functiondef($1::regprocedure) d', [sig]))[0].d;
const sub = await def('submit_project_request(uuid, uuid, text, numeric, date, boolean, text, uuid, uuid)');
assert.ok(sub.includes('tgt := expense_owner(pj.id, p_unit);') && !sub.includes('request_owner('), '提交支出申请：研究单元选填'); n++;
assert.ok(/p_line uuid, p_type uuid/.test(sub) && sub.includes("raise exception '预算行不存在'"), '预算行照旧必填'); n++;
assert.ok((await def('save_petty_cash(uuid, numeric, text, uuid, uuid)')).includes('tgt := expense_owner(l.project_id, p_unit);'), '备用金同样选填'); n++;
assert.ok((await def('save_resource_request(uuid, text, uuid, uuid, numeric, date, text, text, boolean, uuid)')).includes("request_owner(l.project_id, case when (select kind from project where id = l.project_id) = 'public' then null else p_unit end)"), '资源申领照旧；公共设备不分研究单元（0776）'); n++;
// 兑换名义币的函数不动：照旧须指定研究单元、公共课题不能兑
const ex = await def('exchange_budget(uuid, uuid, numeric)');
assert.ok(!ex.includes('expense_owner') && /unit/.test(ex), '兑换口子不变'); n++;
// 前端表单：研究单元选填，空着是课题自身
const form = readFileSync('web/src/native/requests/NewRequest.tsx', 'utf8');
assert.ok(form.includes("t('不指定（课题自身的开销）')") && !form.includes('请选择（本人在多个研究单元名单内）'), '支出申请表单：研究单元选填'); n++;
for (const f of ['web/src/native/requests/Petty.tsx', 'web/src/native/requests/NewRequest.tsx']) { assert.ok(!readFileSync(f, 'utf8').includes('申请记在本人所在的研究单元名下'), `${f} 不再写记在本人所在的研究单元名下`); n++; }

// ---------- 二、执行按研究单元分列 ----------
await db.exec('set session_replication_role = replica');
const budget = (await q("insert into project_budget(year,project_id,status) values(2027,$1,'submitted') returning id", [topic]))[0].id;
const line = async (purpose, fixed, b = budget) => (await q("insert into project_budget_line(budget_id,category_id,purpose,fixed) values($1,gen_random_uuid(),$2,$3) returning id", [b, purpose, fixed]))[0].id;
const L1 = await line('虚构设备', 50000), L2 = await line('虚构算力', 20000);
const b28 = (await q("insert into project_budget(year,project_id,status) values(2028,$1,'submitted') returning id", [topic]))[0].id;
const L28 = await line('虚构次年', 9000, b28);
const req = async (by, amount, status, proj, ln, title = '虚构支出') => (await q("insert into expense_request(card_id,subject_id,expense_type_id,title,amount,eta_date,status,requested_by,project_id,budget_line_id) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),$6,$1,'2027-03-10',$2,$3,$4,$5) returning id", [amount, status, by, proj, ln, title]))[0].id;
const r1 = await req(A, 1000, 'pending', U1, L1);
const r2 = await req(A, 2000, 'posted', U1, L1);
await q("insert into voucher(request_id,posted_on,amount) values($1,'2027-03-20',1950)", [r2]);   // 入账以学校明细账为准
await req(P2, 3000, 'committed', U2, L1);
await req(P2, 700, 'at_school', U2, L2);
const rt = await req(T, 400, 'committed', topic, L1, '虚构课题公用');                              // 课题自身
await req(TO, 600, 'posted', topic, L2);
await req(TO, 50, 'returned', null, L2);                                                         // 只挂预算行、没记名下的，也算课题自身
await req(A, 9999, 'rejected', U1, L1);                                                          // 退掉的不算
await req(A, 8888, 'released', U1, L1);
await req(A, 123, 'committed', U1, L28);                                                         // 次年
await req(A, 77777, 'posted', null, null);                                                       // 只挂经费卡、没有课题（2026 年那 259 笔）：不进课题执行
await q("insert into budget_coin_exchange(q_start,line_id,topic_id,unit_id,amount,coins,rate,by_user) values('2027-01-01',$1,$2,$3,3000,3000,1,$4), ('2027-01-01',$1,$2,$3,4000,4000,1,$4), ('2027-01-01',$1,$2,$5,500,500,1,$4)", [L2, topic, U1, TO, U2]);
await db.exec('set session_replication_role = origin');

const ue = async (uid, yr = 2027) => (await call(uid, 'select * from api.topic_unit_exec where topic_id = $1 and year = $2', [topic, yr]));
const rows = Object.fromEntries((await ue(X)).map((r) => [r.unit_code ?? '课题自身', r]));
const nums = (r) => [r.n, Number(r.used), Number(r.actual), Number(r.committed), Number(r.pending), Number(r.coin)];
assert.deepEqual(Object.keys(rows).sort(), ['DEMO-M-01', 'DEMO-M-02', '课题自身']); n++;
assert.deepEqual(nums(rows['DEMO-M-01']), [2, 1000 + 1950 + 7000, 1950 + 7000, 1000, 1000, 7000]); n++;   // 兑成名义币的算已入账
assert.deepEqual(nums(rows['DEMO-M-02']), [2, 3000 + 700 + 500, 500, 3700, 0, 500]); n++;
assert.deepEqual(nums(rows['课题自身']), [3, 400 + 600 + 50, 600, 450, 0, 0]); n++;
assert.equal(rows['课题自身'].unit_id, null); n++;
// 合计与课题的预算执行一致
const le = (await call(X, 'select sum(used) used, sum(actual) actual, sum(pending) pending from api.line_exec where project_id = $1 and year = 2027', [topic]))[0];
const tot = Object.values(rows).reduce((s, r) => ({ used: s.used + Number(r.used), actual: s.actual + Number(r.actual), pending: s.pending + Number(r.pending) }), { used: 0, actual: 0, pending: 0 });
assert.deepEqual(tot, { used: Number(le.used), actual: Number(le.actual), pending: Number(le.pending) }, '按研究单元合计与课题执行一致'); n++;
for (const ln of [L1, L2]) {   // 逐行也对得上
  const a = (await q('select used, actual from v_line where id = $1', [ln]))[0];
  const b = (await q("select coalesce(sum(case when r.status = 'posted' then coalesce(v.amount, r.amount) else r.amount end), 0) used from expense_request r left join voucher v on v.request_id = r.id where r.budget_line_id = $1 and r.status in ('pending','committed','at_school','returned','posted')", [ln]))[0];
  const c = (await q('select coalesce(sum(amount), 0) s from budget_coin_exchange where line_id = $1', [ln]))[0];
  assert.equal(Number(a.used), Number(b.used) + Number(c.s)); n++;
}
assert.deepEqual((await ue(X, 2028)).map((r) => [r.unit_code, Number(r.used)]), [['DEMO-M-01', 123]], '按年度分开'); n++;
// 课题页现有执行数（取 line_exec）与新栏合计一致：页面上两处都取这两张视图
const page = ['TopicPage', 'panes'].map((f) => readFileSync(`web/src/native/topic/${f}.tsx`, 'utf8')).join('\n');
assert.ok(/ue: \['topic_unit_exec'\]/.test(page) && /exec: \['line_exec'\]/.test(page), '课题页取 topic_unit_exec 与 line_exec'); n++;
assert.ok(page.includes("t('课题自身')") && page.includes('id="sec-papers"'), '课题页按研究单元分列有课题自身一行'); n++;

// ---------- 三、可见性不放宽 ----------
const cols = (await q("select column_name c from information_schema.columns where table_schema = 'api' and table_name = 'topic_unit_exec'")).map((r) => r.c);
assert.ok(cols.every((c) => !/title|requested|requester|code$|line_id|card|voucher/.test(c) || c === 'unit_code'), `只给合计，不带逐笔：${cols}`); n++;
for (const who of [X, A, T, TO, P1, F, D]) {   // 与 line_exec 同一规则：已立项的课题登录的人都看得到合计
  assert.equal((await ue(who)).length, 3); n++;
  assert.equal((await call(who, 'select 1 from api.line_exec where project_id = $1', [topic])).length > 0, true); n++;
}
assert.deepEqual(await ue(null), [], '未登录看不到'); n++;
// 停用的课题：合计和 line_exec 一样，只有负责人、财务岗等看得到
await db.exec('set session_replication_role = replica'); await q('update project set active = false where id = $1', [topic]); await db.exec('set session_replication_role = origin');
for (const who of [X, A, TO, F]) {
  const a = (await ue(who)).length > 0, b = (await call(who, 'select 1 from api.line_exec where project_id = $1', [topic])).length > 0;
  assert.equal(a, b, `停用课题的可见性与 line_exec 一致（${who === X ? '旁人' : who === A ? '成员' : who === TO ? '负责人' : '财务'}）`); n++;
}
assert.equal((await ue(X)).length, 0); n++;
await db.exec('set session_replication_role = replica'); await q('update project set active = true where id = $1', [topic]); await db.exec('set session_replication_role = origin');
// 逐笔照旧：课题自身那一笔，旁人、研究单元负责人看不到；申请人、课题负责人、财务岗看得到
const sees = async (uid, id) => (await call(uid, 'select 1 from api.request where id = $1', [id])).length === 1;
assert.deepEqual([await sees(X, rt), await sees(P1, rt), await sees(A, rt), await sees(T, rt), await sees(TO, rt), await sees(F, rt)], [false, false, false, true, true, true]); n++;
assert.deepEqual([await sees(X, r1), await sees(P2, r1), await sees(A, r1), await sees(P1, r1)], [false, false, true, true], '研究单元那一笔照旧'); n++;

// ---------- 四、兑给研究单元的币 ----------
const cx = await call(X, 'select q_start, unit_code, amount, coins from api.budget_coin_exchange where topic_id = $1 order by unit_code, amount', [topic]);
assert.deepEqual(cx.map((r) => [r.unit_code, Number(r.amount), Number(r.coins)]), [['DEMO-M-01', 3000, 3000], ['DEMO-M-01', 4000, 4000], ['DEMO-M-02', 500, 500]]); n++;
assert.ok(/cxs: \['budget_coin_exchange'\]/.test(page) && page.includes('id="sec-coins"') && /qLabel\(/.test(page), '课题页按季度列兑给各研究单元的币'); n++;
assert.equal((await call(null, 'select 1 from api.budget_coin_exchange')).length, 0, '未登录看不到'); n++;

// ---------- 五、设备在用的研究单元 ----------
await db.exec('set session_replication_role = replica');
const res = (await q("insert into resource(kind,name,total) values('asset','虚构工作站',3) returning id"))[0].id;
const api = (await q("insert into resource(kind,name,total) values('api','虚构接口',100) returning id"))[0].id;
await db.exec('set session_replication_role = origin');
// 入库：支出申请记在研究单元名下的设备，记到课题上，在用单元默认填那个研究单元
const sIn = async (rid, reqId) => (await q("insert into resource_stock(resource_id,qty,received_on,expense_request_id) values($1,1,'2027-03-21',$2) returning id, project_id, unit_id, budget_line_id", [rid, reqId]))[0];
const s1 = await sIn(res, r2);
assert.deepEqual([s1.project_id, s1.unit_id, s1.budget_line_id], [topic, U1, L1], '设备记在课题上，注明在用的研究单元'); n++;
const s2 = await sIn(res, rt);
assert.deepEqual([s2.project_id, s2.unit_id], [topic, null], '课题自身买的设备，在用单元空着'); n++;
const s3 = await sIn(api, r2);
assert.deepEqual([s3.project_id, s3.unit_id], [U1, null], '接口额度的入库照旧'); n++;
// 只能是本课题下的研究单元
await assert.rejects(() => q('update resource_stock set unit_id = $1 where id = $2', [UO, s2.id]), /须是该设备所属课题下的研究单元/); n++;
await assert.rejects(() => q('update resource_stock set unit_id = $1 where id = $2', [topic, s2.id]), /须是该设备所属课题下的研究单元/); n++;
// 谁能改：课题负责人、财务岗；研究单元负责人、成员、旁人不能
const set = (uid, stock, unit) => call(uid, 'select set_asset_unit($1, $2)', [stock, unit]);
for (const who of [P1, P2, A, T, X]) await failsApi(who, 'select set_asset_unit($1, $2)', [s2.id, U2], /课题负责人或财务岗/, '别人不能改');
await failsApi(null, 'select set_asset_unit($1, $2)', [s2.id, U2], /请先登录/, '未登录');
await set(TO, s2.id, U2);
assert.equal((await q('select unit_id from resource_stock where id = $1', [s2.id]))[0].unit_id, U2); n++;
await set(F, s2.id, null);
assert.equal((await q('select unit_id from resource_stock where id = $1', [s2.id]))[0].unit_id, null, '财务岗可清掉'); n++;
await failsApi(TO, 'select set_asset_unit($1, $2)', [s2.id, UO], /只能选本课题下的研究单元/, '别的课题的研究单元不能选');
await failsApi(TO, 'select set_asset_unit($1, $2)', [s2.id, topic], /只能选本课题下的研究单元/, '课题本身不是研究单元');
await failsApi(TO, 'select set_asset_unit($1, $2)', [s2.id, UP], /还在申请中/, '申请中的研究单元不能选');
await failsApi(TO, 'select set_asset_unit($1, $2)', [s3.id, U1], /不是课题出资购置的/, '接口额度不走这里');
// 课题页、研究单元主页的设备列表
const pa = async (uid, f, v) => call(uid, `select id, project_id, unit_id, unit_code, can_set_unit from api.project_asset where ${f} = $1 order by received_on, id`, [v]);
assert.equal((await pa(X, 'project_id', topic)).length, 2, '课题页列出课题出资的设备，旁人也看得到（照旧）'); n++;
assert.deepEqual((await pa(X, 'unit_id', U1)).map((r) => [r.project_id, r.unit_code]), [[topic, 'DEMO-M-01']], '研究单元主页：课题出资、在本单元用'); n++;
assert.deepEqual((await pa(X, 'project_id', U1)), [], '设备不记在研究单元上'); n++;
assert.deepEqual([...new Set((await pa(TO, 'project_id', topic)).map((r) => r.can_set_unit))], [true]); n++;
assert.deepEqual([...new Set((await pa(F, 'project_id', topic)).map((r) => r.can_set_unit))], [true]); n++;
assert.deepEqual([...new Set((await pa(P1, 'project_id', topic)).map((r) => r.can_set_unit))], [false]); n++;
// 申领优先：注明在用单元的，那个单元名单里的人优先；没注明的，课题名单里的人优先
assert.deepEqual((await q('select asset_priority($1, $2) a, asset_priority($1, $3) b, asset_priority($1, $4) c', [res, A, T, X]))[0], { a: true, b: true, c: false }); n++;

// ---------- 六、页面与 Worker ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
const whitelist = worker.slice(worker.indexOf('export const VIEWS'), worker.indexOf(']);', worker.indexOf('export const VIEWS')));
for (const v of ['topic_unit_exec', 'budget_coin_exchange', 'project_asset', 'line_exec']) { assert.ok(whitelist.includes(`'${v}'`), `${v} 不在 Worker 的 VIEWS 里`); n++; }
assert.ok(/set_asset_unit: \[\['stock', 'uuid'\], \['unit', 'uuid'\]\]/.test(worker), 'set_asset_unit 登记在 RPC'); n++;
const unitPage = readFileSync('web/src/native/unit/UnitPage.tsx', 'utf8');
assert.ok(/assets: \['(project|topic)_asset', \{ unit_id: id \}\]/.test(unitPage) && readFileSync('web/src/native/unit/ResourcePane.tsx', 'utf8').includes('assets'), '研究单元主页列出课题出资、在本单元用的设备'); n++;
assert.ok(!/topic_unit_exec|budget_line|line_exec/.test(unitPage), '研究单元主页不显示课题的预算'); n++;

console.log(`topic-money：${n} 项断言全部通过`);
