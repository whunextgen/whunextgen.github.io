import{execFile}from'node:child_process';import{promisify}from'node:util';import{resolve}from'node:path';import{root}from'./hr-local-db.mjs';import{resolveMailOwnerId}from'./hr-gmail-api.mjs';
const exec=promisify(execFile);
async function receive(cursor){return await new Promise((ok,fail)=>{const child=execFile(process.env.HR_PYTHON||'python3',[resolve(root,'scripts/hr-mail-transport.py'),'receive-batch'],{maxBuffer:100000000,timeout:60000},(err,stdout)=>{if(err)fail(Error('邮件同步失败；进度保持不变'));else try{ok(JSON.parse(stdout));}catch(e){fail(e);}});child.stdin.end(JSON.stringify(cursor));});}
async function send(item){await new Promise((ok,fail)=>{const child=execFile(process.env.HR_PYTHON||'python3',[resolve(root,'scripts/hr-mail-transport.py'),'send'],{timeout:45000},err=>err?fail(Error('邮件服务发送失败，请核对投递记录')):ok());child.stdin.end(JSON.stringify(item));});}
export async function syncConnectedMail(local,transport={receive,send},enabled={inbound:process.env.HR_IMAP_ENABLED==='on',outbound:process.env.HR_SMTP_ENABLED==='on'}){
 const hrId=await resolveMailOwnerId(local);if(!hrId)return;
 const q=(s,p=[])=>local.run(hrId,async tx=>(await tx.query(s,p)).rows);
 let imported=0,has_more=false;
 if(enabled.inbound){
  const mailbox=process.env.HR_MAILBOX_KEY||'primary-inbox';
  const [row]=await q('select hr_mail_checkpoint($1) checkpoint',[mailbox]);
  let cursor=row.checkpoint;const batch=await transport.receive(cursor);
  has_more=!Array.isArray(batch)&&batch.messages.length===50;
  // Compatibility for injected EML/test transports; production IMAP always uses durable UIDs.
  if(Array.isArray(batch))for(const m of batch)await local.run(hrId,async tx=>{
   const id=(await tx.query('select hr_import_mail($1,$2,$3,$4) id',[m.key,m.sender,m.subject,m.body])).rows[0].id;
   const mid=id||(await tx.query('select id from api.hr_mail where message_key=$1',[m.key])).rows[0]?.id;
   if(mid)for(const a of m.attachments||[])await tx.query('select hr_store_attachment($1::jsonb)',[JSON.stringify({...a,mail_id:mid})]);
   if(mid&&(m.attachment_issues||[]).length)await tx.query('select hr_mail_note($1,$2)',[mid,JSON.stringify(m.attachment_issues)]);
   if(id)await tx.query('select hr_mail_sort($1)',[id]);
  });else for(const entry of batch.messages){
   await q('select hr_ingest_mail_batch($1::jsonb)',[JSON.stringify({mailbox,uidvalidity:batch.uidvalidity,expected_uid:cursor.last_uid||0,...entry})]);
   cursor={uidvalidity:batch.uidvalidity,last_uid:entry.uid};imported++;
  }
 }
 if(enabled.outbound)for(let i=0;i<10;i++){
  const [m]=await q('select * from hr_take_invitation()');if(!m)break;
  let ok=false;try{m.attachments=[];for(const id of m.attachment_ids||[]){const [a]=await q('select hr_read_attachment($1) file',[id]);if(!a?.file)throw Error('附件不存在');m.attachments.push(a.file);}await transport.send(m);ok=true;}catch{/* Ambiguous failures require human review, never auto retry. */}
  await q('select hr_finish_invitation($1,$2,$3)',[m.id,ok,ok?'SMTP服务接受发送（不代表收件人已阅读）':'未确认送达，请核对服务日志后取消或重新安排；不会自动重发']);
 }
 return {processed:imported,has_more};
}
