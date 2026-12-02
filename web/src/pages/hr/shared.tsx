import { useState } from 'react';
import { rpc,useViews, type Me } from '../../api';
import { ActionDialog,can, type Field } from '../../ui';
import { t, LOCALE } from '../../i18n';
export type Row = Record<string, any>;
export const STATE:Record<string,string>={result_pending:t('未通过，待人事通知'),replacement_pending:t('待更换面试官'),direction_pending:t('方向待分派'),new:t('新申请'),collecting:t('待收集'),judge1:t('博士一选时'),judge2:t('博士二选时'),hr_confirm:t('人事终确认'),scheduled:t('已排期'),scoring:t('待评价'),first_approval:t('初面待确认'),second:t('二面办理'),acceptance_ready:t('待提交最终接收'),acceptance_approval:t('接收待老师确认'),onboarding:t('二面通过 · 待发起入职'),completed:t('已完成'),rejected:t('未通过'),draft:t('草稿'),pending:t('待审批'),approved:t('已批准'),returned:t('退回补充'),recorded:t('已登记'),accepted:t('已接受'),acknowledged:t('已核对'),cancelled:t('已取消')};
export const KIND:Record<string,string>={phd:t('博士'),ra:'RA',ri:'RI',master:t('硕士'),intern:t('本科科研实习'),teacher:t('老师'),postdoc:t('博士后'),visitor:t('访问学者'),external:t('其他 / 办公'),contract:t('合同'),attendance:t('参会'),dual:t('课题双选'),project:t('项目人员'),assessment:t('周期评价')};
export const date=(v:any)=>v?String(v).slice(0,10):'—';
export const time=(v:any)=>v?new Date(v).toLocaleString(LOCALE,{timeZone:'Asia/Shanghai'}):'—';
export const f=(name:string,label:string,extra:Partial<Field>={}):Field=>({name,label,...extra});
export const options=(rows:Row[]):[string,string][]=>rows.map(x=>[x.id,x.name]);
export const label=(rows:Row[],id:string)=>rows.find(x=>x.id===id)?.name??(id?t('已指派'):t('未指定'));
export const call=(kind:string,id:string|null,action:string,payload:Row={},revision=0)=>rpc('hr_action',{kind,id,action,payload,revision});
export function useActions(reload:()=>void){
 const [act,setAct]=useState<{title:string;fields:Field[];run:(v:Record<string,string>)=>Promise<unknown>;hint?:string}|null>(null);
 const [error,setError]=useState('');
 const run=async(fn:()=>Promise<unknown>)=>{try{setError('');await fn();reload();}catch(e){setError((e as Error).message);}};
 const dialog=act?<ActionDialog title={act.title} hint={act.hint} fields={act.fields} onSubmit={async v=>{await act.run(v);reload();}} onClose={()=>setAct(null)} />:null;
 return {setAct,run,dialog,error:error?<div className="msg bad" role="alert">{error}</div>:null};
}
export function Notice(){return <p className="hint">{t('新增人事流程使用现有权限与事项指派。免登录收集表可用；人事待办进入原任务管理和通知队列。本地邮件扫描可用，邮箱直连与真实飞书送达尚未接通。')}</p>;}
export function Inbox({items,me}:{items:Row[];me:Me}){const open=items.filter(x=>x.state==='open'&&x.assignee_id===me.id);return open.length?<section className="card"><h3>{t('我的待办 ·')} {open.length}</h3>{open.map(x=><p key={x.id}><a href="#/tasks">{x.text} {t('→ 任务管理')}</a><span className="sub2">{date(x.created_at)}</span></p>)}</section>:null;}
export function ApprovalButtons({items,objectId,me,actions}:{items:Row[];objectId:string;me:Me;actions:ReturnType<typeof useActions>}){return <>{items.filter(a=>a.object_id===objectId&&(a.approver_id===me.id||(can(me,'hr.manage')&&a.object_kind==='application'&&a.stage==='first'))&&a.state==='pending').map(a=><div className="acts" key={a.id}>{[['approved',t('批准')],['rejected',t('拒绝')],['returned',t('退回补充')]].filter(([decision])=>a.approver_id===me.id||decision==='approved').map(([decision,text])=><button key={decision} className="sm" onClick={()=>actions.setAct({title:`${text} · ${a.stage==='first'?t('进入二面'):a.stage==='acceptance'?t('最终接收'):t('人事事项')}`,fields:[f('note',t('备注（选填）'),{type:'area',required:false})],run:v=>call('approval',a.id,'decide',{decision,note:v.note},a.revision)})}>{text}</button>)}</div>)}</>;}

export function PendingWork({kind,id,me}:{kind:string;id:string;me:Me}){
 const {data,error,reload}=useViews<{items:Row[]}>({items:['hr_pending_work',{object_kind:kind,object_id:id}]},id);
 const [message,setMessage]=useState(''),[busy,setBusy]=useState('');
 if(!can(me,'hr.manage'))return null;
 const items=data?.items.filter(x=>x.assignee_id!==me.id)||[];
 return <section className="hr-pending-work"><h3>{t('当前节点待办与催办')}</h3>{error&&<p className="msg bad">{error.message}</p>}{message&&<p role="status" className="msg">{message}</p>}{items.length?items.map(w=><div className="hr-pending-row" key={w.id}><div><b>{w.text}</b><span className="sub2">{t('办理人：')}{w.assignee_name}</span></div><button className="ghost sm" disabled={!!busy} onClick={async()=>{setBusy(w.id);setMessage('');try{const result=await rpc('hr_urge_work',{id:w.id});setMessage(t('已将给{assignee}的催办加入飞书通知队列，实际发送由通知服务执行。', { assignee: result.assignee }));reload();}catch(e){setMessage((e as Error).message);}finally{setBusy('');}}}>{busy===w.id?t('处理中…'):t('催办')}</button></div>):<p className="hint">{data?t('当前没有需要催办的其他办理人。'):t('正在读取当前待办…')}</p>}<p className="hint">{t('仅提醒当前未办结任务的实际办理人，同一事项10分钟内不可重复催办。本地不实际发送飞书消息。')}</p></section>;
}
