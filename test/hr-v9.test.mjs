import {admitInterview} from './fixtures-hr-admission.mjs';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();for(const f of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
await db.exec("insert into rbac_role_perm(role_id,perm) select r.id,p.perm from rbac_role r cross join (values('hr.manage'),('recruit.manage')) p(perm) where r.code='finance'");
const q=async(s,p=[])=>(await db.query(s,p)).rows;const u={};
for(const [k,role,kind] of [['hr','finance','ra'],['t','member','teacher'],['j1','member','phd'],['j2','member','phd'],['s','member','ra']]){u[k]=(await q('insert into app_user(name,role) values($1,$2) returning id',['虚构'+k,role]))[0].id;await q('insert into person(name,user_id,kind) values($1,$2,$3)',['虚构'+k,u[k],kind]);}
const as=async k=>q("select set_config('app.uid',$1,false)",[u[k]??'']);const act=async(k,id,a,p={},v=0)=>(await q('select hr_action($1,$2,$3,$4::jsonb,$5) id',[k,id,a,JSON.stringify(p),v]))[0].id;
await as('hr');await q('select hr_set_recruit_settings($1,$2)',[u.t,u.s]);
for(const result of ['pass','fail']){
 const id=await act('application',null,'create',{candidate_name:'虚构v9'+result,kind:'ra',judge1_id:u.j1,judge2_id:u.j2});
 const app=async()=>(await q('select * from hr_application where id=$1',[id]))[0];
 await q("update hr_application set state='scoring',confirmed_start=now()-interval '1 hour',confirmed_end=now()-interval '1 minute' where id=$1",[id]);
 for(const k of ['j1','j2']){await as(k);await act('score',null,'submit',{application_id:id,overall:4,dimensions:{a:4,b:4,c:4,d:4},reason:'虚构'});}
 await as('t');const ap=(await q("select * from hr_approval where object_id=$1 and state='pending'",[id]))[0];await act('approval',ap.id,'decide',{decision:'approved'},ap.revision);
 assert.equal((await q("select * from hr_work_item where object_id=$1 and text='二面结果' and state='open'",[id])).length,0);
 assert((await q('select id from api.hr_option')).some(x=>x.id===u.hr),'teacher can identify assigned HR');
 await assert.rejects(act('application',id,'second_conclusion',{result},(await app()).revision),/确认二面结束/);
 await as('s');await act('application',id,'second_schedule',{start:new Date(Date.now()+3600000).toISOString(),end:new Date(Date.now()+7200000).toISOString()},(await app()).revision);
 assert.equal((await q("select * from hr_work_item where object_id=$1 and text='二面结果' and state='open'",[id])).length,0);
 await as('hr');await act('application',id,'second_finish',{},(await app()).revision);
 assert.equal((await q("select * from hr_work_item where object_id=$1 and text='二面结果' and state='open'",[id])).length,2);
 await assert.rejects(act('application',id,'second_conclusion',{result},(await app()).revision),/仅老师或二面负责人/);
 await as('t');await act('application',id,'second_conclusion',{result},(await app()).revision);
 const rev=(await app()).revision;await as('s');await assert.rejects(act('application',id,'second_conclusion',{result},rev),/状态/);
 await as('hr');if(result==='fail'){await act('application',id,'announce_result',{},rev);assert.equal((await app()).state,'rejected');}else{
 await q("update hr_application set email='v9@example.invalid' where id=$1",[id]);await admitInterview(q,id,rev);const oid=await act('application',id,'onboard',{},rev+1);assert.equal((await app()).state,'completed');
 const o=(await q('select * from hr_onboarding where id=$1',[oid]))[0];assert.equal(o.stage,'notification');
 await q("select hr_onboarding_action($1,'notified','{}',0)",[oid]);
 await assert.rejects(q("select hr_onboarding_action($1,'start_dual','{}',1)",[oid]),/当前入职节点/);
 await q('update hr_application set email=$2 where id=$1',[id,'fiction@example.invalid']);await q("select login_feishu('test_only_open',$1,'fiction@example.invalid','test_only_union')",['虚构v9'+result]);
 assert.equal((await q('select * from hr_onboarding where id=$1',[oid]))[0].stage,'profile');
 const account=(await q('select u.* from app_user u join person p on p.user_id=u.id where p.id=$1',[o.person_id]))[0];assert.equal(account.role,'member');
 assert((await q('select t.created_by from task t join hr_work_item w on w.task_id=t.id where w.object_id=$1',[oid])).every(t=>t.created_by===u.hr));
 await as('t');assert.equal((await q('select * from api.hr_onboarding where id=$1',[oid])).length,0);
 await as('hr');}
}
console.log('PASS v9 explicit second finish; result authority; no premature tasks; pass/fail HR execution; independent onboarding/account stage and visibility');await db.close();
