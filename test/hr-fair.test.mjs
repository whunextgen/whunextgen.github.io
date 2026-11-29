import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();for(const f of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
await db.exec("insert into rbac_role_perm(role_id,perm) select id,'hr.manage' from rbac_role where code='finance'");
const q=async(s,p=[])=>(await db.query(s,p)).rows,u={};
for(const [k,role,kind] of [['hr','finance','ra'],['teacher','member','teacher'],['second','member','ra'],...Array.from({length:4},(_,i)=>['doctor'+i,'member','phd'])]){u[k]=(await q('insert into app_user(name,role) values($1,$2) returning id',['测试'+k,role]))[0].id;await q('insert into person(name,user_id,kind) values($1,$2,$3)',['测试'+k,u[k],kind]);}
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
const loads=(await q('select assignments from api.hr_interview_load')).map(x=>x.assignments);assert.deepEqual(loads,[10,10,10,10]);
const id=(await q('select id from person where user_id=$1',[u.hr]))[0].id;
await assert.rejects(q("select hr_choose_group($1,null,'')",[id]),/暂未开放/);
await assert.rejects(q("select hr_action('record',null,'create',$1,0)",[JSON.stringify({person_id:id,kind:'dual',data:{}})]),/暂未开放/);
console.log('PASS 20 direction-qualified assignments; four doctors each receive 10; two distinct doctors; one active task; dual selection blocked');await db.close();
