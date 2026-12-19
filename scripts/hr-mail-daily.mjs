// Deterministic background runner. No agent or MCP client is involved.
import {extractConfiguredMail,ExtractionError,isMailAiConfigurationError,mailAiConfig} from './hr-tokrouter.mjs';
import {syncGmailApi,resolveMailOwnerId} from './hr-gmail-api.mjs';
import {syncConnectedMail} from './hr-mail-connected.mjs';
export function createMailJobs(local,{env=process.env,extract=(mail,attachments,onMaterials)=>extractConfiguredMail(mail,attachments,{...mailAiConfig(env),onMaterials}),sync=syncConnectedMail}={}){
 const q=async(s,p=[])=>{const uid=await resolveMailOwnerId(local);return local.run(uid,async tx=>(await tx.query(s,p)).rows);};
 let running=null;
 const syncEnabled=()=>env.HR_GMAIL_ENABLED==='on'&&!!env.HR_GMAIL_TOKEN_FILE||env.HR_IMAP_ENABLED==='on';
 const extractionMode=()=>env.HR_MAIL_AI_ENABLED ?? env.HR_TOKROUTER_ENABLED;
 const autoExtractEnabled=()=>extractionMode()==='on'&&!!mailAiConfig(env);
 const status=async()=>({localActions:true,configured:{sync:!!syncEnabled(),extract:autoExtractEnabled()},manualExtract:manualEnabled(),schedule:'每天北京时间 09:00',jobs:await q('select * from api.hr_mail_job')});
 const manualEnabled=()=>extractionMode()==='manual'&&!!mailAiConfig(env);
 const processMail=async mail=>{
  let phase='核对候选人关联';
  let recoveredMaterials=[];
  try {
 if((await q('select hr_mail_link_candidate($1,null) id',[mail.id]))[0].id)return;
 phase='读取简历附件';
 const files=await q('select id from api.hr_mail_attachment where mail_id=$1',[mail.id]),attachments=[];
 for(const file of files)attachments.push((await q('select hr_read_attachment($1) file',[file.id]))[0].file);
 phase='调用抽取服务';
 const data=await extract(mail,attachments,materials=>{recoveredMaterials=materials;});
 phase='写入人才库';
 if(data.is_application===false)await q("select hr_talent_action('ignore_mail',$1,$2,0)",[mail.id,JSON.stringify({note:'抽取服务判定为非申请邮件；原邮件保留，可由人事核对'})]);
 else if(!(await q('select hr_mail_link_candidate($1,$2) id',[mail.id,data.email||null]))[0].id)await q("select hr_talent_action('extract',null,$1,0)",[JSON.stringify({...data,mail_id:mail.id})]);
 await q('select hr_mail_extraction_result($1,null)',[mail.id]);
  } catch(error) {
   const message=error instanceof ExtractionError?error.message:'抽取失败于「'+phase+'」，请核对后台状态后重试';
   const [result]=phase==='调用抽取服务'&&!isMailAiConfigurationError(error)
    ? await q('select hr_queue_mail_recovery($1,$2,$3,$4) as queued',[mail.id,mail.body,message,JSON.stringify(recoveredMaterials)]).catch(()=>[])
    : [];
   if(!result?.queued)await q('select hr_record_pending_mail_error($1,$2,$3)',[mail.id,mail.body,message]);
   throw Error(message);
  }
 };
 let manualRun;
 const extractOne=async id=>{
  if(!manualEnabled())throw Error('单封抽取未启用，请检查邮件抽取服务配置');
  if(manualRun)throw Error('正在抽取一封邮件，请稍后再试');
  manualRun=(async()=>{
   const [mail]=await q("select * from api.hr_mail where id=$1 and analysis_state in ('pending','ignored')",[id]);
   if(!mail)throw Error('这封邮件已入库或不存在');
   if(mail.analysis_state==='ignored')await q('select hr_retry_mail_extraction($1)',[id]);
   await processMail(mail);
  })();
  try{await manualRun;}finally{manualRun=undefined;}
 };
 const extractBatch=()=>{
  if(!manualEnabled())throw Error('手动抽取未启用，请检查邮件抽取服务配置');
  if(manualRun)throw Error('已有抽取任务正在进行');
  manualRun=(async()=>{
   const mails=await q("select * from api.hr_mail_pending where extraction_error is null order by received_at,id limit 5");
   let processed=0,failed=0;
   for(const mail of mails){try{await processMail(mail);processed++;}catch{failed++;}}
   return {processed,failed};
  })().finally(()=>{manualRun=undefined;});
  return manualRun;
 };
 const work=async()=>{
 if(!await resolveMailOwnerId(local))return;
 await q('select hr_mail_runner_heartbeat($1,$2)',[!!syncEnabled(),autoExtractEnabled()]);
 for(const kind of ['sync','extract']){
 if(kind==='sync'&&!syncEnabled()||kind==='extract'&&!autoExtractEnabled())continue;
 const job=(await q('select hr_claim_mail_job($1,true) job',[kind]))[0]?.job;if(!job)continue;
 let ok=true,result={};try{
 if(kind==='sync'){let processed=0,batches=0,batch;do{batch=env.HR_GMAIL_ENABLED==='on'?await syncGmailApi(local):await sync(local,undefined,{inbound:true,outbound:false});processed+=batch?.processed||0;batches++;}while(batch?.has_more&&batches<3);result={processed,has_more:!!batch?.has_more};ok=!batch?.has_more;}
 else{let processed=0,failed=0;
 const mails=await q("select * from api.hr_mail_pending where extraction_error is null order by received_at,id limit 5");
 for(const mail of mails){try{await processMail(mail);processed++;}catch{failed++;}}
 result={processed,failed};ok=failed===0;
 }
 }catch{ok=false;result={error:kind==='sync'?'邮件拉取失败，进度保留，请核对连接后重试':'抽取服务失败，请核对配置后重试'};}
 await q('select hr_finish_mail_job($1,$2,$3,$4)',[kind,job.lease,ok,JSON.stringify(result)]);
 }
 };
 const tick=()=>running||(running=work().finally(()=>{running=null;}));
 return {status,tick,extractOne,extractBatch,drain:()=>Promise.allSettled([running,manualRun])};
}
