import assert from 'node:assert/strict';import {openLocal} from '../scripts/hr-local-db.mjs';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'gmail-db-'));const l=await openLocal(dir);try{
 const uid=l.accounts.find(a=>a.key==='hr').id,q=(s,p=[])=>l.run(uid,async tx=>(await tx.query(s,p)).rows);
 const page={messages:[{key:'<gmail-db>',sender:'fictional@example.invalid',subject:'虚构Gmail联调',body:'虚构申请RA',received_at:'2026-11-26T01:00:00Z',attachments:[{filename:'fictional.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 fictional').toString('base64')}]}],cursor:{history_id:'100',page_token:null}};
 assert.equal((await q('select hr_ingest_gmail_page($1,$2,$3) n',['fixture','{}',JSON.stringify(page)]))[0].n,1);
 assert.equal((await q('select hr_ingest_gmail_page($1,$2,$3) n',['fixture',JSON.stringify(page.cursor),JSON.stringify(page)]))[0].n,0);
 assert.equal((await q("select * from api.hr_mail_attachment")).length,1);
 const before=page.cursor;page.cursor={history_id:'101',page_token:null};page.messages[0].key='<gmail-db-bad>';page.messages[0].attachments[0].base64=Buffer.from('bad PDF').toString('base64');
 await assert.rejects(q('select hr_ingest_gmail_page($1,$2,$3)',['fixture',JSON.stringify(before),JSON.stringify(page)]));
 assert.deepEqual((await q("select hr_gmail_checkpoint('fixture') p"))[0].p,before);
 assert.equal((await q("select * from api.hr_mail where message_key='<gmail-db-bad>'")).length,0);
 await assert.rejects(q('select hr_ingest_gmail_page($1,$2,$3)',['fixture','{}',JSON.stringify(page)]),/进度变化/);
 const badBody='虚构��邮件';
 const cleanBody='虚构申请：我申请科研助理。';
 const mailId=(await q('select hr_import_mail($1,$2,$3,$4) id',['fixture-repair','repair@example.invalid','虚构正文修复',badBody]))[0].id;
 await assert.rejects(q('select hr_repair_mail_body($1,$2,$3)',[mailId,'过期内容',cleanBody]),/邮件已改变/);
 await assert.rejects(q('select hr_repair_mail_body($1,$2,$3)',[mailId,badBody,'仍有�']),/替换字符/);
 await q('select hr_repair_mail_body($1,$2,$3)',[mailId,badBody,cleanBody]);
 assert.equal((await q('select body from api.hr_mail where id=$1',[mailId]))[0].body,cleanBody);
 const extracted=JSON.stringify({is_application:true,kind:'ra',category:'ra',model:'fixture',recommendation:'uncertain',reason:'虚构材料',evidence:[{field:'kind',quote:'科研助理'}]});
 await assert.rejects(q('select hr_commit_portal_mail_extraction($1,$2,$3)',[mailId,badBody,extracted]),/邮件状态已变化/);
 await q('select hr_commit_portal_mail_extraction($1,$2,$3)',[mailId,cleanBody,extracted]);
 assert.equal((await q('select source from api.hr_talent where mail_id=$1',[mailId]))[0].source,'api');
 await assert.rejects(q('select hr_commit_portal_mail_extraction($1,$2,$3)',[mailId,cleanBody,extracted]),/邮件状态已变化/);
 console.log('PASS Gmail independent cursor, MIME attachment dedup, import atomic rollback, stale cursor rejection');
}finally{await l.close();await rm(dir,{recursive:true,force:true})}
