import {readFile,writeFile,rename,mkdir,stat} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';import {fileURLToPath} from 'node:url';import {execFile} from 'node:child_process';import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
export const GMAIL_SEND_SCOPE='https://www.googleapis.com/auth/gmail.send';
export const GMAIL_SCOPE='https://www.googleapis.com/auth/gmail.readonly';
export async function googleFetch(url,options={}){
 const result=await new Promise((ok,fail)=>{const p=execFile(process.env.HR_PYTHON||'python3',[fileURLToPath(new URL('./hr-google-http.py',import.meta.url))],{timeout:45000,maxBuffer:35000000},(err,out)=>{if(err)return fail(Error('Google连接失败'));try{ok(JSON.parse(out));}catch{fail(Error('Google响应无效'));}});p.stdin.end(JSON.stringify({url,method:options.method||'GET',headers:options.headers||{},...(options.body?{body:options.body}:{})}));});
 return {ok:result.status>=200&&result.status<300,status:result.status,json:async()=>result.data};
}
export async function loadGoogleClient(path){
 if(!path)throw Error('尚未配置Google OAuth桌面客户端JSON');let value;try{value=JSON.parse(await readFile(path,'utf8'));}catch{throw Error('请先上传Google下载的OAuth桌面客户端JSON');}const c=value.installed;
 if(!c?.client_id||!c?.client_secret)throw Error('请选择Google OAuth桌面应用客户端JSON（installed），不能使用邮箱应用密码');
 return {client_id:c.client_id,client_secret:c.client_secret};
}
export function beginGoogleConsent(client,redirect,{send=false}={}){
 const u=new URL(redirect);if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.pathname!=='/oauth/google/callback')throw Error('仅允许本机OAuth回调');
 const state=randomBytes(32).toString('hex'),verifier=randomBytes(32).toString('base64url');
 const params=new URLSearchParams({client_id:client.client_id,redirect_uri:redirect,response_type:'code',scope:send?GMAIL_SCOPE+' '+GMAIL_SEND_SCOPE:GMAIL_SCOPE,access_type:'offline',prompt:'consent',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});
 return {url:'https://accounts.google.com/o/oauth2/v2/auth?'+params,pending:{state,verifier,redirect,send,expires:Date.now()+600000}};
}
export async function storeGoogleTokens(path,value){
 await mkdir(dirname(resolve(path)),{recursive:true,mode:0o700});const tmp=path+'.'+randomBytes(6).toString('hex')+'.tmp';await writeFile(tmp,JSON.stringify(value),{mode:0o600,flag:'wx'});await rename(tmp,path);
}
export async function finishGoogleConsent(client,pending,{state,code},path,fetcher=googleFetch){
 if(!pending||pending.expires<Date.now()||typeof state!=='string'||state.length!==pending.state.length||!timingSafeEqual(Buffer.from(state),Buffer.from(pending.state))||!code)throw Error('授权状态无效或已过期，请重新连接');
 const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:client.client_id,client_secret:client.client_secret,code,code_verifier:pending.verifier,redirect_uri:pending.redirect,grant_type:'authorization_code'}).toString()});
 const t=await r.json();if(!r.ok||!t.refresh_token||!t.access_token)throw Error('Google授权未完成，需勾选邮箱只读权限并重新授权');
 if(t.scope&&!t.scope.split(' ').includes(GMAIL_SCOPE))throw Error('未取得Gmail只读权限');
 if(pending.send&&!(t.scope||'').split(' ').includes(GMAIL_SEND_SCOPE))throw Error('未取得Gmail发送权限');
 const p=await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/profile',{headers:{authorization:'Bearer '+t.access_token}});if(!p.ok)throw Error('Gmail API尚未启用或授权不可用');const account=await p.json();
 await storeGoogleTokens(path,{client_id:client.client_id,client_secret:client.client_secret,refresh_token:t.refresh_token,scope:t.scope||GMAIL_SCOPE,email:account.emailAddress});
 return {email:account.emailAddress};
}
export async function gmailAccessToken(path,fetcher=googleFetch){
 if(!path||(await stat(path)).mode&0o077)throw Error('Gmail授权文件不存在或权限不是600');const t=JSON.parse(await readFile(path,'utf8'));
 const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:t.client_id,client_secret:t.client_secret,refresh_token:t.refresh_token,grant_type:'refresh_token'}).toString()});
 const value=await r.json();if(!r.ok||!value.access_token)throw Error('Gmail授权失效，请重新授权');return value.access_token;
}
export async function googleConnectionStatus(path){try{if(!path)return {connected:false};const t=JSON.parse(await readFile(path,'utf8'));return {connected:!!t.refresh_token,email:t.email,sendAuthorized:(t.scope||'').split(' ').includes(GMAIL_SEND_SCOPE)};}catch{return {connected:false};}}

export async function gmailSendAuthorized(path){try{const t=JSON.parse(await readFile(path,'utf8'));return(t.scope||'').split(' ').includes(GMAIL_SEND_SCOPE);}catch{return false;}}
