import {useState} from 'react';
import {useViews,rpc} from '../../api';
import {Loading} from '../../ui';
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

 return <section className="card">
  <div className="top"><h3>{t('面试官配置')}</h3>
   <button className="ghost" onClick={()=>actions.setAct({
    title:trial?t('关闭进组意向试行'):t('启用进组意向试行'),
    fields:[],run:()=>rpc('hr_set_intent_trial',{enabled:!trial})
   })}>{trial?t('关闭意向试行'):t('启用意向试行')}</button>
  </div>
  <p className="hint">{t('按方向勾选面试资格。独立牵头项目由博士面试，跟随项目学习优先由硕士面试，缺额由博士补足。同池优先指派累计次数较少的人。')}</p>
  {actions.error}
  <input aria-label={t('搜索人员姓名')} placeholder={t('搜索人员姓名')} value={query} onChange={e=>setQuery(e.target.value)}/>
  <div className="scroll"><table>
   <thead><tr><th>{t('姓名')}</th><th>{t('学校身份与账号')}</th><th>{t('累计指派')}</th>{directions.map(d=><th key={d.code}>{d.name}</th>)}</tr></thead>
   <tbody>{rows.map(person=>{
    const qualified=['phd','master'].includes(person.school_role)&&['active','offroll'].includes(person.status)&&!!person.account_active;
    const status=person.status==='left'?t('已离开'):!person.user_id?t('未关联账号'):!person.account_active?t('账号未启用'):person.status==='pending'?t('档案待确认'):'';
    return <tr key={person.id}><td>{person.name}</td><td>{[KIND[person.school_role],status].filter(Boolean).join(' · ')}</td><td>{loads.get(person.user_id)??'—'}</td>
     {directions.map(d=>{
      const checked=!!person.user_id&&([d.judge1_id,d.judge2_id].includes(person.user_id)||
       data.eligible.some(row=>row.user_id===person.user_id&&row.direction_code===d.code));
      return <td key={d.code}><input type="checkbox" aria-label={person.name+' '+d.name}
       checked={checked} disabled={!qualified&&!checked||saving}
       onChange={e=>{const enabled=e.target.checked;setSaving(true);void actions.run(()=>rpc('hr_set_interviewer',{user:person.user_id,direction:d.code,enabled})).finally(()=>setSaving(false));}}/></td>;
     })}</tr>;
   })}</tbody>
  </table></div>
  {!rows.length&&<p>{t('没有匹配的人员')}</p>}
  {data.stats.length>0&&<section>
   <h3>{t('进组意向试行记录')}</h3>
   <div className="scroll"><table><thead><tr>{['进组目标','意向表','已凑齐两人','主动申请','使用拒绝卡','无时间提请','简历拒绝'].map(label=><th key={label}>{t(label)}</th>)}</tr></thead>
   <tbody>{data.stats.map(row=><tr key={row.interview_intent}>
    <td>{row.interview_intent==='lead'?t('独立牵头项目'):t('先跟随项目学习')}</td>
    <td>{row.forms}</td><td>{row.paired}</td><td>{row.volunteered}</td><td>{row.refused}</td><td>{row.no_time}</td><td>{row.resume_rejected}</td>
   </tr>)}</tbody></table></div>
  </section>}
  {actions.dialog}
 </section>;
}
