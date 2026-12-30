// 成长主线（0712）：平时要求按期判定、提问归属、晋升只由中心负责人认定、旧记录保留、无人降级。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, TODAY = '2027-03-15', seq = 0;
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.today',$2,false)", [uid || '', TODAY]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { let e; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当拒绝：${re}`); assert.match(e.message, re); n++; };
const user = async (name, role = 'member', rank = 'intern', grant = null) => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testml${String(++seq).padStart(4, '0')}`])).id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [id, grant]);
  return id;
};
const pid = async (u) => (await one('select id from person where user_id=$1', [u])).id;
const rankOf = async (u) => (await one('select rank from person where user_id=$1', [u])).rank;
const quiet = async (fn) => { await db.exec('set session_replication_role = replica'); try { return await fn(); } finally { await db.exec('set session_replication_role = origin'); } };

// ---------- 一、上线前的记录：迁移到 0712 之前造好，再跑 0712 ----------
const files = readdirSync('supabase/migrations').sort(), at = files.findIndex((f) => f.startsWith('0712'));
for (const f of files.slice(0, at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await q("select set_config('app.today',$1,false)", [TODAY]);
const D = await user('虚构主任', 'director', 'director'), SEC = await user('虚构秘书', 'member', 'researcher', 'assistant');
const OLD = await user('虚构旧实习生'), RA = await user('虚构助理研究员', 'member', 'assistant'), RS = await user('虚构研究员', 'member', 'researcher'), PIU = await user('虚构教授', 'member', 'pi');
const pOld = await pid(OLD);
await q("insert into path_done(person_id,task_code,done_on,note,confirmed_by) values($1,'ri-open','2027-01-10','旧记录',$2)", [pOld, D]);
const aOld = await quiet(async () => (await one("insert into assessment(person_id,kind,period_start,status) values($1,'ra','2027-03-15','examining') returning id", [pOld])).id);
await quiet(() => q("insert into assessment(person_id,kind,period_start,status,task_title) values($1,'ra','2026-11-23','failed','虚构旧小任务')", [pOld]));
const before = await q('select id, rank from person order by id'), done0 = await q('select * from path_done order by person_id, task_code'), codes0 = (await q('select code from path_task')).map((r) => r.code), changes0 = (await one('select count(*)::int c from rank_change')).c;
for (const f of files.slice(at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await q("select set_config('app.today',$1,false)", [TODAY]);
eq(await q('select id, rank from person order by id'), before, '迁移不动任何人的身份');
eq((await one('select count(*)::int c from rank_change')).c, changes0, '不写身份变动');
eq(await q('select * from path_done order by person_id, task_code'), done0, '完成记录一条不动');
const codes1 = (await q('select code from path_task')).map((r) => r.code);
ok(codes0.every((c) => codes1.includes(c)), '旧条目退役但不删');
eq((await q('select rank, title from path_task where retired_at is null order by rank, seq')).map((r) => `${r.rank}:${r.title}`),
  ['assistant:完整的研究论文一篇', 'intern:综述一篇', 'researcher:毕业论文一篇', 'rising_star:取得独立岗位', 'rising_star:以中心名义申请或联合申请，并获批一个项目'], '在用的条目只有晋升成果，PI 没有');
eq((await call(OLD, 'select code, title from api.path_history')).map((r) => r.code), ['ri-open'], '本人看得到退役条目的完成记录');
eq((await call(RA, 'select 1 from api.path_history')).length, 0, '看不到别人的');
eq((await call(OLD, 'select status from api.assessment where mine order by period_start')).map((r) => r.status), ['failed', 'examining'], '旧考核记录照看');

// ---------- 二、平时要求按期判定 ----------
const I = await user('虚构新实习生'), pI = await pid(I);
const P = ['2027-02-01', '2027-02-15', '2027-03-01'];                                    // 03-15 起为本期，前三期已结束
eq((await one("select token_period('2027-03-15')::text p")).p, '2027-03-15', '期次边界');
const big = (await one("insert into project(code,name,layer,kind,owner_id) values('DEMO-T','虚构课题','big','project',$1) returning id", [RS])).id;
const unit = (await one("insert into project(code,name,layer,kind,owner_id,parent_id,checked_at) values('DEMO-T-1','虚构单元','paper','project',$1,$2,'2026-11-23') returning id", [RS, big])).id;
const sem = (await one('select code from seminar order by code limit 1')).code;
const day = (p, k) => one('select ($1::date + $2::int)::text d', [p, k]).then((r) => r.d);
const meet = (kind, on, who, by = RS) => quiet(async () => {
  const id = (await one('insert into attend_event(kind,seminar,held_on,title,recorded_by) values($1,$2,$3,$4,$5) returning id', [kind, kind === 'seminar' ? sem : null, on, '虚构', by])).id;
  for (const u of who) await q("insert into attend(event_id,user_id,status) values($1,$2,'present')", [id, u]);
  return id;
});
const pitch = (p, s, status = 'accepted', closed = null) => quiet(async () => {
  const sn = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,$3,'https://demo.feishu.cn/docx/DemoMl01',$4) returning id", [unit, p, s, RS])).id;
  return (await one('insert into snapshot_pitch(snapshot_id,seminar,status,closed_at) values($1,$2,$3,$4) returning id', [sn, sem, status, closed])).id;
});
const ask = (p, x, who) => quiet(() => q("insert into query(project_id,pitch_id,period_start,axis,body,raised_by,recorded_by) values($1,$2,$3,'li','虚构质疑',$4,$5)", [unit, x, p, who, RS]));
const routine = async (u, p) => (await one('select * from path_routine($1,$2)', [u, p]));
eq(await routine(I, P[0]), { seminar_ok: null, lecture_ok: null, question_ok: null, unit_ok: null, done: true }, '这一期一次会都没开过，不计');
const lec = [];
for (const p of P) { await meet('seminar', await day(p, 3), [I, RA]); lec.push(await meet('lecture', await day(p, 6), [I, RA])); }
eq(await routine(I, P[0]), { seminar_ok: true, lecture_ok: true, question_ok: false, unit_ok: null, done: false }, '签到两样有了，还差提问；Intern 不看研究单元');
eq((await routine(RS, P[0])).seminar_ok, false, '没签到的不算');
const x0 = await pitch(P[0], 1);
await ask(P[0], x0, I);
ok((await routine(I, P[0])).done, '有本人提出的质疑，这一期做到');
ok(!(await routine(RS, P[0])).question_ok, '记入的人不是提问的人，不算记入人的');

// ---------- 三、讲座提问：谁能记、记给谁 ----------
await raises(/由主持、中心负责人或秘书岗记入/, () => call(I, "select add_lecture_question($1,$2,'虚构提问')", [lec[1], I]));
await raises(/请写明问了什么/, () => call(RS, "select add_lecture_question($1,$2,' ')", [lec[1], I]));
const lq = (await call(RS, "select add_lecture_question($1,$2,'虚构：样本怎么选') id", [lec[1], I]))[0].id;
ok((await routine(I, P[1])).question_ok, '讲座提问也算');
ok(!(await routine(I, P[2])).question_ok, '只算在提问的那一期');
await raises(/主持、中心负责人或秘书岗删除/, () => call(I, 'select remove_lecture_question($1)', [lq]));
await raises(/讲座不存在/, async () => { const s = await meet('seminar', await day(P[1], 4), []); await call(D, "select add_lecture_question($1,$2,'虚构')", [s, I]); });
const l2 = (await call(SEC, "select add_lecture_question($1,$2,'虚构：第二问') id", [lec[2], I]))[0].id;
await call(D, 'select remove_lecture_question($1)', [l2]);
ok(!(await routine(I, P[2])).question_ok, '删掉就不算');
// 研讨会：讨论结束后 7 天内组织者可以补记，过后不行
await q('insert into seminar_organizer(seminar,user_id) values($1,$2) on conflict do nothing', [sem, RS]);
const xNew = await pitch(P[2], 2, 'closed', new Date(Date.now() - 2 * 864e5).toISOString()), xOld = await pitch('2027-01-18', 3, 'closed', new Date(Date.now() - 9 * 864e5).toISOString());
await raises(/7 天内可以补记/, () => call(RS, "select add_query($1,'li','虚构：补记',$2,null)", [xOld, I]));
await call(RS, "select add_query($1,'li','虚构：补记',$2,null)", [xNew, I]);
ok((await routine(I, P[2])).question_ok, '会后补记的质疑算在提出人名下');

// ---------- 四、申请晋升：看最近三期，交成果链接，只有中心负责人能认定 ----------
eq((await one('select promote_missing($1) m', [pI])).m, [], '三期都做到');
eq((await one("select promote_missing($1) m", [await pid(RA)])).m.length, 3, 'Assistant 每一期缺什么都列出');
ok((await one("select promote_missing($1) m", [await pid(RA)])).m.every((m) => /提问/.test(m) && /稿件修订和研讨会汇报/.test(m)), 'Assistant 另看负责的研究单元');
await raises(/还不能申请.*2027-02-01 一期/, () => call(RA, "select apply_assessment('researcher','https://example.org/paper')"));
ok((await one('select promote_missing($1) m', [await pid(RS)])).m.every((m) => !/论文/.test(m)), '论文不足三篇不作硬性拦截');
await raises(/请附上综述的链接/, () => call(I, "select apply_assessment('ra')"));
await raises(/由 Assistant/, () => call(I, "select apply_assessment('researcher','https://example.org/x')"));
eq((await call(I, 'select can_apply, missing, periods_need from api.path_ready where mine'))[0], { can_apply: true, missing: [], periods_need: 3 }, '界面上可以申请');
const A = (await call(I, "select apply_assessment('ra','https://example.org/survey','虚构说明') id"))[0].id;
await raises(/已有一项申请/, () => call(I, "select apply_assessment('ra','https://example.org/survey')"));
eq((await q("select 1 from motion where ref_kind='assessment'")).length, 0, '不列入联席会议');
eq((await q("select user_id from my_todo_all where kind like 'i_assess%' and obj_id=$1", [A])).map((r) => r.user_id), [D], '只进中心负责人的待办');
for (const u of [I, RS, SEC, PIU]) await raises(/由中心负责人认定/, () => call(u, 'select decide_assessment($1,true)', [A]));
for (const f of ['join_examiner($1,true)', "set_small_task($1,'题','内容')", 'judge_small_task($1,true)', "record_council_vote($1,true,'2027-03-15')"]) await raises(/取消|不再经联席会议/, () => call(RS, `select ${f}`, [A]));
eq(await rankOf(I), 'intern', '认定之前身份不变');
await call(D, 'select decide_assessment($1,true)', [A]);
eq(await rankOf(I), 'assistant', '认定即晋升');
eq((await q('select task_code, confirmed_by from path_done where person_id=$1', [pI])), [{ task_code: 'ri-survey', confirmed_by: D }], '综述记为已认定');
eq((await one('select basis from rank_change where person_id=$1', [pI])).basis, '综述一篇，经中心负责人认定', '依据写明成果');
// 旧申请：不作废，中心负责人直接决定；不替它补记成果
await call(D, 'select decide_assessment($1,true)', [aOld]);
eq(await rankOf(OLD), 'assistant', '旧申请由中心负责人直接决定');
eq((await q('select task_code from path_done where person_id=$1', [pOld])).map((r) => r.task_code), ['ri-open'], '旧申请不冒记综述');

// Researcher：毕业论文一项，论文不足三篇也可以申请，认定时看得到篇数，由中心负责人判断
await q("update path_param set value='0' where key='promote_periods'");
await raises(/请附上毕业论文的链接/, () => call(RS, "select apply_assessment('rising_star')"));
const aRs = (await call(RS, "select apply_assessment('rising_star','https://example.org/thesis') id"))[0].id;
eq((await call(D, 'select papers, can_decide from api.assessment where id=$1', [aRs]))[0], { papers: '0 / 3', can_decide: true }, '认定界面有论文篇数');
await call(D, 'select decide_assessment($1,true)', [aRs]);
eq(await rankOf(RS), 'rising_star', '不足三篇由中心负责人判断，照样可以认定');
eq((await q("select task_code from path_done where person_id=$1", [await pid(RS)])).map((r) => r.task_code), ['rs-thesis'], '毕业论文记为已认定');

// Rising Star：独立岗位、获批项目两项，各交各的，都认定才升 PI
const pRs = await pid(RS), L = 'https://example.org/grant', G = (type, wan, role = 'joint', link = L) => call(RS, 'select apply_grant($1,$2,$3,$4) id', [link, type, wan, role]);
await raises(/分别提交/, () => call(RS, "select apply_assessment('pi','https://example.org/x')"));
for (const u of [I, PIU]) await raises(/由 Rising Star 提交/, () => call(u, 'select apply_grant($1,$2,$3,$4)', [L, 'national', 50, 'lead']));
await raises(/不符合晋升条件：横向项目的合同额.*99\.5 万元/, () => G('horizontal', 99.5));
await raises(/类别/, () => G(null, 200)); await raises(/金额/, () => G('national', null)); await raises(/牵头或联合/, () => G('national', 50, null)); await raises(/立项或批准文件的链接/, () => G('national', 50, 'lead', '')); await raises(/合同的链接/, () => G('horizontal', 200, 'lead', ''));
const g1 = (await G('horizontal', 100))[0].id;
await raises(/办理中/, () => G('national', 50));
eq((await call(D, 'select kind_label, grant_type, grant_wan::float w, grant_role from api.assessment where id=$1', [g1]))[0], { kind_label: 'PI 晋升', grant_type: 'horizontal', w: 100, grant_role: 'joint' }, '横向满 100 万元可以提交，认定页有类别、金额、牵头或联合');
for (const u of [RS, SEC, PIU]) await raises(/由中心负责人认定/, () => call(u, 'select decide_assessment($1,true)', [g1]));
await call(D, 'select decide_assessment($1,true)', [g1]);
eq(await rankOf(RS), 'rising_star', '只认定了项目，还不升');
eq((await call(RS, 'select can_apply from api.path_ready where mine'))[0].can_apply, false, '项目认定后不再重复申请');
await raises(/已经认定/, () => G('national', 50));
await raises(/聘任文件的链接/, () => call(RS, "select apply_position('')"));
await q("update path_param set value='3' where key='promote_periods'");
const g2 = (await call(RS, "select apply_position('https://example.org/post') id"))[0].id;
eq((await call(D, 'select kind_label from api.assessment where id=$1', [g2]))[0].kind_label, '独立岗位认定', '独立岗位随时可交');
await call(D, 'select decide_assessment($1,true)', [g2]);
eq(await rankOf(RS), 'pi', '两项都认定，升 PI');
eq((await q("select task_code from path_done where person_id=$1 order by task_code", [pRs])).map((r) => r.task_code), ['rs-thesis', 'st-grant', 'st-position'], '两项都有记录');
// 反过来：先岗位、后项目；小额的国家级也可以；期内没做到平时要求的不能申请项目这一项
const RT = await user('虚构新星', 'member', 'rising_star');
await raises(/还不能申请/, () => call(RT, 'select apply_grant($1,$2,$3,$4)', [L, 'national', 30, 'lead']));
await call(D, 'select decide_assessment($1,true)', [(await call(RT, "select apply_position('https://example.org/post') id"))[0].id]);
eq(await rankOf(RT), 'rising_star', '只认定了独立岗位，还不升');
await q("update path_param set value='0' where key='promote_periods'");
await call(D, 'select decide_assessment($1,true)', [(await call(RT, 'select apply_grant($1,$2,$3,$4) id', [L, 'national', 30, 'lead']))[0].id]);
eq(await rankOf(RT), 'pi', '国家级不看金额');
ok(/获批/.test((await one("select title from path_task where code='st-grant'")).title) && /合同为准/.test((await one("select detail from path_task where code='st-grant'")).detail), '条目写明须获批，横向以合同为准');
await q("update path_param set value='3' where key='promote_periods'");

// ---------- 五、期数是参数；没做到也不降级、不停资源 ----------
await q("update path_param set value='0' where key='promote_periods'");
eq((await one('select promote_missing($1) m', [await pid(RA)])).m, [], '期数设为 0 即不看平时要求');
await q("update path_param set value='3' where key='promote_periods'");
const ranks = await q('select id, rank from person order by id');
TODAY = '2027-05-10';
await q("select set_config('app.today',$1,false)", [TODAY]);
for (const f of ['join_tick()', 'i_tick()', 'path_latch_tick()', 'director_task_tick()']) await q(`select ${f}`);
eq(await q('select id, rank from person order by id'), ranks, '几期没做到，身份都不变');
eq((await call(D, "select 1 from api.path_alert where kind='person'")).length, 0, '不再列出个人的须过问情形');
eq((await q("select 1 from my_todo_all where kind like 'join_no_unit%'")).length, 0, '不再要求进入研究单元');

// ---------- 六、停用的职责、双周表的主线任务 ----------
eq((await q("select code from director_task where active and code in ('duty_vote','duty_sec_hold','duty_sec_minutes','duty_sec_progress','duty_sec_motion_move','duty_open','duty_ra_check')")).length, 0, '有关的职责停用');
eq((await one("select ends_on::text d from director_task where code='thesis_biweekly'")).d, '2027-01-04', '毕业论文单元双周表的截止日');
ok(!/训练课程/.test((await one("select detail || coalesce(auto_src,'') t from director_task where code='duty_present'")).t), '报告职责不再写训练课程');
console.log(`mainline-promotion: ${n} assertions passed`);
