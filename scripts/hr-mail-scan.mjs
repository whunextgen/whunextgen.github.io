// Scan exported .eml files into local DB. Run after stopping hr-local; HR_MAIL_DIR enables scanning within the local server.
import{execFileSync}from'node:child_process';import{resolve}from'node:path';import{openLocal,root}from'./hr-local-db.mjs';
const dir=resolve(process.argv[2]||'data/mail-inbox');
export async function scanMail(local,directory=dir){
 const python=process.env.HR_PYTHON||'python3';const mails=JSON.parse(execFileSync(python,[resolve(root,'scripts/hr-mail-parse.py'),directory],{maxBuffer:100000000,encoding:'utf8'}));let imported=0;
 const owner=local.accounts.find(a=>a.key==='hr');
 for(const mail of mails)await local.run(owner.id,async tx=>{
 const id=(await tx.query('select hr_import_mail($1,$2,$3,$4) id',[mail.key,mail.sender,mail.subject,mail.body])).rows[0].id;if(id)imported++;
 const mid=id||(await tx.query('select id from api.hr_mail where message_key=$1',[mail.key])).rows[0]?.id;
 if(mid)for(const a of mail.attachments||[])await tx.query('select hr_store_attachment($1::jsonb)',[JSON.stringify({...a,mail_id:mid})]);
 if(mid&&(mail.attachment_issues||[]).length)await tx.query('select hr_mail_note($1,$2)',[mid,JSON.stringify(mail.attachment_issues)]);
 if(id)await tx.query('select hr_mail_sort($1)',[id]);
 });
 return {scanned:mails.length,imported};
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(root,'scripts/hr-mail-scan.mjs')){const local=await openLocal();try{console.log(await scanMail(local));}finally{await local.close();}}
