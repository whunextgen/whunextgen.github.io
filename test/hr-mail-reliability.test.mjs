import {openLocal} from '../scripts/hr-local-db.mjs';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import assert from 'node:assert/strict';import {syncConnectedMail} from '../scripts/hr-mail-connected.mjs';
const dir=await mkdtemp(join(tmpdir(),'hr-mail-cursor-'));const local=await openLocal(dir);try{
const hr=local.accounts.find(x=>x.key==='hr').id,q=(s,p=[])=>local.run(hr,async tx=>(await tx.query(s,p)).rows);
const mail={key:'<fictional-cursor>',sender:'fictional@example.invalid',subject:'申请RA',body:'虚构材料',attachments:[]};
let batch={uidvalidity:'123',messages:[{uid:1,mail}]};const transport={receive:async()=>batch};
await syncConnectedMail(local,transport,{inbound:true});await syncConnectedMail(local,transport,{inbound:true});
assert.equal((await q("select count(*)::int n from api.hr_mail where message_key=$1",[mail.key]))[0].n,1);
batch={uidvalidity:'123',messages:[{uid:2,mail:{...mail,key:'<fictional-invalid>',attachments:[{filename:'bad.pdf',mime:'application/pdf',base64:Buffer.from('notPDF').toString('base64')}]}}]};
await assert.rejects(syncConnectedMail(local,transport,{inbound:true}));
assert.equal((await q("select hr_mail_checkpoint('primary-inbox') c"))[0].c.last_uid,1);
assert.equal((await q("select count(*)::int n from api.hr_mail where message_key='<fictional-invalid>'"))[0].n,0,'mail and attachments rollback together');
batch.messages[0].mail.attachments=[];await syncConnectedMail(local,transport,{inbound:true});
assert.equal((await q("select hr_mail_checkpoint('primary-inbox') c"))[0].c.last_uid,2);
batch={uidvalidity:'456',messages:[{uid:3,mail}]};await assert.rejects(syncConnectedMail(local,transport,{inbound:true}),/UIDVALIDITY/);
const talent=(await q("select hr_talent_action('create',null,$1,0) id",[JSON.stringify({name:'虚构教育',profile:{education:[{institution:'虚构学院',degree:'本科在读',current:true}]}})]))[0].id;
assert.equal((await q('select profile from api.hr_talent where id=$1',[talent]))[0].profile.school,'虚构学院');
const aid=(await q("select hr_action('application',null,'create',$1,0) id",[JSON.stringify({candidate_name:'虚构中断发送',email:'fictional@example.invalid',kind:'ra'})]))[0].id;
const template=(await q("select hr_action('template',null,'save',$1,0) id",[JSON.stringify({name:'虚构恢复模板',kind:'ra',body:'虚构测试'})]))[0].id;
await q("select hr_queue_invitation($1,$2,'')",[aid,template]);const sending=(await q('select * from hr_take_invitation()'))[0];
await assert.rejects(q('select hr_reconcile_invitation($1,false)',[sending.id]),/30/);
await local.service(hr,tx=>tx.query("update hr_invitation set sending_started_at=now()-interval '31 minutes' where id=$1",[sending.id]));
await q('select hr_reconcile_invitation($1,false)',[sending.id]);
assert.equal((await q('select state from api.hr_invitation where id=$1',[sending.id]))[0].state,'failed');assert.equal((await q('select * from hr_take_invitation()')).length,0,'never automatically resends');
console.log('PASS durable cursor, dedup, attachment rollback and retry, mailbox reset rejection, structured school normalization');
}finally{await local.close();await rm(dir,{recursive:true,force:true})}
