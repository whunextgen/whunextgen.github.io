import {InvitationDefaults} from './InvitationDefaults';
import {useState,useEffect,useRef} from 'react';
import {useViews,rpc,type Me} from '../../api';
import {can} from '../../base';
import {Button,Card,Empty,Foot,FormSheet,Input,Labeled,Loading,MoreRow,Note,SearchBox,SectionHead,SelectBox,Tag,Textarea} from '../../native/kit';
import {Pane} from '../../native/pane';
import {FilePick} from '../../native/filePick';
import {AddIcon,BackIcon,CloseIcon,DownloadIcon,NextIcon} from '../../native/icons';
import {type Row,f,KIND,time,useActions} from './shared';
import {hrRequest} from './PersonalForm';
import { t, tn } from '../../i18n';
const kinds:[string,string][]=[['ra','RA'],['ri','RI'],['master',t('硕士')],['intern',t('本科科研实习')],['phd',t('博士 / 直博')]];
export async function uploadAttachment(file:File,mail_id?:string){if(file.size>8*1024*1024)throw Error(t('附件限8MB以内'));const base64=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=()=>fail(Error(t('附件读取失败')));r.readAsDataURL(file);});return rpc('hr_store_attachment',{data:{filename:file.name,mime:file.type||(/\.docx$/i.test(file.name)?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/pdf'),base64,mail_id}});}
export async function openAttachment(id:string){const a=await rpc('hr_read_attachment',{id});if(!a)throw Error(t('附件不存在'));const b=Uint8Array.from(atob(a.base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([b],{type:a.mime}));const link=document.createElement('a');link.href=url;link.download=a.filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
// 设置 › 招聘：邮件拉取、邮件库（每封算申请、回信还是其他，可以改）、邀约模板。申请人本身在「人员 › 招聘」
const SORT:Record<string,string>={apply:t('申请'),reply:t('回信'),other:t('其他')};
export function MailSettings({me}:{me:Me}){
 const {data,error,reload}=useViews<{mails:Row[];files:Row[];templates:Row[];defaults:Row[];own:Row[]}>({own:['hr_own_email'],mails:['hr_mail'],files:['hr_mail_attachment'],templates:['hr_template'],defaults:['hr_invitation_default']});
 const [selected,setSelected]=useState(''),[search,setSearch]=useState(''),[jobs,setJobs]=useState<Row|null>(null),[jobError,setJobError]=useState(''),[editing,setEditing]=useState<Row|null|undefined>();
 const [showGmailSetup,setShowGmailSetup]=useState(false);
 const [page,setPage]=useState(1),[only,setOnly]=useState('');
 useEffect(()=>setPage(1),[search,only]);
 const [syncing,setSyncing]=useState(false);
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
 if(!can(me,'hr.manage'))return <Empty>{t('此页仅向有人事办理权限的经办开放。本人待办请从任务管理办理。')}</Empty>;
 const matchingRecords=data.mails.filter(x=>(!only||x.kind===only)&&(x.subject+x.sender+x.body).toLowerCase().includes(search.toLowerCase()));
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
 const pager=<nav className="flex flex-wrap items-center gap-2 text-sub text-muted-foreground tabular-nums" aria-label={t('列表分页')}><span className="mr-auto">{matching.length?`${(currentPage-1)*20+1}–${Math.min(currentPage*20,matching.length)}`:'0'} / {matching.length} {t('组')}</span><Button size="sm" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}><BackIcon aria-hidden/>{t('上一页')}</Button><span>{currentPage} / {pages}</span><Button size="sm" disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>{t('下一页')}<NextIcon aria-hidden/></Button></nav>;
 const m=data.mails.find(x=>x.id===selected);

 const fileButtons=(files:Row[])=>files.length>0&&<div className="flex flex-wrap gap-2">{files.map(file=><Button size="sm" className="h-auto min-h-7 max-w-full whitespace-normal break-all" key={file.id} onClick={()=>a.run(()=>openAttachment(file.id))}><DownloadIcon aria-hidden/>{file.mime==='application/pdf'?'PDF':t('附件')} · {file.filename} · {Math.ceil(file.bytes/1024)} KB</Button>)}</div>;
 const setKind=(mail:Row,kind:'apply'|'other')=>a.setAct({
  title:kind==='apply'?t('这封信是申请？'):t('这封信不是申请？'),
  hint:kind==='apply'?t('按这封信建一位申请人，进「待处理」。同一组往来以后的信也照此算。'):t('按这封信建的申请人一起去掉；已经改过他资料的，记为不录用，不发信。同一组往来以后的信也不再算申请。'),
  fields:[],run:()=>rpc('hr_mail_set_kind',{id:mail.id,kind}).then(()=>setSelected(''))
 });
 const job=jobs?.jobs?.find((x:Row)=>x.id==='sync');
 const state=syncing?t('正在提交…'):job?.state==='running'?t('进行中…'):job?.requested_at?(jobs?.gmailPolling?t('已排队，Google 脚本每 5 分钟检查一次'):t('已排队，等待邮件同步服务领取')):job?.state==='failed'?t('同步未完成'):job?.state==='succeeded'?t('已完成 · 新增 {0} 封', { 0: job.result?.processed??0 }):t('等待同步');
 const pull=()=>{setSyncing(true);void a.run(async()=>{
  syncState.pending=true;
  if(jobs?.localActions){setJobs(await hrRequest('/api/hr/mail-sync',{}));}
  else{await rpc('hr_queue_mail_job',{kind:'sync'});syncState.pending=true;setJobs(await hrRequest('/api/hr/mail-jobs'));}
 }).finally(()=>setSyncing(false));};
 const own=()=>a.setAct({title:t('自己人的邮箱'),hint:t('一行一个。老师的学校和私人邮箱、招聘邮箱本身都填上；账号上登记过的不用填。'),
  fields:[{name:'emails',label:t('邮箱'),type:'area',required:false,value:data.own.map(x=>x.email).join('\n')}],run:v=>rpc('hr_set_own_emails',{emails:v.emails})});
 const repair=(x:Row)=>a.setAct({
  title:t('修复邮件正文'),hint:t('请从 Gmail 原邮件复制完整正文。主题、附件和来源记录会保留。'),
  fields:[f('body',t('Gmail 原始正文'),{type:'area'})],run:v=>rpc('hr_repair_mail_body',{id:x.id,previous:x.body,body:v.body})
 });
 return <>{a.error}
 <Pane title={t('邮件拉取')} actions={jobs?.gmailSetupAvailable
  ? <Button href="/__gmail">{t('Gmail 授权设置')}</Button>
  : <Button aria-expanded={showGmailSetup} aria-controls="hr-gmail-setup" onClick={()=>setShowGmailSetup(open=>!open)}>{t('Gmail 授权设置')}</Button>}><div className="space-y-4">
 {!jobs?.gmailSetupAvailable&&showGmailSetup&&<Card id="hr-gmail-setup" className="space-y-3 text-body">
  <p>{t('后台邮件拉取状态 ·')} {jobError?t('暂不可用'):!jobs?t('正在读取'):jobs.configured?.sync?t('已启用'):t('未启用或后台离线')}</p>
  <ol className="list-decimal space-y-2 pl-6 text-sub text-muted-foreground">
   <li>{t('使用 Google Apps Script 同步的邮箱，请更新现有脚本并运行 installManualGmailPull，脚本每 5 分钟检查一次补拉请求。')}</li>
   <li>{t('使用独立邮件后台的邮箱，请确认后台服务正在运行。')}</li>
   <li>{t('此处显示「已启用」后，点击「手动补拉」核对实际同步结果。')}</li>
  </ol>
 </Card>}
 {jobError&&<Note tone="bad">{jobError}</Note>}
 <Card className="space-y-2"><div className="flex flex-wrap items-center gap-3"><b className="min-w-0 flex-1 text-body font-semibold">{t('每天北京时间 09:00')}</b><Button disabled={!jobs?.configured?.sync||syncing||syncPending} onClick={pull}>{t('手动补拉')}</Button></div>
 <p role="status" className="text-sub">{state}{!syncing&&!syncPending&&job?.result?.repaired>0?' · '+t('修复正文 {0} 封',{0:job.result.repaired}):''}{job?.last_finished_at&&!syncing&&!syncPending?' · '+time(job.last_finished_at):''}</p>
 {jobs&&!jobs.configured?.sync&&<p className="text-sub text-muted-foreground">{t('邮件同步服务尚未连接，请查看 Gmail 授权设置。')}</p>}
 {job?.result?.error&&!syncPending&&<Note tone="bad">{job.result.error}</Note>}</Card>
 </div></Pane>
 <Pane title={t('自己人的邮箱')} actions={<Button onClick={own}>{t('修改')}</Button>}>
  {data.own.length>0&&<Card className="text-body break-words">{data.own.map(x=>x.email).join('、')}</Card>}
  <Foot>{t('从这些邮箱发来的信不当申请人，按信里引用的原发件人归人。改了以后，以前归错的会重新分。')}</Foot></Pane>
 <Pane title={t('邮件库')}><div className="space-y-4">
 <div className="flex flex-wrap items-center gap-2"><SearchBox className="min-w-52 flex-1 max-md:basis-full" label={t('搜索邮件')} placeholder={t('搜索主题、发件人、正文…')} value={search} onChange={setSearch}/><SelectBox fill label={t('来信归类')} value={only} onChange={setOnly} blank={t('全部来信')} options={Object.entries(SORT)}/><Button onClick={reload}>{t('刷新')}</Button></div>
 {matching.length>0&&pager}
 {visible.length>0&&<div className="grid gap-4 xl:grid-cols-2">{visible.map(x=><MailCard key={x.id} mail={x} files={data.files.filter(f=>f.mail_id===x.id).length} open={setSelected}/>)}</div>}
 {matching.length>20&&pager}{!matching.length&&<Empty><b className="block font-semibold text-foreground">{t('还没有邮件')}</b>{t('收到的信会列在这里。')}</Empty>}
 </div></Pane>
 <Pane title={t('邀约模板')} actions={<Button kind="primary" onClick={()=>setEditing(null)}><AddIcon aria-hidden/>{t('新建模板')}</Button>}>
  <InvitationDefaults kinds={kinds} templates={data.templates} defaults={data.defaults} onSaved={reload}/>
  {data.templates.length>0&&<section><SectionHead>{t('全部模板')}</SectionHead><div className="grid gap-4 xl:grid-cols-2">{data.templates.map(x=><Card key={x.id} className="space-y-3"><div className="flex flex-wrap items-center gap-2"><Tag>{KIND[x.kind]} · V{x.revision+1}</Tag><Button size="sm" className="ml-auto" onClick={()=>setEditing(x)}>{t('编辑模板')}</Button></div><h4 className="text-body font-semibold break-words">{x.name}</h4><p className="text-sub break-words whitespace-pre-wrap text-muted-foreground">{x.body}</p>{fileButtons(data.files.filter(f=>(x.attachment_ids||[]).includes(f.id)))}</Card>)}</div></section>}
  <Foot>{t('模板支持姓名、专用选时链接和二维码图片附件。发送时保留快照，修改模板不会改变已排队邮件。')}</Foot></Pane>
 {m&&<FormSheet open wide detent="full" onClose={()=>setSelected('')} title={m.subject||t('无主题')} description={<span className="break-words">{m.sender} · {time(m.received_at)}</span>}><div className="space-y-4">
  <p className="text-body break-words whitespace-pre-wrap">{m.body}</p>{fileButtons(data.files.filter(f=>f.mail_id===m.id))}
  {m.analysis_note&&<Note>{m.analysis_note}</Note>}
  <div className="flex flex-wrap gap-2">{m.related_talent_id&&<Button kind="primary" href={'#/recruit/'+m.related_talent_id}>{t('看申请人')}</Button>}{m.kind!=='other'?<Button onClick={()=>setKind(m,'other')}>{t('这不是申请')}</Button>:<Button onClick={()=>setKind(m,'apply')}>{t('这是申请')}</Button>}
   {String(m.body).includes('\uFFFD')&&<Button onClick={()=>repair(m)}>{t('修复邮件正文')}</Button>}</div></div></FormSheet>}
 {a.dialog}{editing!==undefined&&<TemplateEditor template={editing} files={data.files} onClose={()=>setEditing(undefined)} onSaved={reload}/>}</>;
}
// 邮件库里的一组往来：最近一封在上，点开看其余
function MailCard({mail:x,files,open}:{mail:Row;files:number;open:(id:string)=>void}){
 const [all,setAll]=useState(false),n=x.conversation.length;
 return <Card className="flex flex-col gap-2 p-0"><div className="space-y-2 p-4 pb-0"><div className="flex items-center gap-2"><Tag>{SORT[String(x.kind)]}</Tag><span className="ml-auto text-small text-muted-foreground tabular-nums">{time(x.received_at)}</span></div>
  <h4 className="text-body font-semibold break-words">{x.subject||t('无主题')}</h4><p className="text-small break-all text-muted-foreground">{x.sender}</p><p className="line-clamp-3 text-sub break-words text-muted-foreground">{x.body}</p></div>
  <div className="mt-auto flex flex-wrap items-center gap-3 px-4 pb-4"><Button size="sm" onClick={()=>open(x.id)}>{t('打开邮件原文')}</Button><span className="text-small text-muted-foreground">{files} {t('个附件')}</span></div>
  {n>1&&<div className="border-t border-sep"><MoreRow onClick={()=>setAll(!all)}>{n} {t('封往来邮件')}</MoreRow>{all&&<ul className="px-2 pb-2">{x.conversation.map((mail:Row)=><li key={mail.id}><Button kind="bare" className="min-h-8 w-full px-2 py-1 text-sub hover:bg-fill max-md:min-h-11" onClick={()=>open(mail.id)}>{mail.subject||t('无主题')} · {time(mail.received_at)}</Button></li>)}</ul>}</div>}</Card>;
}
function TemplateEditor({template,files,onClose,onSaved}:{template:Row|null;files:Row[];onClose:()=>void;onSaved:()=>void}){
 const [name,setName]=useState(template?.name||''),[kind,setKind]=useState(template?.kind||'ra'),[body,setBody]=useState(template?.body||t('{{姓名}}同学，你好！\n请填写未来十天可参加线上面试的时段：\n{{时间收集链接}}\n如需联系，请扫描附件二维码。')),[ids,setIds]=useState<string[]>(template?.attachment_ids||[]),[localFiles,setLocalFiles]=useState<Row[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const save=async()=>{setBusy(true);setError('');try{await rpc('hr_save_invitation_template',{id:template?.id||null,data:{name,kind,body,attachment_ids:ids},revision:template?.revision||0});onSaved();onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const add=async(file:File)=>{setBusy(true);try{const id=await uploadAttachment(file);setIds([...ids,id]);setLocalFiles([...localFiles,{id,filename:file.name}]);}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 return <FormSheet open wide detent="full" onClose={onClose} title={t('{0}邀约模板', { 0: template?t('编辑'):t('新建') })} form="hr-template" doneLabel={t('保存模板')} busy={busy}>
  <form id="hr-template" className="space-y-4" onSubmit={e=>{e.preventDefault();void save();}}>
   <div className="grid gap-4 md:grid-cols-2"><Labeled id="hr-tpl-name" label={t('模板名称')}><Input id="hr-tpl-name" required value={name} onChange={e=>setName(e.target.value)}/></Labeled>
    <Labeled id="hr-tpl-kind" label={t('申请岗位')}><SelectBox id="hr-tpl-kind" value={kind} onChange={setKind} options={kinds}/></Labeled></div>
   <Labeled id="hr-tpl-body" label={t('邮件正文')} hint={tn('可用 {0}、{1}。未写链接变量时，发送时会自动附加。', { 0: t('{{姓名}}'), 1: t('{{时间收集链接}}') })}><Textarea id="hr-tpl-body" required rows={8} value={body} onChange={e=>setBody(e.target.value)}/></Labeled>
   <Labeled id="hr-tpl-file" label={t('二维码图片附件（PNG / JPEG）')}><FilePick id="hr-tpl-file" label={t('二维码图片附件（PNG / JPEG）')} accept="image/png,image/jpeg" disabled={busy} onPick={add}/></Labeled>
   {ids.map(id=><div key={id} className="flex items-center gap-3 text-sub"><span className="min-w-0 flex-1 break-all">{[...files,...localFiles].find(f=>f.id===id)?.filename||t('已上传图片')}</span><Button size="sm" onClick={()=>setIds(ids.filter(x=>x!==id))}><CloseIcon aria-hidden/>{t('移除')}</Button></div>)}
   {error&&<Note tone="bad">{error}</Note>}
  </form></FormSheet>;
}
