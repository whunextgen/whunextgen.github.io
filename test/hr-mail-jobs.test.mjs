import assert from 'node:assert/strict';import {openLocal} from '../scripts/hr-local-db.mjs';import {createMailJobs} from '../scripts/hr-mail-daily.mjs';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'hr-jobs-')),l=await openLocal(dir);
try{
 const uid=l.accounts.find(x=>x.key==='hr').id,q=(s,p=[])=>l.run(uid,async tx=>(await tx.query(s,p)).rows);
 const mid=(await q("select hr_import_mail('fictional-jobs','fictional@example.invalid','虚构RA申请','我叫虚构申请，申请RA') id"))[0].id;
 let count=0;const jobs=createMailJobs(l,{env:{HR_TOKROUTER_ENABLED:'on',TOKROUTER_API_KEY:'fictional',TOKROUTER_MODEL:'fictional-model'},extract:async mail=>{count++;return {is_application:true,name:'虚构申请',email:mail.sender,kind:'ra',category:'ra',profile:{school:'虚构学院'},recommendation:'uncertain',reason:'仅虚构联调数据',evidence:[{field:'kind',quote:'申请RA'}],model:'fictional-tokrouter-test',provider:'tokrouter'};}});
 await Promise.all([jobs.tick(),jobs.tick()]);await jobs.tick();assert.equal(count,1);
 const t=(await q('select * from api.hr_talent where mail_id=$1',[mid]))[0];assert.equal(t.source,'api');assert.equal(t.category,'ra');assert.equal(t.state,'screening');
 assert.equal((await l.service(uid,async tx=>(await tx.query("select count(*)::int n from hr_work_item where object_kind='talent' and object_id=$1 and state='open'",[t.id])).rows))[0].n,0);
 const reply=(await q("select hr_import_mail('fictional-jobs-reply','虚构申请 <fictional@example.invalid>','Re: 虚构RA申请','补充说明') id"))[0].id;
 const manual=createMailJobs(l,{env:{HR_TOKROUTER_ENABLED:'manual',TOKROUTER_API_KEY:'fictional',TOKROUTER_MODEL:'fictional-model'},extract:async()=>assert.fail('Known applicant should not call API')});
 assert.deepEqual(await manual.extractBatch(),{processed:1,failed:0});
 assert.equal((await q('select related_talent_id from api.hr_mail where id=$1',[reply]))[0].related_talent_id,t.id);
 const bad=(await q("select hr_import_mail('fictional-jobs-bad','other@example.invalid','虚构异常','虚构附件') id"))[0].id;
 let failedCalls=0;const badJobs=createMailJobs(l,{env:{HR_TOKROUTER_ENABLED:'on',TOKROUTER_API_KEY:'fictional',TOKROUTER_MODEL:'fictional-model'},extract:async()=>{failedCalls++;throw Error('fictional API error');}});
 await badJobs.tick();await badJobs.tick();assert.equal(failedCalls,1,'failed mail not retried automatically');
 assert((await q('select extraction_error from api.hr_mail where id=$1',[bad]))[0].extraction_error);assert.equal((await q('select * from api.hr_talent where mail_id=$1',[bad])).length,0);
 assert.equal((await l.service(uid,async tx=>(await tx.query("select count(*)::int n from my_todo_all where kind='mail_extraction_error' and obj_id=$1",[bad])).rows))[0].n,1);
 await q('select hr_retry_mail_extraction($1)',[bad]);
 assert.equal((await l.service(uid,async tx=>(await tx.query("select count(*)::int n from my_todo_all where kind='mail_extraction_error' and obj_id=$1",[bad])).rows))[0].n,0);
 await jobs.tick();assert.equal((await q('select * from api.hr_talent where mail_id=$1',[bad])).length,1);
 // HR owner change: hr_mail_owner() switches to new HR user, receiving and sending identity follow automatically
 const h2=await l.service(uid,async tx=>{
  const u=(await tx.query("insert into app_user(name,role) values('新人事经办','member') returning id")).rows[0].id;
  const r=(await tx.query("select id from rbac_role where code='hr'")).rows[0].id;
  await tx.query("insert into rbac_grant(user_id,role_id,from_date) values($1,$2,app_today())",[u,r]);
  await tx.query("insert into path_param(key,value) values('hr_mail_owner',to_jsonb($1::text)) on conflict(key) do update set value=excluded.value",[u]);
  return u;
 });
 const h2Mail=(await q("select hr_import_mail('fictional-jobs-h2','h2@example.invalid','虚构换人申请','我是新候选人，申请RA') id"))[0].id;
 assert.equal((await l.service(uid,async tx=>(await tx.query("select owner_id from hr_mail where id=$1",[h2Mail])).rows))[0].owner_id,h2);
 await jobs.tick();
 assert.equal((await l.service(uid,async tx=>(await tx.query("select owner_id from candidate_intake where mail_id=$1",[h2Mail])).rows))[0].owner_id,h2);
 const {syncConnectedMail}=await import('../scripts/hr-mail-connected.mjs');
 const aid=(await q("select hr_action('application',null,'create',$1,0) id",[JSON.stringify({candidate_name:'虚构发信换人',email:'fictional@example.invalid',kind:'ra'})]))[0].id;
 const tpl=(await q("select hr_action('template',null,'save',$1,0) id",[JSON.stringify({name:'虚构换人模板',kind:'ra',body:'测试'})]))[0].id;
 await q("select hr_queue_invitation($1,$2,'')",[aid,tpl]);
 let sentCalls=0;
 await syncConnectedMail(l,{receive:async()=>[],send:async()=>{sentCalls++;}},{inbound:false,outbound:true});
 assert.equal(sentCalls,1);
 assert.equal((await l.service(uid,async tx=>(await tx.query("select actor from object_event where obj_kind='hr_invitation' order by id desc limit 1")).rows))[0].actor,h2);
 const disabled=createMailJobs(l,{env:{},extract:async()=>{throw Error('must not run');}});assert.equal((await disabled.status()).configured.extract,false);await disabled.tick();
 console.log('PASS API intake creates HR task once, concurrent ticks, failed mail todo & retry, owner follow on hr_mail_owner(), unconfigured API makes no network calls');
}finally{await l.close();await rm(dir,{recursive:true,force:true})}
