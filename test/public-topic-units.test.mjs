// 公共课题里标了 hosts_units 的可以挂研究单元（0776）。只用虚构数据。核对：
//   一、Intern、Assistant 能在标了的公共课题下申请；别的公共课题照旧不行；中心负责人同意即成立，研究单元是普通研究单元（kind = 'project'）；
//   二、人员、安排、研究目录、成员人数都看得到它；三、换课题、改课题不把它变成公共的；
//   四、课题本身仍是公共课题：档次、上限、预算期预算、改名、直接加人、兑名义币照旧；
//   五、支出申请写明研究单元的记在研究单元上，审批照公共课题直接到中心负责人；不写的记在课题上；六、0776 可以重跑，只标 P-03。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const M = readFileSync('supabase/migrations/0776_public_topic_units.sql', 'utf8');
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-16',false), set_config('app.now','2026-12-16T10:00:00+08:00',false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '']);
const call = async (uid, sql, p = []) => { await ctx(uid); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); await ctx(null); } };
const inner = async (uid, sql, p = []) => { await ctx(uid); try { return await q(sql, p); } finally { await ctx(null); } };   // 内部函数：只设当前用户
const raises = async (re, fn) => { let e = null; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当报错：${re}`); assert.match(e.message, re); n++; };
const user = async (name, rank, role = 'member', kind = 'ra') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active',$3,$4)", [name, id, kind, rank]);
  return id;
};
const pid = async (u) => (await one('select id from person where user_id = $1', [u])).id;
const D = await user('虚构中心负责人', 'director', 'director', 'teacher'), F = await user('虚构财务', 'researcher', 'finance', 'teacher');
const T = await user('虚构公共课题负责人', 'pi', 'member', 'teacher'), O = await user('虚构课题负责人', 'researcher', 'member', 'teacher');
const I = await user('虚构实习生', 'intern'), A = await user('虚构助理', 'assistant'), X = await user('虚构旁人', 'assistant');
await user('虚构研究员甲', 'researcher', 'member', 'teacher'); await user('虚构研究员乙', 'researcher', 'member', 'teacher');
await q("update path_param set value = '\"intern\"' where key = 'unit_apply_min_rank'");
const topic = async (code, name, owner, kind) => (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values($1,$2,$3,'big',true,false,$4) returning id", [code, name, owner, kind])).id;
const P1 = await topic('P-01', '虚构公共课题一', T, 'public'), P3 = await topic('P-03', '虚构公共课题三', T, 'public'), N = await topic('P-05', '虚构普通课题', O, 'project');

// ---------- 六（先跑）：重跑只标 P-03，没有那条时不出错（上面全部迁移已在空库上跑过） ----------
await db.exec(M); await db.exec(M);
eq((await q('select code from project where hosts_units')).map((r) => r.code), ['P-03'], '只标 P-03');
eq((await call(I, "select code, hosts_units h from api.project where layer = 'big' order by code")).map((r) => [r.code, r.h]), [['P-01', false], ['P-03', true], ['P-05', false]], '申请人在接口上看得到');

// ---------- 一、申请和成立 ----------
const NOTE = '虚构说明：研究内容和拟使用的经费、资源';
const apply = async (uid, t, name) => (await call(uid, 'select propose_unit(null,$1,$2,null,null,$3,null) v', [t, name, NOTE]))[0].v;
await raises(/中心公共开支之下不设研究单元/, () => apply(A, P1, '虚构长文本推理的错误传播机制'));
const UI = await apply(I, P3, '虚构长文本推理的错误传播机制'), UA = await apply(A, P3, '虚构低资源方言语音识别的数据增强');
for (const u of [UI, UA]) { eq(await one('select kind, proposed, parent_id p from project where id = $1', [u]), { kind: 'project', proposed: true, p: P3 }); await call(D, 'select confirm_unit($1)', [u]); }
eq((await q('select code, proposed from project where parent_id = $1 order by code', [P3])).map((r) => [r.code, r.proposed]), [['P-03-01', false], ['P-03-02', false]], '中心负责人同意即成立');
await raises(/中心公共开支之下不设研究单元/, () => q("insert into project(code,name,owner_id,layer,active,parent_id,kind) values('P-01-01','虚构单元',$1,'paper',true,$2,'project')", [A, P1]));

// ---------- 二、看得到 ----------
await q("insert into project_member(project_id,user_id,person_id,joined_on) values($1,$2,$3,'2026-12-01')", [UI, X, await pid(X)]);
eq((await call(X, 'select code, topic_code from api.research_unit where topic_id = $1 order by code', [P3])).map((r) => [r.code, r.topic_code]), [['P-03-01', 'P-03'], ['P-03-02', 'P-03']], '研究目录');
const ap = await call(D, 'select units, topics from api.arrange_person where id = $1', [await pid(X)]);
eq([ap[0].units.map((u) => u.code), ap[0].topics.map((u) => u.code)], [['P-03-01'], ['P-03']], '安排：研究单元和课题');
eq((await call(D, 'select code from api.arrange_unit where id = $1', [UI])).length, 1, '安排：可以往里加人');
const pl = JSON.stringify((await call(D, "select people_list('{}'::jsonb) v"))[0].v); assert.ok(pl.includes('P-03-01') && pl.includes('P-03-02'), '人员名单'); n++;
eq((await call(X, 'select code, members, direct_members from api.project where layer = $1 order by code', ['big'])).map((r) => [r.code, r.members, r.direct_members]), [['P-01', 0, 0], ['P-03', 3, 0], ['P-05', 0, 0]], '课题人数算上研究单元的人');
eq((await inner(X, 'select project_member_count($1) a, project_member_count($1, false) b, project_member_count($2) c', [P3, P1]))[0], { a: 3, b: 0, c: 0 }, '单条和整批一致');
eq((await call(X, 'select count(*)::int c from api.topic_member_effective where topic_id = $1', [P3]))[0].c, 3, '课题页成员');

// ---------- 三、换课题 ----------
await call(D, 'select unit_adjust($1, null, $2)', [UA, N]);
eq(await one('select kind, parent_id p from project where id = $1', [UA]), { kind: 'project', p: N });
await call(D, 'select unit_adjust($1, null, $2)', [UA, P3]);
eq(await one('select kind, parent_id p from project where id = $1', [UA]), { kind: 'project', p: P3 }, '换到标了的公共课题');
await raises(/请选一个在用的课题/, () => call(D, 'select unit_adjust($1, null, $2)', [UA, P1]));
await call(D, "select save_project($1, 'P-03', '虚构公共课题三', 'public', $2, true, null)", [P3, T]);
eq((await q('select distinct kind from project where parent_id = $1', [P3])).map((r) => r.kind), ['project'], '保存课题不把下面的研究单元改成公共的');
eq(await one('select kind, hosts_units h from project where id = $1', [P3]), { kind: 'public', h: true });

// ---------- 四、课题本身仍是公共课题 ----------
await raises(/预算期预算按课题提交/, () => call(T, "select submit_period_report(2027, 1, $1, '虚构', '虚构')", [P3]));
await raises(/中心公共开支的名称不在此修改/, () => call(T, "select rename_project($1, '虚构新名')", [P3]));
await raises(/中心公共开支不设成员名单/, () => call(D, 'select add_project_member($1,$2)', [P3, X]));
// 档次、上限、特批这些函数都没有提到新加的一列
eq((await q("select proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public','api') and prosrc ~ 'hosts_units' order by 1")).map((r) => r.proname),
  ['project_member_count', 'project_member_counts', 'propose_unit', 'request_owner', 'save_project', 'topic_member_effective', 'trg_project_parent', 'unit_adjust'], '只有这些函数看这一列');

// ---------- 五、支出 ----------
await db.exec('set session_replication_role = replica');
const ins = async (sql, p = []) => (await one(sql + ' returning id', p)).id;
const tp = await ins("insert into card_template (code, name) values ('ZT', '虚构模板')"), sb = await ins("insert into template_subject (template_id, code, name, sort) values ($1,'M','虚构材料费',1)", [tp]);
const fp = await ins("insert into fund_project (name, template_id, status) values ('虚构项目', $1, 'active')", [tp]);
const card = await ins("insert into fund_card (card_no, name, template_id, project_id, year, start_date, cutoff_date, end_rule) values ('KA', '虚构经费卡', $1, $2, 2027, '2026-11-01', '2027-12-31', 'carry')", [tp, fp]);
await q('insert into budget_line (card_id, subject_id, amount) values ($1,$2,500000)', [card, sb]);
const cm = (await one("select id from budget_category where code = 'MATERIAL'")).id, cc = (await one('select id from budget_category where coin limit 1')).id;
await q('insert into category_subject (category_id, subject_id) values ($1,$2) on conflict do nothing', [cm, sb]);
await q("insert into budget_year (year, due_date, stage) values (2027, '2026-11-15', 'issued') on conflict (year) do update set stage = 'issued'");
const bud = await ins("insert into project_budget (year, project_id, status) values (2027, $1, 'submitted')", [P3]);
const line = (c, amt) => ins("insert into project_budget_line (budget_id, category_id, purpose, q1, q2, q3, q4, fixed) values ($1,$2,'虚构用途',$3,0,0,0,$3)", [bud, c, amt]);
const L = await line(cm, 5000), LC = await line(cc, 5000);
await q('insert into budget_allocation (line_id, fund_project_id, card_id, subject_id, amount) values ($1,$2,$3,$4,5000)', [L, fp, card, sb]);
const ty = await ins("insert into expense_type (name) values ('虚构类型')");
await q("insert into coin_quarter(q_start, total, rate, api_rate, gpu_price) values ('2026-11-01', 1000, 1, 1, 1) on conflict (q_start) do nothing");
await db.exec('set session_replication_role = origin');
const spend = async (uid, unit, amt = 100) => (await call(uid, "select submit_project_request($1,$2,'虚构材料',$3,'2027-06-30',false,null,$4) v", [L, ty, amt, unit]))[0].v;
const r1 = await spend(X, UI), r2 = await spend(X, null);
eq((await q('select project_id p, status, step from expense_request where id = any($1) order by case when id = $2 then 0 else 1 end', [[r1, r2], r1])), [{ p: UI, status: 'pending', step: null }, { p: P3, status: 'pending', step: null }], '写明的记在研究单元上，不写的记在课题上；都不经研究单元负责人确认');
await raises(/本人不在该研究单元成员名单内/, () => spend(X, UA));
await raises(/该预算行核定 .*不足/, () => spend(X, UI, 90000));
await call(D, 'select approve_request($1)', [r1]);
eq((await one('select status from expense_request where id = $1', [r1])).status, 'committed', '中心负责人直接审批');
eq((await call(X, 'select unit_code, n from api.topic_unit_exec where topic_id = $1 order by unit_code nulls last', [P3])).map((r) => [r.unit_code, r.n]), [['P-03-01', 1], [null, 1]], '执行按研究单元分列');
eq((await inner(X, 'select request_owner($1, null) a, expense_owner($1, null) b, expense_owner($1, $2) c', [P3, UI]))[0], { a: P3, b: P3, c: UI });
eq((await inner(X, 'select request_owner($1, $2) a', [P1, UI]))[0].a, P1, '别的公共课题照旧记在课题上');
await raises(/公共课题的预算不兑换名义币/, () => call(D, 'select exchange_budget($1,$2,100)', [LC, UI]));

// ---------- 页面：哪些课题能选 ----------
const ts = createRequire(new URL('../web/package.json', import.meta.url))('typescript');
const mod = { exports: {} }; new Function('module', 'exports', ts.transpileModule(readFileSync('web/src/hosts.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(mod, mod.exports);
const H = mod.exports.hostsUnits;
eq([H({ layer: 'big', kind: 'project' }), H({ layer: 'big', kind: 'public', hosts_units: false }), H({ layer: 'big', kind: 'public', hosts_units: true }), H({ layer: 'paper', kind: 'project' })], [true, false, true, false]);
for (const f of ['pages/Apply.tsx', 'native/research/UnitApplySeg.tsx', 'native/research/ResearchPage.tsx', 'pages/Research.tsx', 'pages/Projects.tsx', 'native/people/edit.tsx']) { assert.ok(readFileSync('web/src/' + f, 'utf8').includes('hostsUnits'), f); n++; }
console.log(`public-topic-units: ${n} 项通过`);
await db.close(); process.exit(0);
