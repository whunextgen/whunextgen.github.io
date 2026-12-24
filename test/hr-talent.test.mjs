import {PGlite} from '@electric-sql/pglite';import{readFileSync,readdirSync}from'node:fs';import assert from'node:assert/strict';
const db=new PGlite();try{for(const f of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
await db.exec("insert into rbac_role_perm(role_id,perm) select id,'hr.manage' from rbac_role where code='finance'");
const q=async(s,p=[])=>(await db.query(s,p)).rows,u={};for(const[k,role,kind]of[['hr','finance','ra'],['teacher','member','teacher'],['second','member','ra'],['d1','member','phd'],['d2','member','phd'],['member','member','ra']]){u[k]=(await q('insert into app_user(name,role) values($1,$2) returning id',['虚构人才'+k,role]))[0].id;await q('insert into person(name,user_id,kind) values($1,$2,$3)',['虚构人才'+k,u[k],kind]);}
await q("select set_config('app.uid',$1,false)",[u.hr]);await q('select hr_set_recruit_settings($1,$2)',[u.teacher,u.second]);await q("select hr_set_direction('finance',$1,$2)",[u.d1,u.d2]);
const mail=(await q("select hr_import_mail('fictional-key','candidate@example.invalid','申请RA','我叫虚构申请者，申请RA，附件是简历。') id"))[0].id;
const analyze=async()=>q("select hr_talent_action('extract',null,$1,0) id",[JSON.stringify({mail_id:mail,name:'虚构申请者',email:'candidate@example.invalid',kind:'ra',recommendation:'interview',reason:'具备申请材料所述研究经验',evidence:[{field:'kind',quote:'申请RA'}],model:'fictional-agent-v1'})]);
const id=(await analyze())[0].id;assert.equal((await analyze())[0].id,id);assert.equal((await q("select count(*)::int n from hr_work_item where object_id=$1 and state='open'",[id]))[0].n,0);
await assert.rejects(q("select hr_talent_action('extract',null,$1,0)",[JSON.stringify({mail_id:(await q("select hr_import_mail('bad-key','x@example.invalid','虚构','虚构') id"))[0].id,name:'不完整',recommendation:'pass'})]));
const template=(await q("select hr_action('template',null,'save',$1,0) id",[JSON.stringify({name:'虚构邀约',kind:'ra',body:'{{姓名}}您好，请填写：{{时间收集链接}}'})]))[0].id;
const excludedMail=(await q("select hr_import_mail('fictional-excluded','excluded@example.invalid','虚构RA申请','申请RA') id"))[0].id;
const excluded=(await q("select hr_talent_action('extract',null,$1,0) id",[JSON.stringify({mail_id:excludedMail,name:'虚构取消候选人',email:'excluded@example.invalid',kind:'ra',recommendation:'interview',reason:'虚构人事测试',evidence:[{field:'kind',quote:'申请RA'}],model:'fictional/hr-intake-v2'})]))[0].id;
const reviewTalent=(await q("select hr_talent_action('create',null,$1,0) id",[JSON.stringify({name:'虚构待筛查',kind:'ra'})]))[0].id;
const failedMail=(await q("select hr_import_mail('fictional-decline','decline@example.invalid','虚构申请','申请RA') id"))[0].id;
const failedTalent=(await q("select hr_talent_action('extract',null,$1,0) id",[JSON.stringify({mail_id:failedMail,name:'虚构未通过',kind:'ra',recommendation:'decline',reason:'虚构规则测试',evidence:[{field:'kind',quote:'申请RA'}],model:'fixture'})]))[0].id;
await q('select hr_generate_screening_lists()');
for(const [id,list] of [[excluded,'passed'],[reviewTalent,'review'],[failedTalent,'failed']]){
 assert.equal((await q('select screening_list from api.hr_talent where id=$1',[id]))[0].screening_list,list);
}
assert.equal((await q('select state from api.hr_talent where id=$1',[failedTalent]))[0].state,'screening');
await q("select hr_complete_screening_list($1,'failed')",[JSON.stringify([{id:failedTalent,revision:0}])]);
const failed=(await q('select state,completed_at from api.hr_talent where id=$1',[failedTalent]))[0];
assert.equal(failed.state,'declined');assert(failed.completed_at);
const base='http://127.0.0.1:5181';
const batch=(c,r=0)=>q('select hr_queue_screened_invitations($1,$2,$3,$4) n',[JSON.stringify(c),template,r,base]);
await assert.rejects(batch([{id,revision:0}],10),/模板已变更/);
await assert.rejects(batch([{id,revision:0},{id:excluded,revision:1}]),/候选人状态/);
assert.equal((await q('select count(*)::int n from hr_invitation'))[0].n,0);
assert.equal((await batch([{id,revision:0}]))[0].n,1);
assert.equal((await q('select state from candidate_intake where id=$1',[excluded]))[0].state,'screening');

const talent=(await q('select * from candidate_intake where id=$1',[id]))[0];assert.equal(talent.state,'invitation_queued');assert.equal((await q('select * from api.hr_application where id=$1',[talent.application_id])).length,0,'pre-recruit hidden until availability returns');
const inv=(await q('select * from hr_take_invitation()'))[0];assert(inv.body.includes('/#/hr-form/'));await q("select hr_finish_invitation($1,true,'虚构SMTP接受')",[inv.id]);
await assert.rejects(q('select hr_resend_invitation($1,false)',[inv.id]),/确认/);
const resent=(await q('select hr_resend_invitation($1,true) id',[inv.id]))[0].id;
await assert.rejects(q('select hr_resend_invitation($1,true)',[inv.id]),/已有重发/);
const copy=(await q('select * from hr_take_invitation()'))[0];
assert.equal(copy.id,resent);assert.equal(copy.resend_of,inv.id);
assert.equal(copy.recipient,inv.recipient);assert.equal(copy.body,inv.body);
await q("select hr_finish_invitation($1,true,'虚构重发')",[resent]);
const token=inv.body.match(/hr-form\/([a-f0-9]{64})/)[1];const start=new Date(Date.now()+86400000);await q("select hr_public_submit($1,$2,'','finance')",[token,JSON.stringify([{start:start.toISOString(),end:new Date(+start+3600000).toISOString()}])]);
assert.equal((await q('select state from candidate_intake where id=$1',[id]))[0].state,'recruiting');assert.equal((await q('select state from api.hr_application where id=$1',[talent.application_id]))[0].state,'judge1');assert.equal((await q("select count(*)::int n from hr_work_item where object_id=$1 and state='open' and assignee_id=$2",[talent.application_id,(await q('select judge1_id from hr_application where id=$1',[talent.application_id]))[0].judge1_id]))[0].n,1);
const [{revision}]=await q('select revision from hr_application where id=$1',[talent.application_id]);
await assert.rejects(q('select hr_close_interview($1,$2,null)',[talent.application_id,revision-1]));
await q("select hr_close_interview($1,$2,'虚构关闭')",[talent.application_id,revision]);
assert((await q('select closed_at from api.hr_application where id=$1',[talent.application_id]))[0].closed_at);
assert.equal((await q("select count(*)::int n from hr_work_item where object_id=$1 and state='open'",[talent.application_id]))[0].n,0);
assert.equal((await q("select count(*)::int n from hr_collection where application_id=$1 and not revoked",[talent.application_id]))[0].n,0);
await assert.rejects(q("update hr_application set state='scheduled' where id=$1",[talent.application_id]),/已关闭/);
const img=(await q('select hr_store_attachment($1) id',[JSON.stringify({filename:'fictional.png',mime:'image/png',base64:Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')})]))[0].id;
await assert.rejects(q('select hr_save_invitation_template(null,$1,0)',[JSON.stringify({name:'错误附件',kind:'ra',body:'虚构',attachment_ids:['00000000-0000-0000-0000-000000000000']})]));
const offline=(await q("select hr_talent_action('create',null,$1,0) id",[JSON.stringify({name:'虚构线下',email:'offline@example.invalid',kind:'ra'})]))[0].id;
await q("select hr_talent_action('approve_offline',$1,$2,0)",[offline,JSON.stringify({base_url:'http://127.0.0.1:5181'})]);
assert.equal((await q('select state from candidate_intake where id=$1',[offline]))[0].state,'awaiting_slots');
const ri=(await q("select hr_talent_action('create',null,$1,0) id",[JSON.stringify({name:'虚构科研实习',email:'ri@example.invalid',kind:'ri'})]))[0].id;
const riTemplate=(await q("select id from api.hr_template where kind='ri' and name like '%中文'"))[0].id;
await q("select hr_talent_action('approve_invite',$1,$2,0)",[ri,JSON.stringify({template_id:riTemplate,base_url:base})]);
const riInvite=(await q('select * from hr_take_invitation()'))[0];
assert(riInvite.body.includes('20 分钟'));
const riToken=riInvite.body.match(/hr-form\/([a-f0-9]{64})/)[1];
assert.equal((await q('select hr_public_form($1) form',[riToken]))[0].form.duration,20);
await q("select hr_finish_invitation($1,true,'虚构RI')",[riInvite.id]);
const cancelled=(await q("select hr_talent_action('create',null,$1,0) id",[JSON.stringify({name:'虚构重排',email:'retry@example.invalid',kind:'ra'})]))[0].id;
await q("select hr_talent_action('approve_invite',$1,$2,0)",[cancelled,JSON.stringify({template_id:template,base_url:'http://127.0.0.1:5181'})]);
const retryMail=(await q('select * from hr_take_invitation()'))[0];await q("select hr_finish_invitation($1,false,'虚构失败')",[retryMail.id]);
await q("select hr_talent_action('cancel_invitation',$1,'{}',1)",[cancelled]);
assert.equal((await q('select state from candidate_intake where id=$1',[cancelled]))[0].state,'screening');
assert.equal((await q('select state from hr_invitation where id=$1',[retryMail.id]))[0].state,'cancelled');
const mixed=[];
for(const kind of ['ra','ri','master','intern','phd']){
 const email=kind+'-mixed@example.invalid';
 const mid=(await q('select hr_import_mail($1,$2,$3,$4) id',[email,email,'虚构申请','申请测试']))[0].id;
 const tid=(await q("select hr_talent_action('extract',null,$1,0) id",[JSON.stringify({mail_id:mid,name:'虚构'+kind,email,kind,recommendation:'interview',reason:'测试岗位匹配',evidence:[{field:'kind',quote:'申请测试'}],model:'fixture'})]))[0].id;
 const chosen=(await q('select t.id,t.revision from hr_invitation_default d join hr_template t on t.id=d.template_id where d.kind=$1',[kind]))[0];
 mixed.push({id:tid,revision:0,template_id:chosen.id,template_revision:chosen.revision,kind,email});
}
const batchDefault=(items)=>q('select hr_send_default_invitations($1,$2,false) count',[JSON.stringify(items),base]);
await assert.rejects(q('select hr_set_invitation_default($1,$2)',['ri',mixed[0].template_id]),/此岗位/);
const englishRi=(await q("select id,revision from hr_template where kind='ri' and name like '%EN'"))[0];
await q("select hr_set_invitation_default('ri',$1)",[englishRi.id]);
await assert.rejects(batchDefault(mixed.slice(0,4)),/默认模板已变化/);
assert.equal((await q('select count(*)::int n from hr_invitation where recipient=any($1::text[])',[mixed.map(row=>row.email)]))[0].n,0);
mixed[1]={...mixed[1],template_id:englishRi.id,template_revision:englishRi.revision};
assert.equal((await batchDefault(mixed.slice(0,4)))[0].count,4);
for(const row of mixed.slice(0,4)){
 const [invitation]=await q('select template_id,state from hr_invitation where recipient=$1',[row.email]);
 assert.equal(invitation.template_id,row.template_id);assert.equal(invitation.state,'queued');
}
assert.equal((await q('select state from candidate_intake where id=$1',[mixed[4].id]))[0].state,'screening');
await q("select set_config('app.uid',$1,false)",[u.member]);assert.equal((await q('select * from api.hr_talent')).length,0);await assert.rejects(q("select hr_talent_action('create',null,'{}',0)"));
console.log('PASS agent extraction idempotency, HR screening task, human screening gate, invitation link, recruitment starts on availability, permission isolation');}finally{await db.close()}
