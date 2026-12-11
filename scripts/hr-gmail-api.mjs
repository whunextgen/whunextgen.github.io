import {googleFetch,gmailAccessToken,gmailSendAuthorized} from './hr-gmail-oauth.mjs';import {execFile} from 'node:child_process';import {fileURLToPath} from 'node:url';
// 一页整体走一次 MCP 请求，/mcp 不限大小但 Cloudflare 约 100MB 封顶：按条数与累计体积拆分，留足 JSON 包装与附件余量。
export const PAGE_MAX_MESSAGES=Number(process.env.HR_GMAIL_PAGE_MAX_MESSAGES)||20;
export const PAGE_MAX_BYTES=Number(process.env.HR_GMAIL_PAGE_MAX_BYTES)||24000000;
export async function parseRawGmail(raw){
 if(typeof raw!=='string'||raw.length>27000000)throw Error('邮件超过20MB，需人工核对');
 return new Promise((ok,fail)=>{const p=execFile(process.env.HR_PYTHON||'python3',['-c',"import sys,json,base64;from hr_mail_message import parse_message;s=json.load(sys.stdin);print(json.dumps(parse_message(base64.urlsafe_b64decode(s+'='*((-len(s))%4))),ensure_ascii=False))"],{cwd:fileURLToPath(new URL('.',import.meta.url)),timeout:20000,maxBuffer:30000000},(err,out)=>{if(err)return fail(Error('Gmail原邮件解析失败'));try{ok(JSON.parse(out));}catch{fail(Error('Gmail原邮件解析无效'));}});p.stdin.end(JSON.stringify(raw));});
}
export async function receiveGmailPage(cursor={}, {tokenPath=process.env.HR_GMAIL_TOKEN_FILE,fetcher=googleFetch,access=gmailAccessToken,parse=parseRawGmail}={}){
 const token=await access(tokenPath,fetcher),headers={authorization:'Bearer '+token};
 const get=async(path,allowGone=false)=>{const r=await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/'+path,{headers});if(allowGone&&r.status===404)return null;if(r.status===404)throw Error('Gmail历史进度过期，请管理员核对后重新建立范围');if(!r.ok)throw Error('Gmail API读取失败，进度保持不变');return r.json();};
 let ids=[],next={};
 if(!cursor.history_id){
  const profile=await get('profile');const page=await get('messages?labelIds=INBOX&maxResults=20');ids=(page.messages||[]).map(x=>x.id);next={history_id:profile.historyId,page_token:null};
 }else{
  const params=new URLSearchParams({startHistoryId:cursor.history_id,historyTypes:'messageAdded',maxResults:'50'});if(cursor.page_token)params.set('pageToken',cursor.page_token);
  const page=await get('history?'+params);ids=[...new Set((page.history||[]).flatMap(h=>(h.messagesAdded||[]).filter(x=>(x.message.labelIds||[]).includes('INBOX')).map(x=>x.message.id)))];
  next={history_id:page.nextPageToken?cursor.history_id:page.historyId||cursor.history_id,page_token:page.nextPageToken||null};
 }
 // 一页整体走一次 MCP 请求，Cloudflare 约 100MB 封顶：按累计体积与条数拆分，未取完的把下一封的位置记进检查点，下次从这封继续。
 const offset=Math.max(0,Number(cursor.offset)||0),messages=[];let bytes=0,index=offset;
 for(;index<ids.length&&messages.length<PAGE_MAX_MESSAGES;index++){const id=ids[index];const value=await get('messages/'+encodeURIComponent(id)+'?format=raw',true);if(!value)continue;const size=typeof value.raw==='string'?value.raw.length:0;if(messages.length&&bytes+size>PAGE_MAX_BYTES)break;const mail=await parse(value.raw);bytes+=size;messages.push({...mail,provider_id:id,thread_key:value.threadId?'gmail:'+value.threadId:mail.thread_key,received_at:value.internalDate?new Date(Number(value.internalDate)).toISOString():null});}
 const pending=ids.length-index;
 if(pending>0)next={...next,offset:index};else delete next.offset;
 return {messages,cursor:next,has_more:!!next.page_token||pending>0,remaining:pending};
}
export async function syncGmailApi(local,{receive=receiveGmailPage}={}){
 const uid=local.accounts.find(x=>x.key==='hr')?.id;if(!uid)throw Error('未配置人事经办');const mailbox=process.env.HR_MAILBOX_KEY||'gmail-api-inbox';const q=(s,p=[])=>local.run(uid,async tx=>(await tx.query(s,p)).rows);
 const cursor=(await q('select hr_gmail_checkpoint($1) value',[mailbox]))[0].value;
 const page=await receive(cursor);
 const count=(await q('select hr_ingest_gmail_page($1,$2,$3) value',[mailbox,JSON.stringify(cursor),JSON.stringify(page)]))[0].value;
 return {processed:count,has_more:page.has_more};
}

// Explicit caller-owned delivery: never drains the global invitation queue or retries ambiguous sends.
export async function sendGmailInvitation(item,{sender,tokenPath=process.env.HR_GMAIL_TOKEN_FILE,fetcher=googleFetch,access=gmailAccessToken,authorized=gmailSendAuthorized}={}){
 if(!await authorized(tokenPath))throw Error('尚未授予Gmail发送权限');
 if(!sender){const {readFile}=await import('node:fs/promises');sender=JSON.parse(await readFile(tokenPath,'utf8')).email;}
 if(!sender||!item.recipient||/[\r\n]/.test(sender+item.recipient))throw Error('发件人或收件人格式无效');
 const raw=await new Promise((ok,fail)=>{const p=execFile(process.env.HR_PYTHON||'python3',[fileURLToPath(new URL('./hr-mail-transport.py',import.meta.url)),'build'],{env:{...process.env,HR_SMTP_FROM:sender},timeout:20000,maxBuffer:35000000},(err,out)=>{if(err)return fail(Error('邮件内容生成失败'));try{ok(JSON.parse(out).raw);}catch{fail(Error('邮件内容无效'));}});p.stdin.end(JSON.stringify(item));});
 const token=await access(tokenPath,fetcher),r=await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({raw})});
 if(!r.ok)throw Error('Gmail未确认送达，请核对发件箱；不会自动重试');
 const result=await r.json();if(!result.id)throw Error('Gmail未返回发送凭据，请人工核对，勿重复发送');return {id:result.id};
}
