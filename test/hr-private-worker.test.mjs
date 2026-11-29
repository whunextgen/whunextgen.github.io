import {admitInterview} from './fixtures-hr-admission.mjs';
import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{randomBytes}from'node:crypto';
import{openLocal}from'../scripts/hr-local-db.mjs';import{hrPrivate}from'../worker/src/hr-private.ts';
const dir=await mkdtemp(join(tmpdir(),'hr-worker-private-')),l=await openLocal(dir),u=Object.fromEntries(l.accounts.map(a=>[a.key,a.id]));
try{
 const o=await l.service(u.hr,async tx=>{await tx.query('insert into hr_private_settings values(true,$1)',[u.hr]);const id=(await tx.query("select hr_action('application',null,'create',$1,0) id",[JSON.stringify({candidate_name:'虚构线上入职',email:'online@example.invalid',kind:'ra'})])).rows[0].id;await tx.query("update hr_application set state='onboarding',second_result='pass' where id=$1",[id]);await admitInterview(async(s,p)=>(await tx.query(s,p)).rows,id,0);const oid=(await tx.query("select hr_action('application',$1,'onboard','{}',1) id",[id])).rows[0].id;await tx.query("update hr_onboarding set stage='profile' where id=$1",[oid]);return(await tx.query('select * from hr_onboarding where id=$1',[oid])).rows[0];});
 const run=(uid,s,p)=>l.run(uid,async tx=>(await tx.query(s,p)).rows),key=randomBytes(32).toString('base64');
 const request=async(path,data,uid=u.hr,secret=key)=>{const r=await hrPrivate(new Request('https://local.invalid'+path,{method:data===undefined?'GET':'POST',headers:{'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}),uid,run,secret);return{status:r.status,b:await r.json()};};
 assert.equal((await request('/api/hr/personal?person='+o.person_id,undefined,u.hr,'')).status,503);
 assert.equal((await request('/api/hr/personal?person='+o.person_id,undefined,u.member)).status,400);
 const form={name:'虚构线上入职',phone:'13800000000',email:'online@example.invalid',identity:'000000000000000000',student_no:'无',school:'虚构学校',campus:'外校',english_level:'未考',english_score:'无',age:'23',birthday:'2003-01-01',hobbies:'阅读',research_interests:'人文'};
 const link=(await request('/api/hr/personal-link',{person:o.person_id})).b.token;
 assert.equal((await request('/public/hr/personal',{token:link,data:form},null)).status,200);
 assert.equal((await request('/public/hr/personal',{token:link,data:form},null)).status,400);
 const status=await request('/api/hr/personal?person='+o.person_id);assert.equal(status.b.submitted,true);assert(!JSON.stringify(status.b).includes(form.identity));
 const profile=await l.service(null,async tx=>(await tx.query('select school,direction from person where id=$1',[o.person_id])).rows[0]);assert.equal(profile.school,form.school);assert.equal(profile.direction,form.research_interests);
 const contract={id:o.id,revision:o.revision+1,filename:'fictional.pdf',base64:Buffer.from('%PDF-1.4 fictional test').toString('base64'),start:'2026-11-24',end:'2027-11-24'};
 assert.equal((await request('/api/hr/contract',contract)).status,400);
 await l.run(u.hr,tx=>tx.query("select hr_onboarding_confirm_materials($1,'signed','signed',true,$2)",[o.id,contract.revision]));
 contract.revision++;
 const uploaded=await request('/api/hr/contract',contract);assert.equal(uploaded.status,200,JSON.stringify(uploaded));
 const files=(await request('/api/hr/contracts?person='+o.person_id)).b.files;
 assert.equal((await request('/api/hr/contract-download?id='+files[0].id)).b.base64,contract.base64);
 assert.equal((await request('/api/hr/contract-download?id='+files[0].id,undefined,u.director)).status,400);
 const finished=await l.service(null,async tx=>(await tx.query('select stage from hr_onboarding where id=$1',[o.id])).rows[0]);assert.equal(finished.stage,'completed');
 console.log('PASS Worker private routes, app_api authorization, encrypted storage, no plaintext return, school sync, token replay, PDF completes onboarding');
}finally{await l.close();await rm(dir,{recursive:true,force:true})}
