import assert from 'node:assert/strict';import {openLocal} from '../scripts/hr-local-db.mjs';import {createMailJobs} from '../scripts/hr-mail-daily.mjs';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'hr-jobs-')),l=await openLocal(dir);
try{
 const uid=l.accounts.find(x=>x.key==='hr').id,q=(s,p=[])=>l.run(uid,async tx=>(await tx.query(s,p)).rows);
 const mid=(await q("select hr_import_mail('fictional-jobs','fictional@example.invalid','虚构RA申请','我叫虚构申请，申请RA') id"))[0].id;
 let count=0;const jobs=createMailJobs(l,{env:{HR_TOKROUTER_ENABLED:'on',TOKROUTER_API_KEY:'fictional',TOKROUTER_MODEL:'fictional-model'},extract:async mail=>{count++;return {is_application:true,name:'虚构申请',email:mail.sender,kind:'ra',category:'ra',profile:{school:'虚构学院'},recommendation:'uncertain',reason:'仅虚构联调数据',evidence:[{field:'kind',quote:'申请RA'}],model:'fictional-tokrouter-test',provider:'tokrouter'};}});
 await Promise.all([jobs.tick(),jobs.tick()]);await jobs.tick();assert.equal(count,1);
 const t=(await q('select * from api.hr_talent where mail_id=$1',[mid]))[0];assert.equal(t.source,'api');assert.equal(t.category,'ra');assert.equal(t.state,'screening');
 assert.equal((await l.service(uid,async tx=>(await tx.query("select count(*)::int n from hr_work_item where object_kind='talent' and object_id=$1 and state='open'",[t.id])).rows))[0].n,1);
 const reply=(await q("select hr_import_mail('fictional-jobs-reply','虚构申请 <fictional@example.invalid>','Re: 虚构RA申请','补充说明') id"))[0].id;
 const manual=createMailJobs(l,{env:{HR_TOKROUTER_ENABLED:'manual',TOKROUTER_API_KEY:'fictional',TOKROUTER_MODEL:'fictional-model'},extract:async()=>assert.fail('Known applicant should not call API')});
 assert.deepEqual(await manual.extractBatch(),{processed:1,failed:0});
 assert.equal((await q('select related_talent_id from api.hr_mail where id=$1',[reply]))[0].related_talent_id,t.id);
 const bad=(await q("select hr_import_mail('fictional-jobs-bad','other@example.invalid','虚构异常','虚构附件') id"))[0].id;
 let failedCalls=0;const badJobs=createMailJobs(l,{env:{HR_TOKROUTER_ENABLED:'on',TOKROUTER_API_KEY:'fictional',TOKROUTER_MODEL:'fictional-model'},extract:async()=>{failedCalls++;throw Error('fictional API error');}});
 await badJobs.tick();await badJobs.tick();assert.equal(failedCalls,1,'failed mail not retried automatically');
 assert((await q('select extraction_error from api.hr_mail where id=$1',[bad]))[0].extraction_error);assert.equal((await q('select * from api.hr_talent where mail_id=$1',[bad])).length,0);
 await q('select hr_retry_mail_extraction($1)',[bad]);await jobs.tick();assert.equal((await q('select * from api.hr_talent where mail_id=$1',[bad])).length,1);
 const disabled=createMailJobs(l,{env:{},extract:async()=>{throw Error('must not run');}});assert.equal((await disabled.status()).configured.extract,false);await disabled.tick();
 console.log('PASS API intake creates HR task once, concurrent ticks, failed mail retained, explicit retry, unconfigured API makes no network calls');
}finally{await l.close();await rm(dir,{recursive:true,force:true})}
