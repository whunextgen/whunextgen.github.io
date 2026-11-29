import assert from 'node:assert/strict';
import {openLocal} from '../scripts/hr-local-db.mjs';
import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'hr-daily-'));const l=await openLocal(dir);
try{
 const hr=l.accounts.find(x=>x.key==='hr').id,q=(s,p=[])=>l.run(hr,async tx=>(await tx.query(s,p)).rows);
 const t=(await q("select hr_talent_action('create',null,$1,0) id",[JSON.stringify({name:'虚构国际申请',kind:'ra',category:'international'})]))[0].id;
 assert.equal((await q('select category from api.hr_talent where id=$1',[t]))[0].category,'international');
 await assert.rejects(q("select hr_talent_action('save',$1,$2,0)",[t,JSON.stringify({name:'虚构',category:'invalid'})]));
 const person=(await q("select save_person_record(null,null,'虚构已有档案','ra','active',current_date,null,null,null,null,null,null) id"))[0].id;
 const before=(await q('select count(*)::int n from api.person'))[0].n;
 const oid=(await q('select hr_start_person_onboarding($1) id',[person]))[0].id;
 assert.equal((await q('select hr_start_person_onboarding($1) id',[person]))[0].id,oid);
 assert.equal((await q('select count(*)::int n from api.person'))[0].n,before);
 assert.equal((await q('select person_id from api.hr_onboarding where id=$1',[oid]))[0].person_id,person);
 await q("select hr_queue_mail_job('sync')");const job=(await q("select hr_claim_mail_job('sync',true) job"))[0].job;
 assert(job);assert.equal((await q("select hr_claim_mail_job('sync',true) job"))[0].job,null);
 await q('select hr_finish_mail_job($1,$2,true,$3)',[job.id,job.lease,JSON.stringify({processed:1})]);
 assert.equal((await q("select hr_claim_mail_job('sync',true) job"))[0].job,null,'daily completion survives durable DB check');
 await q("select hr_queue_mail_job('sync')");assert((await q("select hr_claim_mail_job('sync',false) job"))[0].job,'manual run queued explicitly');
 console.log('PASS categories, existing person onboarding idempotency, persistent daily schedule, concurrent claim and manual queue');
}finally{await l.close();await rm(dir,{recursive:true,force:true})}
