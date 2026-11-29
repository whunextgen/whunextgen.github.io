import assert from'node:assert/strict';import{mkdtemp,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{openLocal}from'../scripts/hr-local-db.mjs';
const dir=await mkdtemp(join(tmpdir(),'hr-urge-')),l=await openLocal(dir),u=Object.fromEntries(l.accounts.map(x=>[x.key,x.id]));try{
const q=(who,s,p=[])=>l.run(u[who],async tx=>(await tx.query(s,p)).rows);
const id=(await q('hr',"select hr_action('application',null,'create',$1,0) id",[JSON.stringify({candidate_name:'虚构催办',kind:'ra',judge1_id:u.judge1,judge2_id:u.judge2})]))[0].id;
await l.service(u.hr,async tx=>{await tx.query("update app_user set feishu_union_id='qa-doctor-urge' where id=$1",[u.judge1]);await tx.query("select hr_task($1,'application',$2,'博士一选时')",[u.judge1,id]);});
const w=(await q('hr','select * from api.hr_pending_work where object_id=$1',[id])).find(x=>x.assignee_id===u.judge1);
await assert.rejects(q('member','select hr_urge_work($1)',[w.id]));
const r=(await q('hr','select hr_urge_work($1) result',[w.id]))[0].result;assert.equal(r.queued,true);
assert.equal((await l.service(u.hr,tx=>tx.query("select count(*)::int n from feishu_outbox where user_id=$1 and payload->>'text' like '%催办%'",[u.judge1]))).rows[0].n,1);
await assert.rejects(q('hr','select hr_urge_work($1)',[w.id]),/10分钟/);
await l.service(u.hr,tx=>tx.query("update hr_work_item set state='done' where id=$1",[w.id]));
await assert.rejects(q('hr','select hr_urge_work($1)',[w.id]),/办结/);
assert.equal((await q('member','select * from api.hr_pending_work')).length,0);
console.log('PASS current assignee reminder queued, HR only, cooldown, completed task denied, member isolation');
}finally{await l.close();await rm(dir,{recursive:true,force:true})}
