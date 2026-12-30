import {useState,type ReactNode} from 'react';
import {useViews,rpc,type Me} from '../../api';
import {can} from '../../base';
import {Button,Card,Group,GroupRow,Input,Labeled,Loading,Note,SectionHead,StepMark} from '../../native/kit';
import {FilePick} from '../../native/filePick';
import {DownloadIcon} from '../../native/icons';
import {type Row,f,useActions,PendingWork} from './shared';
import {hrRequest} from './PersonalForm';
import {CollectionLinkDialog} from './CollectionLinkDialog';
import { t } from '../../i18n';
function MaterialFile({item,kind,label,run}:{item:Row;kind:string;label:string;run:(fn:()=>Promise<unknown>)=>Promise<void>}){
 const [busy,setBusy]=useState(false);
 const filename=item[kind+'_filename'];
 const endpoint='/api/hr/onboarding-material';
 const upload=(file:File)=>{setBusy(true);
  void run(async()=>{
   if(file.size>8388608)throw Error(t('只接受 8MB 以内的 PDF'));
   const base64=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(Error(t('无法读取文件')));reader.readAsDataURL(file);
   });
   await hrRequest(endpoint,{id:item.id,kind,revision:item.revision,filename:file.name,base64});
  }).finally(()=>setBusy(false));
 };
 const get=()=>void run(async()=>{
  const file=await hrRequest(endpoint+'?'+new URLSearchParams({id:item.id,kind}));
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],{type:'application/pdf'}));
  const link=document.createElement('a');link.href=url;link.download=file.filename;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
 });
 return <GroupRow className="flex-wrap"><span className="min-w-0 flex-1 basis-40 text-body">{label} PDF</span>
  {filename&&<Button size="sm" className="h-auto min-h-7 max-w-full whitespace-normal break-all" onClick={get}><DownloadIcon aria-hidden/>{t('下载')} {filename}</Button>}
  {item.stage==='contract'&&<FilePick label={label+' PDF'} accept=".pdf,application/pdf" disabled={busy} onPick={upload}/>}
 </GroupRow>;
}
const Block=({title,children}:{title:string;children:ReactNode})=><Card className="space-y-3"><h3 className="text-body font-semibold">{title}</h3>{children}</Card>;
// 入职清单里要办的一步（个人页「入职」一段）。清单本身（几步、办到哪一步）由个人页写
export function Onboarding({me,only,onDone}:{me:Me;only:string;onDone:()=>void}){
 const {data,error,reload:again}=useViews<{items:Row[];pending:Row[]}>({items:['hr_onboarding'],pending:['hr_pending_account']});
 const reload=()=>{again();onDone();};
 const [link,setLink]=useState(''),[sent,setSent]=useState(false),[file,setFile]=useState<File|null>(null),[start,setStart]=useState(''),[end,setEnd]=useState(''),[busy,setBusy]=useState(false);
 const a=useActions(reload);if(!data)return <Loading error={error}/>;const o=data.items.find(x=>x.id===only),own=o?.owner_id===me.id&&can(me,'hr.manage');
 if(!o)return null;
 const materialsReady=o.agreement_status==='signed'&&o.confidentiality_status==='signed'&&o.personnel_confirmed;
 const action=(name:string,values:Row={})=>rpc('hr_onboarding_action',{id:o.id,action:name,data:values,revision:o.revision});
 const confirm=()=>a.setAct({
  title:t('确认入职材料'),
  hint:t('请核对已签署的协议、保密承诺及现有人员档案，通过后可上传合同。'),
  fields:[f('agreement',t('协议'),{options:[['pending',t('待签署')],['signed',t('已签署')]],value:o.agreement_status}),
   f('confidentiality',t('保密承诺'),{options:[['pending',t('待签署')],['signed',t('已签署')]],value:o.confidentiality_status}),
   f('personnel',t('人员档案'),{options:[['pending',t('待核对')],['confirmed',t('已核对确认')]],value:o.personnel_confirmed?'confirmed':'pending'})],
  run:v=>rpc('hr_onboarding_confirm_materials',{id:o.id,agreement:v.agreement,confidentiality:v.confidentiality,personnel:v.personnel==='confirmed',revision:o.revision})
 });
 const link1=()=>a.setAct({title:t('关联新人已登录的账号'),hint:t('请先核对姓名和邮箱确为该新人本人。仅关联当前入职档案，不授予额外权限。'),fields:[f('user_id',t('待确认账号'),{options:data.pending.map(u=>[u.id,`${u.name} · ${u.email||t('未提供邮箱')}`])})],run:v=>action('link_account',v)});
 const spare=()=>a.run(async()=>{const b=await hrRequest('/api/hr/personal-link',{person:o.person_id});setLink(location.origin+'/#/hr-personal/'+b.token);setSent(!!b.sent);});
 const contract=()=>{if(!file||busy)return;setBusy(true);a.run(async()=>{const base64=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=()=>fail(Error(t('无法读取文件')));r.readAsDataURL(file);});await hrRequest('/api/hr/contract',{id:o.id,revision:o.revision,filename:file.name,base64,start,end});setFile(null);}).finally(()=>setBusy(false));};
 const say='text-body',gray='text-sub text-muted-foreground',line='flex flex-wrap gap-2';
 return <div className="space-y-4">{a.error}
 {!own&&can(me,'hr.manage')&&o.stage!=='completed'&&<Note>{t('由经办的人办理，你可以催办。')}</Note>}
 {own&&o.stage==='notification'&&<Card className="space-y-3"><p className={say}>{t('请实际通知候选人录用结果，再登记完成。任务不会代为发送邮件或飞书。')}</p><Button kind="primary" className="h-auto min-h-8 whitespace-normal" onClick={()=>a.run(()=>action('notified'))}>{t('已通知录用结果，继续账号办理')}</Button></Card>}
 {own&&o.stage==='accounts'&&<Block title={t('等待新人用飞书登录')}><p className={say}>{t('请先协助新人加入组织飞书，再通知本人打开正则、点「飞书登录」。系统会自动获取身份，姓名和招聘邮箱唯一匹配时自动关联入职档案。')}</p><p className={gray}>{t('如果未能匹配，新人会看到「等待确认」。请核对下面的待确认账号，关联后系统自动将资料待办交给新人。这里不会创建飞书组织账号，也无需填写身份编号。')}</p>
  {data.pending.length>0?<p className={say}>{t('本人已登录，待确认关联')}</p>:<p className={gray}>{t('暂无待确认的飞书登录账号。新人登录后，点击刷新查看。')}</p>}
  <div className={line}>{data.pending.length>0&&<Button kind="primary" onClick={link1}>{t('核对并关联账号')}</Button>}<Button onClick={reload}>{t('刷新登录关联状态')}</Button></div></Block>}
 {o.stage==='profile'&&<Block title={t('等待新人本人完善资料')}><p className={say}>{t('账号已关联。新人登录后先到个人资料表，也可以从头像菜单「我的档案」进。提交后交给人事核对协议、保密承诺和档案，再上传合同。')}</p>{own&&<><p className={gray}>{t('资料待办已指派给新人，无需人事代填；确需备用链接时可生成七天有效的单次收集链接，生成后由正则私信发给本人。')}</p><div className={line}><Button onClick={spare}>{t('生成备用收集链接')}</Button><Button onClick={reload}>{t('刷新资料提交状态')}</Button></div></>}</Block>}
 {o.stage==='contract'&&!own&&<Note title={t('资料已提交，等待签署合同')}>{t('人事会联系你签署合同，并上传已签署的 PDF。上传完成后，本次入职办理自动完成。')}</Note>}
 {(o.stage==='contract'||o.stage==='completed'&&materialsReady)&&<section>
  <SectionHead actions={own&&!materialsReady&&<Button onClick={confirm}>{t('登记核对结果')}</Button>}>{t('入职材料确认')}</SectionHead>
  <Group>{([[t('协议'),o.agreement_status==='signed',t('已签署'),t('待核对')],[t('保密承诺'),o.confidentiality_status==='signed',t('已签署'),t('待核对')],[t('人员档案'),!!o.personnel_confirmed,t('已确认'),t('待人事确认')]] as [string,boolean,string,string][]).map(([n,ok,yes,no])=><GroupRow key={n}><StepMark state={ok?'done':'todo'}/><span className="flex-1 text-body">{n}</span><span className={gray}>{ok?yes:no}</span></GroupRow>)}
   {own&&<><MaterialFile key={o.id+'agreement'} item={o} kind="agreement" label={t('协议')} run={a.run}/>
   <MaterialFile key={o.id+'confidentiality'} item={o} kind="confidentiality" label={t('保密承诺')} run={a.run}/></>}</Group>
 </section>}
 {own&&o.stage==='contract'&&materialsReady&&<form onSubmit={e=>{e.preventDefault();contract();}}><SectionHead>{t('上传已签署合同')}</SectionHead><Card className="space-y-4">
  <Labeled id="hr-contract-file" label={t('合同文件')} hint={t('PDF，最多8MB，加密保存。合同起止日期用于一个月提醒。')}><FilePick id="hr-contract-file" label={t('合同文件')} accept=".pdf,application/pdf" name={file?.name} onPick={setFile}/></Labeled>
  <div className="grid gap-4 md:grid-cols-2"><Labeled id="hr-contract-start" label={t('合同开始日期')}><Input id="hr-contract-start" required type="date" value={start} onInput={e=>setStart(e.currentTarget.value)} onChange={e=>setStart(e.target.value)}/></Labeled><Labeled id="hr-contract-end" label={t('合同结束日期')}><Input id="hr-contract-end" required type="date" value={end} onInput={e=>setEnd(e.currentTarget.value)} onChange={e=>setEnd(e.target.value)}/></Labeled></div>
  <Button kind="primary" type="submit" disabled={busy||!file||file.size>8*1024*1024}>{busy?t('上传中…'):t('合同已签署，上传并继续')}</Button></Card></form>}
 <PendingWork key={o.id+':'+o.revision} kind="onboarding" id={o.id} me={me}/>{a.dialog}{link&&<CollectionLinkDialog link={link} sent={sent} onClose={()=>setLink('')}/>}</div>;
}
