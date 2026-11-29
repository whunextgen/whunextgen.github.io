import {admitInterview} from './fixtures-hr-admission.mjs';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();for(const f of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
await db.exec("insert into rbac_role_perm(role_id,perm) select r.id,p.perm from rbac_role r cross join (values('hr.manage'),('recruit.manage')) p(perm) where r.code='finance'");
const q=async(s,p=[])=>(await db.query(s,p)).rows;const u={};
for(const [k,role,kind] of [['hr','finance','ra'],['t','member','teacher'],['j1','member','phd'],['j2','member','phd'],['j3','member','phd'],['s','member','ra'],['other','member','ra']]){u[k]=(await q('insert into app_user(name,role) values($1,$2) returning id',['虚构'+k,role]))[0].id;await q('insert into person(name,user_id,kind) values($1,$2,$3)',['虚构'+k,u[k],kind]);}
const as=async k=>q("select set_config('app.uid',$1,false)",[u[k]??'']);const act=async(k,id,a,p={},v=0)=>(await q('select hr_action($1,$2,$3,$4::jsonb,$5) id',[k,id,a,JSON.stringify(p),v]))[0].id;
const app=async id=>(await q('select * from hr_application where id=$1',[id]))[0];
const create=async()=>{await as('hr');return act('application',null,'create',{candidate_name:'虚构'+Math.random().toString(36).slice(2,9),kind:'ra',judge1_id:u.j1,judge2_id:u.j2,second_manager_id:u.s,approver_id:u.t});};
await as('hr');await q('select hr_set_recruit_settings($1,$2)',[u.t,u.s]);
for(const decider of ['t','s']){
 const id=await create();await q("update hr_application set state='scoring',confirmed_start=now()-interval '1 hour',confirmed_end=now()-interval '10 minute' where id=$1",[id]);
 for(const k of ['j1','j2']){await as(k);await act('score',null,'submit',{application_id:id,overall:4,dimensions:{a:4,b:4,c:4,d:4},reason:'虚构'});}
 assert.equal((await app(id)).state,'first_approval');
 await as('t');assert.equal((await q('select * from api.hr_score where application_id=$1',[id])).length,2);
 let ap=(await q("select * from hr_approval where object_id=$1 and state='pending'",[id]))[0];await act('approval',ap.id,'decide',{decision:'approved'},ap.revision);
 assert.equal((await app(id)).state,'second');
 await as('hr');await assert.rejects(act('application',id,'second_schedule',{start:new Date(Date.now()+3600000),end:new Date(Date.now()+7200000)},(await app(id)).revision),/排期|负责人/);
 await as('s');await act('application',id,'second_schedule',{start:new Date(Date.now()+3600000).toISOString(),end:new Date(Date.now()+7200000).toISOString(),note:'虚构线上会议安排'},(await app(id)).revision);
 assert.equal((await q("select * from hr_work_item where object_id=$1 and text='参加二面' and state='open'",[id])).length,0);
 assert.equal((await q("select * from hr_work_item where object_id=$1 and text='二面结果' and state='open'",[id])).length,0);
 await as('hr');await act('application',id,'second_finish',{},(await app(id)).revision);
 assert((await q('select t.created_by from task t join hr_work_item w on w.task_id=t.id where w.object_id=$1',[id])).every(t=>t.created_by===u.hr));
 await as('j1');assert.equal((await q('select * from api.task')).length,0,'completed doctoral tasks disappear');
 await as(decider);const rev=(await app(id)).revision;await act('application',id,'second_conclusion',{result:'pass'},rev);assert.equal((await app(id)).state,'onboarding');assert.equal((await app(id)).second_meeting_note,'虚构线上会议安排');
 await assert.rejects(act('application',id,'second_conclusion',{result:'fail'},rev),/版本|状态/);
 await as('hr');await q("update hr_application set email=id::text||'@example.invalid' where id=$1",[id]);await admitInterview(q,id,(await app(id)).revision);const oid=await act('application',id,'onboard',{},(await app(id)).revision);await q("select hr_onboarding_action($1,'notified','{}',0)",[oid]);assert((await app(id)).result_announced_at);
}
// Doctor swap preserves upstream data and requires a direction-qualified replacement.
let id=await create();const start=new Date(Date.now()+86400000).toISOString(),end=new Date(Date.now()+90000000).toISOString(),slots=[{start,end}];
await q("update hr_application set state='judge2',direction_code='finance',slots=$2,first_slots=$2 where id=$1",[id,JSON.stringify(slots)]);
await as('j1');await assert.rejects(act('application',id,'request_replacement',{},0),/当前选时/);
await as('j2');await act('application',id,'request_replacement',{},0);assert.equal((await app(id)).state,'replacement_pending');
await as('hr');await assert.rejects(act('application',id,'replace_interviewer',{judge_id:u.j3},1),/资格/);
await q("select hr_set_interviewer($1,'finance',true)",[u.j3]);await act('application',id,'replace_interviewer',{judge_id:u.j3},1);assert.equal((await app(id)).judge2_id,u.j3);assert.deepEqual((await app(id)).first_slots,slots);
await as('j2');assert.equal((await q("select * from api.task where status='open'")).length,0);
await as('j3');await act('application',id,'second_slots',{slots},2);
await as('hr');await assert.rejects(act('application',id,'confirm',{start,end},3),/实际面试时长/);
await act('application',id,'confirm',{start,end:new Date(+new Date(start)+1800000).toISOString()},3);
// Start notifications are once-only, acknowledgement works, end produces evaluation tasks.
await q("update hr_application set confirmed_start=now()-interval '1 minute',confirmed_end=now()+interval '29 minute' where id=$1",[id]);
await as(null);await q('select hr_process_due()');await q('select hr_process_due()');assert.equal((await q("select * from hr_work_item where object_id=$1 and text='初面开始提醒'",[id])).length,3);
await as('j3');await act('application',id,'ack_reminder',{},(await app(id)).revision);
await q("update hr_application set confirmed_end=now()-interval '1 minute' where id=$1",[id]);await as(null);await q('select hr_process_due()');assert.equal((await q("select * from hr_work_item where object_id=$1 and text='初面开始提醒' and state='open'",[id])).length,0);
await as('hr');await act('application',id,'rollback',{target:'judge1'},(await app(id)).revision);assert.equal((await app(id)).state,'judge1');assert.equal((await app(id)).confirmed_start,null);assert.deepEqual((await app(id)).first_slots,[]);
console.log('PASS teacher evidence; both second result authorities after explicit finish; no attendance tasks; creator retention; completed doctoral visibility; qualified replacement; exact 30min; idempotent start/end reminders; rollback');await db.close();
