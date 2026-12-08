// 研究目录（0301 api.research_unit；web/src/pages/Research.tsx；MCP research_units）。只用虚构数据。核对：
// 一、视图的列、不带预算数字，页面用的视图都在 Worker 的白名单里；
// 二、可见性与 api.project 一致：已成立、申请中的全中心可见，已结束的只有财务岗、负责人、名单里的人和中心负责人看得到；
// 三、本期阶段稿、本期双周表、最近里程碑、我参与的各列的口径；
// 四、导航与旧地址：课题管理 → 研究目录（研究单元申请的定位 → 立项与延续申请），课题汇总 → 财务纵览（第二轮整理起经费使用并入财务）；通知卡片不再指向旧地址。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const TODAY = '2026-12-09', PERIOD = '2026-12-07';   // 本期 12-07 起的两周（不是登记日）
await q("select set_config('app.today',$1,false)", [TODAY]);

// ---------- 一、列与白名单 ----------
const cols = (await q("select column_name c from information_schema.columns where table_schema = 'api' and table_name = 'research_unit' order by ordinal_position")).map((r) => r.c);
for (const c of ['id', 'code', 'name', 'topic_id', 'topic_code', 'topic_name', 'owner_name', 'unit_status', 'recruiting', 'aldine_main', 'period_start', 'snapshot_id', 'snapshot_in', 'biweekly_in', 'biweekly_missed', 'milestone_venue', 'milestone_cycle', 'milestone_status', 'mine']) {
  assert.ok(cols.includes(c), `api.research_unit 少了 ${c}`); n++;
}
assert.ok(cols.every((c) => !/budget|amount|fixed|used|money|cap|declared|applied/.test(c)), `研究目录不该带预算数字：${cols.join(',')}`); n++;
const worker = readFileSync('worker/src/index.ts', 'utf8');
const whitelist = worker.slice(worker.indexOf('export const VIEWS'), worker.indexOf(']);', worker.indexOf('export const VIEWS')));
const page = readFileSync('web/src/pages/Research.tsx', 'utf8');
for (const v of new Set([...page.matchAll(/\[\s*'([a-z_]+)'\s*\]/g)].map((m) => m[1]))) { assert.ok(whitelist.includes(`'${v}'`), `${v} 不在 Worker 的 VIEWS 里`); n++; }
assert.ok(!/money\(|num\(|budget_line|line_exec|unit_exec/.test(page), '研究目录、研究汇总、里程碑页不取、不显示预算数字'); n++;
assert.ok(/name: 'research_units'/.test(worker) && /readView\(run, uid, 'research_unit'/.test(worker), 'MCP 的 research_units 读同一张视图、以持有人身份'); n++;

// ---------- 二、可见性 ----------
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const TO = await user('虚构课题负责人'), P = await user('虚构单元负责人'), A = await user('虚构成员甲'), X = await user('虚构旁人'), F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director');
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-R','虚构课题',$1,'big',true,false,'project') returning id", [TO]))[0].id;
const unit = async (code, name, active, proposed) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values($1,$2,$3,'paper',$4,$5,$6,'project','2026-11-20') returning id", [code, name, P, topic, active, proposed]))[0].id;
const U1 = await unit('DEMO-R-01', '虚构单元一', true, false), U2 = await unit('DEMO-R-02', '虚构单元二', true, false);
const UA = await unit('DEMO-R-03', '虚构申请中', true, true), UE = await unit('DEMO-R-04', '虚构已结束', false, false);
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01'), ($3,$2,'2026-11-01')", [U1, A, UE]);
const codes = async (uid) => (await call(uid, 'select code from api.research_unit order by code')).map((r) => r.code);
assert.deepEqual(await codes(X), ['DEMO-R-01', 'DEMO-R-02', 'DEMO-R-03']); n++;                  // 旁人：进行中、申请中
for (const who of [P, A, F, D]) { assert.deepEqual(await codes(who), ['DEMO-R-01', 'DEMO-R-02', 'DEMO-R-03', 'DEMO-R-04']); n++; }   // 负责人、名单里的人、财务岗、中心负责人连已结束的也看得到
assert.deepEqual(await codes(null), []); n++;                                                    // 未登录看不到
assert.deepEqual(await codes(TO), ['DEMO-R-01', 'DEMO-R-02', 'DEMO-R-03']); n++;                // 课题负责人不在名单上的，已结束的看不到（与 api.project 一致）
// 与 api.project 同一套规则：研究单元那几行一一对应
for (const who of [X, A, F, TO]) {
  const pv = (await call(who, "select code from api.project where layer = 'paper' and parent_id = $1 order by code", [topic])).map((r) => r.code);
  assert.deepEqual(await codes(who), pv); n++;
}

// ---------- 三、各列的口径 ----------
await db.exec('set session_replication_role = replica');
await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,1,'https://example.test/a',$3)", [U1, PERIOD, P]);          // 本期交了
await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-11-23',1,'https://example.test/b',$2)", [U2, P]);    // 上一期交的，不算本期
await q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,$2,'idea','问','做','变','分','下',$3)", [U1, PERIOD, P]);
await db.exec('set session_replication_role = origin');
// 投稿登记照常插入（触发器同步生成投稿点，0303 起最近里程碑取里程碑表）
await q("insert into submission(project_id,relation,venue,cycle,forum,title,status) values($1,'self','ACL','2026-08-01','f1','虚构稿','resubmitted'), ($1,'self','EMNLP','2026-11-01','f2','虚构稿','review'), ($1,'prior','NAACL','2026-12-01','f3','前作','review')", [U1]);
const rows = Object.fromEntries((await call(A, 'select * from api.research_unit')).map((r) => [r.code, r]));
const r1 = rows['DEMO-R-01'], r2 = rows['DEMO-R-02'], ra = rows['DEMO-R-03'], re = rows['DEMO-R-04'];
assert.equal(new Date(r1.period_start).toISOString().slice(0, 10), PERIOD); n++;
assert.equal(r1.snapshot_in, true); n++; assert.ok(r1.snapshot_id); n++;
assert.equal(r2.snapshot_in, false); n++; assert.equal(r2.snapshot_id, null); n++;
assert.equal(r1.biweekly_in, true); n++; assert.equal(r2.biweekly_in, false); n++;
assert.equal(ra.biweekly_in, false); n++; assert.equal(ra.biweekly_missed, null); n++;            // 申请中的不登双周表，也不算未登记
assert.deepEqual([r1.unit_status, r2.unit_status, ra.unit_status, re.unit_status], ['active', 'active', 'applying', 'ended']); n++;
assert.deepEqual([r1.milestone_venue, new Date(r1.milestone_cycle).toISOString().slice(0, 7), r1.milestone_status, r1.milestone_kind], ['EMNLP', '2026-11', 'review', 'submit']); n++;   // 最近一轮本稿的投稿点，前作不算
assert.equal(r2.milestone_venue, null); n++;
assert.deepEqual([r1.mine, r2.mine, re.mine], [true, false, true]); n++;                        // 名单里的人
assert.equal((await call(P, "select bool_and(mine) m from api.research_unit"))[0].m, true); n++;  // 负责人
assert.equal((await call(X, "select bool_or(mine) m from api.research_unit"))[0].m, false); n++;
assert.deepEqual([r1.topic_code, r1.topic_name, r1.owner_name, r1.recruiting], ['DEMO-R', '虚构课题', '虚构单元负责人', true]); n++;
// 本期双周表、连续未登记与双周表页同一口径（api.biweekly_status）
const bw = Object.fromEntries((await call(X, 'select project_id, filled, missed from api.biweekly_status')).map((r) => [r.project_id, r]));
for (const r of [r1, r2]) { assert.deepEqual([r.biweekly_in, r.biweekly_missed], [bw[r.id].filled, bw[r.id].missed]); n++; }

// ---------- 四、导航与旧地址 ----------
const main = readFileSync('web/src/main.tsx', 'utf8');
const src = main.slice(main.indexOf('export function movedRoute'), main.indexOf('\n}\n', main.indexOf('export function movedRoute')) + 2)
  .replace('export function movedRoute(route: string): string | null', 'return function (route)');
const movedRoute = new Function(src)();
const ID = '11111111-2222-3333-4444-555555555555';
assert.equal(movedRoute('/projects'), '/research'); n++;
assert.equal(movedRoute(`/projects/${ID}`), `/research/apply/${ID}`); n++;                        // 研究单元申请的定位（待办、飞书卡片）；第 4 步起在研究目录「研究单元申请」一栏
assert.equal(movedRoute('/s-topic'), '/s-finance'); n++;
for (const r of ['/research', '/s-finance', '/apply', `/unit/${ID}`, `/topic/${ID}`, '/']) { assert.equal(movedRoute(r), null); n++; }
assert.equal(movedRoute('/biweekly'), '/unit/mine/biweekly'); n++;                               // 第 4 步：双周表在研究单元主页登
assert.equal(movedRoute(`/project/${ID}`), `/topic/${ID}`); n++;                                  // 第 3 步：课题页改到 #/topic，研究单元再由课题页转去 #/unit
assert.ok(/location\.replace\(`#\$\{moved\}`\)/.test(main), '旧地址用 location.replace 换，不留历史'); n++;
const nav = readFileSync('web/src/nav.ts', 'utf8');   // 边栏各组定义在 nav.ts（第二轮整理）
for (const [label, home] of [['研究', '/s-research'], ['财务', '/s-finance']]) { assert.ok(nav.includes(`label: t('${label}'), home: '${home}'`), `导航「${label}」组标题进 ${home}`); n++; }
// 第 5 步：备用金、报销咨询并进「支出」，群通知记录并进「任务」，成了栏（nav.ts ITEM_TABS，见 test/merge-rest.test.mjs）
for (const p of ['/research', '/iterate', '/outcome', '/apply', '/promotion', '/paper-post', '/parallel-report', '/budget-year', '/requests', '/resource', '/guide', '/path', '/members', '/courses', '/council', '/tasks']) {
  assert.ok(nav.includes(`['${p}', t(`), `导航里少了 ${p}`); n++;
}
assert.ok(!nav.includes("['/projects', t(") && !nav.includes("home: '/s-topic'") && !nav.includes("home: '/s-spend'"), '导航不再有课题管理、课题汇总、经费使用'); n++;
const notices = worker.slice(worker.indexOf("[/^实际币投入/"), worker.indexOf("[/双周表/, '双周表'"));
assert.ok(!notices.includes("'/projects'") && !worker.includes('#/projects/${'), '通知卡片不再指向课题管理'); n++;
const bwPage = readFileSync('web/src/pages/Biweekly.tsx', 'utf8');
assert.ok(!bwPage.includes('export function Biweekly(') && /export function ReportForm\(/.test(bwPage), '双周表不再单独成页，登记表留给研究单元主页用（第 4 步）'); n++;
assert.ok(readFileSync('web/src/pages/Unit.tsx', 'utf8').includes('<ReportForm'), '双周表的登记在研究单元主页'); n++;
const research = readFileSync('web/src/pages/Research.tsx', 'utf8');
assert.ok(/<UnitApplyCard me=\{me\} focus=\{sub \|\| undefined\} \/>/.test(research), '研究单元申请在研究目录「研究单元申请」一栏，带定位（第 4 步）'); n++;
const staff = readFileSync('web/src/pages/Projects.tsx', 'utf8');
for (const k of ["'save_project'", "'set_project_morningstar'", '新增研究单元', '新立课题']) { assert.ok(staff.includes(k) || page.includes(k), `课题管理里财务岗的操作没丢：${k}`); n++; }
for (const f of ['web/src/pages/Project.tsx', 'web/src/pages/Unit.tsx']) { assert.ok(readFileSync(f, 'utf8').includes('<ProjectStaffActs'), `${f} 页首有财务岗操作`); n++; }

console.log(`research-directory：${n} 项断言全部通过`);
