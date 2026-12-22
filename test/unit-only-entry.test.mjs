// 人只经研究单元进入课题（0653）。全部为虚构账号。核对：
// 一、课题不直接加人：add_project_member / roster_add 对课题报错并指向研究单元；研究单元照旧；公共开支照旧报「不设名单」；
// 二、双选：express_interest、start_trial 只在研究单元；
// 三、过渡：课题上进行中的试做，继续参与须选定下属有效研究单元，本人进该研究单元名单、记 to_unit，原直属行不动；
//     申诉决议生效时不回课题名单，私信课题负责人；topic_direct_legacy 三类（in_unit / trial / none）；
// 四、说法：试做结论、待办、双选提醒不再说加入课题；页面上课题没有「表达意向」「加入并开始试做」「新增成员」。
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
await raises(/课题不直接加人/, () => call(L, 'select add_project_member($1,$2)', [T, D]));
await raises(/中心公共开支不设成员名单/, () => call(L, 'select add_project_member($1,$2)', [PUB, D]));
await call(UO, 'select add_project_member($1,$2)', [U, D]);
ok(await inRoster(U, D) === 1, '研究单元照旧加人');
ok((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '已加入研究单元「DEMO-UE-01」成员名单%'", [D]))[0].c === 1, '加入通知写研究单元');
await call(L, 'select remove_project_member($1,$2)', [T, C]);
ok(await inRoster(T, C) === 0, '原直属名单照旧可以移出');
await q('update project_member set left_on = null, removed_by = null where project_id = $1 and user_id = $2', [T, C]);   // 还原，后面按原样核对

// ---------- 二、双选 ----------
await raises(/课题不直接收意向/, () => call(C, "select express_interest($1,'虚构：想参与')", [T]));
ok((await call(C, "select express_interest($1,'虚构：想参与') v", [U]))[0].v, '研究单元收意向');
await raises(/试做只在研究单元开/, () => call(L, "select start_trial($1,$2,$3,app_today()+30,'虚构任务','虚构交付',app_today()+10,true)", [T, C, Mentor]));
const TU = (await call(UO, "select start_trial($1,$2,$3,app_today()+30,'虚构任务','虚构交付',app_today()+10,true) v", [U, C, Mentor]))[0].v;
ok(await inRoster(U, C) === 1, '研究单元开试做，本人进研究单元名单');
await raises(/继续参与留在本研究单元/, () => call(Mentor, "select conclude_trial($1,'continue','虚构理由',null,null,$2)", [TU, OU]));
await call(Mentor, "select conclude_trial($1,'continue','虚构理由')", [TU]);
ok((await q('select to_unit from trial where id = $1', [TU]))[0].to_unit === U, '研究单元上的试做，继续参与记本单元');

// ---------- 三、1. 课题上的试做：继续参与须选定下属研究单元 ----------
const todo = await q("select title from todo_src_c_trial_conclude where obj_id = $1", [TR]);
ok(todo[0]?.title.includes('继续参与须选定下属研究单元'), '待办写明须选定研究单元');
await raises(/须选定课题「DEMO-UE」下的一个研究单元/, () => call(Mentor, "select conclude_trial($1,'continue','虚构理由')", [TR]));
await raises(/不在课题「DEMO-UE」之下/, () => call(Mentor, "select conclude_trial($1,'continue','虚构理由',null,null,$2)", [TR, OU]));
await raises(/只有继续参与时选研究单元/, () => call(Mentor, "select conclude_trial($1,'adjust','虚构理由',null,null,$2)", [TR, U]));
await call(Mentor, "select conclude_trial($1,'continue','虚构理由：转入单元',null,null,$2)", [TR, U]);
ok(await inRoster(U, B) === 1, '本人进所选研究单元名单');
ok(await inRoster(T, B) === 1, '原直属行不动');
ok((await q('select to_unit, conclusion from trial where id = $1', [TR]))[0].to_unit === U, '记下转入的研究单元');
ok((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '试做期结论：「DEMO-UE」继续参与，已加入研究单元「DEMO-UE-01」名单%'", [B]))[0].c === 1, '通知本人转入哪个研究单元');
ok((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '%已加入你负责的研究单元「DEMO-UE-01」%'", [UO]))[0].c === 1, '通知研究单元负责人');
ok((await q('select count(*)::int n from project_member where project_id = $1 and left_on is null', [T]))[0].n === before, '课题直属名单行数不变');
ok((await call(L, "select class from api.topic_direct_legacy where topic_id = $1 and name = '虚构乙'", [T]))[0].class === 'in_unit', '转入后归为 in_unit');

// ---------- 三、2. 课题上的试做结束后申诉：不回课题名单 ----------
const TR2 = (await q("insert into trial(project_id,user_id,person_id,mentor_id,start_on,end_on,task_title,task_detail,task_due) values($1,$2,$3,$4,app_today()-31,app_today(),'虚构任务','虚构交付',app_today()-20) returning id",
  [T, C, await personOf(C), Mentor]))[0].id;
await call(Mentor, "select conclude_trial($1,'end','虚构理由：投入不足')", [TR2]);
ok(await inRoster(T, C) === 0, '结束参与，按原规则移出');
const M = (await call(C, "select appeal_trial($1,'虚构申诉理由') v", [TR2]))[0].v;
await q("update motion set status = 'effective' where id = $1", [M]);
ok(await inRoster(T, C) === 0, '申诉生效不回课题名单');
ok((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '申诉决议生效：%课题不直接加人，请在课题下选一个研究单元把他加进名单'", [L]))[0].c === 1, '私信课题负责人加入研究单元');

// ---------- 四、说法 ----------
ok((await q("select trial_label('adjust') a, trial_label('end') e"))[0].a === '调整研究单元或指导安排', '结论说法');
const mig = readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((f) => f.startsWith('0653_')), 'utf8');
ok(!/加入课题/.test(mig.split('\n').filter((l) => !l.startsWith('--')).join('\n')), '迁移的提示文字不说加入课题');
const sel = readFileSync('web/src/select.tsx', 'utf8');
const tree = readFileSync('web/src/selectTree.tsx', 'utf8');
const [unitCard, topicCard] = [tree.slice(tree.indexOf('function UnitCard'), tree.indexOf('function TopicCard')), tree.slice(tree.indexOf('function TopicCard'), tree.indexOf('export function SelectTree'))];
ok(unitCard.includes("t('表达意向')") && !topicCard.includes('表达意向'), '双选页只在研究单元给表达意向');
ok(/r\.layer === 'paper' && <span className="ir-acts"/.test(sel), '双选页只在研究单元给加入并开始试做');
ok(/name: 'u'/.test(sel) && /unit: v\.u/.test(sel), '课题上的试做结论可选研究单元');
for (const f of ['web/src/native/topic/TopicPage.tsx', 'web/src/pages/Project.tsx'])
  ok(/r\.can_roster && isUnit/.test(readFileSync(f, 'utf8')), `${f} 课题不给新增成员`);
for (const f of ['web/src/guide.tsx', 'docs/manual/member.md', 'docs/manual/unit-owner.md', 'docs/manual/topic-owner.md', 'docs/manual/intern.md'])
  ok(!/加入课题/.test(readFileSync(f, 'utf8')), `${f} 不再说加入课题`);
ok(/conclude_trial: \[[^\n]*\['unit', 'uuid'\]\]/.test(readFileSync('worker/src/index.ts', 'utf8')), 'worker 登记 unit 参数');

console.log(`unit-only-entry: ${n} 项通过`);
