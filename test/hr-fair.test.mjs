import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();for(const f of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
await db.exec("insert into rbac_role_perm(role_id,perm) select id,'hr.manage' from rbac_role where code='finance'");
const q=async(s,p=[])=>(await db.query(s,p)).rows,u={};
for(const [k,role,kind] of [['hr','finance','ra'],['teacher','member','teacher'],['second','member','master'],['master2','member','master'],...Array.from({length:4},(_,i)=>['doctor'+i,'member','phd'])]){u[k]=(await q('insert into app_user(name,role) values($1,$2) returning id',['测试'+k,role]))[0].id;await q('insert into person(name,user_id,kind) values($1,$2,$3)',['测试'+k,u[k],kind]);}
await q("select set_config('app.uid',$1,false)",[u.hr]);await q('select hr_set_recruit_settings($1,$2)',[u.teacher,u.second]);
for(let i=0;i<4;i++)await q("select hr_set_interviewer($1,'finance',true)",[u['doctor'+i]]);
assert((await q("select hr_direction_ready('finance') ready"))[0].ready,'pool without fixed two routes is ready');
const start=new Date(Date.now()+86400000),end=new Date(+start+3600000),slots=[{start:start.toISOString(),end:end.toISOString()}];
for(let i=0;i<20;i++){
 const id=(await q("select hr_action('application',null,'create',$1,0) id",[JSON.stringify({candidate_name:'测试均衡'+i,kind:'ra'})]))[0].id;
 const token=(await q('select hr_create_collection($1) result',[id]))[0].result.token;
 await q("select hr_public_submit($1,$2,'','finance')",[token,JSON.stringify(slots)]);
 const a=(await q('select * from hr_application where id=$1',[id]))[0];assert.equal(a.state,'judge1');assert.notEqual(a.judge1_id,a.judge2_id);
 assert.equal((await q("select count(*)::int n from hr_work_item where object_id=$1 and state='open'",[id]))[0].n,1);
}
const loads=(await q('select assignments from api.hr_interview_load')).map(x=>x.assignments).sort((a,b)=>a-b);assert.deepEqual(loads,[0,0,10,10,10,10]);
const id=(await q('select id from person where user_id=$1',[u.hr]))[0].id;
await assert.rejects(q("select hr_choose_group($1,null,'')",[id]),/暂未开放/);
await assert.rejects(q("select hr_action('record',null,'create',$1,0)",[JSON.stringify({person_id:id,kind:'dual',data:{}})]),/暂未开放/);
await q('select hr_set_intent_trial(true)');
const intake=async(kind,intent,direction='finance',dispatch=true)=>{
 const id=(await q("select hr_action('application',null,'create',$1,0) id",[JSON.stringify({candidate_name:'虚构申请',kind})]))[0].id;
 const token=(await q('select hr_create_collection($1) result',[id]))[0].result.token;
 await q("select hr_public_submit($1,$2,'',$3,$4)",[token,JSON.stringify(slots),direction,intent]);
 assert.equal((await q('select state from hr_application where id=$1',[id]))[0].state,'direction_pending');
 if(dispatch)await q('select hr_dispatch_direction($1)',[id]);
 return (await q('select * from hr_application where id=$1',[id]))[0];
};
await q("select hr_set_interviewer($1,'finance',true)",[u.second]);
const mixed=await intake('ri','learn');
assert.equal(mixed.judge1_id,u.second);
assert(Object.entries(u).some(([key,value])=>key.startsWith('doctor')&&value===mixed.judge2_id));
await q("select hr_set_interviewer($1,'finance',true)",[u.master2]);
const intern=await intake('intern','learn');
assert.deepEqual(new Set([intern.judge1_id,intern.judge2_id]),new Set([u.second,u.master2]));
for(const kind of ['ra','master']){
 const app=await intake(kind,'lead');
 assert(![app.judge1_id,app.judge2_id].some(id=>[u.master2,u.second].includes(id)));
}
await q("select set_config('app.uid',$1,false)",[intern.judge2_id]);
await q("update hr_application set state='judge2' where id=$1",[intern.id]);
await q("select hr_action('application',$1,'request_replacement','{}',$2)",[intern.id,intern.revision]);
await q("select set_config('app.uid',$1,false)",[u.hr]);
const requested=(await q('select revision from hr_application where id=$1',[intern.id]))[0];
await assert.rejects(q("select hr_action('application',$1,'replace_interviewer',$2,$3)",[intern.id,JSON.stringify({judge_id:u.teacher}),requested.revision]),/资格/);
await q("select hr_action('application',$1,'replace_interviewer',$2,$3)",[intern.id,JSON.stringify({judge_id:u.doctor0}),requested.revision]);
assert.equal((await q('select judge2_id from hr_application where id=$1',[intern.id]))[0].judge2_id,u.doctor0);
const volunteered=await intake('ra','learn','finance',false);
await q("select set_config('app.uid',$1,false)",[u.master2]);
assert((await q('select application_id from api.hr_interview_opportunity')).some(row=>row.application_id===volunteered.id));
await q('select hr_volunteer_interview($1)',[volunteered.id]);
await q('select hr_volunteer_interview($1)',[volunteered.id]);
assert.equal((await q('select count(*)::int count from hr_interview_volunteer where application_id=$1',[volunteered.id]))[0].count,1);
await q("select set_config('app.uid',$1,false)",[u.hr]);
await q('select hr_dispatch_direction($1)',[volunteered.id]);
assert.equal((await q('select judge1_id from hr_application where id=$1',[volunteered.id]))[0].judge1_id,u.master2);
for(let i=0;i<4;i++){
 const refused=await intake('ra','learn');
 await q("update hr_application set judge1_id=$2,judge2_id=$3 where id=$1",[refused.id,u.master2,u.doctor1]);
 await q("select set_config('app.uid',$1,false)",[u.master2]);
 const refuse=()=>q("select hr_action('application',$1,'refuse_interview','{}',$2)",[refused.id,refused.revision]);
 if(i<3)await refuse();
 else await assert.rejects(refuse(),/三张拒绝卡/);
 assert.equal((await q('select remaining from api.hr_interview_refusal_balance'))[0].remaining,Math.max(0,2-i));
 if(i===3)await q("select hr_action('application',$1,'request_replacement','{}',$2)",[refused.id,refused.revision]);
 await q("select set_config('app.uid',$1,false)",[u.hr]);
}
await q("update hr_application set confirmed_start=now()-interval '1 hour',confirmed_end=now()-interval '30 minutes' where id=$1",[volunteered.id]);
await q("insert into hr_score(application_id,judge_id,overall,dimensions,reason) values($1,$2,4,'{}','虚构评价')",[volunteered.id,u.master2]);
const award=(await q('select awarded_at from hr_interview_volunteer where application_id=$1',[volunteered.id]))[0].awarded_at;
assert(award);
await q("update hr_score set reason='虚构评价更新' where application_id=$1",[volunteered.id]);
assert.deepEqual((await q('select awarded_at from hr_interview_volunteer where application_id=$1',[volunteered.id]))[0].awarded_at,award);
console.log('PASS 20 direction-qualified assignments; four doctors each receive 10; trial intent routing, volunteer award once, three refusals, no-time request still available; dual selection blocked');await db.close();
