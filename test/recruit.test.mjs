// 招聘（0188）：候选人、两轮面试、评委打分与互相不可见、结论、录用转加入申请、可见范围。只用虚构人员。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const user = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-11-29',false)", [uid || '']); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const view = (uid, v) => as(uid, () => q(`select * from api.${v}`));

const hr = await user('虚构人事'), dir = await user('虚构负责人', 'director'), j1 = await user('虚构评委甲'), j2 = await user('虚构评委乙'), other = await user('虚构旁人');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [hr]);
await q("insert into person(name,user_id,kind,status) values('虚构人事',$1,'ra','active')", [hr]);

// 只有人事岗和中心负责人能建候选人
await raises(/需要权限/, () => as(other, () => q("select save_candidate(null,'虚构候选',null,null,null,null,null,null,null,'学硕',null,null,null,null,null)")));
await raises(/链接/, () => as(hr, () => q("select save_candidate(null,'虚构候选',null,null,null,null,null,null,null,'学硕',null,null,null,'ftp://x',null)")));
await raises(/类别/, () => as(hr, () => q("select save_candidate(null,'虚构候选',null,null,null,null,null,null,null,'博导',null,null,null,null,null)")));
const c = (await as(hr, () => q("select save_candidate(null,'虚构候选','x@example.com',null,'本科',null,'虚构大学',null,null,'学硕','本人投递','认知','虚构邮件','https://example.com/cv',null) id")))[0].id;
assert.equal((await view(other, 'candidate')).length, 0); n++;
assert.equal((await view(j1, 'candidate')).length, 0); n++;

// 安排学术面试、指派两位评委：评委收到私信，只看到被指派的候选人
const iv = (await as(hr, () => q("select schedule_interview($1,'academic','12-01 20:00','北京时间') id", [c])))[0].id;
assert.equal((await view(hr, 'candidate'))[0].status, 'academic'); n++;
await as(hr, () => q('select assign_judge($1,$2)', [iv, j1]));
await as(hr, () => q('select assign_judge($1,$2)', [iv, j2]));
await raises(/已是/, () => as(hr, () => q('select assign_judge($1,$2)', [iv, j1])));
assert.equal((await view(j1, 'candidate')).length, 1); n++;
assert.equal((await view(j1, 'candidate'))[0].academic_avg, null, '评委看不到平均分'); n++;
assert.equal((await as(j1, () => q('select judging from api.me')))[0].judging, true); n++;
assert.equal((await as(other, () => q('select judging from api.me')))[0].judging, false); n++;

// 打分：综合评价必填、1–5；旁人不能打；提交前看不到别人的分
await raises(/不是这一轮/, () => as(other, () => q('select submit_score($1,null,null,null,null,4,null)', [iv])));
await raises(/综合评价/, () => as(j1, () => q('select submit_score($1,3,3,3,3,null,null)', [iv])));
await raises(/1 至 5/, () => as(j1, () => q('select submit_score($1,6,3,3,3,4,null)', [iv])));
await as(j2, () => q("select submit_score($1,4,4,4,4,4,'虚构评语乙')", [iv]));
let s1 = await view(j1, 'interview_score');
assert.equal(s1.length, 1); assert.equal(s1[0].mine, true); assert.equal(s1[0].overall, null); n += 3;
await as(j1, () => q("select submit_score($1,5,5,4,4,5,'虚构评语甲')", [iv]));
s1 = await view(j1, 'interview_score');
assert.equal(s1.length, 2, '提交后看到同轮其他评委'); n++;
assert.equal((await view(hr, 'interview_score')).length, 2); n++;
assert.equal(Number((await view(hr, 'candidate'))[0].academic_avg), 4.5); n++;
await raises(/已经打分/, () => as(hr, () => q('select remove_judge($1,$2)', [iv, j1])));

// 结论：不录用须写原因；录用转加入申请（硕士由人事确认建档）
await raises(/原因/, () => as(hr, () => q("select set_candidate_status($1,'reject',null)", [c])));
await as(hr, () => q("select set_candidate_status($1,'hold','虚构：等名额')", [c]));
assert.equal((await view(hr, 'candidate'))[0].status, 'hold'); n++;
const adm = (await as(hr, () => q("select offer_candidate($1,'master','虚构推荐理由') id", [c])))[0].id;
const cv = (await view(hr, 'candidate'))[0];
assert.equal(cv.status, 'offer'); assert.equal(cv.admission_id, adm); assert.equal(cv.admission_status, 'pending'); n += 3;
await raises(/已有结论/, () => as(j1, () => q('select submit_score($1,null,null,null,null,3,null)', [iv])));
await raises(/不能再改/, () => as(hr, () => q("select set_candidate_status($1,'new',null)", [c])));
await raises(/已有结论/, () => as(hr, () => q("select schedule_interview($1,'final',null,null)", [c])));
// 中心负责人也能看全部
assert.equal((await view(dir, 'candidate')).length, 1); n++;

console.log(`recruit: ${n} assertions passed`); await db.close();
