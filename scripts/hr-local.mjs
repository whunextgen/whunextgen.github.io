import {createHash,randomBytes} from 'node:crypto';
import http from 'node:http';
import {privateService} from './hr-private.mjs';
import {scanMail} from './hr-mail-scan.mjs';
import {createGmailSetup} from './hr-gmail-setup.mjs';
import {deliverLocalTestInvitation} from './hr-local-gmail-delivery.mjs';
import {createMailJobs} from './hr-mail-daily.mjs';
import { readFile } from 'node:fs/promises';
import { resolve,extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { VIEWS,RPC,mcp } from '../worker/src/index.ts';
import { openLocal,root } from './hr-local-db.mjs';
import {hrMailAi} from '../worker/src/hr-tokrouter.ts';
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
export async function startLocal({port=5180,dataDir,simulateLogin=false,gmailSetupEnabled=false,portalMailAiEnabled=false}={}) {
 const local=await openLocal(dataDir);
 const gmailSetup=createGmailSetup({directory:resolve(root,'data/integrations'),authorize:who=>local.run(who.id,async tx=>(await tx.query("select has_perm('hr.manage') ok")).rows[0].ok)});
 const savedGoogle=await gmailSetup.status();if(gmailSetupEnabled&&savedGoogle.connected){process.env.HR_GMAIL_TOKEN_FILE=gmailSetup.tokenPath;process.env.HR_GMAIL_ENABLED='on';process.env.HR_IMAP_ENABLED='off';}
 const mailJobs=createMailJobs(local);
 const personal=await privateService(local,resolve(dataDir||resolve(root,'data/hr-local'),'private'));
 const send=(res,status,value,headers={})=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers});res.end(JSON.stringify(value));};
 const readView=(who,view,filters,limit=false)=>local.run(who.id,async tx=>{
  const columns=(await tx.query("select column_name from information_schema.columns where table_schema='api' and table_name=$1",[view])).rows.map(row=>row.column_name);
  if(filters.some(([key])=>!columns.includes(key)))throw new Error('未知筛选字段');
  const where=filters.map(([key],index)=>`"${key}"::text=$${index+1}`).join(' and ');
  return (await tx.query(`select * from api.${view}${where?' where '+where:''}${limit?' limit 2000':''}`,filters.map(([,value])=>value))).rows;
 });
 const server=http.createServer(async(req,res)=>{
  try {
   const host=req.headers.host||'';
   if(!/^(127\.0\.0\.1|localhost):\d+$/.test(host))return send(res,403,{error:'仅允许本机访问'});
   const origin=`http://${host}`,url=new URL(req.url,origin);
   if(req.headers.origin && req.headers.origin!==origin)return send(res,403,{error:'来源不允许'});
   if(req.method==='POST' && url.pathname!=='/mcp' && req.headers.origin!==origin)return send(res,403,{error:'写操作需本机来源'});
   const cookie=req.headers.cookie?.match(/(?:^|;\s*)hr_local=([^;]+)/)?.[1];
   const who=local.accounts.find(a=>a.key===cookie);
   const body=async()=>{let s='';for await(const chunk of req){s+=chunk;if(Buffer.byteLength(s)>(url.pathname==='/api/hr/contract'||url.pathname==='/api/hr/onboarding-material'||url.pathname==='/api/rpc/hr_store_attachment'||url.pathname==='/mcp'?12000000:150000))throw new Error('请求过大');}return JSON.parse(s||'{}');};
   if(gmailSetupEnabled&&await gmailSetup.handle(req,res,url,who,body))return;
   if(url.pathname==='/api/hr/mail-jobs'&&req.method==='GET'){if(!who)return send(res,401,{error:'请登录'});const allowed=await local.run(who.id,async tx=>(await tx.query("select has_perm('hr.manage') ok")).rows[0].ok);if(!allowed)return send(res,403,{error:'仅人事经办可查看'});return send(res,200,{...await mailJobs.status(),gmailSetupAvailable:gmailSetupEnabled,portalMailAiAvailable:portalMailAiEnabled});}
   if(portalMailAiEnabled&&url.pathname==='/api/hr/mail-ai'&&req.method==='POST'){
    if(!who)return send(res,401,{error:'请登录'});
    const request=new Request(url,{method:'POST',body:JSON.stringify(await body())});
    const run=(uid,sql,params)=>local.run(uid,async tx=>(await tx.query(sql,params)).rows);
    const response=await hrMailAi(request,who.id,run);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    return res.end(await response.text());
   }
   if(['/api/hr/mail-extract','/api/hr/mail-extract-batch'].includes(url.pathname)&&req.method==='POST'){
    if(!who)return send(res,401,{error:'请登录'});
    const {ok}=await local.run(who.id,async tx=>(await tx.query("select has_perm('hr.manage') ok")).rows[0]);
    if(!ok)return send(res,403,{error:'仅人事经办可抽取邮件'});
    if(url.pathname.endsWith('-batch'))return send(res,200,await mailJobs.extractBatch());
    const {id}=await body();
    if(typeof id!=='string'||! /^[a-f0-9-]{36}$/i.test(id))return send(res,400,{error:'请选择邮件'});
    await mailJobs.extractOne(id);
    return send(res,200,{ok:true});
   }
   if(url.pathname==='/api/hr/mail-sync'&&req.method==='POST'){
    if(!who)return send(res,401,{error:'请登录'});
    const allowed=await local.run(who.id,async tx=>(await tx.query("select has_perm('hr.manage') ok")).rows[0].ok);
    if(!allowed)return send(res,403,{error:'仅人事经办可补拉邮件'});
    await local.run(who.id,tx=>tx.query("select hr_queue_mail_job('sync')"));
    const queued=await mailJobs.status();
    void mailJobs.tick().catch(()=>console.error('手动补拉处理失败'));
    return send(res,200,queued);
   }
   if(url.pathname==='/mcp'){
    const value=await body();const response=await mcp(new Request(origin+'/mcp',{method:req.method,headers:{'content-type':'application/json','authorization':req.headers.authorization||''},body:JSON.stringify(value)}),async(uid,sql,params)=>local.run(uid,async tx=>(await tx.query(sql,params)).rows));
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
   }
   if(url.pathname==='/public/hr/personal'||url.pathname.startsWith('/api/hr/')){
    if(!['GET','POST'].includes(req.method))return send(res,405,{error:'不支持此方法'});
    return send(res,200,await personal(url,req.method,who?.id,req.method==='POST'?await body():{}),{'referrer-policy':'no-referrer'});
   }
   if(url.pathname==='/public/hr/collection'){
    if(req.method==='GET'){const token=url.searchParams.get('token')||'';const result=await local.run(null,async tx=>(await tx.query('select hr_public_form($1) result',[token])).rows[0].result);return send(res,200,result,{'referrer-policy':'no-referrer'});}
    if(req.method==='POST'){const b=await body();await local.run(null,tx=>tx.query('select hr_public_submit($1,$2::jsonb,$3,$4,$5)',[b.token,JSON.stringify(b.slots),String(b.note||''),String(b.direction||''),String(b.intent||'')]));return send(res,200,{ok:true});}
    return send(res,405,{error:'不支持此方法'});
   }
   if(url.pathname==='/health')return send(res,200,{ok:true,local:true});
   if(url.pathname==='/__local/feishu-test'&&req.method==='POST'){
    if(!simulateLogin)return send(res,404,{error:'仅隔离测试环境开放'});
    const b=await body();const email=String(b.email||'').trim().toLowerCase(),name=String(b.name||'').trim();
    if(!name||name.length>100||!email.endsWith('@example.invalid'))return send(res,400,{error:'仅接受虚构姓名及@example.invalid测试邮箱'});
    const identity=createHash('sha256').update(email).digest('hex');
    const user=await local.service(null,async tx=>(await tx.query('select (login_feishu($1,$2,$3,$4)).*',['qa_open_'+identity,name,email,'qa_union_'+identity])).rows[0]);
    if(!user.active)return send(res,200,{waiting:true,location:'/?wait=1'},{'set-cookie':'hr_local=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
    const key='qa_'+user.id;
    await local.service(null,tx=>tx.query('insert into _hr_local_accounts values($1,$2) on conflict(key) do nothing',[key,user.id]));
    if(!local.accounts.some(a=>a.key===key))local.accounts.push({key,id:user.id,name:user.name});
    const pending=await local.service(null,async tx=>(await tx.query("select o.id from hr_onboarding o join person p on p.id=o.person_id where p.user_id=$1 and o.stage='profile'",[user.id])).rows[0]);
    return send(res,200,{location:pending?'/#/hr/onboarding?case='+pending.id:'/#/profile/self'},{'set-cookie':`hr_local=${key}; HttpOnly; SameSite=Strict; Path=/`});
   }
   if(url.pathname==='/__local/switch' && req.method==='POST'){
    const b=await body();if(!local.accounts.some(a=>a.key===b.key))return send(res,400,{error:'未知演示身份'});
    return send(res,200,{ok:true},{'set-cookie':`hr_local=${b.key}; HttpOnly; SameSite=Strict; Path=/`});
   }
   if(url.pathname==='/__local' && req.method==='GET'){
    const html=`<!doctype html><meta charset="utf-8"><title>本地演示身份</title><style>body{font:16px system-ui;max-width:650px;margin:60px auto;padding:20px;background:#f6f4ed;color:#222}button{padding:14px 20px;margin:6px;background:#fff;border:1px solid #b7baaa;cursor:pointer}a{color:#34634f}</style><h1>人事中台 · 本地演示</h1><p>包含本机导入人员与虚构流程数据，仅在本机保存。选择身份后查看其办理范围；这里的身份切换不会进入线上登录。</p>${local.accounts.map(a=>`<button data-key="${a.key}">${a.name}</button>`).join('')}${simulateLogin?'<form id="qaLogin"><h2>模拟新人首次飞书登录</h2><p>仅测试身份匹配，不连接飞书。示例：虚构·入职新人 / newcomer@example.invalid。</p><label>姓名<input name="name" required value="虚构·入职新人"></label><label>测试邮箱<input name="email" required value="newcomer@example.invalid"></label><button>模拟本人登录</button></form><script>document.querySelector("#qaLogin").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);const r=await fetch("/__local/feishu-test",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(Object.fromEntries(f))});const b=await r.json();if(r.ok)location.href=b.location;else document.querySelector("#error").textContent=b.error;};</script>':''}<p id="error"></p><p>邮件、飞书表单、日程及通知尚未接通；页面里的外发均需人工实际办理后登记。</p><script>document.querySelectorAll('button[data-key]').forEach(b=>b.onclick=async()=>{let r=await fetch('/__local/switch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:b.dataset.key})});if(r.ok)location.href='/#/hr/recruit';else document.querySelector('#error').textContent='切换失败';});</script>`;
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});return res.end(html);
   }
   if(url.pathname==='/auth/logout'&&req.method==='POST')return send(res,200,{ok:true},{'set-cookie':'hr_local=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
   if(url.pathname==='/auth/feishu/login'){res.writeHead(302,{location:'/__local'});return res.end();}
   if(url.pathname.startsWith('/api/')){
    if(!who)return send(res,401,{error:'请先选择本地演示身份'});
    if(url.pathname==='/api/token/create'&&req.method==='POST'){
     const b=await body(),token='clain_'+randomBytes(32).toString('base64url'),hash=createHash('sha256').update(token).digest('hex');
     if(b.scope!==undefined&&!['full','mail_sync','mail_delivery','mail_recovery'].includes(b.scope))return send(res,400,{error:'未知令牌范围'});
     if(b.scope&&b.scope!=='full'&&b.write!==true)return send(res,400,{error:'邮件专用令牌需要选择可写；服务器仍只允许所选范围的操作'});
     await local.run(who.id,tx=>b.scope==='mail_recovery'?tx.query('select create_hr_recovery_token($1,$2,$3,$4)',[b.name,hash,token.slice(-4),Number(b.days)]):b.scope==='mail_delivery'?tx.query('select create_hr_delivery_token($1,$2,$3,$4)',[b.name,hash,token.slice(-4),Number(b.days)]):b.scope==='mail_sync'?tx.query('select create_hr_mail_token($1,$2,$3,$4)',[b.name,hash,token.slice(-4),Number(b.days)]):b.scope==='talent_ingest'?tx.query('select create_hr_ingest_token($1,$2,$3,$4)',[b.name,hash,token.slice(-4),Number(b.days)]):tx.query('select create_api_token($1,$2,$3,$4,$5)',[b.name,hash,token.slice(-4),b.write===true,Number(b.days)]));
     return send(res,200,{result:token});
    }
    if(url.pathname==='/api/batch'&&req.method==='GET'){
     let specs;
     try{specs=JSON.parse(url.searchParams.get('q')??'[]');}catch{return send(res,400,{error:'格式不对'});}
     if(!Array.isArray(specs)||specs.length===0||specs.length>40)return send(res,400,{error:'一次读 1 到 40 张视图'});
     if(specs.some(spec=>!Array.isArray(spec)||!VIEWS.has(spec[0])))return send(res,404,{error:'未知视图'});
     const results=[];
     for(const [view,filter] of specs){
      const filters=Object.entries(filter??{}).filter(([key])=>/^[a-z_]+$/.test(key)).map(([key,value])=>[key,String(value)]);
      try{results.push({rows:await readView(who,view,filters,true)});}
      catch{results.push({error:'服务器错误'});}
     }
     return send(res,200,results);
    }
    const v=url.pathname.match(/^\/api\/v\/([a-z_]+)$/)?.[1];
    if(v&&req.method==='GET'){
     if(!VIEWS.has(v))return send(res,404,{error:'未知视图'});
     const filters=[...url.searchParams];if(filters.some(([k])=>!/^[_a-z]+$/.test(k)))return send(res,400,{error:'非法字段'});
     return send(res,200,await readView(who,v,filters));
    }
    const fn=url.pathname.match(/^\/api\/rpc\/([a-z_]+)$/)?.[1];
    if(fn&&req.method==='POST'){
     const spec=RPC[fn];if(!spec)return send(res,404,{error:'未知操作'});
     const b=await body();if(!b||typeof b!=='object'||Array.isArray(b))return send(res,400,{error:'无效参数'});
     const args=spec.map(([name,type])=>{const value=b[name]??null;return type==='jsonb'&&value!==null?JSON.stringify(value):value;});
     const result=await local.run(who.id,async tx=>(await tx.query(`select ${fn}(${spec.map(([,t],i)=>`$${i+1}::${t}`).join(',')}) result`,args)).rows[0].result);return send(res,200,{result});
    }
    return send(res,404,{error:'未知接口'});
   }
   if(req.method!=='GET')return send(res,405,{error:'不支持此方法'});
   const dist=resolve(root,'web/dist');
   const pathname=decodeURIComponent(url.pathname);
   const requested=resolve(dist,'.'+pathname);
   if(requested!==dist&&!requested.startsWith(dist+'/'))return send(res,403,{error:'非法路径'});
   // NAS 前端使用真实路径。页面直达和刷新需要返回入口，静态资源仍按文件路径读取。
   const file=extname(pathname)?requested:resolve(dist,'index.html');
   try {let data=await readFile(file);if(extname(file)==='.html')data=Buffer.from(data.toString().replace('<body>',`<body><div style="background:#f3e7bb;padding:7px 16px;font:13px system-ui;text-align:center">本地测试 · ${gmailSetupEnabled?'Gmail连接测试，可能包含真实邮件':simulateLogin?'纯虚构隔离数据':'含本机人员数据'} · 请核对连接配置　<a href="/__local">切换办理身份</a></div>`));res.writeHead(200,{'content-type':TYPES[extname(file)]||'application/octet-stream'});res.end(data);}
   catch{return send(res,404,{error:'请先在 web 目录执行 npm run build'});}
  }catch(e){send(res,e.code==='42501'?403:400,{error:e.message});}
 });
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
 let scanning=false;
 let delivery;
 const tickDelivery=()=>{
  if (!gmailSetupEnabled || !simulateLogin || delivery || !process.env.HR_GMAIL_TEST_RECIPIENT) return;
  delivery=deliverLocalTestInvitation(local,gmailSetup.tokenPath,process.env.HR_GMAIL_TEST_RECIPIENT)
   .catch(()=>console.error('本地 Gmail 测试发件处理失败'))
   .finally(()=>{delivery=undefined;});
 };
 const timer=setInterval(()=>{tickDelivery();mailJobs.tick().catch(()=>console.error('人事后台任务失败，请核对服务状态'));if(process.env.HR_MAIL_DIR&&!scanning){scanning=true;scanMail(local,resolve(process.env.HR_MAIL_DIR)).catch(()=>console.error('邮件目录导入失败')).finally(()=>{scanning=false;});}local.run(null,tx=>tx.query('select hr_process_due()')).catch(()=>console.error('人事提醒处理失败'));},30000);
 mailJobs.tick().catch(()=>console.error('人事后台任务失败，请核对服务状态'));
 tickDelivery();
 return {port:server.address().port,close:async()=>{clearInterval(timer);await new Promise(ok=>server.close(ok));await mailJobs.drain();await delivery;await local.close();}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const app=await startLocal();console.log(`本地人事中台 http://127.0.0.1:${app.port}/__local`);for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await app.close();process.exit(0);});
}
