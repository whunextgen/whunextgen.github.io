import {useState} from 'react';
import {useViews,rpc} from '../../api';
import {Button,Checkbox,Empty,Foot,Loading,SearchBox,SectionHead} from '../../native/kit';
import {Pane,PlainTable} from '../../native/pane';
import {type Row,KIND,useActions} from './shared';
import {t} from '../../i18n';

export function DirectionRouting({people,trial,onSaved}:{people:Row[];trial:boolean;onSaved:()=>void}) {
 const {data,error,reload}=useViews<{directions:Row[];eligible:Row[];load:Row[];stats:Row[]}>({
  directions:['hr_direction'],eligible:['hr_interviewer_direction'],load:['hr_interview_load'],stats:['hr_interview_trial_stats']
 });
 const [query,setQuery]=useState('');
 const [saving,setSaving]=useState(false);
 const actions=useActions(()=>{reload();onSaved();});
 if(!data)return <Loading error={error}/>;

 const directions=[...data.directions].sort((a,b)=>a.sort-b.sort);
 const loads=new Map(data.load.map(row=>[row.id,row.assignments]));
 const rows=[...people].filter(row=>row.name.toLowerCase().includes(query.trim().toLowerCase()))
  .sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));

 const intentAct=()=>actions.setAct({title:trial?t('关闭进组意向试行'):t('启用进组意向试行'),fields:[],run:()=>rpc('hr_set_intent_trial',{enabled:!trial})});
 const state=(person:Row)=>person.status==='left'?t('已离开'):!person.user_id?t('未关联账号'):!person.account_active?t('账号未启用'):person.status==='pending'?t('档案待确认'):'';
 const box=(person:Row,d:Row)=>{
  const qualified=['phd','master'].includes(person.school_role)&&['active','offroll'].includes(person.status)&&!!person.account_active;
  const checked=!!person.user_id&&([d.judge1_id,d.judge2_id].includes(person.user_id)||
   data.eligible.some(row=>row.user_id===person.user_id&&row.direction_code===d.code));
  return <Checkbox className="inline-flex align-middle after:absolute after:-inset-3 after:content-['']" aria-label={person.name+' '+d.name}
   checked={checked} disabled={!qualified&&!checked||saving}
   onCheckedChange={c=>{setSaving(true);void actions.run(()=>rpc('hr_set_interviewer',{user:person.user_id,direction:d.code,enabled:c===true})).finally(()=>setSaving(false));}}/>;
 };
 return <Pane title={t('面试官配置')} actions={<Button onClick={intentAct}>{trial?t('关闭意向试行'):t('启用意向试行')}</Button>}>
  {actions.error&&<div className="mb-3">{actions.error}</div>}
  <SearchBox className="mb-3" label={t('搜索人员姓名')} value={query} onChange={setQuery}/>
  {rows.length?<PlainTable label={t('面试官配置')} rows={rows} id={p=>p.id} cols={[
   {label:t('姓名'),nw:true,cell:p=>p.name},
   {label:t('学校身份与账号'),cell:p=>[KIND[p.school_role],state(p)].filter(Boolean).join(' · ')},
   {label:t('累计指派'),r:true,cell:p=>loads.get(p.user_id)??'—'},
   ...directions.map(d=>({label:d.name as string,cell:(p:Row)=>box(p,d)}))]}/>:<Empty>{t('没有匹配的人员')}</Empty>}
  <Foot>{t('按方向勾选面试资格。独立牵头项目由博士面试，跟随项目学习优先由硕士面试，缺额由博士补足。同池优先指派累计次数较少的人。')}</Foot>
  {data.stats.length>0&&<section><SectionHead>{t('进组意向试行记录')}</SectionHead>
   <PlainTable label={t('进组意向试行记录')} rows={data.stats} id={r=>r.interview_intent} cols={[
    {label:t('进组目标'),cell:r=>r.interview_intent==='lead'?t('独立牵头项目'):t('先跟随项目学习')},
    ...([['意向表','forms'],['已凑齐两人','paired'],['主动申请','volunteered'],['使用拒绝卡','refused'],['无时间提请','no_time'],['简历拒绝','resume_rejected']] as const).map(([n,k])=>({label:t(n),r:true,cell:(r:Row)=>r[k]}))]}/></section>}
  {actions.dialog}
 </Pane>;
}
