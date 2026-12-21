import {mailAiDefaults,mailAiStorageKey,readMailAiSettings,resolveMailAiSettings,validateMailAiEntry,writeMailAiSettings,type MailAiProvider,type MailAiSettings} from './mail-ai-settings';
import { routeHash } from '../../bridge';
import {extractPortalMail,testPortalMailAi,type MailAiConfig} from './portal-extract';
import {InvitationDefaults, defaultInvitation, invitationEntry} from './InvitationDefaults';
import {ScreenedInvitations} from './ScreenedInvitations';
import {useState,useEffect,useRef,type ReactNode} from 'react';
import {useViews,rpc,type Me} from '../../api';
import {Loading,can} from '../../ui';
import {type Row,f,KIND,time,useActions} from './shared';
import {hrRequest} from './PersonalForm';
import {CollectionLinkDialog} from './CollectionLinkDialog';
import './talent.css';
import { t, tn } from '../../i18n';
const categories:[string,string][]=[['master_recommendation',t('硕士申请（含推免）')],['ra',t('RA申请')],['phd',t('博士 / 直博申请')],['ri',t('RI实习生申请')],['international',t('国际人才')],['other',t('其他申请')]];
const CATEGORY=Object.fromEntries(categories);
const kinds:[string,string][]=[['ra','RA'],['ri','RI'],['master',t('硕士')],['intern',t('本科科研实习')],['phd',t('博士 / 直博')]];
const states:Record<string,string>={screening:t('待人事筛选'),declined:t('筛选未通过'),invitation_queued:t('邀约待发送'),awaiting_slots:t('等待候选人时间'),recruiting:t('已进入招录')};
const recommendations:Record<string,string>={interview:t('建议进面'),decline:t('建议不进面'),uncertain:t('信息不足')};
const detailFields=[[t('姓名'),t('候选人明确提供的姓名，未知留空')],[t('人才分类'),t('硕士申请（含推免） / RA申请 / 博士申请 / RI实习生申请 / 国际人才 / 其他申请')],[t('申请岗位'),t('RA / RI / 硕士 / 博士，国际人才与其他申请可另行明确岗位')],[t('个人邮箱'),t('候选人邮箱；不直接以转发者邮箱代替')],[t('正文'),t('保留来源邮件正文与补充说明')],[t('简历附件'),t('PDF / DOCX 原件和来源关系')],[t('筛选建议'),t('模型建议、依据和原文证据；人事决定')]];
async function upload(file:File,mail_id?:string){if(file.size>8*1024*1024)throw Error(t('附件限8MB以内'));const base64=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=()=>fail(Error(t('附件读取失败')));r.readAsDataURL(file);});return rpc('hr_store_attachment',{data:{filename:file.name,mime:file.type||(/\.docx$/i.test(file.name)?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/pdf'),base64,mail_id}});}
async function openAttachment(id:string){const a=await rpc('hr_read_attachment',{id});if(!a)throw Error(t('附件不存在'));const b=Uint8Array.from(atob(a.base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([b],{type:a.mime}));const link=document.createElement('a');link.href=url;link.download=a.filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
export function Talent({me}:{me:Me}){return <TalentForUser key={me.id} me={me}/>;}
function TalentForUser({me}:{me:Me}){
 const {data,error,reload}=useViews<{talents:Row[];mails:Row[];files:Row[];recovery:Row[];templates:Row[];defaults:Row[];invitations:Row[]}>({talents:['hr_talent'],mails:['hr_mail'],files:['hr_mail_attachment'],recovery:['hr_mail_recovery_status'],templates:['hr_template'],defaults:['hr_invitation_default'],invitations:['hr_invitation']});
 const params=new URLSearchParams(routeHash().split('?')[1]||'');
 const [tab,setTab]=useState(params.get('tab')||'talent'),[selected,setSelected]=useState(params.get('case')||''),[search,setSearch]=useState(''),[filter,setFilter]=useState(''),[category,setCategory]=useState(''),[source,setSource]=useState(''),[jobs,setJobs]=useState<Row|null>(null),[jobError,setJobError]=useState(''),[schema,setSchema]=useState(''),[editing,setEditing]=useState<Row|null|undefined>(),[link,setLink]=useState('');
 const [sessionOnly,setSessionOnly]=useState(()=>{
  try{return window.sessionStorage.getItem(mailAiStorageKey(me.id))!==null;}
  catch{return false;}
 });
 const [draftSessionOnly,setDraftSessionOnly]=useState(sessionOnly);
 const [settings,setSettings]=useState<MailAiSettings>(()=>{
  try{return readMailAiSettings(sessionOnly?window.sessionStorage:window.localStorage,me.id);}
  catch{return {active:'deepseek',providers:{}};}
 });
 const [settingsOpen,setSettingsOpen]=useState(false);
 const [settingsError,setSettingsError]=useState('');
 const [settingsProvider,setSettingsProvider]=useState<MailAiProvider>(settings.active);
 const [settingsKey,setSettingsKey]=useState('');
 const [settingsModel,setSettingsModel]=useState('');
 const provider=settings.active;
 const [testing,setTesting]=useState(false);
 const [providerResult,setProviderResult]=useState('');
 const [providerError,setProviderError]=useState('');
 const keyInput=useRef<HTMLInputElement>(null);
 const [extractProgress,setExtractProgress]=useState('');
 const [hasRunExtraction,setHasRunExtraction]=useState(false);
 const [extractFailures,setExtractFailures]=useState<{id:string;subject:string;error:string}[]>([]);
 const providerName=provider==='deepseek'?'DeepSeek':'TokRouter';
 const [showGmailSetup,setShowGmailSetup]=useState(false);
 const [page,setPage]=useState(1),[completion,setCompletion]=useState('open');
 useEffect(()=>setPage(1),[tab,search,filter,category,source,completion]);
 const [syncing,setSyncing]=useState(false),[extracting,setExtracting]=useState(false),[batchResult,setBatchResult]=useState('');
 const aiBusy=testing||extracting;
 const entry=settings.providers[provider];
 const config:MailAiConfig|undefined=entry?{provider,...entry}:undefined;
 const aiConfigured=!!config;
 const hasActiveRecovery=!!data?.recovery?.some(item=>item.status!=='review');
 useEffect(()=>{
  if(!hasActiveRecovery)return;
  const timer=setInterval(reload,15000);
  return()=>clearInterval(timer);
 },[hasActiveRecovery,reload]);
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
 const action=(name:string,tv:Row|null,values:Row={})=>rpc('hr_talent_action',{action:name,id:tv?.id||null,data:values,revision:tv?.revision||0});
 const fields=(tv?:Row)=>[f('name',t('候选人姓名'),{value:tv?.name||'',required:false}),f('email',t('候选人邮箱'),{value:tv?.email||'',required:false}),f('category',t('人才分类'),{options:categories,value:tv?.category||'other'}),f('kind',t('申请岗位'),{options:kinds,value:tv?.kind||'',required:false}),f('school',t('院校 / 专业'),{value:tv?.profile?.school||'',required:false}),f('summary',t('资料摘要 / 线下来源说明'),{type:'area',required:false,value:tv?.profile?.summary||''})];
 const editTalent=(tv?:Row,mail?:Row)=>a.setAct({
  title:mail?t('从邮件人工登记'):tv?t('核对并补充人才资料'):t('新建人才'),
  hint:mail?t('从原文核对后填入已知信息。保存会关联这封邮件，并结束该邮件的待抽取状态。'):t('人才资料与在职人员档案分开。可以先保存不完整资料，筛选通过前须补全姓名、邮箱和申请类别。'),
  fields:fields(tv),
  run:async v=>{
   const details={name:v.name,email:v.email,kind:v.kind,category:v.category,profile:{...(tv?.profile||{}),school:v.school,summary:v.summary}};
   if(!mail)return action(tv?'save':'create',tv||null,details);
   const id=await rpc('hr_register_candidate_from_mail',{id:mail.id,data:details});
   setTab('talent');setSelected(id);
  }
 });
 const decide=(tv:Row,send:boolean)=>{
  const template=defaultInvitation(data.templates,data.defaults,tv.kind);
  if(send&&!template){
   setSelected('');setTab('templates');return;
  }
  a.setAct({
   title:send?t('确认发送面试邀约'):t('通过筛选，不发送邀约'),
   hint:send?t('收件人 {0}。使用岗位默认模板《{name}》。', { 0: tv.email||t('待补充'), name: template?.name }):t('通过后生成可转发的收集链接。'),
   fields:[],
   run:async()=>{
    if(template&&send){
     await rpc('hr_send_default_invitations',{candidates:[invitationEntry(tv,template)],base_url:location.origin,manual:true});
    }else{
     await action('approve_offline',tv,{base_url:location.origin});
     const r=await rpc('hr_talent_collection',{id:tv.id});
     setLink(location.origin+'/#/hr-form/'+r.token);
    }
   }
  });
 };

 const matchingRecords=tab==='talent'?data.talents.filter(x=>(completion==='all'||(completion==='done'?!!x.completed_at:!x.completed_at))&&(!filter||x.state===filter)&&(!category||x.category===category)&&(!source||x.source===source)&&(String(x.name)+x.email+JSON.stringify(x.profile)).toLowerCase().includes(search.toLowerCase())):data.mails.filter(x=>(x.subject+x.sender+x.body).toLowerCase().includes(search.toLowerCase()));
 const candidateByMail=new Map(data.talents.filter(tv=>tv.mail_id).map(tv=>[tv.mail_id,tv.id]));
 const conversations=new Map<string,Row[]>();
 for(const mail of matchingRecords){
  if(tab!=='mail')break;
  const candidate=mail.related_talent_id||candidateByMail.get(mail.id);
  const key=candidate?'candidate:'+candidate:'mail:'+(mail.conversation_key||mail.id);
  const group=conversations.get(key)||[];
  group.push(mail);
  conversations.set(key,group);
 }
 const matching:Row[]=tab==='mail'?Array.from(conversations.values(),group=>{
  group.sort((a,b)=>Date.parse(b.received_at)-Date.parse(a.received_at));
  return {...group[0],conversation:group};
 }):matchingRecords;
 const pages=Math.max(1,Math.ceil(matching.length/20)),currentPage=Math.min(page,pages),visible=matching.slice((currentPage-1)*20,currentPage*20);
 const pager=<nav className="talent-pagination" aria-label={t('列表分页')}><span>{matching.length?`${(currentPage-1)*20+1}–${Math.min(currentPage*20,matching.length)}`:'0'} / {matching.length} {tab==='mail'?t('组'):t('条')}</span><button className="ghost sm" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>{t('上一页')}</button><span>{currentPage} / {pages}</span><button className="ghost sm" disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>{t('下一页')}</button></nav>;
 const tv=data.talents.find(x=>x.id===selected),m=data.mails.find(x=>x.id===selected);
 const relatedTalent=m&&data.talents.find(x=>x.id===m.related_talent_id||x.mail_id===m.id);
 const linkedMails=tv?data.mails.filter(x=>x.related_talent_id===tv.id):[];

 const fileButtons=(files:Row[])=><div className="talent-files">{files.map(file=><button className="ghost sm" key={file.id} onClick={()=>a.run(()=>openAttachment(file.id))}>{file.mime==='application/pdf'?'PDF':t('附件')} · {file.filename} · {Math.ceil(file.bytes/1024)} KB ↓</button>)}</div>;
 const resetProviderStatus=()=>{setProviderResult('');setProviderError('');};
 const editSettings=(nextProvider:MailAiProvider)=>{
  resetProviderStatus();
  setSettingsProvider(nextProvider);setSettingsKey('');
  setSettingsModel(settings.providers[nextProvider]?.model||mailAiDefaults[nextProvider]);
  setDraftSessionOnly(sessionOnly);setSettingsError('');setSettingsOpen(true);
 };
 const saveSettings=(next:MailAiSettings)=>{
  try{
   const target=draftSessionOnly?window.sessionStorage:window.localStorage;
   const other=draftSessionOnly?window.localStorage:window.sessionStorage;
   writeMailAiSettings(target,me.id,next);
   other.removeItem(mailAiStorageKey(me.id));
   setSessionOnly(draftSessionOnly);
   setSettings(resolveMailAiSettings(next));setSettingsOpen(false);setSettingsError('');
   resetProviderStatus();
  }catch{
   setSettingsError(t('浏览器禁止保存本机配置，请允许此站点保存数据后重试。'));
  }
 };
 const testProvider=async()=>{
  if(aiBusy)return;
  if(!config){editSettings(provider);return;}
  setTesting(true);resetProviderStatus();
  try{
   const result=await testPortalMailAi(config);
   setProviderResult(t('{name} · {model} 测试通过，可以开始抽取',{name:providerName,model:result.model}));
  }catch(error){setProviderError((error as Error).message);}
  finally{setTesting(false);}
 };
 const portalExtract=async(mailIds:string[])=>{
  if(aiBusy)return;
  if(!config){
   setSelected('');editSettings(provider);
   requestAnimationFrame(()=>keyInput.current?.focus());
   return;
  }
  setExtracting(true);setBatchResult('');
  let processed=0;
  const failures:{id:string;subject:string;error:string}[]=[];
  try{
   for(const [index,id] of mailIds.entries()){
    const subject=data.mails.find(mail=>mail.id===id)?.subject||t('无主题');
    setExtractProgress(t('正在抽取第 {current}/{total} 封 · {subject}',{current:index+1,total:mailIds.length,subject}));
    try{
     await extractPortalMail(id,data.files.filter(file=>file.mail_id===id).map(file=>({id:file.id,mime:file.mime})),config);
     processed++;
    }catch(error){failures.push({id,subject,error:(error as Error).message});}
   }
   setExtractFailures(previous=>[...previous.filter(failure=>!mailIds.includes(failure.id)),...failures]);
   setHasRunExtraction(true);
   setBatchResult(t('抽取结束，已处理 {done} 封，失败 {failed} 封',{done:processed,failed:failures.length}));
   reload();
  }finally{setExtracting(false);setExtractProgress('');}
 };
 const pendingMails=data.mails.filter(mail=>mail.analysis_state==='pending');
 const hasCorruptBody=(mail:Row)=>(String(mail.body).match(/\uFFFD/g)??[]).length>=2;
 const readableMails=pendingMails.filter(mail=>!hasCorruptBody(mail));
 const recoveryByMail=new Map((data.recovery||[]).map(item=>[item.mail_id,item.status]));
 const recoveryActive=(id:string)=>{const status=recoveryByMail.get(id);return status==='queued'||status==='running';};
 const recoveryLabel=(status:string)=>status==='running'?t('Codex 补抽中'):status==='queued'?t('待 Codex 补抽'):t('待人事处理');
 const remainingFailures=extractFailures.filter(failure=>pendingMails.some(mail=>mail.id===failure.id));
 const failedIds=new Set(remainingFailures.map(failure=>failure.id));
 const hasQueuedFailures=remainingFailures.some(failure=>recoveryActive(failure.id));
 const pendingToExtract=readableMails.filter(mail=>!failedIds.has(mail.id)&&!recoveryByMail.has(mail.id));
 const pendingIds=pendingToExtract.slice(0,5).map(mail=>mail.id);
 const retryIds=readableMails.filter(mail=>recoveryByMail.get(mail.id)==='review'||(failedIds.has(mail.id)&&!recoveryByMail.has(mail.id))).slice(0,5).map(mail=>mail.id);
 const portalExtractAvailable=!jobs?.localActions||jobs.portalMailAiAvailable;
 const backgroundExtract=jobs?.manualExtract||jobs?.configured?.extract;
 const deliveryIssues=data.invitations.filter(item=>item.state==='failed'||item.state==='sending');
 const openMail=(id:string)=>{setTab('mail');setSelected(id);};
 const deliveryTalent=(item:Row)=>data.talents.find(x=>x.id===item.talent_id||(item.application_id&&x.application_id===item.application_id));
 const openDelivery=(item:Row)=>{
  const talent=deliveryTalent(item);
  if(talent){setTab('talent');setSelected(talent.id);}
 };
 const extractHint=pendingToExtract.length
  ? t('还有 {count} 封可抽取，每批最多 5 封。',{count:pendingToExtract.length})
  : retryIds.length
   ? t('失败邮件可单独重试。')
  : recoveryByMail.size
   ? t('可在下方查看补抽进度。')
  : pendingMails.length
   ? t('待处理邮件的正文有乱码。请打开邮件详情，先修复正文。')
   : t('当前没有待抽取的邮件。');
 return <div className="talent-page"><header className="talent-hero"><div><p className="eyebrow">PEOPLE PIPELINE</p><h2>{t('人才与邮件')}</h2><p>{t('先了解申请者，再开始面试。邮件有来源，资料有依据，每位新人才都有筛选待办。')}</p></div><button onClick={()=>editTalent()}>{t('＋ 新建人才')}</button></header>{a.error}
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
 <article className="mail-ai-card">
 <div className="mail-ai-heading">
  <div><b>{t('邮件资料抽取')}</b>
   {portalExtractAvailable&&<p>{providerName} · {aiConfigured?t('已配置'):t('未配置')}</p>}
  </div>
  {portalExtractAvailable&&<button type="button" className="ghost sm" aria-expanded={settingsOpen} aria-controls="mail-ai-settings"
   onClick={()=>settingsOpen?setSettingsOpen(false):editSettings(provider)}>{settingsOpen?t('收起设置'):t('抽取设置')}</button>}
 </div>
 {portalExtractAvailable&&settingsOpen&&<form id="mail-ai-settings" className="mail-ai-controls" onSubmit={event=>{
  event.preventDefault();
  const previous = settings.providers[settingsProvider];
  const replacement = validateMailAiEntry({apiKey:settingsKey.trim()||previous?.apiKey,model:settingsModel});
  if(!replacement)return setSettingsError(t('请核对所选平台的 Key 和模型 ID 格式。'));
  saveSettings({active:settingsProvider,providers:{...settings.providers,[settingsProvider]:replacement}});
 }}>
  <label className="field"><span>{t('抽取服务商')}</span><select value={settingsProvider} disabled={aiBusy} onChange={event=>editSettings(event.target.value==='tokrouter'?'tokrouter':'deepseek')}>
   <option value="deepseek">DeepSeek</option><option value="tokrouter">TokRouter</option>
  </select></label>
  <label className="field"><span>{settingsProvider==='deepseek'?'DeepSeek':'TokRouter'} Key</span>
   <input ref={keyInput} type="password" autoComplete="off" maxLength={512} value={settingsKey} disabled={aiBusy}
    placeholder={settings.providers[settingsProvider]?t('已保存，留空则保留'):undefined}
    onChange={event=>{setSettingsKey(event.target.value);setSettingsError('');}}/></label>
  <label className="field"><span>{t('模型 ID')}</span><input value={settingsModel} maxLength={160} disabled={aiBusy}
   onChange={event=>{setSettingsModel(event.target.value);setSettingsError('');}}/></label>
  <label className="field check"><input type="checkbox" checked={draftSessionOnly} disabled={aiBusy}
   onChange={event=>setDraftSessionOnly(event.target.checked)}/><span>{t('全部配置仅保留在当前标签页会话')}</span></label>
  <p className="hint">{t('浏览器保存的 Key 未加密。共用设备可选择仅本次会话保存，离开时关闭标签页。')}</p>
  {settingsError&&<p role="alert" className="msg bad">{settingsError}</p>}
  <div className="acts">
   <button type="submit" className="sm" disabled={aiBusy}>{t('保存设置')}</button>
   {settings.providers[settingsProvider]&&<button type="button" className="ghost sm" disabled={aiBusy}
    onClick={()=>{const next={...settings.providers};delete next[settingsProvider];saveSettings({...settings,providers:next});}}>{t('删除本机 Key')}</button>}
  </div>
 </form>}
 {portalExtractAvailable&&<div className="acts mail-ai-actions">
   <button type="button" className="sm" disabled={aiBusy||!pendingIds.length} onClick={()=>void portalExtract(pendingIds)}>
    {extractProgress?t('正在抽取…'):!aiConfigured?t('配置后抽取'):hasRunExtraction?t('继续抽取（{count}）',{count:pendingIds.length}):t('开始抽取（{count}）',{count:pendingIds.length})}
   </button>
   {retryIds.length>0&&<button type="button" className="ghost sm" disabled={!aiConfigured||aiBusy} onClick={()=>void portalExtract(retryIds)}>{t('重试失败邮件（{count}）',{count:retryIds.length})}</button>}
   {settingsOpen&&<button type="button" className="ghost sm" disabled={!aiConfigured||aiBusy} onClick={()=>void testProvider()}>{testing?t('正在测试…'):t('测试已保存配置')}</button>}
 </div>}
 {portalExtractAvailable&&aiConfigured&&<p className="hint">{t('抽取时，邮件正文和可读取的附件文字会发送给 {name}。',{name:providerName})}</p>}
 {providerResult&&<p role="status">{providerResult}</p>}
 {providerError&&<p className="msg bad" role="alert">{providerError}</p>}
 <p role="status">{extractProgress||(extracting?t('正在抽取…'):batchResult||extractHint)}</p>
 {batchResult&&!aiBusy&&<p className="hint">{extractHint}</p>}
 {remainingFailures.length>0&&<>
  <ul className="msg bad" aria-label={t('抽取失败的邮件')}>{remainingFailures.map(failure=><li key={failure.id}>{failure.subject} · {failure.error}</li>)}</ul>
  {hasQueuedFailures&&<p className="hint">{t('失败邮件可由 Codex 补抽。')} <a href="#/agent">{t('设置智能体接入')}</a></p>}
 </>}
 {backgroundExtract&&<button className="ghost sm" disabled={aiBusy} onClick={()=>a.setAct({
  title:t('确认批量抽取'),hint:t('本批最多处理 5 封待抽取邮件，未匹配的邮件正文与可读取附件将交给后台配置的服务商。'),fields:[],
  run:async()=>{setExtracting(true);try{
   if(jobs?.manualExtract){const result=await hrRequest('/api/hr/mail-extract-batch',{});setBatchResult(t('本批已处理 {processed} 封，失败 {failed} 封', { processed: result.processed, failed: result.failed }));}
   else{await rpc('hr_queue_mail_job',{kind:'extract'});setBatchResult(t('已加入抽取队列'));}
  }finally{setExtracting(false);}}
 })}>{t('使用后台配置批量抽取')}</button>}</article></div></section>
 <details className="card" id="hr-fallback">
  <summary>{t('异常处理与备用入口')}</summary>
  <p role="status">{jobError||(!jobs?t('正在读取同步状态'):jobs.configured?.sync?t('邮件同步已连接'):t('邮件同步未连接，可先人工登记。'))}</p>
  <div className="acts">
   <button type="button" className="ghost sm" onClick={()=>editTalent()}>{t('人工登记人才')}</button>
   <a className="btn ghost sm" href="#/agent">{t('智能体接入')}</a>
   <a className="btn ghost sm" href="#/hire/interview">{t('面试办理')}</a>
   <a className="btn ghost sm" href="#/onboard">{t('入职办理')}</a>
  </div>
  <h3>{t('补抽和人工处理（{count}）',{count:recoveryByMail.size})}</h3>
  {recoveryByMail.size===0?<p className="hint">{t('当前没有邮件抽取异常。')}</p>:<ul>{pendingMails.filter(mail=>recoveryByMail.has(mail.id)).map(mail=><li key={mail.id}>
   <button type="button" className="ghost sm" onClick={()=>openMail(mail.id)}>{mail.subject||t('无主题')}</button>
   <span> · {recoveryLabel(recoveryByMail.get(mail.id))}</span>
  </li>)}</ul>}
  <h3>{t('投递待核对（{count}）',{count:deliveryIssues.length})}</h3>
  {deliveryIssues.length===0?<p className="hint">{t('当前没有待核对的投递。')}</p>:<ul>{deliveryIssues.map(item=><li key={item.id}>
   {deliveryTalent(item)
    ?<button type="button" className="ghost sm" onClick={()=>openDelivery(item)}>{item.subject||t('打开投递记录')}</button>
    :item.application_id?<a href={'#/hire/interview?case='+item.application_id}>{item.subject||t('打开面试办理')}</a>:<span>{item.subject||t('无主题')}</span>}
   <span> · {item.state==='failed'?t('失败，先核对发件箱'):t('发送中，超时后才可核对')}</span>
  </li>)}</ul>}
 </details>
 <div className="talent-library-stack"><section className={'talent-library '+(tab==='talent'?'selected':'')}><button className="talent-library-open" onClick={()=>{setTab('talent');setSelected('');}}><span className="talent-symbol">{t('人')}</span><span><b>{t('人才库')}</b><small>{t('API 抽取与人工创建 · 人事确认筛选')}</small></span><strong>{data.talents.length}<small>{t('份档案')}</small></strong></button><div className="talent-library-foot"><span>{data.talents.filter(x=>x.state==='screening'&&!x.completed_at).length} {t('份等待筛选')}</span><button className="ghost sm" onClick={()=>setSchema(schema==='talent'?'':'talent')}>{t('查看字段')}</button><button className="ghost sm" onClick={()=>{setTab('talent');setSelected('');}}>{t('打开人才库 →')}</button></div></section>
 <section className={'talent-library '+(tab==='mail'?'selected':'')}><button className="talent-library-open" onClick={()=>{setTab('mail');setSelected('');}}><span className="talent-symbol">{t('邮')}</span><span><b>{t('邮件库')}</b><small>{t('Gmail 来源邮件 · 正文与简历原件')}</small></span><strong>{data.mails.length}<small>{t('封邮件')}</small></strong></button><div className="talent-library-foot"><span>{data.mails.filter(x=>x.analysis_state==='pending').length} {t('封等待API抽取')}</span><button className="ghost sm" onClick={()=>setSchema(schema==='mail'?'':'mail')}>{t('查看字段')}</button><button className="ghost sm" onClick={()=>{setTab('mail');setSelected('');}}>{t('打开邮件库 →')}</button></div></section></div>
 {schema&&<section className="card talent-schema"><div className="top"><h3>{schema==='mail'?t('邮件库'):t('人才库')}{t('字段')}</h3><button className="ghost sm" onClick={()=>setSchema('')}>{t('收起')}</button></div><dl>{(schema==='talent'?detailFields:[[t('邮件标识'),t('Message-ID，用于重复扫描去重')],[t('发件人与主题'),t('保留原始发件人与邮件主题')],[t('正文'),t('纯文本；HTML邮件转换为文本')],[t('附件'),t('简历原件、文件名、类型、大小')],[t('识别状态'),t('待识别 / 已生成资料 / 无关邮件')],[t('关联资料'),t('关联人才记录；补充材料保留来源')]]).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>}
 <div className="tabs">{[['talent',t('人才资料')],['screening',t('筛选名单')],['mail',t('来源邮件')],['templates',t('邀约模板')]].map(([key,title])=><button key={key} className={tab===key?'on':''} onClick={()=>{setTab(key);setSelected('');setSearch('');}}>{title}</button>)}</div>
 {tab==='screening'?<ScreenedInvitations talents={data.talents} templates={data.templates} defaults={data.defaults} onOpen={setSelected} onUpdated={reload} onConfigure={()=>setTab('templates')}/>:tab==='templates'?<section><InvitationDefaults kinds={kinds} templates={data.templates} defaults={data.defaults} onSaved={reload}/><div className="top"><h3>{t('邀约模板')}</h3><button onClick={()=>setEditing(null)}>{t('＋ 新建模板')}</button></div><p className="hint">{t('模板支持姓名、专用选时链接和二维码图片附件。发送时保留快照，修改模板不会改变已排队邮件。')}</p><div className="talent-grid">{data.templates.map(x=><article className="card" key={x.id}><div className="top"><span className="talent-tag">{KIND[x.kind]} · V{x.revision+1}</span><button className="ghost sm" onClick={()=>setEditing(x)}>{t('编辑模板')}</button></div><h3>{x.name}</h3><p className="talent-body">{x.body}</p>{fileButtons(data.files.filter(f=>(x.attachment_ids||[]).includes(f.id)))}</article>)}</div></section>:<>
 <div className="talent-filter">{tab==='talent'&&<select aria-label={t('完成状态')} value={completion} onChange={e=>setCompletion(e.target.value)}><option value="open">{t('未完成')}</option><option value="done">{t('已完成')}</option><option value="all">{t('全部记录')}</option></select>}<input aria-label={t('搜索人才或邮件')} placeholder={tab==='talent'?t('搜索姓名、邮箱、院校…'):t('搜索主题、发件人、正文…')} value={search} onChange={e=>setSearch(e.target.value)}/>{tab==='talent'&&<select aria-label={t('筛选人才状态')} value={filter} onChange={e=>setFilter(e.target.value)}><option value="">{t('全部状态')}</option>{Object.entries(states).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>}{tab==='talent'&&<select aria-label={t('筛选资料来源')} value={source} onChange={e=>setSource(e.target.value)}><option value="">{t('全部来源')}</option><option value="api">{t('API 入库')}</option><option value="agent">{t('智能体入库')}</option><option value="manual">{t('人工创建')}</option><option value="import">{t('历史导入')}</option></select>}{tab==='talent'&&<select aria-label={t('筛选人才分类')} value={category} onChange={e=>setCategory(e.target.value)}><option value="">{t('全部申请分类')}</option>{categories.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>}<button className="ghost" onClick={reload}>{t('刷新')}</button></div>
 {pager}{tab==='talent'?<div className="talent-grid">{visible.map(x=><article key={x.id} className={'card talent-record '+(selected===x.id?'selected':'')}><div className="top"><span className="talent-tag">{CATEGORY[x.category]||t('其他申请')} · {KIND[x.kind]||t('岗位待补充')}</span><span>{states[x.state]}</span></div><h3>{x.name||t('姓名待核对')}{x.completed_at&&<small> {t('· 已完成')}</small>}</h3><p>{x.profile.school||t('院校待补充')}</p><p className="hint">{x.email||t('邮箱待核对')} · {{agent:t('智能体入库'),api:t('API抽取'),import:t('历史导入'),manual:t('人工创建')}[String(x.source)]||t('来源待核对')}</p><p className="talent-summary">{x.profile.summary||x.reason||t('待核对正文和简历材料')}</p>{x.recommendation&&<span className="talent-suggestion">{recommendations[x.recommendation]} {t('· 仅供人事参考')}</span>}<button className="ghost" onClick={()=>setSelected(x.id)}>{t('查看资料与筛选 →')}</button></article>)}</div>:<div className="talent-grid">{visible.map(x=><article key={x.id} className="card talent-record"><div className="top"><span className="talent-tag">{{pending:t('待API抽取'),extracted:t('已生成人才资料'),ignored:t('已归类无关')}[String(x.analysis_state)]}</span><small>{time(x.received_at)}</small></div><h3>{x.subject||t('无主题')}</h3><p className="hint">{x.sender}</p><p className="talent-summary">{x.body}</p><p>{data.files.filter(f=>f.mail_id===x.id).length} {t('个附件')}</p><button className="ghost" onClick={()=>setSelected(x.id)}>{t('打开邮件原文 →')}</button>{x.conversation.length>1&&<details><summary>{x.conversation.length} {t('封往来邮件')}</summary>{x.conversation.map((mail:Row)=><p key={mail.id}><button className="ghost sm" onClick={()=>setSelected(mail.id)}>{mail.subject||t('无主题')} · {time(mail.received_at)}</button></p>)}</details>}</article>)}</div>}
 {pager}{!matching.length&&<section className="card talent-empty"><h3>{tab==='talent'?t('还没有人才资料'):t('还没有邮件')}</h3><p>{tab==='talent'?t('可以创建线下人才；邮件经后台API抽取后，也会在这里生成资料与筛选待办。'):t('连接Gmail扫描范围后，来源邮件将保存在这里。每天09:00拉取新邮件，后台API抽取失败的可人工核对后重试。')}</p></section>}
 </>}
 {(tab==='talent'||tab==='screening')&&tv&&<DetailDialog onClose={()=>setSelected('')}><section className="card talent-detail"><div className="top"><div><p className="eyebrow">CANDIDATE RECORD</p><h2>{tv.name||t('姓名待核对')}</h2></div><button className="ghost sm" onClick={()=>setSelected('')}>{t('关闭资料')}</button></div><p>{CATEGORY[tv.category]} · {KIND[tv.kind]} · {tv.email} · {tv.application_closed_at?t('面试已关闭'):states[tv.state]}</p><div className="acts"><button className="ghost" onClick={()=>a.setAct({title:tv.completed_at?t('恢复人才记录'):t('标记已完成'),hint:t('此标记仅归档人才资料；不代表录用，也不会结束正在办理的邀约、招录或入职。可在已完成列表恢复。'),fields:[],run:async()=>{await rpc('hr_complete_talent',{id:tv.id,completed:!tv.completed_at,revision:tv.revision});if(!tv.completed_at)setSelected('');}})}>{tv.completed_at?t('恢复为未完成'):t('标记已完成')}</button></div>{!tv.completed_at&&tv.state==='screening'&&<div className="acts"><button onClick={()=>decide(tv,true)}>{t('通过筛选并发送邀约')}</button><button className="ghost" onClick={()=>decide(tv,false)}>{t('通过筛选，不发邀约')}</button><button className="ghost" onClick={()=>editTalent(tv)}>{t('核对 / 补充资料')}</button><button className="ghost" onClick={()=>a.setAct({title:t('确认筛选不通过'),hint:t('这是人事决定，不会由模型建议自动执行，也不会自动向候选人发拒绝信。'),fields:[],run:()=>action('decline',tv)})}>{t('筛选不通过')}</button></div>}
 <div className="talent-evidence"><h3>{t('材料抽取参考建议')}</h3><b>{recommendations[tv.recommendation]||t('未提供抽取建议')}</b><p>{tv.reason||t('人工创建的资料，可直接核对后筛选。')}</p><small>{tv.model?t('来源：{model}', { model: tv.model }):''}</small>{(tv.evidence||[]).map((e:Row,i:number)=><blockquote key={i}>{e.field||t('材料依据')}{t('：')}{e.quote||e.text||JSON.stringify(e)}</blockquote>)}</div><h3>{t('资料摘要')}</h3><p className="talent-body">{tv.profile.summary||t('暂无摘要')}</p><dl className="talent-evidence"><dt>{t('院校 / 专业')}</dt><dd>{tv.profile.school||t('材料未提供，请核对简历')}</dd><dt>{t('教育经历')}</dt><dd style={{whiteSpace:'pre-wrap'}}>{tv.profile.education?(Array.isArray(tv.profile.education)?tv.profile.education:[tv.profile.education]).map((e:Row|string,i:number)=><p key={i}>{typeof e==='string'?e:[e.school||e.university||e.institution,e.major,e.degree,e.expected_graduation?t('预计毕业 {expected_graduation}', { expected_graduation: e.expected_graduation }):''].filter(Boolean).join(' · ')}</p>):t('教育经历待核对')}</dd></dl>{(tv.profile.extraction_warnings||[]).map((w:string)=><p className="msg" key={w}>{w}</p>)}<h3>{t('简历及其他材料')}</h3>{fileButtons(data.files.filter(f=>f.mail_id&&f.mail_id===tv.mail_id||(tv.profile.attachment_ids||[]).includes(f.id)))}<label className="talent-upload">{t('补充简历附件')}<input type="file" accept=".pdf,.docx,.txt" disabled={tv.state!=='screening'} onChange={e=>{const file=e.target.files?.[0];if(file)a.run(async()=>{const id=await upload(file,tv.mail_id||undefined);if(!tv.mail_id)await action('save',tv,{name:tv.name,email:tv.email,kind:tv.kind,profile:{...tv.profile,attachment_ids:[...(tv.profile.attachment_ids||[]),id]}});});}}/></label>
 {linkedMails.length>0&&<section><h3>{tn('同一候选人的邮件 · {length} 封补充来信', { length: linkedMails.length })}</h3>{linkedMails.map(mail=><details key={mail.id}><summary>{mail.subject||t('无主题')} · {time(mail.received_at)}</summary><p className="talent-body">{mail.body}</p>{fileButtons(data.files.filter(f=>f.mail_id===mail.id))}</details>)}</section>}{tv.mail_body&&<details open><summary>{t('来源邮件正文 ·')} {tv.subject}</summary><p className="talent-body">{tv.mail_body}</p></details>}
 {tv.state==='awaiting_slots'&&<div className="msg"><p>{t('等待候选人提交方向与十天可用时间。提交后系统自动通知博士一，无需另行转入招录。')}</p><button className="ghost" onClick={()=>a.setAct({title:t('重新生成时间收集链接'),hint:t('原链接将立即失效。若已发邮件，请将新链接重新提供给候选人。'),fields:[],run:async()=>{const r=await rpc('hr_talent_collection',{id:tv.id});setLink(location.origin+'/#/hr-form/'+r.token);}})}>{t('重新生成时间收集链接')}</button></div>}
 {tv.state==='invitation_queued'&&<button className="ghost" onClick={()=>a.setAct({title:t('取消邀约并重新核对'),hint:t('请先核对收件箱与投递记录，避免重复发信。取消会作废原收集链接，恢复待筛选状态；发送中的邮件暂不可取消。'),fields:[],run:()=>action('cancel_invitation',tv)})}>{t('核对后取消 / 重新安排邀约')}</button>}
 {['invitation_queued','awaiting_slots'].includes(tv.state)&&tv.application_id&&<button className="ghost" onClick={()=>a.setAct({
  title:t('确认关闭面试流程'),hint:t('选时链接会失效，待发送邀约和待办会取消。'),
  fields:[f('note',t('关闭原因（选填）'),{type:'area',required:false})],
  run:v=>rpc('hr_close_interview',{id:tv.application_id,revision:tv.application_revision,note:v.note})
 })}>{t('关闭面试流程')}</button>}
 {tv.state==='recruiting'&&<a className="btn" href={'#/hire/interview?case='+tv.application_id}>{t('查看招录流程 →')}</a>}
 {data.invitations.filter(x=>(tv.application_id&&x.application_id===tv.application_id)||x.talent_id===tv.id).map(x=><details className="talent-outgoing" key={x.id}><summary>{tn((({result:'结果通知 · {0} ·',schedule:'面试时间通知 · {0} ·'} as Record<string,string>)[String(x.purpose)])||'邀约记录 · {0} ·', { 0: {queued:t('待发送'),sending:t('发送中'),sent:t('邮件服务已接受'),failed:t('失败，须核对'),cancelled:t('已取消')}[String(x.state)] })} {x.recipient}</summary><p className="talent-body">{x.body}</p><p>{x.note}</p>{(x.purpose??'invite')!=='invite'&&x.state==='failed'&&!data.invitations.some(i=>i.resend_of===x.id)&&<><button className="ghost" onClick={()=>a.setAct({
  title:t('确认重新发送'),
  hint:t('将向 {recipient} 再发送《{subject}》，沿用原正文。请先核对发件箱，避免重复通知。', { recipient: x.recipient, subject: x.subject }),
  fields:[],
  run:()=>rpc('hr_resend_invitation',{id:x.id,confirmed:true})
 })}>{t('重新发送')}</button><button className="ghost" onClick={()=>a.setAct({title:t('核对后取消'),fields:[],run:()=>rpc('hr_cancel_invitation',{id:x.id,note:t('人事核对发件箱后取消')})})}>{t('核对后取消')}</button></>}{(x.purpose??'invite')==='invite'&&['sent','failed'].includes(x.state) && ['invitation_queued','awaiting_slots'].includes(tv.state) &&
 !data.invitations.some(i=>i.resend_of===x.id || i.application_id===x.application_id && (i.purpose??'invite')==='invite' && ['queued','sending'].includes(i.state)) &&
 <button className="ghost" onClick={()=>a.setAct({
  title:t('确认重新发送邀约'),
  hint:t('将向 {recipient} 再发送《{subject}》，沿用原正文、附件和选时链接。请先核对发件箱，避免重复通知。', { recipient: x.recipient, subject: x.subject }),
  fields:[],
  run:()=>rpc('hr_resend_invitation',{id:x.id,confirmed:true})
 })}>{t('重新发送')}</button>}{x.state==='sending'&&<button className="ghost" onClick={()=>a.setAct({title:t('核对中断的邮件发送'),hint:t('仅在发送超过30分钟后使用。请先查看Gmail发件箱，确认这封邮件是否已发出；系统不会自动重发。'),fields:[f('delivered',t('投递记录核对结果'),{options:[['true',t('已在发件箱确认发出')],['false',t('核对后标为未确认送达')]]} )],run:v=>rpc('hr_reconcile_invitation',{id:x.id,delivered:v.delivered==='true'})})}>{t('核对发送状态')}</button>}{fileButtons(data.files.filter(f=>(x.attachment_ids||[]).includes(f.id)))}</details>)}</section></DetailDialog>}
 {tab==='mail'&&m&&<DetailDialog onClose={()=>setSelected('')}><section className="card talent-detail"><div className="top"><h2>{m.subject||t('无主题')}</h2><button className="ghost sm" onClick={()=>setSelected('')}>{t('关闭邮件')}</button></div><p>{m.sender} · {time(m.received_at)}</p><p className="talent-body">{m.body}</p>{fileButtons(data.files.filter(f=>f.mail_id===m.id))}
 {String(m.body).includes('�')&&m.analysis_state!=='extracted'&&<button className="ghost" onClick={()=>a.setAct({
  title:t('修复邮件正文'),hint:t('请从 Gmail 原邮件复制完整正文。主题、附件和来源记录会保留。'),
  fields:[f('body',t('Gmail 原始正文'),{type:'area'})],run:v=>rpc('hr_repair_mail_body',{id:m.id,previous:m.body,body:v.body})
 })}>{t('修复邮件正文')}</button>}
 {m.analysis_state==='pending'&&!relatedTalent&&<button type="button" className="ghost" onClick={()=>editTalent(undefined,m)}>{t('从邮件人工登记')}</button>}
 {recoveryByMail.has(m.id)&&<p role="status">{recoveryLabel(recoveryByMail.get(m.id))}</p>}
 {m.analysis_state==='pending'&&remainingFailures.filter(failure=>failure.id===m.id&&failure.error!==m.extraction_error).map(failure=><p key={failure.id} className="msg bad" role="alert">{failure.error}</p>)}
 {portalExtractAvailable&&m.analysis_state==='pending'&&!hasCorruptBody(m)&&!recoveryActive(m.id)&&<>
  <button className="ghost" disabled={aiBusy} onClick={()=>void portalExtract([m.id])}>{aiConfigured?t('抽取这封邮件'):t('前往填写抽取 Key')}</button>
  {aiConfigured&&<p className="hint">{t('点击抽取后，正文及可读取的附件文字将发送给 {name}。',{name:providerName})}</p>}
  {extractProgress&&<p role="status">{extractProgress}</p>}
 </>}
 {m.analysis_note&&<p className="msg">{m.analysis_note}</p>}{jobs?.manualExtract&&m.analysis_state!=='extracted'&&!recoveryActive(m.id)&&<button onClick={()=>a.setAct({
 title:t('确认抽取这封邮件'),
 hint:t('《{0}》的正文与可读取附件将交给后台配置的服务商。申请邮件抽取成功后可查看关联人才资料。', { 0: m.subject||t('无主题') }),
 fields:[],run:()=>hrRequest('/api/hr/mail-extract',{id:m.id})
})}>{m.extraction_error||m.analysis_state==='ignored'?t('重新抽取这封邮件'):t('抽取这封邮件')}</button>}{(m.extraction_error||m.analysis_state==='ignored')&&<div className="msg bad"><p>{m.extraction_error||t('已归类为非申请邮件；如判断有误可重新抽取。')}</p>{!jobs?.manualExtract&&jobs?.configured?.extract&&!recoveryActive(m.id)&&<button onClick={()=>a.run(()=>rpc('hr_retry_mail_extraction',{id:m.id}))}>{t('重新排队抽取')}</button>}</div>}<p className="hint">{t('后台程序通过配置的服务商提取正文与简历信息，保留原文证据并给出参考建议；不会自行决定录用或发信。')}</p>{relatedTalent&&<button onClick={()=>{setTab('talent');setSelected(relatedTalent.id);}}>{t('查看关联人才资料')}</button>}</section></DetailDialog>}
 {a.dialog}{editing!==undefined&&<TemplateEditor template={editing} files={data.files} onClose={()=>setEditing(undefined)} onSaved={reload}/>} {link&&<CollectionLinkDialog link={link} onClose={()=>setLink('')}/>}</div>;
}
function TemplateEditor({template,files,onClose,onSaved}:{template:Row|null;files:Row[];onClose:()=>void;onSaved:()=>void}){
 const [name,setName]=useState(template?.name||''),[kind,setKind]=useState(template?.kind||'ra'),[body,setBody]=useState(template?.body||t('{{姓名}}同学，你好！\n请填写未来十天可参加线上面试的时段：\n{{时间收集链接}}\n如需联系，请扫描附件二维码。')),[ids,setIds]=useState<string[]>(template?.attachment_ids||[]),[localFiles,setLocalFiles]=useState<Row[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <dialog open className="talent-template-dialog"><form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await rpc('hr_save_invitation_template',{id:template?.id||null,data:{name,kind,body,attachment_ids:ids},revision:template?.revision||0});onSaved();onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><div className="top"><h3>{t('{0}邀约模板', { 0: template?t('编辑'):t('新建') })}</h3><button type="button" className="ghost sm" onClick={onClose}>{t('关闭')}</button></div><label className="field">{t('模板名称')}<input required value={name} onChange={e=>setName(e.target.value)}/></label><label className="field">{t('申请类别')}<select value={kind} onChange={e=>setKind(e.target.value)}>{kinds.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label><label className="field">{t('邮件正文')}<textarea required rows={8} value={body} onChange={e=>setBody(e.target.value)}/></label><p className="hint">{tn('可用 {0}、{1}。未写链接变量时，发送时会自动附加。', { 0: t('{{姓名}}'), 1: t('{{时间收集链接}}') })}</p><label className="field">{t('二维码图片附件（PNG / JPEG）')}<input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={async e=>{const file=e.target.files?.[0];if(!file)return;setBusy(true);try{const id=await upload(file);setIds([...ids,id]);setLocalFiles([...localFiles,{id,filename:file.name}]);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}/></label>{ids.map(id=><div key={id} className="top"><span>{[...files,...localFiles].find(f=>f.id===id)?.filename||t('已上传图片')}</span><button type="button" className="ghost sm" onClick={()=>setIds(ids.filter(x=>x!==id))}>{t('移除')}</button></div>)}{error&&<p className="msg bad" role="alert">{error}</p>}<div className="acts"><button disabled={busy}>{busy?t('处理中…'):t('保存模板')}</button><button type="button" className="ghost" onClick={onClose}>{t('取消')}</button></div></form></dialog>;
}

function DetailDialog({children,onClose}:{children:ReactNode;onClose:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=ref.current;d?.showModal();const old=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{d?.close();document.body.style.overflow=old;};},[]);
 return <dialog ref={ref} className="talent-detail-dialog" aria-label={t('资料详情')} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>{children}</dialog>;
}
