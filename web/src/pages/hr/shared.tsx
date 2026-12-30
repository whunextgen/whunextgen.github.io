import { useState } from 'react';
import { rpc,useViews, type Me } from '../../api';
import { can, type Field } from '../../base';
import { ActHost, Button, Foot, Group, ListRow, Note, SectionHead, type Act } from '../../native/kit';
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
 const [act,setAct]=useState<Act|null>(null);
 const [error,setError]=useState('');
 const run=async(fn:()=>Promise<unknown>)=>{try{setError('');await fn();reload();}catch(e){setError((e as Error).message);}};
 return {setAct,run,dialog:<ActHost act={act} onClose={()=>setAct(null)} onDone={reload}/>,error:error?<Note tone="bad">{error}</Note>:null};
}

export function PendingWork({kind,id,me}:{kind:string;id:string;me:Me}){
 const {data,error,reload}=useViews<{items:Row[]}>({items:['hr_pending_work',{object_kind:kind,object_id:id}]},id);
 const [message,setMessage]=useState(''),[busy,setBusy]=useState('');
 if(!can(me,'hr.manage'))return null;
 const items=data?.items.filter(x=>x.assignee_id!==me.id)||[];
 const urge=async(w:Row)=>{setBusy(w.id);setMessage('');try{const result=await rpc('hr_urge_work',{id:w.id});setMessage(t('已催{assignee}，由正则私信通知。', { assignee: result.assignee }));reload();}catch(e){setMessage((e as Error).message);}finally{setBusy('');}};
 return <section><SectionHead>{t('等谁办')}</SectionHead><div className="space-y-3">
  {error&&<Note tone="bad">{error.message}</Note>}{message&&<div role="status"><Note>{message}</Note></div>}
  <Group>{items.length?items.map(w=><ListRow key={w.id} title={w.text} sub={<>{t('办理人：')}{w.assignee_name}</>}><Button size="sm" disabled={!!busy} onClick={()=>void urge(w)}>{busy===w.id?t('处理中…'):t('催办')}</Button></ListRow>)
   :<ListRow dim title={data?t('没有要催的人。'):t('读取中…')}/>}</Group></div>
  <Foot>{t('催办由正则私信办理人，同一件事 10 分钟内只能催一次。')}</Foot></section>;
}
