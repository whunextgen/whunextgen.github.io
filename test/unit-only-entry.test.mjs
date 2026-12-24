// 人只经研究单元进入课题（0653）。全部为虚构账号。核对：
// 一、课题不直接加人：add_project_member / roster_add 对课题报错并指向研究单元；研究单元照旧；公共开支照旧报「不设名单」；
// 二、双选和试做已取消（0714），一律拒绝，原直属名单不动；
// 三、过渡清单 topic_direct_legacy 三类（in_unit / trial / none）；
// 四、说法不再说加入课题；页面上没有「新增成员」。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (s, p = []) => (await db.query(s, p)).rows;
let n = 0, k = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, rank = 'intern', role = 'member') => {
  const id = (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, role, `on_demouoe${String(++k).padStart(4, '0')}`]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const personOf = async (uid) => (await q('select id from person where user_id = $1', [uid]))[0].id;
const call = async (uid, s, p = []) => {
  await q("select set_config('app.uid',$1,false)", [uid || '']);
  await db.exec('set role app_api');
  try { return await q(s, p); } finally { await db.exec('reset role'); }
};
const project = async (code, owner, parent = null, kind = 'project') =>
  (await q('insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,recruiting) values($1,$1,$2,$3,$4,true,false,$5,true) returning id',
    [code, owner, parent ? 'paper' : 'big', parent, kind]))[0].id;
const inRoster = async (pid, uid) => (await q('select count(*)::int c from project_member m join person pr on pr.id = m.person_id where m.project_id = $1 and pr.user_id = $2 and m.left_on is null', [pid, uid]))[0].c;

const Boss = (await q("insert into app_user(name,role,active) values('虚构中心负责人','director',true) returning id"))[0].id;
const L = await user('虚构课题负责人', 'pi'), UO = await user('虚构单元负责人', 'researcher'), Mentor = await user('虚构指导人', 'researcher');
const A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙'), D = await user('虚构丁');
const T = await project('DEMO-UE', L), U = await project('DEMO-UE-01', UO, T), OTHER = await project('DEMO-UF', L), OU = await project('DEMO-UF-01', UO, OTHER);
const PUB = await project('DEMO-PUB', L, null, 'public');

// 过渡前已有的直属名单（照正式库的形状，直接写）：甲同时在单元；乙在课题上有进行中的试做；丙只在直属名单
for (const [pid, uid] of [[T, A], [U, A], [T, B], [T, C]]) await q('insert into project_member(project_id,user_id,joined_on) values($1,$2,app_today()-10)', [pid, uid]);
const TR = (await q("insert into trial(project_id,user_id,person_id,mentor_id,start_on,end_on,task_title,task_detail,task_due) values($1,$2,$3,$4,app_today()-31,app_today(),'虚构任务','虚构交付',app_today()-20) returning id",
  [T, B, await personOf(B), Mentor]))[0].id;
const before = (await q('select count(*)::int n from project_member where project_id = $1 and left_on is null', [T]))[0].n;

// ---------- 三、3. 过渡清单 ----------
const leg = await call(L, 'select name, class, units, trial_id from api.topic_direct_legacy where topic_id = $1 order by name', [T]);
const cls = Object.fromEntries(leg.map((r) => [r.name, r.class]));
assert.deepEqual(cls, { '虚构甲': 'in_unit', '虚构乙': 'trial', '虚构丙': 'none' }, '三类'); n++;
ok(leg.find((r) => r.name === '虚构甲').units[0].code === 'DEMO-UE-01', '列出所在研究单元');
ok(leg.find((r) => r.name === '虚构乙').trial_id === TR, '列出进行中的试做');
ok((await q('select class, count(*)::int c from topic_direct_legacy group by 1 order by 1')).length === 3, '线上可直接按类计数');
ok((await call(null, 'select count(*)::int c from api.topic_direct_legacy'))[0].c === 0, '未登录看不到');

// ---------- 一、名单 ----------
await raises(/课题不直接加人/, () => call(Boss, 'select add_project_member($1,$2)', [T, D]));
await raises(/中心公共开支不设成员名单/, () => call(Boss, 'select add_project_member($1,$2)', [PUB, D]));
await raises(/成员由中心负责人安排/, () => call(UO, 'select add_project_member($1,$2)', [U, D]));
await call(Boss, 'select add_project_member($1,$2)', [U, D]);
ok(await inRoster(U, D) === 1, '研究单元照旧加人');
ok((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '已加入研究单元「DEMO-UE-01」成员名单%'", [D]))[0].c === 1, '加入通知写研究单元');
await call(Boss, 'select remove_project_member($1,$2)', [T, C]);
ok(await inRoster(T, C) === 0, '原直属名单照旧可以移出');
await q('update project_member set left_on = null, removed_by = null where project_id = $1 and user_id = $2', [T, C]);   // 还原，后面按原样核对

// ---------- 二、双选和试做取消（0714） ----------
await raises(/双选已取消/, () => call(C, "select express_interest($1,'虚构：想参与')", [U]));
await raises(/试做已取消/, () => call(L, "select start_trial($1,$2,$3,app_today()+30,'虚构任务','虚构交付',app_today()+10,true)", [U, C, Mentor]));
await raises(/试做已取消/, () => call(Mentor, "select conclude_trial($1,'continue','虚构理由',null,null,$2)", [TR, U]));
ok(await inRoster(T, B) === 1 && before === 3, '原直属行不动');

// ---------- 四、说法 ----------
ok((await q("select trial_label('adjust') a, trial_label('end') e"))[0].a === '调整研究单元或指导安排', '结论说法');
const mig = readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((f) => f.startsWith('0653_')), 'utf8');
ok(!/加入课题/.test(mig.split('\n').filter((l) => !l.startsWith('--')).join('\n')), '迁移的提示文字不说加入课题');
for (const f of ['web/src/native/topic/TopicPage.tsx', 'web/src/pages/Project.tsx', 'web/src/native/unit/MembersPane.tsx'])
  ok(!/add_project_member/.test(readFileSync(f, 'utf8')), `${f} 不给加人`);
for (const f of ['web/src/guide.tsx', 'docs/manual/member.md', 'docs/manual/unit-owner.md', 'docs/manual/topic-owner.md', 'docs/manual/intern.md'])
  ok(!/加入课题/.test(readFileSync(f, 'utf8')), `${f} 不再说加入课题`);
ok(!/conclude_trial|start_trial|express_interest/.test(readFileSync('worker/src/index.ts', 'utf8')), 'worker 不再登记试做和双选');

console.log(`unit-only-entry: ${n} 项通过`);
