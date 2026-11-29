import assert from 'node:assert/strict';
import {openLocal} from '../scripts/hr-local-db.mjs';
import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'hr-completion-')),l=await openLocal(dir);
try{
const hr=l.accounts.find(x=>x.key==='hr').id,member=l.accounts.find(x=>x.key==='member').id,q=(s,p=[],uid=hr)=>l.run(uid,async tx=>(await tx.query(s,p)).rows);
const id=(await q("select hr_talent_action('create',null,$1,0) id",[JSON.stringify({name:'虚构归档测试',email:'fictional@example.invalid',kind:'ra'})]))[0].id;
await assert.rejects(q('select hr_complete_talent($1,true,0)',[id],member));
await q('select hr_complete_talent($1,true,0)',[id]);
let t=(await q('select * from api.hr_talent where id=$1',[id]))[0];assert(t.completed_at);assert.equal(t.completed_by,hr);assert.equal(t.state,'screening');assert.equal(t.revision,1);
assert.equal((await q("select count(*)::int n from api.hr_inbox where object_id=$1 and state='open'",[id]))[0].n,0);
await assert.rejects(q('select hr_complete_talent($1,false,0)',[id]));
await q('select hr_complete_talent($1,false,1)',[id]);t=(await q('select * from api.hr_talent where id=$1',[id]))[0];assert.equal(t.completed_at,null);assert.equal((await q("select count(*)::int n from api.hr_inbox where object_id=$1 and state='open'",[id]))[0].n,1);
await q("select hr_talent_action('approve_offline',$1,$2,2)",[id,JSON.stringify({base_url:'http://127.0.0.1:5183'})]);
await q('select hr_complete_talent($1,true,3)',[id]);t=(await q('select * from api.hr_talent where id=$1',[id]))[0];assert.equal(t.state,'awaiting_slots');assert(t.application_id);
console.log('PASS completion permissions, stale revision, screening task closure and restore, active recruitment preserved');
}finally{await l.close();await rm(dir,{recursive:true,force:true});}
