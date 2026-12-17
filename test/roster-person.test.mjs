// 名单改挂人员档案（0305）：回填 person_id、对不上即中止、重复跑不变、组织者待对应表的去留；没账号的档案进名单、设组织者；
// 权限经档案（当前账号 → 档案 → 名单）；试做转正进名单；档案登记为已离开时名单、试做、意向、组织者随之处理（不回溯）；旧的账号参数照用。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const MIG = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
const M0305 = MIG.find((f) => f.startsWith('0305_'));
assert.ok(M0305, '有 0305 迁移');
const sql0305 = readFileSync('supabase/migrations/' + M0305, 'utf8');
let n = 0;
const okn = (c, msg) => { assert.ok(c, msg); n++; };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };

async function open(upto = null) {
  const db = new PGlite();
  for (const f of MIG) if (!upto || f < upto) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
  const q = async (s, p = []) => (await db.query(s, p)).rows;
  let k = 0;
  // 账号连同档案；withPerson=false 的只有账号
  const user = async (name, { role = 'member', rank = 'intern', withPerson = true } = {}) => {
    const id = (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, role, `on_demorp${String(++k).padStart(4, '0')}`]))[0].id;
    if (withPerson) await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
    return id;
  };
  const personOf = async (uid) => (await q('select id from person where user_id = $1', [uid]))[0]?.id;
  const as = async (uid, fn, today = '2026-12-08') => {
    await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false)", [uid || '', today]);
    await db.exec('set role app_api');
    try { return await fn(); } finally { await db.exec('reset role'); }
  };
  const call = (uid, s, p = [], today) => as(uid, () => q(s, p), today);
  return { db, q, user, personOf, as, call };
}

// ---------- 一、回填：到 0304 为止的库，照正式库的形状造名单、试做、意向、组织者，再跑 0305 ----------
{
  const { db, q, user, personOf } = await open('0305');
  const L = await user('虚构负责人', { rank: 'researcher' }), A = await user('虚构甲'), B = await user('虚构乙'), R1 = await user('虚构研究员一', { rank: 'researcher' }), R2 = await user('虚构研究员二', { rank: 'pi' });
  const Gone = await user('虚构早已离开');
  const T = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-RP','虚构课题',$1,'big',true,false,'project') returning id", [L]))[0].id;
  const U = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-RP-1','虚构单元',$1,'paper',$2,true,false,'project') returning id", [L, T]))[0].id;
  for (const u of [A, B, Gone]) await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [U, u]);
  await q("insert into project_member(project_id,user_id,joined_on,left_on) values($1,$2,'2026-10-01','2026-10-20')", [U, B]);
  await q("insert into trial(project_id,user_id,mentor_id,start_on,end_on,task_title,task_detail,task_due) values($1,$2,$3,'2026-12-01','2026-12-31','虚构任务','虚构交付','2026-12-10')", [U, A, R1]);
  await q("insert into recruit_interest(project_id,user_id,note) values($1,$2,'虚构意向')", [T, B]);
  await q("insert into seminar_organizer(seminar,user_id) values('hum',$1),('hum',$2)", [R1, R2]);
  // 回填之前就已登记离开、名单还开着的：0305 不回溯
  await q("update person set status = 'left', left_on = '2026-11-20' where user_id = $1", [Gone]);
  const before = await q('select id, project_id, user_id, joined_on::text, left_on::text, added_by from project_member order by id');
  await db.exec(sql0305);
  const after = await q('select id, project_id, user_id, joined_on::text, left_on::text, added_by, person_id from project_member order by id');
  okn(after.every((r) => r.person_id), '名单每一行都回填了 person_id');
  for (const r of after) assert.equal(r.person_id, await personOf(r.user_id));
  n++;
  assert.deepEqual(after.map(({ person_id, ...r }) => r), before); n++;                       // 只填 person_id，其它列不动
  okn((await q('select count(*)::int c from trial where person_id is null'))[0].c === 0 && (await q('select person_id from trial'))[0].person_id === await personOf(A), '试做回填');
  okn((await q('select person_id from recruit_interest'))[0].person_id === await personOf(B), '意向回填');
  okn((await q("select count(*)::int c from seminar_organizer where seminar = 'hum' and person_id is not null"))[0].c === 2, '组织者回填');
  okn((await q('select left_on from project_member where user_id = $1', [Gone]))[0].left_on === null, '迁移之前已离开的不回溯改名单');
  okn((await q("select to_regclass('public.seminar_organizer_pending') is null g"))[0].g, '组织者待对应表为空，已撤掉');
  const notNull = await q("select table_name, is_nullable from information_schema.columns where table_schema = 'public' and column_name = 'person_id' and table_name in ('project_member','trial','recruit_interest','seminar_organizer') order by 1");
  okn(notNull.length === 4 && notNull.every((r) => r.is_nullable === 'NO'), '四张表的 person_id 必填');
  const userNull = await q("select table_name, is_nullable from information_schema.columns where table_schema = 'public' and column_name = 'user_id' and table_name in ('project_member','trial','recruit_interest','seminar_organizer')");
  okn(userNull.every((r) => r.is_nullable === 'YES'), '四张表的 user_id 可空');
  // 重复跑：不改任何一行
  const snap = async () => JSON.stringify([await q('select * from project_member order by id'), await q('select id, person_id, user_id, status from trial order by id'),
    await q('select id, person_id, user_id, status from recruit_interest order by id'), await q('select seminar, person_id, user_id from seminar_organizer order by 1, 2')]);
  const s1 = await snap();
  await db.exec(sql0305);
  okn((await snap()) === s1, '0305 重复跑，数据不变');
  await db.close();
}

// ---------- 二、对不上档案即中止；待对应表有没对上的就保留 ----------
{
  const { db, q, user } = await open('0305');
  const L = await user('虚构负责人', { rank: 'researcher' }), NoRec = await user('虚构没有档案', { withPerson: false });
  const T = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-RP','虚构课题',$1,'big',true,false,'project') returning id", [L]))[0].id;
  await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [T, NoRec]);
  await raises(/有账号对不上档案，迁移中止（名单 1 行、试做 0 行、意向 0 行、组织者 0 行）/, () => db.exec(sql0305));
  okn((await q("select count(*)::int c from information_schema.columns where table_name = 'project_member' and column_name = 'person_id'"))[0].c === 0
    || (await q('select count(*)::int c from project_member where person_id is not null'))[0].c === 0, '中止后没有半截改动留下来（同一事务里执行时整体回滚）');
  await db.close();
}
{
  const { db, q } = await open('0305');
  const P = (await q("insert into person(name,status,rank) values('虚构待登录','active','researcher') returning id"))[0].id;
  await q("insert into seminar_organizer_pending(seminar,person_id) values('med',$1)", [P]);
  await db.exec(sql0305);
  okn((await q("select to_regclass('public.seminar_organizer_pending') is not null k"))[0].k, '待对应表有没对上的行，保留不删');
  okn((await q('select count(*)::int c from seminar_organizer_pending'))[0].c === 1, '待对应表的数据原样留着');
  await db.close();
}

// ---------- 三、全部迁移之后：按档案写入、权限、转正、离开 ----------
const { db, q, user, personOf, call } = await open();
const Dir = await user('虚构中心负责人', { role: 'director', rank: 'director' });
const L = await user('虚构单元负责人', { rank: 'researcher' }), Mentor = await user('虚构指导人', { rank: 'researcher' }), R2 = await user('虚构研究员', { rank: 'pi' });
const A = await user('虚构成员甲', { rank: 'assistant' }), X = await user('虚构旁人'), NoRec = await user('虚构只有账号', { withPerson: false });
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [X]);  // 旁人有人事岗：看得到档案，但不在名单
const T = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-RP','虚构课题',$1,'big',true,false,'project') returning id", [L]))[0].id;
const U = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-RP-1','虚构单元',$1,'paper',$2,true,false,'project') returning id", [L, T]))[0].id;
// 没登录过的在岗人员：只有档案，预先记了飞书身份
const Off = (await q("insert into person(name,status,rank,feishu_union_id) values('虚构未登录','active','assistant','on_demorp_off') returning id"))[0].id;
const OffR = (await q("insert into person(name,status,rank) values('虚构未登录研究员','active','researcher') returning id"))[0].id;

// 没账号的档案进名单；旧的账号参数照用；没有档案的账号报清楚的错
await call(L, 'select add_project_member($1,$2)', [U, Off]);
await call(L, 'select add_project_member($1,$2)', [U, A]);
const pm = await call(L, 'select person_id, user_id, user_name, person_name, linked from api.project_member where project_id = $1 and left_on is null order by person_name', [U]);
okn(pm.length === 2 && pm.some((r) => r.person_id === Off && r.user_id === null && r.person_name === '虚构未登录' && r.linked === false), '没登录过的人按档案进了名单');
okn(pm.some((r) => r.user_id === A && r.user_name === '虚构成员甲' && r.linked === true), '按账号加的，名单上挂到其档案');
okn((await q('select person_id from project_member where user_id = $1', [A]))[0].person_id === await personOf(A), '账号参数换成了档案');
await raises(/此人还没有人员档案，请人事先建档/, () => call(L, 'select add_project_member($1,$2)', [U, NoRec]));
await raises(/人员不存在/, () => call(L, 'select add_project_member($1,$2)', [U, '00000000-0000-0000-0000-000000000000']));
const pidA = await personOf(A);
await raises(/该用户已在名单内/, () => call(L, 'select add_project_member($1,$2)', [U, pidA]));   // 同一人按账号、按档案都算一个
await raises(/此人还没有人员档案/, () => q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-12-01')", [U, NoRec]));  // 直接写表也拦
okn((await call(X, 'select count(*)::int c from api.person_pick where id = $1 and linked = false', [Off]))[0].c === 1, '选人列表含没登录过的在岗人员，标为未登录');
okn((await call(X, 'select count(*)::int c from api.person_pick where user_id = $1', [NoRec]))[0].c === 0, '没有档案的账号不在选人列表');
okn((await call(L, 'select project_member_count($1, false) c', [U]))[0].c === 2, '人数按档案算，没登录过的也算');
const roster = await call(X, 'select selection_status, projects from api.selection_roster where person_id = $1', [Off]);
okn(roster[0]?.selection_status === 'joined' && roster[0].projects[0].code === 'DEMO-RP-1', '双选名单里没登录过的人进了名单也算已加入');

// 设组织者：档案、账号都收；没账号的研究员可以设
await raises(/至少两位/, () => call(Dir, "select set_seminar_organizers('fin', $1)", [[OffR, OffR]]));
await raises(/Researcher 及以上/, () => call(Dir, "select set_seminar_organizers('fin', $1)", [[OffR, Off]]));
await call(Dir, "select set_seminar_organizers('fin', $1)", [[OffR, Mentor]]);
const org = (await call(X, "select organizers, organizer_name from api.seminar where code = 'fin'"))[0];
okn(org.organizers.length === 2 && org.organizers.some((o) => o.person_id === OffR && o.id === null && o.linked === false && o.name === '虚构未登录研究员'), '没账号的研究员设为组织者，显示档案姓名');
okn((await q("select person_id from seminar_organizer where seminar = 'fin' and user_id = $1", [Mentor]))[0].person_id === await personOf(Mentor), '账号参数换成了档案');
await call(Dir, "select add_pending_organizer('cog', $1)", [OffR]);
okn((await q("select count(*)::int c from seminar_organizer where seminar = 'cog' and person_id = $1", [OffR]))[0].c === 1, '旧入口 add_pending_organizer 直接设为组织者');

// 权限经档案：没登录时谁也不是他；首次登录认领档案后，名单和组织者权限随之生效，并收到组织者通知
okn((await call(X, 'select is_on_project($1) v', [U]))[0].v === false, '不在名单的不算名单里的人');
okn((await call(A, 'select is_on_project($1) v, can_edit_review($1) e', [U]))[0].v === true, '账号经档案在名单里');
const NewU = (await q("select (login_feishu('ou_demorp_off', '飞书上的名字', null, 'on_demorp_off')).id as id"))[0].id;
okn((await q('select user_id from person where id = $1', [Off]))[0].user_id === NewU, '首次登录按飞书身份认领档案');
okn((await q('select user_id from project_member where person_id = $1', [Off]))[0].user_id === NewU, '认领后名单行填上账号');
const r = (await call(NewU, 'select is_on_project($1) v, can_edit_review($1) e, on_unit_roster($1, $2) o', [U, NewU]))[0];
okn(r.v && r.e && r.o, '认领后经档案判为名单里的人，可改评审意见');
okn((await call(NewU, 'select user_name from api.project_member where person_id = $1', [Off]))[0].user_name === '虚构未登录', '名单显示档案姓名，不是飞书名');
const OrgU = (await q("insert into app_user(name,feishu_union_id) values('虚构研究员的账号','on_demorp_offr') returning id"))[0].id;
await q('update person set user_id = $2 where id = $1', [OffR, OrgU]);   // 人事并入档案
okn((await q("select count(*)::int c from seminar_organizer where person_id = $1 and user_id = $2", [OffR, OrgU]))[0].c === 2, '对上账号后组织者行填上账号');
okn((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '研讨会组织者：你已被指定为%'", [OrgU]))[0].c === 2, '对上账号时收到组织者通知');
okn((await call(OrgU, "select is_organizer('fin') v"))[0].v === true && (await call(X, "select is_organizer('fin') v"))[0].v === false, '组织者权限经档案');

// 试做：按档案开；本人以外的人提交不了没账号的人的试做；转正自动进名单（已在名单的不重复）
const Off2 = (await q("insert into person(name,status,rank) values('虚构未登录二','active','intern') returning id"))[0].id;
const OffM = (await q("insert into person(name,status,rank) values('虚构未登录指导人','active','researcher') returning id"))[0].id;
await raises(/指导人还没有登录过中台/, () => call(L, "select start_trial($1,$2,$3,app_today()+30,'虚构任务','虚构交付',app_today()+10,true)", [U, Off2, OffM]));
const TR1 = (await call(L, "select start_trial($1,$2,$3,app_today()+30,'虚构任务','虚构交付',app_today()+10,true) v", [U, Off2, await personOf(Mentor)]))[0].v;
okn((await q('select person_id, user_id from trial where id = $1', [TR1]))[0].user_id === null, '没登录过的人开了试做，user_id 为空');
okn((await q('select count(*)::int c from project_member where project_id = $1 and person_id = $2 and left_on is null', [U, Off2]))[0].c === 1, '开试做时一并进名单');
await raises(/只能提交本人的试做/, () => call(X, "select submit_trial($1,'mid','冒名提交')", [TR1]));
await raises(/由本人申诉/, () => call(X, "select appeal_trial($1,'冒名申诉')", [TR1]));
okn((await call(L, 'select person_name, linked from api.trial where id = $1', [TR1]))[0].person_name === '虚构未登录二', '试做显示档案姓名');
await call(Mentor, "select conclude_trial($1,'continue','虚构理由：完成得好')", [TR1]);
okn((await q('select count(*)::int c from project_member where project_id = $1 and person_id = $2 and left_on is null', [U, Off2]))[0].c === 1, '转正时已在名单，不重复加');
// 开试做后被移出名单，转正时自动加回并通知本人（按旧的账号参数开）
// 试做只在研究单元开（0653）：另建一个研究单元
const U2 = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-RP-2','虚构单元二',$1,'paper',$2,true,false,'project') returning id", [L, T]))[0].id;
const TR2 = (await call(L, "select start_trial($1,$2,$3,app_today()+30,'虚构任务二','虚构交付二',app_today()+10,true) v", [U2, A, Mentor]))[0].v;
okn((await q('select person_id from trial where id = $1', [TR2]))[0].person_id === await personOf(A), '旧调用按账号开试做，挂到档案');
await call(L, 'select remove_project_member($1,$2)', [U2, A]);
await call(Mentor, "select conclude_trial($1,'continue','虚构理由：继续')", [TR2]);
okn((await q('select count(*)::int c from project_member where project_id = $1 and person_id = $2 and left_on is null', [U2, await personOf(A)]))[0].c === 1, '转正自动进名单');
okn((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '试做期结论：%继续参与，已加入成员名单%'", [A]))[0].c === 1, '转正通知本人已加入名单');

// 双选意向：本人办，按档案记；没有档案的账号报清楚的错
const T2 = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-RP2','虚构课题二',$1,'big',true,false,'project') returning id", [L]))[0].id;
const U3 = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,recruiting) values('DEMO-RP2-1','虚构课题二的单元',$1,'paper',$2,true,false,'project',true) returning id", [L, T2]))[0].id;
await call(A, "select express_interest($1,'虚构：想参与')", [U3]);   // 意向只在研究单元（0653）
const I = (await q('select id, person_id from recruit_interest where user_id = $1', [A]))[0];
okn(I.person_id === await personOf(A), '意向按档案记');
await raises(/此人还没有人员档案，请人事先建档/, () => call(NoRec, "select express_interest($1,'虚构')", [T]));
okn((await call(A, 'select person_name from api.recruit_interest where id = $1', [I.id]))[0].person_name === '虚构成员甲', '意向显示档案姓名');

// 人员档案页：每人所在的名单、试做、组织的研讨会
const pv = (await call(Dir, 'select units, trials, organizes from api.person where id = $1', [OffR]))[0];
okn(pv.organizes.map((s) => s.code).sort().join() === 'cog,fin', '档案页列出组织的研讨会');
const pa = (await call(Dir, 'select units, trials from api.person where id = $1', [Off2]))[0];
okn(pa.units.some((u) => u.code === 'DEMO-RP-1') && pa.trials.length === 0, '档案页列出所在名单；转正后没有进行中的试做');

// 档案登记为已离开：名单记离开（不删）、试做终止、意向撤回、组织者移除；负责人、指导人收到通知
const TR3 = (await call(L, "select start_trial($1,$2,$3,app_today()+30,'虚构任务三','虚构交付三',app_today()+10,true) v", [U, A, Mentor]))[0].v;
await raises(/结论只有/, () => call(Mentor, "select conclude_trial($1,'left','手工记离开')", [TR3]));   // 「本人离开」只由档案触发
const rowsBefore = (await q('select count(*)::int c from project_member'))[0].c;
const pA = (await q('select * from person where user_id = $1', [A]))[0];
// 改为已离开须经老师审批（0591）：提交后由老师批准才离开
const TCH = (await q("insert into app_user(name,role,active,feishu_open_id) values('虚构审批老师','member',true,'ou_testteacher0591') returning id"))[0].id;
await q("insert into person(name,user_id,status,joined_on,kind) values('虚构审批老师',$1,'active','2026-01-01','teacher')", [TCH]);
const approveLeave = async (pid) => {
  const ap = (await q("select a.id, a.revision from hr_approval a join hr_exit x on x.id=a.object_id where a.object_kind='exit' and a.state='pending' and x.person_id=$1", [pid]))[0];
  await call(TCH, `select hr_action('approval',$1,'decide','{"decision":"approved"}'::jsonb,$2)`, [ap.id, ap.revision]);
};
await call(Dir, 'select save_person_record($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [pA.id, pA.no, pA.name, pA.kind, 'left', pA.joined_on, '2026-12-08', null, null, null, null, null, TCH]);
await approveLeave(pA.id);
okn((await q('select count(*)::int c from project_member'))[0].c === rowsBefore, '离开不删名单行');
okn((await q("select count(*)::int c from project_member where person_id = $1 and left_on is null", [pA.id]))[0].c === 0, '名单里的行都记了离开');
okn((await q("select left_on::text d from project_member where person_id = $1 and project_id = $2 order by created_at desc limit 1", [pA.id, U]))[0].d === '2026-12-08', '离开日期按档案');
const t3 = (await q('select status, conclusion from trial where id = $1', [TR3]))[0];
okn(t3.status === 'done' && t3.conclusion === 'left', '进行中的试做终止，记为本人离开');
okn((await call(L, 'select conclusion_label from api.trial where id = $1', [TR3]))[0].conclusion_label === '本人离开，试做终止', '试做结论的说法');
okn((await q('select status from recruit_interest where id = $1', [I.id]))[0].status === 'withdrawn', '意向撤回');
okn((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '名单变动：虚构成员甲 已登记为离开中心%'", [L]))[0].c >= 1, '研究单元负责人收到名单变动通知');
okn((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '试做终止：虚构成员甲%'", [Mentor]))[0].c === 1, '指导人收到试做终止通知');
// 组织者离开
const pM = (await q('select * from person where user_id = $1', [R2]))[0];
await call(Dir, "select set_seminar_organizers('med', $1)", [[R2, Mentor]]);
await call(Dir, 'select save_person_record($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [pM.id, pM.no, pM.name, pM.kind, 'left', null, null, null, null, null, null, null, TCH]);
await approveLeave(pM.id);
okn((await q("select count(*)::int c from seminar_organizer where person_id = $1", [pM.id]))[0].c === 0, '组织者离开后移除');
// 改回在岗：不自动恢复名单
await call(Dir, 'select save_person_record($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [pA.id, pA.no, pA.name, pA.kind, 'active', pA.joined_on, null, null, null, null, null, null]);
okn((await q("select count(*)::int c from project_member where person_id = $1 and left_on is null", [pA.id]))[0].c === 0, '改回在岗不自动恢复名单');

console.log(`roster-person: ${n} assertions passed`);
await db.close();
