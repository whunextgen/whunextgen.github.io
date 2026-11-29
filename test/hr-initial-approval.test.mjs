import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{openLocal}from'../scripts/hr-local-db.mjs';
const dir=await mkdtemp(join(tmpdir(),'hr-initial-')),l=await openLocal(dir),u=Object.fromEntries(l.accounts.map(a=>[a.key,a.id]));
try{
const q=(who,s,p=[])=>l.run(u[who],async tx=>(await tx.query(s,p)).rows);
const id=(await q('hr',"select hr_action('application',null,'create',$1,0) id",[JSON.stringify({candidate_name:'虚构初面审批',email:'initial@example.invalid',kind:'ra',judge1_id:u.judge1,judge2_id:u.judge2})]))[0].id;
await l.service(u.hr,tx=>tx.query("update hr_application set state='scoring',confirmed_start=now()-interval '1 hour',confirmed_end=now()-interval '1 minute' where id=$1",[id]));
for(const who of ['judge1','judge2'])await q(who,"select hr_action('score',null,'submit',$1,0)",[JSON.stringify({application_id:id,overall:4,dimensions:{a:4,b:4,c:4,d:4},reason:'虚构材料'})]);
const ap=(await q('hr','select * from api.hr_approval where object_id=$1',[id])).find(x=>x.state==='pending');
await assert.rejects(q('member',"select hr_action('approval',$1,'decide',$2,$3)",[ap.id,JSON.stringify({decision:'approved'}),ap.revision]));
await q('hr',"select hr_action('approval',$1,'decide',$2,$3)",[ap.id,JSON.stringify({decision:'approved'}),ap.revision]);
assert.equal((await q('hr','select state from api.hr_application where id=$1',[id]))[0].state,'second');
assert.equal((await q('hr','select * from api.hr_approval where id=$1',[ap.id]))[0].decided_by,u.hr);
await assert.rejects(q('teacher',"select hr_action('approval',$1,'decide',$2,$3)",[ap.id,JSON.stringify({decision:'approved'}),ap.revision]));
const act=async(who,action,payload={})=>{const a=(await q('hr','select * from api.hr_application where id=$1',[id]))[0];return q(who,"select hr_action('application',$1,$2,$3,$4)",[id,action,JSON.stringify(payload),a.revision]);};
await act('second','second_schedule',{start:new Date(Date.now()+3600000).toISOString(),end:new Date(Date.now()+5400000).toISOString()});
await act('teacher','second_finish');await act('teacher','second_conclusion',{result:'pass'});
assert.equal((await q('hr','select state from api.hr_application where id=$1',[id]))[0].state,'onboarding');
console.log('PASS HR initial approval, actual actor audit, ordinary member denied, teacher cannot double decide');
}finally{await l.close();await rm(dir,{recursive:true,force:true})}
