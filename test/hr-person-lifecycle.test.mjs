import assert from 'node:assert/strict';import {openLocal} from '../scripts/hr-local-db.mjs';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'hr-person-')),l=await openLocal(dir);
try{
 const users=Object.fromEntries(l.accounts.map(x=>[x.key,x.id])),q=(s,p=[])=>l.run(users.hr,async tx=>(await tx.query(s,p)).rows),service=(s,p=[])=>l.service(users.hr,async tx=>(await tx.query(s,p)).rows);
 const person=(await q('select id from api.hr_people where user_id=$1',[users.member]))[0].id;
 await q('select hr_start_person_onboarding($1)',[person]);assert.equal((await q('select count(*)::int n from api.hr_onboarding where person_id=$1',[person]))[0].n,1);
 await service("update app_user set feishu_union_id='fictional-existing-member' where id=$1",[users.member]);
 const existing=(await q('select id,revision from api.hr_onboarding where person_id=$1',[person]))[0];await q("select hr_onboarding_action($1,'notified','{}',$2)",[existing.id,existing.revision]);assert.equal((await q('select stage from api.hr_onboarding where id=$1',[existing.id]))[0].stage,'profile');
 await assert.rejects(l.run(users.member,tx=>tx.query('select hr_start_person_onboarding($1)',[person])));
 const x=(await q("select hr_action('exit',null,'create',$1,0) id",[JSON.stringify({person_id:person,kind:'voluntary',effective_on:new Date().toISOString().slice(0,10),public_note:'虚构测试离组',approver_id:users.teacher})]))[0].id;
 const rev=async()=>(await q('select revision from api.hr_exit where id=$1',[x]))[0].revision;
 await assert.rejects(q('select hr_execute_person_exit($1,$2)',[x,await rev()]),/还没有同意|中心负责人/);
 await q("select hr_action('handover',null,'create',$1,0)",[JSON.stringify({exit_id:x,title:'虚构交接事项',assignee_id:users.hr})]);
 await service("update hr_exit set state='approved' where id=$1",[x]);
 await q('select hr_execute_person_exit($1,$2)',[x,await rev()]);
 // 人先离开；交接事项办完，这份离开才办结
 assert.equal((await q('select state from api.hr_exit where id=$1',[x]))[0].state,'approved');
 const hs=await q('select id,title from api.hr_handover where exit_id=$1',[x]);assert(hs.some(h=>h.title==='虚构交接事项'));
 for(const h of hs)await q("select hr_action('handover',$1,'complete',$2,0)",[h.id,JSON.stringify({note:'虚构已交接'})]).catch(async e=>{console.log(h.title,e.message);throw e;});
 // 0728：账号的收尾也办完才办结
 await service("update aldine_manual set status='done',done_at=now() where person_id=$1 and status='pending'",[person]);await service("update leave_action set status='done',done_at=now() where person_id=$1 and status='pending'",[person]);
 assert.equal((await q('select status from api.person where id=$1',[person]))[0].status,'left');
 assert.equal((await service('select active from app_user where id=$1',[users.member]))[0].active,false);
 assert.equal((await q('select state from api.hr_exit where id=$1',[x]))[0].state,'completed');
 console.log('PASS canonical person reuse, unauthorized onboarding blocked, approval/date/handover gates, employee exit stops original account');
}finally{await l.close();await rm(dir,{recursive:true,force:true})}
