// 招聘（0188、0189）：候选人库、结论、推荐加入转加入申请、可见范围；不面试、不打分。只用虚构人员。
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
let mailSeq = 0;   // 0470 起候选人按邮箱查重：每位用不同的虚构邮箱
const save = (uid, name, kind = '学硕', link = null) => as(uid, () => q("select save_candidate(null,$1,$4,null,'本科',null,'虚构大学',null,null,$2,'本人投递','认知','虚构邮件',$3,null) id", [name, kind, link, `x${++mailSeq}@example.com`]));

const hr = await user('虚构人事'), dir = await user('虚构负责人', 'director'), other = await user('虚构旁人');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [hr]);
await q("insert into person(name,user_id,kind,status) values('虚构人事',$1,'ra','active')", [hr]);

// 面试和打分已撤掉
assert.equal((await q("select count(*)::int n from pg_tables where tablename in ('interview','interview_judge')"))[0].n, 0); n++;
assert.equal((await q("select count(*)::int n from pg_proc where proname in ('schedule_interview','assign_judge','submit_score')"))[0].n, 0); n++;

// 只有人事岗和中心负责人能建、能看候选人
await raises(/需要权限/, () => save(other, '虚构候选'));
await raises(/链接/, () => save(hr, '虚构候选', '学硕', 'ftp://x'));
await raises(/申请岗位/, () => save(hr, '虚构候选', '博导'));
const c = (await save(hr, '虚构候选', '学硕', 'https://example.com/cv'))[0].id;
assert.equal((await view(other, 'candidate')).length, 0); n++;
assert.equal((await view(dir, 'candidate')).length, 1); n++;
assert.equal((await view(hr, 'candidate'))[0].status, 'new'); n++;
await raises(/只能改为待处理/, () => as(hr, () => q("select set_candidate_status($1,'academic',null)", [c])));

// 结论：不录用、放弃须写原因；待定可改回
await raises(/原因/, () => as(hr, () => q("select set_candidate_status($1,'reject',null)", [c])));
await raises(/待定/, () => as(hr, () => q("select set_candidate_status($1,'hold','虚构：等名额')", [c])));
await as(hr, () => q("select set_candidate_status($1,'reject','虚构：方向不合')", [c]));
assert.equal((await view(hr, 'candidate'))[0].decision_note, '虚构：方向不合'); n++;
await as(hr, () => q("select set_candidate_status($1,'new',null)", [c]));
assert.equal((await view(hr, 'candidate'))[0].status, 'new'); n++;

// 送审：由中心负责人决定
const adm = (await as(hr, () => q("select offer_candidate($1,'master','虚构推荐理由') id", [c])))[0].id;
const cv = (await view(hr, 'candidate'))[0];
assert.equal(cv.status, 'deciding'); assert.equal(cv.admission_id, adm); assert.equal(cv.admission_status, 'voting'); n += 3;
await raises(/已送中心负责人决定/, () => as(hr, () => q("select set_candidate_status($1,'new',null)", [c])));
await raises(/在办理中|已送/, () => as(hr, () => q("select offer_candidate($1,'master','再推一次')", [c])));
// 不录用的不能再推荐
const c2 = (await save(hr, '虚构候选二'))[0].id;
await as(hr, () => q("select set_candidate_status($1,'reject','虚构：方向不合')", [c2]));
await raises(/已有结论/, () => as(hr, () => q("select offer_candidate($1,'master','虚构')", [c2])));

console.log(`recruit: ${n} assertions passed`); await db.close();
