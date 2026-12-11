import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {openLocal} from '../scripts/hr-local-db.mjs';
import {deliverRemoteMail,syncRemoteGmail,syncRemoteMail} from '../scripts/hr-mail-background.mjs';
import {startLocal} from '../scripts/hr-local.mjs';
const dir=await mkdtemp(join(tmpdir(),'hr-agent-'));
const local=await openLocal(dir);
const hr=local.accounts.find(a=>a.key==='hr').id;
 const scoped='clain_'+randomBytes(32).toString('base64url');
 // 旧的 talent_ingest 令牌：0403 起不再能建，这里直接改范围造一枚，核对它一律被拒
 await local.run(hr,async tx=>{const [{create_hr_mail_token:id}]=(await tx.query('select create_hr_mail_token($1,$2,$3,1)',['抽取专用',createHash('sha256').update(scoped).digest('hex'),scoped.slice(-4)])).rows;await tx.exec('reset role');await tx.query("update api_token set scope='talent_ingest' where id=$1",[id]);});
 const sync='clain_'+randomBytes(32).toString('base64url');
 await local.run(hr,tx=>tx.query('select create_hr_mail_token($1,$2,$3,1)',['后台同步专用',createHash('sha256').update(sync).digest('hex'),sync.slice(-4)]));
 const delivery='clain_'+randomBytes(32).toString('base64url');
 await local.run(hr,tx=>tx.query('select create_hr_delivery_token($1,$2,$3,1)',['后台投递专用',createHash('sha256').update(delivery).digest('hex'),delivery.slice(-4)]));
 const rw='clain_'+randomBytes(32).toString('base64url'),ro='clain_'+randomBytes(32).toString('base64url');
 for(const [token,write] of [[rw,true],[ro,false]])await local.run(hr,tx=>tx.query('select create_api_token($1,$2,$3,$4,1)',['虚构联调',createHash('sha256').update(token).digest('hex'),token.slice(-4),write]));
 await local.close();
const app=await startLocal({port:0,dataDir:dir});
try {
 const url=`http://127.0.0.1:${app.port}`;
 let n=0;
 const call=async(token,name,args={})=>{
 const r=await fetch(url+'/mcp',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:++n,method:'tools/call',params:{name,arguments:args}})});
 const body=await r.json();if(r.status!==200)return{status:r.status};
 const result=body.result;return {error:result.isError,text:result.content[0].text,data:result.isError?null:JSON.parse(result.content[0].text)};
 };
 const batch={uidvalidity:'555',messages:[{uid:1,mail:{key:'<remote-fixture>',sender:'fictional@example.invalid',subject:'虚构后台同步',body:'申请RA',attachments:[]}}]};
 assert.equal((await syncRemoteMail({url:url+'/mcp',headers:{authorization:'Bearer '+sync}},async()=>batch)).processed,1);
 assert.equal((await call(sync,'call_action',{action:'hr_talent_action',args:{action:'create',data:{},revision:0}})).error,true);
 assert.equal((await call(sync,'call_action',{action:'hr_take_invitation',args:{}})).error,true);
 const gmailCheckpoint={action:'hr_gmail_checkpoint',args:{mailbox:'fictional-gmail'}};
 assert.deepEqual((await call(sync,'call_action',gmailCheckpoint)).data?.result,{});
 assert.equal((await call(delivery,'call_action',gmailCheckpoint)).error,true);
 assert.equal((await call(rw,'call_action',gmailCheckpoint)).error,true);
 const config={url:url+'/mcp',headers:{authorization:'Bearer '+sync}};
 const gmailMail={key:'<fictional-gmail>',sender:'gmail@example.invalid',subject:'虚构 Gmail 同步',body:'申请RA',attachments:[]};
 assert.deepEqual(await syncRemoteGmail(config,{mailbox:'fictional-gmail',receive:async cursor=>{
  assert.deepEqual(cursor,{});
  return {messages:[gmailMail],cursor:{history_id:'500'},has_more:false};
 }}),{processed:1,has_more:false});
 assert.equal((await syncRemoteGmail(config,{mailbox:'fictional-gmail',receive:async cursor=>{
  assert.deepEqual(cursor,{history_id:'500'});
  return {messages:[gmailMail],cursor:{history_id:'501'},has_more:false};
 }})).processed,0);
 assert.equal((await call(sync,'read_view',{view:'hr_mail'})).error,true);
 assert.equal((await call(rw,'read_view',{view:'hr_mail',filters:{message_key:gmailMail.key}})).data.count,1);
 assert.equal((await call(delivery,'read_view',{view:'hr_mail'})).error,true);
 assert.equal((await call(delivery,'call_action',{action:'hr_take_invitation',args:{}})).data.result,null);
 assert.equal((await call(scoped,'call_action',{action:'hr_import_mail',args:{key:'forbidden'}})).error,true);
 for(const body of [{name:'invalid',scope:'unknown',write:true,days:1},{name:'readonly',scope:'talent_ingest',write:false,days:1}]){const rejected=await fetch(url+'/api/token/create',{method:'POST',headers:{'content-type':'application/json',cookie:'hr_local=hr',origin:url},body:JSON.stringify(body)});assert.equal(rejected.status,400);}
 assert.equal((await call('invalid','whoami')).status,401);
 assert.equal((await call(rw,'whoami')).data.token_can_write,true);
 const mid=(await call(rw,'call_action',{action:'hr_import_mail',args:{key:'mcp-fixture',sender:'fictional@example.invalid',subject:'申请RA',body:'虚构申请者，申请RA。'}})).data.result;
 const pending=await call(rw,'read_view',{view:'hr_mail_pending'});assert(pending.data.rows.some(m=>m.id===mid));
 const payload={mail_id:mid,name:'虚构申请者',email:'fictional@example.invalid',kind:'ra',recommendation:'uncertain',reason:'待人事核验附件',model:'fixture-v1',evidence:[{field:'kind',quote:'申请RA'}]};
 assert.equal((await call(scoped,'call_action',{action:'hr_action',args:{kind:'application',action:'create',payload:{},revision:0}})).error,true);
 assert.equal((await call(scoped,'read_view',{view:'person'})).error,true);
 const extraction={action:'hr_talent_action',args:{action:'extract',id:null,data:payload,revision:0}};
 assert.equal((await call(ro,'call_action',extraction)).error,true);
 assert.equal((await call(scoped,'call_action',extraction)).error,true);
 assert.equal((await call(rw,'call_action',extraction)).error,true);
 const id=(await call(rw,'call_action',{action:'hr_talent_action',args:{action:'create',id:null,data:payload,revision:0}})).data.result;
 assert.equal((await call(rw,'read_view',{view:'hr_mail_pending',filters:{id:mid}})).data.count,1);
 const tasks=await call(rw,'read_view',{view:'task'});
 assert(tasks.data.rows.some(t=>String(t.detail).includes(id)));
 const image=(await call(rw,'call_action',{action:'hr_store_attachment',args:{data:{filename:'fictional.png',mime:'image/png',base64:Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')}}})).data.result;
 const template=(await call(rw,'call_action',{action:'hr_save_invitation_template',args:{id:null,data:{name:'虚构后台模板',kind:'ra',body:'{{姓名}} {{时间收集链接}}',attachment_ids:[image]},revision:0}})).data.result;
 assert.equal((await call(scoped,'call_action',{action:'hr_talent_action',args:{action:'approve_invite',id,data:{template_id:template,base_url:url},revision:0}})).error,true);
 const approved=await call(rw,'call_action',{action:'hr_talent_action',args:{action:'approve_invite',id,data:{template_id:template,base_url:url},revision:0}});assert(!approved.error);
 let sent=0;const delivered=await deliverRemoteMail({url:url+'/mcp',headers:{authorization:'Bearer '+delivery}},async item=>{sent++;assert.equal(item.recipient,'fictional@example.invalid');assert(item.body.includes('/#/hr-form/'));assert.equal(item.attachments[0].filename,'fictional.png');});
 assert.deepEqual(delivered,{delivered:1,failed:0});assert.equal(sent,1);
 assert.equal((await call(rw,'read_view',{view:'hr_talent',filters:{id}})).data.rows[0].state,'awaiting_slots');
 console.log('PASS real HTTP MCP authentication, read-only guard, pending queue, legacy agent extraction denied, manual screening task');
}finally{await app.close();await rm(dir,{recursive:true,force:true});}
