// Deterministic one-shot job. Schedule this process outside the LLM; credentials stay outside Git.
import {readFile,stat} from 'node:fs/promises';import {execFile} from 'node:child_process';import {resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';
import {receiveGmailPage} from './hr-gmail-api.mjs';
function remoteCaller(config){
 const endpoint=new URL(config.url);if(endpoint.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname))throw Error('MCP requires HTTPS');
 let seq=0;const call=async(action,args)=>{
 const r=await fetch(endpoint,{method:'POST',redirect:'error',headers:{...config.headers,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++seq,method:'tools/call',params:{name:'call_action',arguments:{action,args}}}),signal:AbortSignal.timeout(60000)});
 if(!r.ok)throw Error('MCP request failed: '+r.status);const body=await r.json();if(body.error||body.result?.isError)throw Error('MCP business operation failed; checkpoint not advanced');return JSON.parse(body.result.content[0].text).result;
 };
 return call;
}
export async function syncRemoteMail(config,receive){
 const endpoint=new URL(config.url);if(endpoint.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname))throw Error('MCP requires HTTPS');
 const call=remoteCaller(config);
 const mailbox=process.env.HR_MAILBOX_KEY||'primary-inbox';let cursor=await call('hr_mail_checkpoint',{mailbox});
 const batch=await receive(cursor);let imported=0;
 for(const entry of batch.messages){await call('hr_ingest_mail_batch',{data:{mailbox,uidvalidity:batch.uidvalidity,expected_uid:cursor.last_uid||0,...entry}});cursor={uidvalidity:batch.uidvalidity,last_uid:entry.uid};imported++;}
 return {processed:imported,has_more:batch.messages.length===50};
}
// 一页邮件要按体积拆开送，避免整页超过 Cloudflare 的请求上限后检查点永远不前进。
export const GMAIL_PAGE_CHUNK_BYTES=16*1024*1024;
export function splitGmailPageMessages(messages,limit=GMAIL_PAGE_CHUNK_BYTES){
 const chunks=[];let current=[],bytes=0;
 for(const message of messages){
  const size=Buffer.byteLength(JSON.stringify(message),'utf8');
  if(current.length&&bytes+size>limit){chunks.push(current);current=[];bytes=0;}
  current.push(message);bytes+=size;
 }
 if(current.length||!chunks.length)chunks.push(current);
 return chunks;
}
export async function syncRemoteGmail(config, {receive=receiveGmailPage, mailbox='gmail-api-inbox', check=false, chunkBytes=GMAIL_PAGE_CHUNK_BYTES, call:injectedCall}={}) {
 const call=injectedCall||remoteCaller(config);
 let expected;
 try {
  expected=await call('hr_gmail_checkpoint',{mailbox});
 } catch(error) {
  if (error.message==='MCP business operation failed; checkpoint not advanced') {
   throw Error('线上中台尚未开放 Gmail 同步接口，或令牌缺少邮件同步权限');
  }
  throw error;
 }
 if (check) return;
 const page=await receive(expected);
 const chunks=splitGmailPageMessages(page.messages||[],chunkBytes);
 let processed=0;
 for(let i=0;i<chunks.length;i++) {
  processed+=await call('hr_ingest_gmail_page',{mailbox,expected,page:{messages:chunks[i],cursor:page.cursor},advance:i===chunks.length-1});
 }
 return {processed,has_more:page.has_more};
}

export async function deliverRemoteMail(config,send){
 const call=remoteCaller(config);let delivered=0,failed=0;
 for(let i=0;i<10;i++){
  const item=await call('hr_take_invitation',{});if(!item)break;
  let ok=false;try{item.attachments=[];for(const id of item.attachment_ids||[]){const file=await call('hr_read_attachment',{id});if(!file)throw Error('Attachment unavailable');item.attachments.push(file);}await send(item);ok=true;}catch{/* Never retry ambiguous SMTP calls. */}
  await call('hr_finish_invitation',{id:item.id,ok,note:ok?'SMTP服务已接受':'未确认送达；核对发件箱后人工处理，不自动重发'});
  if(ok)delivered++;else failed++;
 }
 return {delivered,failed};
}
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
 if(!process.env.HR_MAILBOX_KEY)throw Error('Explicit mailbox key required');
 const path=process.env.HR_MAIL_MCP_CONFIG;if(!path)throw Error('Set HR_MAIL_MCP_CONFIG to an external mode-600 JSON file');
 if((await stat(path)).mode&0o077)throw Error('MCP configuration must be mode 600');
 const config=JSON.parse(await readFile(path,'utf8'));
 const receive=cursor=>new Promise((ok,fail)=>{const child=execFile(process.env.HR_PYTHON||'python3',[resolve(root,'scripts/hr-mail-transport.py'),'receive-batch'],{timeout:60000,maxBuffer:100000000},(err,stdout)=>{if(err)fail(Error('Mailbox receive failed'));else try{ok(JSON.parse(stdout));}catch{fail(Error('Invalid mailbox response'));}});child.stdin.end(JSON.stringify(cursor));});
 const result=await syncRemoteMail(config,receive);
 if(process.env.HR_SMTP_ENABLED==='on'){
  const deliveryPath=process.env.HR_DELIVERY_MCP_CONFIG;if(!deliveryPath||(await stat(deliveryPath)).mode&0o077)throw Error('Separate delivery configuration required');
  const delivery=JSON.parse(await readFile(deliveryPath,'utf8'));
  const send=item=>new Promise((ok,fail)=>{const child=execFile(process.env.HR_PYTHON||'python3',[resolve(root,'scripts/hr-mail-transport.py'),'send'],{timeout:45000},err=>err?fail(Error('SMTP delivery unconfirmed')):ok());child.stdin.end(JSON.stringify(item));});
  result.delivery=await deliverRemoteMail(delivery,send);
 }
 console.log(JSON.stringify(result));
 }catch{console.error('Mail background job failed. Verify connectivity, token scope and mailbox cursor; no message content or secrets logged.');process.exitCode=1;}
}
