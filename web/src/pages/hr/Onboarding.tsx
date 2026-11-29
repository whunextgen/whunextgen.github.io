import {useState} from 'react';
import {useViews,rpc,type Me} from '../../api';
import {Loading,can} from '../../ui';
import {type Row,f,useActions,time,PendingWork} from './shared';
import {PersonalForm,hrRequest} from './PersonalForm';
import {CollectionLinkDialog} from './CollectionLinkDialog';
const stages=[['notification','通知录用结果'],['accounts','本人飞书登录'],['profile','本人完善资料'],['contract','签署合同'],['completed','入职完成']];
function MaterialFile({item,kind,label,run}:{item:Row;kind:string;label:string;run:(fn:()=>Promise<unknown>)=>Promise<void>}){
 const [busy,setBusy]=useState(false);
 const filename=item[kind+'_filename'];
 const endpoint='/api/hr/onboarding-material';
 return <div className="field">
  <b>{label} PDF</b>
  {filename&&<button className="ghost sm" onClick={()=>void run(async()=>{
   const file=await hrRequest(endpoint+'?'+new URLSearchParams({id:item.id,kind}));
   const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],{type:'application/pdf'}));
   const link=document.createElement('a');link.href=url;link.download=file.filename;link.click();
   setTimeout(()=>URL.revokeObjectURL(url),30000);
  })}>下载 {filename}</button>}
  {item.stage==='contract'&&<input aria-label={label+' PDF'} type="file" accept=".pdf,application/pdf" disabled={busy} onChange={e=>{
   const input=e.currentTarget,file=input.files?.[0];if(!file)return;
   setBusy(true);
   void run(async()=>{
    if(file.size>8388608)throw Error('只接受 8MB 以内的 PDF');
    const base64=await new Promise<string>((resolve,reject)=>{
     const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);
     reader.onerror=()=>reject(Error('无法读取文件'));reader.readAsDataURL(file);
    });
    await hrRequest(endpoint,{id:item.id,kind,revision:item.revision,filename:file.name,base64});
   }).finally(()=>{input.value='';setBusy(false);});
  }}/>}
 </div>;
}
export function Onboarding({me}:{me:Me}){
 const {data,error,reload}=useViews<{items:Row[];status:Row[];pending:Row[];people:Row[]}>({people:['person'],items:['hr_onboarding'],status:['hr_personal_status'],pending:['hr_pending_account']});
 const [selected,setSelected]=useState(new URLSearchParams(location.hash.split('?')[1]||'').get('case')||''),[link,setLink]=useState(''),[form,setForm]=useState(false),[file,setFile]=useState<File|null>(null),[start,setStart]=useState(''),[end,setEnd]=useState(''),[busy,setBusy]=useState(false);
 const a=useActions(reload);if(!data)return <Loading error={error}/>;const o=data.items.find(x=>x.id===selected)||(data.items.length===1?data.items[0]:undefined),own=o?.owner_id===me.id&&can(me,'hr.manage');
 const materialsReady=o?.agreement_status==='signed'&&o?.confidentiality_status==='signed'&&o?.personnel_confirmed;
 const action=(name:string,values:Row={})=>rpc('hr_onboarding_action',{id:o?.id,action:name,data:values,revision:o?.revision});
 return <><div className="top"><div><p className="hint">人事 / 独立办理流程</p><h2>入职办理</h2></div><div className="acts">{can(me,'hr.manage')&&can(me,'people.manage')&&<button onClick={()=>a.setAct({title:'从人员档案办理入职',hint:'复用已有档案，不重复建人。已存在入职事项时直接打开原事项。尚未建档的请先在人员档案登记。',fields:[f('person','人员档案',{options:data.people.filter(p=>['active','offroll'].includes(p.status)).map(p=>[p.id,p.name])})],run:async v=>{const id=await rpc('hr_start_person_onboarding',{person:v.person});setSelected(id);}})}>从已有档案发起入职</button>}<a className="btn ghost" href="#/people">人员档案</a><a className="btn ghost" href="#/hr/recruit">招录管理</a></div></div>{a.error}<section className="card"><div className="hr-onboarding-list">{data.items.map(x=><button className={x.id===selected?'on':'ghost'} key={x.id} onClick={()=>{setSelected(x.id);setForm(false);}}>{x.name} · {stages.find(s=>s[0]===x.stage)?.[1]}</button>)}</div>{!data.items.length&&<p className="hint">人事在通过二面的申请中点击“办理入职”，即可创建独立入职事项。</p>}</section>{o&&<><section className="card"><div className="top"><h2>{o.name} · 入职办理</h2><a href={'#/profile/'+o.person_id}>查看信息收集 →</a></div><ol className="hr-onboard-progress">{stages.map(([key,title],i)=><li className={o.stage===key?'current':i<stages.findIndex(s=>s[0]===o.stage)?'done':''} key={key}><span>{i+1}</span><b>{title}</b></li>)}</ol><p className="hint">创建于 {time(o.created_at)} · 招聘流程已交接至此独立事项。</p>
 {own&&o.stage==='notification'&&<><p>请实际通知候选人录用结果，再登记完成。任务不会代为发送邮件或飞书。</p><button onClick={()=>a.run(()=>action('notified'))}>已通知录用结果，继续账号办理</button></>}
 {own&&o.stage==='accounts'&&<div className="hr-account-wait"><h3>等待新人用飞书登录</h3><p>请先协助新人加入组织飞书，再通知本人打开中台并点击“飞书登录”。系统会自动获取身份，姓名和招聘邮箱唯一匹配时自动关联入职档案。</p><p className="hint">如果未能匹配，新人会看到“等待人事确认”。请核对下面的待确认账号，关联后系统自动将资料待办交给新人。这里不会创建飞书组织账号，也无需填写身份编号。</p><button className="ghost" onClick={reload}>刷新登录关联状态</button>{data.pending.length>0?<><h4>本人已登录，待确认关联</h4><button onClick={()=>a.setAct({title:'关联新人已登录的账号',hint:'请先核对姓名和邮箱确为该新人本人。仅关联当前入职档案，不授予额外权限。',fields:[f('user_id','待确认账号',{options:data.pending.map(u=>[u.id,`${u.name} · ${u.email||'未提供邮箱'}`])})],run:v=>action('link_account',v)})}>核对并关联账号</button></>:<p>暂无待确认的飞书登录账号。新人登录后，点击刷新查看。</p>}</div>}
 {o.stage==='profile'&&<><h3>等待新人本人完善资料</h3><p>账号已关联。新人登录后会进入此事项，也可从“信息收集 → 填写 / 更新资料”完成。提交后交给人事核对协议、保密承诺和档案，再上传合同。</p>{own&&<><p className="hint">资料待办已指派给新人，无需人事代填；确需备用链接时可生成七天有效的单次收集链接。</p><button className="ghost" onClick={()=>a.run(async()=>{const b=await hrRequest('/api/hr/personal-link',{person:o.person_id});setLink(location.origin+'/#/hr-personal/'+b.token);})}>生成备用收集链接</button><button className="ghost" onClick={reload}>刷新资料提交状态</button></>}{o.user_id===me.id&&<button onClick={()=>setForm(!form)}>本人填写入职资料</button>}</>}
 {o.stage==='contract'&&!own&&<div className="msg"><h3>资料已提交，等待签署合同</h3><p>人事会联系你签署合同，并上传已签署的 PDF。上传完成后，本次入职办理自动完成。</p></div>}
 {(o.stage==='contract'||o.stage==='completed'&&materialsReady)&&<section className="card hr-material-confirm">
 <h3>入职材料确认</h3>
 <ul><li>协议 · {o.agreement_status==='signed'?'已签署':'待核对'}</li>
 <li>保密承诺 · {o.confidentiality_status==='signed'?'已签署':'待核对'}</li>
 <li>人员档案 · {o.personnel_confirmed?'已确认':'待人事确认'}</li></ul>
 {own&&<div className="hr-form-grid">
  <MaterialFile key={o.id+'agreement'} item={o} kind="agreement" label="协议" run={a.run}/>
  <MaterialFile key={o.id+'confidentiality'} item={o} kind="confidentiality" label="保密承诺" run={a.run}/>
 </div>}
 {own&&!materialsReady&&<button onClick={()=>a.setAct({
  title:'确认入职材料',
  hint:'请核对已签署的协议、保密承诺及现有人员档案，通过后可上传合同。',
  fields:[f('agreement','协议',{options:[['pending','待签署'],['signed','已签署']],value:o.agreement_status}),
   f('confidentiality','保密承诺',{options:[['pending','待签署'],['signed','已签署']],value:o.confidentiality_status}),
   f('personnel','人员档案',{options:[['pending','待核对'],['confirmed','已核对确认']],value:o.personnel_confirmed?'confirmed':'pending'})],
  run:v=>rpc('hr_onboarding_confirm_materials',{id:o.id,agreement:v.agreement,confidentiality:v.confidentiality,personnel:v.personnel==='confirmed',revision:o.revision})
 })}>登记核对结果</button>}
 </section>}
 {own&&o.stage==='contract'&&materialsReady&&<form className="hr-contract-form" onSubmit={e=>{e.preventDefault();if(!file||busy)return;setBusy(true);a.run(async()=>{const base64=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=()=>fail(Error('无法读取文件'));r.readAsDataURL(file);});await hrRequest('/api/hr/contract',{id:o.id,revision:o.revision,filename:file.name,base64,start,end});setFile(null);}).finally(()=>setBusy(false));}}><h3>上传已签署合同</h3><p className="hint">PDF，最多8MB，加密保存。合同起止日期用于一个月提醒。</p><label className="field">合同文件<input required type="file" accept=".pdf,application/pdf" onChange={e=>setFile(e.target.files?.[0]||null)}/></label><div className="hr-form-grid"><label className="field">合同开始日期<input required type="date" value={start} onInput={e=>setStart(e.currentTarget.value)} onChange={e=>setStart(e.target.value)}/></label><label className="field">合同结束日期<input required type="date" value={end} onInput={e=>setEnd(e.currentTarget.value)} onChange={e=>setEnd(e.target.value)}/></label></div><button disabled={busy||!file||file.size>8*1024*1024}>{busy?'上传中…':'合同已签署，上传并继续'}</button></form>}
 <PendingWork key={o.id+':'+o.revision} kind="onboarding" id={o.id} me={me}/>{o.stage==='completed'&&<p className="msg">入职办理已完成。资料、合同已在系统留存。 <a href="#/members">打开加入与考核</a></p>}</section>{form&&<PersonalForm key={o.id} person={o.person_id} onSaved={()=>{setForm(false);reload();}}/>}</>}{a.dialog}{link&&<CollectionLinkDialog link={link} onClose={()=>setLink('')}/>}</>;
}
