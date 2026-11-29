import {PGlite} from '@electric-sql/pglite';import {readFileSync,readdirSync} from 'node:fs';import assert from 'node:assert/strict';
const db=new PGlite();try{for(const f of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
await db.exec("insert into rbac_role_perm(role_id,perm) select id,'hr.manage' from rbac_role where code='finance'");
const q=async(s,p=[])=>(await db.query(s,p)).rows;const hr=(await q("insert into app_user(name,role) values('虚构人事','finance') returning id"))[0].id;await q("insert into person(name,user_id,kind) values('虚构人事',$1,'ra')",[hr]);
const create=async(name,email)=>{const p=(await q("insert into person(name,kind,status) values($1,'ra','active') returning id",[name]))[0].id;const judges=[];for(let i=0;i<3;i++)judges.push((await q("insert into app_user(name) values($1) returning id",[name+'虚构处理人'+i]))[0].id);
const a=(await q("insert into hr_application(candidate_name,email,kind,owner_id,second_manager_id,approver_id,judge1_id,judge2_id,state,person_id) values($1,$2,'ra',$3,$4,$4,$5,$6,'completed',$7) returning id",[name,email,hr,judges[0],judges[1],judges[2],p]))[0].id;
const o=(await q("insert into hr_onboarding(application_id,person_id,owner_id,stage) values($1,$2,$3,'accounts') returning id",[a,p,hr]))[0].id;return {p,o};};
const f=await create('虚构登录新人','join@example.invalid');await q("select set_config('app.uid',$1,false)",[hr]);
await assert.rejects(q("select hr_onboarding_action($1,'accounts',$2,0)",[f.o,JSON.stringify({email:'join@example.invalid',feishu_union_id:'manual-id'})]),/本人登录|手动/);
await q("select set_config('app.uid','',false)");let u=(await q("select (login_feishu('fake-open','虚构登录新人','join@example.invalid','fake-union')).*"))[0];assert(u.active);assert.equal((await q('select user_id from person where id=$1',[f.p]))[0].user_id,u.id);assert.equal((await q('select stage from hr_onboarding where id=$1',[f.o]))[0].stage,'profile');
assert.equal((await q("select count(*)::int n from hr_work_item where object_kind='onboarding' and object_id=$1 and state='open'",[f.o]))[0].n,1);
await q("select login_feishu('fake-open','虚构登录新人','join@example.invalid','fake-union')");assert.equal((await q("select count(*)::int n from hr_work_item where object_id=$1 and state='open'",[f.o]))[0].n,1);
const g=await create('虚构待关联','expected@example.invalid');u=(await q("select (login_feishu('fake-open-2','虚构待关联','different@example.invalid','fake-union-2')).*"))[0];assert(!u.active);
await q("select set_config('app.uid',$1,false)",[hr]);await q("select hr_onboarding_action($1,'link_account',$2,0)",[g.o,JSON.stringify({user_id:u.id})]);assert.equal((await q('select stage from hr_onboarding where id=$1',[g.o]))[0].stage,'profile');
assert.equal((await q("select to_regclass('api.recruit') present"))[0].present,'api.recruit');
console.log('PASS first Feishu login auto-links unique onboarding email/name; manual identity entry rejected; unmatched account waits for HR linking; one profile task; official selection remains available');}finally{await db.close();}
