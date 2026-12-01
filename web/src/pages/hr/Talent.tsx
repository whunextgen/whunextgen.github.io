import {InvitationDefaults, defaultInvitation, invitationEntry} from './InvitationDefaults';
import {ScreenedInvitations} from './ScreenedInvitations';
import {useState,useEffect,useRef,type ReactNode} from 'react';
import {useViews,rpc,type Me} from '../../api';
import {Loading,can} from '../../ui';
import {type Row,f,KIND,time,useActions} from './shared';
import {hrRequest} from './PersonalForm';
import {CollectionLinkDialog} from './CollectionLinkDialog';
import './talent.css';
const categories:[string,string][]=[['master_recommendation','硕士申请（含推免）'],['ra','RA申请'],['phd','博士 / 直博申请'],['ri','RI实习生申请'],['international','国际人才'],['other','其他申请']];
const CATEGORY=Object.fromEntries(categories);
const kinds:[string,string][]=[['ra','RA'],['ri','RI'],['master','硕士'],['intern','本科科研实习'],['phd','博士 / 直博']];
const states:Record<string,string>={screening:'待人事筛选',declined:'筛选未通过',invitation_queued:'邀约待发送',awaiting_slots:'等待候选人时间',recruiting:'已进入招录'};
const recommendations:Record<string,string>={interview:'建议进面',decline:'建议不进面',uncertain:'信息不足'};
const detailFields=[['姓名','候选人明确提供的姓名，未知留空'],['人才分类','硕士申请（含推免） / RA申请 / 博士申请 / RI实习生申请 / 国际人才 / 其他申请'],['申请岗位','RA / RI / 硕士 / 博士，国际人才与其他申请可另行明确岗位'],['个人邮箱','候选人邮箱；不直接以转发者邮箱代替'],['正文','保留来源邮件正文与补充说明'],['简历附件','PDF / DOCX 原件和来源关系'],['筛选建议','模型建议、依据和原文证据；人事决定']];
async function upload(file:File,mail_id?:string){if(file.size>8*1024*1024)throw Error('附件限8MB以内');const base64=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=()=>fail(Error('附件读取失败'));r.readAsDataURL(file);});return rpc('hr_store_attachment',{data:{filename:file.name,mime:file.type||(/\.docx$/i.test(file.name)?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/pdf'),base64,mail_id}});}
async function openAttachment(id:string){const a=await rpc('hr_read_attachment',{id});if(!a)throw Error('附件不存在');const b=Uint8Array.from(atob(a.base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([b],{type:a.mime}));const link=document.createElement('a');link.href=url;link.download=a.filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
export function Talent({me}:{me:Me}){
 const {data,error,reload}=useViews<{talents:Row[];mails:Row[];files:Row[];templates:Row[];defaults:Row[];invitations:Row[]}>({talents:['hr_talent'],mails:['hr_mail'],files:['hr_mail_attachment'],templates:['hr_template'],defaults:['hr_invitation_default'],invitations:['hr_invitation']});
 const params=new URLSearchParams(location.hash.split('?')[1]||'');
 const [tab,setTab]=useState(params.get('tab')||'talent'),[selected,setSelected]=useState(params.get('case')||''),[search,setSearch]=useState(''),[filter,setFilter]=useState(''),[category,setCategory]=useState(''),[source,setSource]=useState(''),[jobs,setJobs]=useState<Row|null>(null),[jobError,setJobError]=useState(''),[schema,setSchema]=useState(''),[editing,setEditing]=useState<Row|null|undefined>(),[link,setLink]=useState('');
 const [showGmailSetup,setShowGmailSetup]=useState(false);
 const [page,setPage]=useState(1),[completion,setCompletion]=useState('open');
 useEffect(()=>setPage(1),[tab,search,filter,category,source,completion]);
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
   }catch{if(active)setJobError('后台状态暂不可用，请刷新后重试');}
  };
  void load();
  const timer=setInterval(load,syncPending?1000:5000);
  return()=>{active=false;clearInterval(timer);};
 },[me.id,!!syncPending]);

 const a=useActions(reload);if(!data)return <Loading error={error}/>;
 if(!can(me,'hr.manage'))return <section className="card"><h2>人才与邮件资料</h2><p>此页仅向有人事办理权限的经办开放。本人待办请从任务管理办理。</p></section>;
 const action=(name:string,t:Row|null,values:Row={})=>rpc('hr_talent_action',{action:name,id:t?.id||null,data:values,revision:t?.revision||0});
 const fields=(t?:Row)=>[f('name','候选人姓名',{value:t?.name||'',required:false}),f('email','候选人邮箱',{value:t?.email||'',required:false}),f('category','人才分类',{options:categories,value:t?.category||'other'}),f('kind','申请岗位',{options:kinds,value:t?.kind||'',required:false}),f('school','院校 / 专业',{value:t?.profile?.school||'',required:false}),f('summary','资料摘要 / 线下来源说明',{type:'area',required:false,value:t?.profile?.summary||''})];
 const editTalent=(t?:Row)=>a.setAct({title:t?'核对并补充人才资料':'新建人才',hint:'人才资料与在职人员档案分开。可以先保存不完整资料，筛选通过前须补全姓名、邮箱和申请类别。',fields:fields(t),run:v=>action(t?'save':'create',t||null,{name:v.name,email:v.email,kind:v.kind,category:v.category,profile:{...(t?.profile||{}),school:v.school,summary:v.summary}})});
 const decide=(t:Row,send:boolean)=>{
  const template=defaultInvitation(data.templates,data.defaults,t.kind);
  if(send&&!template){
   setSelected('');setTab('templates');return;
  }
  a.setAct({
   title:send?'确认发送面试邀约':'通过筛选，不发送邀约',
   hint:send?`收件人 ${t.email||'待补充'}。使用岗位默认模板《${template?.name}》。`:'通过后生成可转发的收集链接。',
   fields:[],
   run:async()=>{
    if(template&&send){
     await rpc('hr_send_default_invitations',{candidates:[invitationEntry(t,template)],base_url:location.origin,manual:true});
    }else{
     await action('approve_offline',t,{base_url:location.origin});
     const r=await rpc('hr_talent_collection',{id:t.id});
     setLink(location.origin+'/#/hr-form/'+r.token);
    }
   }
  });
 };

 const matchingRecords=tab==='talent'?data.talents.filter(x=>(completion==='all'||(completion==='done'?!!x.completed_at:!x.completed_at))&&(!filter||x.state===filter)&&(!category||x.category===category)&&(!source||x.source===source)&&(String(x.name)+x.email+JSON.stringify(x.profile)).toLowerCase().includes(search.toLowerCase())):data.mails.filter(x=>(x.subject+x.sender+x.body).toLowerCase().includes(search.toLowerCase()));
 const candidateByMail=new Map(data.talents.filter(t=>t.mail_id).map(t=>[t.mail_id,t.id]));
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
 const pager=<nav className="talent-pagination" aria-label="列表分页"><span>{matching.length?`${(currentPage-1)*20+1}–${Math.min(currentPage*20,matching.length)}`:'0'} / {matching.length} {tab==='mail'?'组':'条'}</span><button className="ghost sm" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>上一页</button><span>{currentPage} / {pages}</span><button className="ghost sm" disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>下一页</button></nav>;
 const t=data.talents.find(x=>x.id===selected),m=data.mails.find(x=>x.id===selected);
 const relatedTalent=m&&data.talents.find(x=>x.id===m.related_talent_id||x.mail_id===m.id);
 const linkedMails=t?data.mails.filter(x=>x.related_talent_id===t.id):[];

 const fileButtons=(files:Row[])=><div className="talent-files">{files.map(file=><button className="ghost sm" key={file.id} onClick={()=>a.run(()=>openAttachment(file.id))}>{file.mime==='application/pdf'?'PDF':'附件'} · {file.filename} · {Math.ceil(file.bytes/1024)} KB ↓</button>)}</div>;
 return <div className="talent-page"><header className="talent-hero"><div><p className="eyebrow">PEOPLE PIPELINE</p><h2>人才与邮件</h2><p>先了解申请者，再开始面试。邮件有来源，资料有依据，每位新人才都有筛选待办。</p></div><button onClick={()=>editTalent()}>＋ 新建人才</button></header>{a.error}
 <section className="card"><div className="top"><h3>邮件拉取与资料抽取</h3>{jobs?.gmailSetupAvailable
  ? <a className="btn ghost sm" href="/__gmail">Gmail 授权设置</a>
  : <button type="button" className="ghost sm" aria-expanded={showGmailSetup} aria-controls="hr-gmail-setup" onClick={()=>setShowGmailSetup(open=>!open)}>Gmail 授权设置</button>}</div>
 {!jobs?.gmailSetupAvailable&&<div id="hr-gmail-setup" hidden={!showGmailSetup}>
  <p>后台邮件拉取状态 · {jobError?'暂不可用':!jobs?'正在读取':jobs.configured?.sync?'已启用':'未启用或后台离线'}</p>
  <ol>
   <li>在本机招聘测试环境打开 Gmail 授权设置，使用招聘邮箱完成 Google 授权。</li>
   <li>由部署人员通过私密渠道将授权文件配置到邮件后台，再启动后台服务。</li>
   <li>此处显示「已启用」后，点击「手动补拉」核对实际同步结果。</li>
  </ol>
 </div>}
 {jobError&&<p role="alert">{jobError}</p>}
 <div className="talent-job-grid">
 <article><b>邮件拉取 · 每天北京时间 09:00</b>
 {(()=>{const job=jobs?.jobs?.find((x:Row)=>x.id==='sync');return <>
 <p role="status">{syncing||syncPending?'进行中…':job?.state==='failed'?'同步未完成':job?.state==='succeeded'?`已完成 · 新增 ${job.result?.processed??0} 封`:'等待同步'}{job?.last_finished_at&&!syncing&&!syncPending?' · '+time(job.last_finished_at):''}</p>
 {job?.result?.error&&!syncPending&&<p role="alert">{job.result.error}</p>}
 <button className="ghost sm" disabled={!jobs?.configured?.sync||syncing||syncPending} onClick={()=>{setSyncing(true);void a.run(async()=>{
  syncState.pending=true;
  if(jobs?.localActions){setJobs(await hrRequest('/api/hr/mail-sync',{}));}
  else{await rpc('hr_queue_mail_job',{kind:'sync'});setJobs(await hrRequest('/api/hr/mail-jobs'));}

 }).finally(()=>setSyncing(false));}}>手动补拉</button></>;})()}
 </article>
 <article><b>TokRouter 资料抽取</b><p role="status">{extracting?'正在抽取…':batchResult||(jobs&&!(jobs.manualExtract||jobs.configured?.extract)?'未启用。请核对后台的 TokRouter 密钥和模型 ID。':'每批处理最多 5 封待抽取邮件，已匹配的人才来信直接归档。')}</p>
 <button className="ghost sm" disabled={extracting||!(jobs?.manualExtract||jobs?.configured?.extract)} onClick={()=>a.setAct({
  title:'确认批量抽取',hint:'本批最多处理 5 封待抽取邮件，未匹配的邮件正文与可读取附件将交给 TokRouter。',fields:[],
  run:async()=>{setExtracting(true);try{
   if(jobs?.manualExtract){const result=await hrRequest('/api/hr/mail-extract-batch',{});setBatchResult(`本批已处理 ${result.processed} 封，失败 ${result.failed} 封`);}
   else{await rpc('hr_queue_mail_job',{kind:'extract'});setBatchResult('已加入抽取队列');}
  }finally{setExtracting(false);}}
 })}>批量抽取待处理邮件</button></article></div></section>
 <div className="talent-library-stack"><section className={'talent-library '+(tab==='talent'?'selected':'')}><button className="talent-library-open" onClick={()=>{setTab('talent');setSelected('');}}><span className="talent-symbol">人</span><span><b>人才库</b><small>TokRouter API抽取与人工创建 · 人事确认筛选</small></span><strong>{data.talents.length}<small>份档案</small></strong></button><div className="talent-library-foot"><span>{data.talents.filter(x=>x.state==='screening'&&!x.completed_at).length} 份等待筛选</span><button className="ghost sm" onClick={()=>setSchema(schema==='talent'?'':'talent')}>查看字段</button><button className="ghost sm" onClick={()=>{setTab('talent');setSelected('');}}>打开人才库 →</button></div></section>
 <section className={'talent-library '+(tab==='mail'?'selected':'')}><button className="talent-library-open" onClick={()=>{setTab('mail');setSelected('');}}><span className="talent-symbol">邮</span><span><b>邮件库</b><small>Gmail 来源邮件 · 正文与简历原件</small></span><strong>{data.mails.length}<small>封邮件</small></strong></button><div className="talent-library-foot"><span>{data.mails.filter(x=>x.analysis_state==='pending').length} 封等待API抽取</span><button className="ghost sm" onClick={()=>setSchema(schema==='mail'?'':'mail')}>查看字段</button><button className="ghost sm" onClick={()=>{setTab('mail');setSelected('');}}>打开邮件库 →</button></div></section></div>
 {schema&&<section className="card talent-schema"><div className="top"><h3>{schema==='mail'?'邮件库':'人才库'}字段</h3><button className="ghost sm" onClick={()=>setSchema('')}>收起</button></div><dl>{(schema==='talent'?detailFields:[['邮件标识','Message-ID，用于重复扫描去重'],['发件人与主题','保留原始发件人与邮件主题'],['正文','纯文本；HTML邮件转换为文本'],['附件','简历原件、文件名、类型、大小'],['识别状态','待识别 / 已生成资料 / 无关邮件'],['关联资料','关联人才记录；补充材料保留来源']]).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>}
 <div className="tabs">{[['talent','人才资料'],['screening','筛选名单'],['mail','来源邮件'],['templates','邀约模板']].map(([key,title])=><button key={key} className={tab===key?'on':''} onClick={()=>{setTab(key);setSelected('');setSearch('');}}>{title}</button>)}</div>
 {tab==='screening'?<ScreenedInvitations talents={data.talents} templates={data.templates} defaults={data.defaults} onOpen={setSelected} onUpdated={reload} onConfigure={()=>setTab('templates')}/>:tab==='templates'?<section><InvitationDefaults kinds={kinds} templates={data.templates} defaults={data.defaults} onSaved={reload}/><div className="top"><h3>邀约模板</h3><button onClick={()=>setEditing(null)}>＋ 新建模板</button></div><p className="hint">模板支持姓名、专用选时链接和二维码图片附件。发送时保留快照，修改模板不会改变已排队邮件。</p><div className="talent-grid">{data.templates.map(x=><article className="card" key={x.id}><div className="top"><span className="talent-tag">{KIND[x.kind]} · V{x.revision+1}</span><button className="ghost sm" onClick={()=>setEditing(x)}>编辑模板</button></div><h3>{x.name}</h3><p className="talent-body">{x.body}</p>{fileButtons(data.files.filter(f=>(x.attachment_ids||[]).includes(f.id)))}</article>)}</div></section>:<>
 <div className="talent-filter">{tab==='talent'&&<select aria-label="完成状态" value={completion} onChange={e=>setCompletion(e.target.value)}><option value="open">未完成</option><option value="done">已完成</option><option value="all">全部记录</option></select>}<input aria-label="搜索人才或邮件" placeholder={tab==='talent'?'搜索姓名、邮箱、院校…':'搜索主题、发件人、正文…'} value={search} onChange={e=>setSearch(e.target.value)}/>{tab==='talent'&&<select aria-label="筛选人才状态" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">全部状态</option>{Object.entries(states).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>}{tab==='talent'&&<select aria-label="筛选资料来源" value={source} onChange={e=>setSource(e.target.value)}><option value="">全部来源</option><option value="api">API 入库</option><option value="manual">人工创建</option><option value="import">历史导入</option></select>}{tab==='talent'&&<select aria-label="筛选人才分类" value={category} onChange={e=>setCategory(e.target.value)}><option value="">全部申请分类</option>{categories.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>}<button className="ghost" onClick={reload}>刷新</button></div>
 {pager}{tab==='talent'?<div className="talent-grid">{visible.map(x=><article key={x.id} className={'card talent-record '+(selected===x.id?'selected':'')}><div className="top"><span className="talent-tag">{CATEGORY[x.category]||'其他申请'} · {KIND[x.kind]||'岗位待补充'}</span><span>{states[x.state]}</span></div><h3>{x.name||'姓名待核对'}{x.completed_at&&<small> · 已完成</small>}</h3><p>{x.profile.school||'院校待补充'}</p><p className="hint">{x.email||'邮箱待核对'} · {['agent','api'].includes(x.source)?'API抽取':'人工创建'}</p><p className="talent-summary">{x.profile.summary||x.reason||'待核对正文和简历材料'}</p>{x.recommendation&&<span className="talent-suggestion">{recommendations[x.recommendation]} · 仅供人事参考</span>}<button className="ghost" onClick={()=>setSelected(x.id)}>查看资料与筛选 →</button></article>)}</div>:<div className="talent-grid">{visible.map(x=><article key={x.id} className="card talent-record"><div className="top"><span className="talent-tag">{{pending:'待API抽取',extracted:'已生成人才资料',ignored:'已归类无关'}[String(x.analysis_state)]}</span><small>{time(x.received_at)}</small></div><h3>{x.subject||'无主题'}</h3><p className="hint">{x.sender}</p><p className="talent-summary">{x.body}</p><p>{data.files.filter(f=>f.mail_id===x.id).length} 个附件</p><button className="ghost" onClick={()=>setSelected(x.id)}>打开邮件原文 →</button>{x.conversation.length>1&&<details><summary>{x.conversation.length} 封往来邮件</summary>{x.conversation.map((mail:Row)=><p key={mail.id}><button className="ghost sm" onClick={()=>setSelected(mail.id)}>{mail.subject||'无主题'} · {time(mail.received_at)}</button></p>)}</details>}</article>)}</div>}
 {pager}{!matching.length&&<section className="card talent-empty"><h3>{tab==='talent'?'还没有人才资料':'还没有邮件'}</h3><p>{tab==='talent'?'可以创建线下人才；邮件经后台API抽取后，也会在这里生成资料与筛选待办。':'连接Gmail扫描范围后，来源邮件将保存在这里。每天09:00拉取新邮件，后台API抽取失败的可人工核对后重试。'}</p></section>}
 </>}
 {(tab==='talent'||tab==='screening')&&t&&<DetailDialog onClose={()=>setSelected('')}><section className="card talent-detail"><div className="top"><div><p className="eyebrow">CANDIDATE RECORD</p><h2>{t.name||'姓名待核对'}</h2></div><button className="ghost sm" onClick={()=>setSelected('')}>关闭资料</button></div><p>{CATEGORY[t.category]} · {KIND[t.kind]} · {t.email} · {t.application_closed_at?'面试已关闭':states[t.state]}</p><div className="acts"><button className="ghost" onClick={()=>a.setAct({title:t.completed_at?'恢复人才记录':'标记已完成',hint:'此标记仅归档人才资料；不代表录用，也不会结束正在办理的邀约、招录或入职。可在已完成列表恢复。',fields:[],run:async()=>{await rpc('hr_complete_talent',{id:t.id,completed:!t.completed_at,revision:t.revision});if(!t.completed_at)setSelected('');}})}>{t.completed_at?'恢复为未完成':'标记已完成'}</button></div>{!t.completed_at&&t.state==='screening'&&<div className="acts"><button onClick={()=>decide(t,true)}>通过筛选并发送邀约</button><button className="ghost" onClick={()=>decide(t,false)}>通过筛选，不发邀约</button><button className="ghost" onClick={()=>editTalent(t)}>核对 / 补充资料</button><button className="ghost" onClick={()=>a.setAct({title:'确认筛选不通过',hint:'这是人事决定，不会由模型建议自动执行，也不会自动向候选人发拒绝信。',fields:[],run:()=>action('decline',t)})}>筛选不通过</button></div>}
 <div className="talent-evidence"><h3>材料抽取参考建议</h3><b>{recommendations[t.recommendation]||'未提供抽取建议'}</b><p>{t.reason||'人工创建的资料，可直接核对后筛选。'}</p><small>{t.model?`来源：${t.model}`:''}</small>{(t.evidence||[]).map((e:Row,i:number)=><blockquote key={i}>{e.field||'材料依据'}：{e.quote||e.text||JSON.stringify(e)}</blockquote>)}</div><h3>资料摘要</h3><p className="talent-body">{t.profile.summary||'暂无摘要'}</p><dl className="talent-evidence"><dt>院校 / 专业</dt><dd>{t.profile.school||'材料未提供，请核对简历'}</dd><dt>教育经历</dt><dd style={{whiteSpace:'pre-wrap'}}>{t.profile.education?(Array.isArray(t.profile.education)?t.profile.education:[t.profile.education]).map((e:Row|string,i:number)=><p key={i}>{typeof e==='string'?e:[e.school||e.university||e.institution,e.major,e.degree,e.expected_graduation?`预计毕业 ${e.expected_graduation}`:''].filter(Boolean).join(' · ')}</p>):'教育经历待核对'}</dd></dl>{(t.profile.extraction_warnings||[]).map((w:string)=><p className="msg" key={w}>{w}</p>)}<h3>简历及其他材料</h3>{fileButtons(data.files.filter(f=>f.mail_id&&f.mail_id===t.mail_id||(t.profile.attachment_ids||[]).includes(f.id)))}<label className="talent-upload">补充简历附件<input type="file" accept=".pdf,.docx,.txt" disabled={t.state!=='screening'} onChange={e=>{const file=e.target.files?.[0];if(file)a.run(async()=>{const id=await upload(file,t.mail_id||undefined);if(!t.mail_id)await action('save',t,{name:t.name,email:t.email,kind:t.kind,profile:{...t.profile,attachment_ids:[...(t.profile.attachment_ids||[]),id]}});});}}/></label>
 {linkedMails.length>0&&<section><h3>同一候选人的邮件 · {linkedMails.length} 封补充来信</h3>{linkedMails.map(mail=><details key={mail.id}><summary>{mail.subject||'无主题'} · {time(mail.received_at)}</summary><p className="talent-body">{mail.body}</p>{fileButtons(data.files.filter(f=>f.mail_id===mail.id))}</details>)}</section>}{t.mail_body&&<details open><summary>来源邮件正文 · {t.subject}</summary><p className="talent-body">{t.mail_body}</p></details>}
 {t.state==='awaiting_slots'&&<div className="msg"><p>等待候选人提交方向与十天可用时间。提交后系统自动通知博士一，无需另行转入招录。</p><button className="ghost" onClick={()=>a.setAct({title:'重新生成时间收集链接',hint:'原链接将立即失效。若已发邮件，请将新链接重新提供给候选人。',fields:[],run:async()=>{const r=await rpc('hr_talent_collection',{id:t.id});setLink(location.origin+'/#/hr-form/'+r.token);}})}>重新生成时间收集链接</button></div>}
 {t.state==='invitation_queued'&&<button className="ghost" onClick={()=>a.setAct({title:'取消邀约并重新核对',hint:'请先核对收件箱与投递记录，避免重复发信。取消会作废原收集链接，恢复待筛选状态；发送中的邮件暂不可取消。',fields:[],run:()=>action('cancel_invitation',t)})}>核对后取消 / 重新安排邀约</button>}
 {['invitation_queued','awaiting_slots'].includes(t.state)&&t.application_id&&<button className="ghost" onClick={()=>a.setAct({
  title:'确认关闭面试流程',hint:'选时链接会失效，待发送邀约和待办会取消。',
  fields:[f('note','关闭原因（选填）',{type:'area',required:false})],
  run:v=>rpc('hr_close_interview',{id:t.application_id,revision:t.application_revision,note:v.note})
 })}>关闭面试流程</button>}
 {t.state==='recruiting'&&<a className="btn" href={'#/hr/recruit?case='+t.application_id}>查看招录流程 →</a>}
 {data.invitations.filter(x=>x.application_id===t.application_id).map(x=><details className="talent-outgoing" key={x.id}><summary>邀约记录 · {{queued:'待发送',sending:'发送中',sent:'邮件服务已接受',failed:'失败，须核对',cancelled:'已取消'}[String(x.state)]} · {x.recipient}</summary><p className="talent-body">{x.body}</p><p>{x.note}</p>{['sent','failed'].includes(x.state) && ['invitation_queued','awaiting_slots'].includes(t.state) &&
 !data.invitations.some(i=>i.resend_of===x.id || i.application_id===x.application_id && ['queued','sending'].includes(i.state)) &&
 <button className="ghost" onClick={()=>a.setAct({
  title:'确认重新发送邀约',
  hint:`将向 ${x.recipient} 再发送《${x.subject}》，沿用原正文、附件和选时链接。请先核对发件箱，避免重复通知。`,
  fields:[],
  run:()=>rpc('hr_resend_invitation',{id:x.id,confirmed:true})
 })}>重新发送</button>}{x.state==='sending'&&<button className="ghost" onClick={()=>a.setAct({title:'核对中断的邮件发送',hint:'仅在发送超过30分钟后使用。请先查看Gmail发件箱，确认这封邮件是否已发出；系统不会自动重发。',fields:[f('delivered','投递记录核对结果',{options:[['true','已在发件箱确认发出'],['false','核对后标为未确认送达']]} )],run:v=>rpc('hr_reconcile_invitation',{id:x.id,delivered:v.delivered==='true'})})}>核对发送状态</button>}{fileButtons(data.files.filter(f=>(x.attachment_ids||[]).includes(f.id)))}</details>)}</section></DetailDialog>}
 {tab==='mail'&&m&&<DetailDialog onClose={()=>setSelected('')}><section className="card talent-detail"><div className="top"><h2>{m.subject||'无主题'}</h2><button className="ghost sm" onClick={()=>setSelected('')}>关闭邮件</button></div><p>{m.sender} · {time(m.received_at)}</p><p className="talent-body">{m.body}</p>{fileButtons(data.files.filter(f=>f.mail_id===m.id))}{m.analysis_note&&<p className="msg">{m.analysis_note}</p>}{jobs?.manualExtract&&m.analysis_state!=='extracted'&&<button onClick={()=>a.setAct({
 title:'确认抽取这封邮件',
 hint:`《${m.subject||'无主题'}》的正文与可读取附件将交给 TokRouter。申请邮件抽取成功后可查看关联人才资料。`,
 fields:[],run:()=>hrRequest('/api/hr/mail-extract',{id:m.id})
})}>{m.extraction_error||m.analysis_state==='ignored'?'重新抽取这封邮件':'抽取这封邮件'}</button>}{(m.extraction_error||m.analysis_state==='ignored')&&<div className="msg bad"><p>{m.extraction_error||'已归类为非申请邮件；如判断有误可重新抽取。'}</p>{!jobs?.manualExtract&&<button disabled={!jobs?.configured?.extract} onClick={()=>a.run(()=>rpc('hr_retry_mail_extraction',{id:m.id}))}>重新排队抽取</button>}</div>}<p className="hint">后台程序通过 TokRouter API 提取正文与简历信息，保留原文证据并给出参考建议；不会自行决定录用或发信。</p>{relatedTalent&&<button onClick={()=>{setTab('talent');setSelected(relatedTalent.id);}}>查看关联人才资料</button>}</section></DetailDialog>}
 {a.dialog}{editing!==undefined&&<TemplateEditor template={editing} files={data.files} onClose={()=>setEditing(undefined)} onSaved={reload}/>} {link&&<CollectionLinkDialog link={link} onClose={()=>setLink('')}/>}</div>;
}
function TemplateEditor({template,files,onClose,onSaved}:{template:Row|null;files:Row[];onClose:()=>void;onSaved:()=>void}){
 const [name,setName]=useState(template?.name||''),[kind,setKind]=useState(template?.kind||'ra'),[body,setBody]=useState(template?.body||'{{姓名}}同学，你好！\n请填写未来十天可参加线上面试的时段：\n{{时间收集链接}}\n如需联系，请扫描附件二维码。'),[ids,setIds]=useState<string[]>(template?.attachment_ids||[]),[localFiles,setLocalFiles]=useState<Row[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <dialog open className="talent-template-dialog"><form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await rpc('hr_save_invitation_template',{id:template?.id||null,data:{name,kind,body,attachment_ids:ids},revision:template?.revision||0});onSaved();onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><div className="top"><h3>{template?'编辑':'新建'}邀约模板</h3><button type="button" className="ghost sm" onClick={onClose}>关闭</button></div><label className="field">模板名称<input required value={name} onChange={e=>setName(e.target.value)}/></label><label className="field">申请类别<select value={kind} onChange={e=>setKind(e.target.value)}>{kinds.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label><label className="field">邮件正文<textarea required rows={8} value={body} onChange={e=>setBody(e.target.value)}/></label><p className="hint">可用 {'{{姓名}}'}、{'{{时间收集链接}}'}。未写链接变量时，发送时会自动附加。</p><label className="field">二维码图片附件（PNG / JPEG）<input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={async e=>{const file=e.target.files?.[0];if(!file)return;setBusy(true);try{const id=await upload(file);setIds([...ids,id]);setLocalFiles([...localFiles,{id,filename:file.name}]);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}/></label>{ids.map(id=><div key={id} className="top"><span>{[...files,...localFiles].find(f=>f.id===id)?.filename||'已上传图片'}</span><button type="button" className="ghost sm" onClick={()=>setIds(ids.filter(x=>x!==id))}>移除</button></div>)}{error&&<p className="msg bad" role="alert">{error}</p>}<div className="acts"><button disabled={busy}>{busy?'处理中…':'保存模板'}</button><button type="button" className="ghost" onClick={onClose}>取消</button></div></form></dialog>;
}

function DetailDialog({children,onClose}:{children:ReactNode;onClose:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=ref.current;d?.showModal();const old=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{d?.close();document.body.style.overflow=old;};},[]);
 return <dialog ref={ref} className="talent-detail-dialog" aria-label="资料详情" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>{children}</dialog>;
}
