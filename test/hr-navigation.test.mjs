import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();try{
 for(const f of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
await db.exec("insert into rbac_role_perm(role_id,perm) select id,'hr.manage' from rbac_role where code='finance'");
 const q=async(s,p=[])=>(await db.query(s,p)).rows;
 const users={};for(const [key,role,kind] of [['hr','finance','ra'],['doctor','member','phd'],['ordinary','member','ra']]){
  users[key]=(await q('insert into app_user(name,role) values($1,$2) returning id',['虚构导航'+key,role]))[0].id;
  await q('insert into person(name,user_id,kind) values($1,$2,$3)',['虚构导航'+key,users[key],kind]);
 }
 const nav=async id=>{
  await q("select set_config('app.uid',$1,false)",[id]);
  await db.exec('set role app_api');
  try {
   return (await q('select * from api.hr_navigation'))[0];
  } finally {
   await db.exec('reset role');
  }
 };
 let n=await nav(users.ordinary);assert.deepEqual(n,{manage:false,recruit:false,calendar:false,onboarding:false,personnel:false,exits:false});
 n=await nav(users.hr);assert(Object.values(n).every(Boolean),'people manager sees all management entries');
 const aid=(await q("insert into hr_application(candidate_name,kind,owner_id,second_manager_id,approver_id,judge1_id,state) values('虚构导航申请','ra',$1,$1,$1,$2,'judge1') returning id",[users.hr,users.doctor]))[0].id;
 await q("select hr_task($1,'application',$2,'博士一选时')",[users.doctor,aid]);
 n=await nav(users.doctor);assert(n.recruit);assert(!n.manage&&!n.onboarding&&!n.personnel&&!n.exits);
 n=await nav(users.ordinary);assert(!n.recruit);assert.equal((await q('select * from api.hr_application')).length,0,'ordinary member cannot read other recruitment cases');
 await nav(users.hr);await q("update hr_work_item set state='done' where object_id=$1",[aid]);
 assert(!(await nav(users.doctor)).recruit,'completed assignment no longer exposes recruitment menu');
 const pid=(await q('select id from person where user_id=$1',[users.ordinary]))[0].id;
 await q("insert into hr_onboarding(application_id,person_id,owner_id,stage) values($1,$2,$3,'profile')",[aid,pid,users.hr]);
 n=await nav(users.ordinary);assert(n.onboarding);assert(!n.recruit&&!n.personnel&&!n.exits);
 console.log('PASS HR management visibility, assigned-doctor-only entry, completed work hidden, newcomer own onboarding, backend recruitment isolation');
}finally{await db.close()}
