import {extractPortalMail,testPortalMailAi,type MailAiConfig} from './portal-extract';
import {InvitationDefaults} from './InvitationDefaults';
import {useState,useEffect,useRef,type ReactNode} from 'react';
import {useViews,rpc,type Me} from '../../api';
import {Loading,can} from '../../ui';
import {type Row,f,KIND,time,useActions} from './shared';
import {hrRequest} from './PersonalForm';
import './talent.css';
import { t, tn } from '../../i18n';
const kinds:[string,string][]=[['ra','RA'],['ri','RI'],['master',t('硕士')],['intern',t('本科科研实习')],['phd',t('博士 / 直博')]];
export async function uploadAttachment(file:File,mail_id?:string){if(file.size>8*1024*1024)throw Error(t('附件限8MB以内'));const base64=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=()=>fail(Error(t('附件读取失败')));r.readAsDataURL(file);});return rpc('hr_store_attachment',{data:{filename:file.name,mime:file.type||(/\.docx$/i.test(file.name)?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/pdf'),base64,mail_id}});}
export async function openAttachment(id:string){const a=await rpc('hr_read_attachment',{id});if(!a)throw Error(t('附件不存在'));const b=Uint8Array.from(atob(a.base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([b],{type:a.mime}));const link=document.createElement('a');link.href=url;link.download=a.filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
// 设置 › 招聘：邮件拉取与资料抽取、邮件库、邀约模板。申请人本身在「人员 › 招聘」
export function MailSettings({me}:{me:Me}){
 const {data,error,reload}=useViews<{mails:Row[];files:Row[];templates:Row[];defaults:Row[]}>({mails:['hr_mail'],files:['hr_mail_attachment'],templates:['hr_template'],defaults:['hr_invitation_default']});
 const [tab,setTab]=useState('mail'),[selected,setSelected]=useState(''),[search,setSearch]=useState(''),[jobs,setJobs]=useState<Row|null>(null),[jobError,setJobError]=useState(''),[editing,setEditing]=useState<Row|null|undefined>();
 const [provider,setProvider]=useState<MailAiConfig['provider']>('deepseek');
 const [providerResult,setProviderResult]=useState('');
 const providerName=provider==='deepseek'?'DeepSeek':'TokRouter';
 const [showGmailSetup,setShowGmailSetup]=useState(false);
 const [page,setPage]=useState(1);
 useEffect(()=>setPage(1),[tab,search]);
 const [syncing,setSyncing]=useState(false),[extracting,setExtracting]=useState(false),[batchResult,setBatchResult]=useState('');
 const syncPending=jobs?.jobs?.some((job:Row)=>job.id==='sync'&&(job.requested_at||job.state==='running'));
 const {current:syncState}=useRef({pending:false});
 useEffect(()=>{
  if(!can(me,'hr.manage'))return;
  let active=true;
  const load=async()=>{
   try{
    const next=await hrRequest('/api/hr/mail-jobs');
    if(!active)return;
    const pending=next.jobs.some((job:Row)=>job.id==='sync'&&(job.requested_at||job.state==='running'));
    if(syncState.pending&&!pending)reload();
    syncState.pending=pending;
    setJobs(next);setJobError('');
   }catch{if(active)setJobError(t('后台状态暂不可用，请刷新后重试'));}
  };
  // 同步进行中先每 5 秒看一次，一直没结束的逐次放长到 1 分钟；平时每分钟看一次，页面在后台不看（0612、12-14，减轻数据库负担）
  let last=0,gap=5000;
  const tick=()=>{if(document.hidden)return;const wait=syncState.pending?gap:60000;if(Date.now()-last<wait)return;last=Date.now();if(syncState.pending)gap=Math.min(60000,Math.round(gap*1.5));else gap=5000;void load();};
  last=Date.now();void load();
  const timer=setInterval(tick,5000);
  const back=()=>{if(!document.hidden&&Date.now()-last>5000){gap=5000;last=Date.now();void load();}};
  document.addEventListener('visibilitychange',back);
  return()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',back);};
 },[me.id]);

 const a=useActions(reload);if(!data)return <Loading error={error}/>;
 if(!can(me,'hr.manage'))return <section className="card"><h2>{t('人才与邮件资料')}</h2><p>{t('此页仅向有人事办理权限的经办开放。本人待办请从任务管理办理。')}</p></section>;
 const matchingRecords=data.mails.filter(x=>(x.subject+x.sender+x.body).toLowerCase().includes(search.toLowerCase()));
 const conversations=new Map<string,Row[]>();
 for(const mail of matchingRecords){
  const candidate=mail.related_talent_id;
  const key=candidate?'candidate:'+candidate:'mail:'+(mail.conversation_key||mail.id);
  const group=conversations.get(key)||[];
  group.push(mail);
  conversations.set(key,group);
 }
 const matching:Row[]=Array.from(conversations.values(),group=>{
  group.sort((a,b)=>Date.parse(b.received_at)-Date.parse(a.received_at));
  return {...group[0],conversation:group};
 });
 const pages=Math.max(1,Math.ceil(matching.length/20)),currentPage=Math.min(page,pages),visible=matching.slice((currentPage-1)*20,currentPage*20);
 const pager=<nav className="talent-pagination" aria-label={t('列表分页')}><span>{matching.length?`${(currentPage-1)*20+1}–${Math.min(currentPage*20,matching.length)}`:'0'} / {matching.length} {t('组')}</span><button className="ghost sm" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>{t('上一页')}</button><span>{currentPage} / {pages}</span><button className="ghost sm" disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>{t('下一页')}</button></nav>;
 const m=data.mails.find(x=>x.id===selected);

 const fileButtons=(files:Row[])=><div className="talent-files">{files.map(file=><button className="ghost sm" key={file.id} onClick={()=>a.run(()=>openAttachment(file.id))}>{file.mime==='application/pdf'?'PDF':t('附件')} · {file.filename} · {Math.ceil(file.bytes/1024)} KB ↓</button>)}</div>;
 const providerFields=()=>[f('apiKey',providerName+' Key',{type:'password'}),
  f('model',t('模型 ID'),{value:provider==='deepseek'?'deepseek-flash':''})];
 const providerConfig=(values:Record<string,string>):MailAiConfig=>({provider,apiKey:values.apiKey.trim(),model:values.model.trim()});
 const testProvider=()=>a.setAct({
  title:t('测试 {name} 抽取',{name:providerName}),
  hint:t('测试只发送一封系统生成的虚构邮件，用于验证连通性和抽取结果。'),
  fields:providerFields(),
  run:async values=>{
   setProviderResult('');
   const result=await testPortalMailAi(providerConfig(values));
   setProviderResult(t('{name} · {model} 测试通过',{name:providerName,model:result.model}));
  }
 });
 const portalExtract=(mailIds:string[])=>a.setAct({
  title:t('使用 {name} 抽取',{name:providerName}),
  hint:t('密钥仅用于本次抽取。对应邮件正文和可读取的 PDF 或 TXT 附件文字会发送给 {name}。',{name:providerName}),
  fields:providerFields(),
  run:async values=>{
   let processed=0;
   let failure='';
   for(const id of mailIds){
    try{
     await extractPortalMail(id,data.files.filter(file=>file.mail_id===id).map(file=>({id:file.id,mime:file.mime})),
      providerConfig(values));
     processed++;
    }catch(error){failure=(error as Error).message;break;}
   }
   setBatchResult(failure?t('已处理 {0} 封。{1}',{0:processed,1:failure}):t('本批已处理 {0} 封',{0:processed}));
   if(failure&&mailIds.length===1)throw Error(failure);
  }
 });
 const pendingMails=data.mails.filter(mail=>mail.analysis_state==='pending');
 const hasCorruptBody=(mail:Row)=>(String(mail.body).match(/\uFFFD/g)??[]).length>=2;
 const pendingIds=pendingMails.filter(mail=>!hasCorruptBody(mail)).slice(0,5).map(mail=>mail.id);
 const backgroundExtract=jobs?.manualExtract||jobs?.configured?.extract;
 const extractHint=jobs?.localActions||pendingIds.length
  ? t('每批最多抽取 5 封邮件。')
  : pendingMails.length
   ? t('待处理邮件的正文有乱码。请打开邮件详情，先修复正文。')
   : t('当前没有待抽取的邮件。');
 return <div className="talent-page">{a.error}
 <section className="card"><div className="top"><h3>{t('邮件拉取与资料抽取')}</h3>{jobs?.gmailSetupAvailable
  ? <a className="btn ghost sm" href="/__gmail">{t('Gmail 授权设置')}</a>
  : <button type="button" className="ghost sm" aria-expanded={showGmailSetup} aria-controls="hr-gmail-setup" onClick={()=>setShowGmailSetup(open=>!open)}>{t('Gmail 授权设置')}</button>}</div>
 {!jobs?.gmailSetupAvailable&&<div id="hr-gmail-setup" hidden={!showGmailSetup}>
  <p>{t('后台邮件拉取状态 ·')} {jobError?t('暂不可用'):!jobs?t('正在读取'):jobs.configured?.sync?t('已启用'):t('未启用或后台离线')}</p>
  <ol>
   <li>{t('使用 Google Apps Script 同步的邮箱，请更新现有脚本并运行 installManualGmailPull，脚本每 5 分钟检查一次补拉请求。')}</li>
   <li>{t('使用独立邮件后台的邮箱，请确认后台服务正在运行。')}</li>
   <li>{t('此处显示「已启用」后，点击「手动补拉」核对实际同步结果。')}</li>
  </ol>
 </div>}
 {jobError&&<p role="alert">{jobError}</p>}
 <div className="talent-job-grid">
 <article><b>{t('邮件拉取 · 每天北京时间 09:00')}</b>
 {(()=>{const job=jobs?.jobs?.find((x:Row)=>x.id==='sync');return <>
 <p role="status">{syncing?t('正在提交…'):job?.state==='running'?t('进行中…'):job?.requested_at?(jobs?.gmailPolling?t('已排队，Google 脚本每 5 分钟检查一次'):t('已排队，等待邮件同步服务领取')):job?.state==='failed'?t('同步未完成'):job?.state==='succeeded'?t('已完成 · 新增 {0} 封', { 0: job.result?.processed??0 }):t('等待同步')}{!syncing&&!syncPending&&job?.result?.repaired>0?' · '+t('修复正文 {0} 封',{0:job.result.repaired}):''}{job?.last_finished_at&&!syncing&&!syncPending?' · '+time(job.last_finished_at):''}</p>
 {jobs&&!jobs.configured?.sync&&<p className="hint">{t('邮件同步服务尚未连接，请查看 Gmail 授权设置。')}</p>}
 {job?.result?.error&&!syncPending&&<p role="alert">{job.result.error}</p>}
 <button className="ghost sm" disabled={!jobs?.configured?.sync||syncing||syncPending} onClick={()=>{setSyncing(true);void a.run(async()=>{
  syncState.pending=true;
  if(jobs?.localActions){setJobs(await hrRequest('/api/hr/mail-sync',{}));}
  else{await rpc('hr_queue_mail_job',{kind:'sync'});syncState.pending=true;setJobs(await hrRequest('/api/hr/mail-jobs'));}

 }).finally(()=>setSyncing(false));}}>{t('手动补拉')}</button></>;})()}
 </article>
 <article><b>{t('邮件资料抽取')}</b>
 {!jobs?.localActions&&<div className="acts">
  <label>{t('抽取服务商')} <select value={provider} onChange={event=>{
   setProvider(event.target.value==='tokrouter'?'tokrouter':'deepseek');
   setProviderResult('');setBatchResult('');
  }}><option value="deepseek">DeepSeek</option><option value="tokrouter">TokRouter</option></select></label>
  <button type="button" className="ghost sm" onClick={testProvider}>{t('测试连接与抽取')}</button>
 </div>}
 {providerResult&&<p role="status">{providerResult}</p>}
 <p role="status">{extracting?t('正在抽取…'):batchResult||extractHint}</p>
 {!jobs?.localActions&&<button className="sm" disabled={!pendingIds.length} onClick={()=>portalExtract(pendingIds)}>{t('填写 Key 并抽取待处理邮件')}</button>}
 {backgroundExtract&&<button className="ghost sm" disabled={extracting} onClick={()=>a.setAct({
  title:t('确认批量抽取'),hint:t('本批最多处理 5 封待抽取邮件，未匹配的邮件正文与可读取附件将交给后台配置的服务商。'),fields:[],
  run:async()=>{setExtracting(true);try{
   if(jobs?.manualExtract){const result=await hrRequest('/api/hr/mail-extract-batch',{});setBatchResult(t('本批已处理 {processed} 封，失败 {failed} 封', { processed: result.processed, failed: result.failed }));}
   else{await rpc('hr_queue_mail_job',{kind:'extract'});setBatchResult(t('已加入抽取队列'));}
  }finally{setExtracting(false);}}
 })}>{t('使用后台配置批量抽取')}</button>}</article></div></section>
 <div className="tabs">{[['mail',t('邮件库')],['templates',t('邀约模板')]].map(([key,title])=><button key={key} className={tab===key?'on':''} onClick={()=>{setTab(key);setSelected('');setSearch('');}}>{title}</button>)}</div>
 {tab==='templates'?<section><InvitationDefaults kinds={kinds} templates={data.templates} defaults={data.defaults} onSaved={reload}/><div className="top"><h3>{t('邀约模板')}</h3><button onClick={()=>setEditing(null)}>{t('＋ 新建模板')}</button></div><p className="hint">{t('模板支持姓名、专用选时链接和二维码图片附件。发送时保留快照，修改模板不会改变已排队邮件。')}</p><div className="talent-grid">{data.templates.map(x=><article className="card" key={x.id}><div className="top"><span className="talent-tag">{KIND[x.kind]} · V{x.revision+1}</span><button className="ghost sm" onClick={()=>setEditing(x)}>{t('编辑模板')}</button></div><h3>{x.name}</h3><p className="talent-body">{x.body}</p>{fileButtons(data.files.filter(f=>(x.attachment_ids||[]).includes(f.id)))}</article>)}</div></section>:<>
 <div className="talent-filter"><input aria-label={t('搜索邮件')} placeholder={t('搜索主题、发件人、正文…')} value={search} onChange={e=>setSearch(e.target.value)}/><button className="ghost" onClick={reload}>{t('刷新')}</button></div>
 {pager}<div className="talent-grid">{visible.map(x=><article key={x.id} className="card talent-record"><div className="top"><span className="talent-tag">{{pending:t('待API抽取'),extracted:t('已生成人才资料'),ignored:t('已归类无关')}[String(x.analysis_state)]}</span><small>{time(x.received_at)}</small></div><h3>{x.subject||t('无主题')}</h3><p className="hint">{x.sender}</p><p className="talent-summary">{x.body}</p><p>{data.files.filter(f=>f.mail_id===x.id).length} {t('个附件')}</p><button className="ghost" onClick={()=>setSelected(x.id)}>{t('打开邮件原文 →')}</button>{x.conversation.length>1&&<details><summary>{x.conversation.length} {t('封往来邮件')}</summary>{x.conversation.map((mail:Row)=><p key={mail.id}><button className="ghost sm" onClick={()=>setSelected(mail.id)}>{mail.subject||t('无主题')} · {time(mail.received_at)}</button></p>)}</details>}</article>)}</div>
 {pager}{!matching.length&&<section className="card talent-empty"><h3>{t('还没有邮件')}</h3><p>{t('连接Gmail扫描范围后，来源邮件将保存在这里。每天09:00拉取新邮件，后台API抽取失败的可人工核对后重试。')}</p></section>}
 </>}
 {tab==='mail'&&m&&<DetailDialog onClose={()=>setSelected('')}><section className="card talent-detail"><div className="top"><h2>{m.subject||t('无主题')}</h2><button className="ghost sm" onClick={()=>setSelected('')}>{t('关闭邮件')}</button></div><p>{m.sender} · {time(m.received_at)}</p><p className="talent-body">{m.body}</p>{fileButtons(data.files.filter(f=>f.mail_id===m.id))}
 {String(m.body).includes('�')&&m.analysis_state!=='extracted'&&<button className="ghost" onClick={()=>a.setAct({
  title:t('修复邮件正文'),hint:t('请从 Gmail 原邮件复制完整正文。主题、附件和来源记录会保留。'),
  fields:[f('body',t('Gmail 原始正文'),{type:'area'})],run:v=>rpc('hr_repair_mail_body',{id:m.id,previous:m.body,body:v.body})
 })}>{t('修复邮件正文')}</button>}
 {!jobs?.localActions&&m.analysis_state==='pending'&&!hasCorruptBody(m)&&<button className="ghost" onClick={()=>portalExtract([m.id])}>{t('填写 Key 并抽取这封邮件')}</button>}
 {m.analysis_note&&<p className="msg">{m.analysis_note}</p>}{jobs?.manualExtract&&m.analysis_state!=='extracted'&&<button onClick={()=>a.setAct({
 title:t('确认抽取这封邮件'),
 hint:t('《{0}》的正文与可读取附件将交给后台配置的服务商。申请邮件抽取成功后可查看关联人才资料。', { 0: m.subject||t('无主题') }),
 fields:[],run:()=>hrRequest('/api/hr/mail-extract',{id:m.id})
})}>{m.extraction_error||m.analysis_state==='ignored'?t('重新抽取这封邮件'):t('抽取这封邮件')}</button>}{(m.extraction_error||m.analysis_state==='ignored')&&<div className="msg bad"><p>{m.extraction_error||t('已归类为非申请邮件；如判断有误可重新抽取。')}</p>{!jobs?.manualExtract&&jobs?.configured?.extract&&<button onClick={()=>a.run(()=>rpc('hr_retry_mail_extraction',{id:m.id}))}>{t('重新排队抽取')}</button>}</div>}<p className="hint">{t('后台程序通过配置的服务商提取正文与简历信息，保留原文证据并给出参考建议；不会自行决定录用或发信。')}</p>{m.related_talent_id&&<a className="btn" href={'#/recruit/'+m.related_talent_id}>{t('看申请人')}</a>}</section></DetailDialog>}
 {a.dialog}{editing!==undefined&&<TemplateEditor template={editing} files={data.files} onClose={()=>setEditing(undefined)} onSaved={reload}/>}</div>;
}
function TemplateEditor({template,files,onClose,onSaved}:{template:Row|null;files:Row[];onClose:()=>void;onSaved:()=>void}){
 const [name,setName]=useState(template?.name||''),[kind,setKind]=useState(template?.kind||'ra'),[body,setBody]=useState(template?.body||t('{{姓名}}同学，你好！\n请填写未来十天可参加线上面试的时段：\n{{时间收集链接}}\n如需联系，请扫描附件二维码。')),[ids,setIds]=useState<string[]>(template?.attachment_ids||[]),[localFiles,setLocalFiles]=useState<Row[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <dialog open className="talent-template-dialog"><form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await rpc('hr_save_invitation_template',{id:template?.id||null,data:{name,kind,body,attachment_ids:ids},revision:template?.revision||0});onSaved();onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><div className="top"><h3>{t('{0}邀约模板', { 0: template?t('编辑'):t('新建') })}</h3><button type="button" className="ghost sm" onClick={onClose}>{t('关闭')}</button></div><label className="field">{t('模板名称')}<input required value={name} onChange={e=>setName(e.target.value)}/></label><label className="field">{t('申请类别')}<select value={kind} onChange={e=>setKind(e.target.value)}>{kinds.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label><label className="field">{t('邮件正文')}<textarea required rows={8} value={body} onChange={e=>setBody(e.target.value)}/></label><p className="hint">{tn('可用 {0}、{1}。未写链接变量时，发送时会自动附加。', { 0: t('{{姓名}}'), 1: t('{{时间收集链接}}') })}</p><label className="field">{t('二维码图片附件（PNG / JPEG）')}<input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={async e=>{const file=e.target.files?.[0];if(!file)return;setBusy(true);try{const id=await uploadAttachment(file);setIds([...ids,id]);setLocalFiles([...localFiles,{id,filename:file.name}]);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}/></label>{ids.map(id=><div key={id} className="top"><span>{[...files,...localFiles].find(f=>f.id===id)?.filename||t('已上传图片')}</span><button type="button" className="ghost sm" onClick={()=>setIds(ids.filter(x=>x!==id))}>{t('移除')}</button></div>)}{error&&<p className="msg bad" role="alert">{error}</p>}<div className="acts"><button disabled={busy}>{busy?t('处理中…'):t('保存模板')}</button><button type="button" className="ghost" onClick={onClose}>{t('取消')}</button></div></form></dialog>;
}

function DetailDialog({children,onClose}:{children:ReactNode;onClose:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=ref.current;d?.showModal();const old=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{d?.close();document.body.style.overflow=old;};},[]);
 return <dialog ref={ref} className="talent-detail-dialog" aria-label={t('资料详情')} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>{children}</dialog>;
}
