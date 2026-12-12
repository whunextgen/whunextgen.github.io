import {googleFetch,gmailAccessToken,gmailSendAuthorized} from './hr-gmail-oauth.mjs';import {execFile} from 'node:child_process';import {fileURLToPath} from 'node:url';
export async function parseRawGmail(raw){
 if(typeof raw!=='string'||raw.length>27000000)throw Error('邮件超过20MB，需人工核对');
 return new Promise((ok,fail)=>{const p=execFile(process.env.HR_PYTHON||'python3',['-c',"import sys,json,base64;from hr_mail_message import parse_message;s=json.load(sys.stdin);print(json.dumps(parse_message(base64.urlsafe_b64decode(s+'='*((-len(s))%4))),ensure_ascii=False))"],{cwd:fileURLToPath(new URL('.',import.meta.url)),timeout:20000,maxBuffer:30000000},(err,out)=>{if(err)return fail(Error('Gmail原邮件解析失败'));try{ok(JSON.parse(out));}catch{fail(Error('Gmail原邮件解析无效'));}});p.stdin.end(JSON.stringify(raw));});
}
export async function resolveMailOwnerId(local){
 const fallback=local.accounts.find(x=>x.key==='hr')?.id;if(!fallback)return null;
 try{const rows=await local.run(fallback,async tx=>(await tx.query('select hr_mail_owner() owner')).rows);return rows[0]?.owner||fallback;}catch{return fallback;}
}
export async function receiveGmailPage(cursor={}, {tokenPath=process.env.HR_GMAIL_TOKEN_FILE,fetcher=googleFetch,access=gmailAccessToken,parse=parseRawGmail}={}){
 const token=await access(tokenPath,fetcher),headers={authorization:'Bearer '+token};
 const get=async(path,allowGone=false)=>{const r=await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/'+path,{headers});if(allowGone&&r.status===404)return null;if(r.status===404)throw Error('Gmail历史进度过期，请管理员核对后重新建立范围');if(!r.ok)throw Error('Gmail API读取失败，进度保持不变');return r.json();};
 const loadRecent=async()=>{const profile=await get('profile');const page=await get('messages?labelIds=INBOX&maxResults=20');return {ids:(page.messages||[]).map(x=>x.id),next:{history_id:profile.historyId,page_token:null}};};
 let ids=[],next={};
 if(!cursor.history_id){
  ({ids,next}=await loadRecent());
 }else{
  const params=new URLSearchParams({startHistoryId:cursor.history_id,historyTypes:'messageAdded',maxResults:'50'});if(cursor.page_token)params.set('pageToken',cursor.page_token);
  const page=await get('history?'+params,true);
  if(!page){({ids,next}=await loadRecent());}
  else{ids=[...new Set((page.history||[]).flatMap(h=>(h.messagesAdded||[]).filter(x=>(x.message.labelIds||[]).includes('INBOX')).map(x=>x.message.id)))];
  next={history_id:page.nextPageToken?cursor.history_id:page.historyId||cursor.history_id,page_token:page.nextPageToken||null};}
 }
 const messages=[];
 for(const id of ids){const value=await get('messages/'+encodeURIComponent(id)+'?format=raw',true);if(!value)continue;const mail=await parse(value.raw);messages.push({...mail,provider_id:id,thread_key:value.threadId?'gmail:'+value.threadId:mail.thread_key,received_at:value.internalDate?new Date(Number(value.internalDate)).toISOString():null});}
 return {messages,cursor:next,has_more:!!next.page_token};
}
export async function syncGmailApi(local,{receive=receiveGmailPage}={}){
 const uid=await resolveMailOwnerId(local);if(!uid)throw Error('未配置人事经办');const mailbox=process.env.HR_MAILBOX_KEY||'gmail-api-inbox';const q=(s,p=[])=>local.run(uid,async tx=>(await tx.query(s,p)).rows);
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
