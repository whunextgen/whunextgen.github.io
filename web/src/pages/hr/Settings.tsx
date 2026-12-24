// 设置 › 招聘、设置 › 人员（12-23 从「招录」「人员档案」「考核」几页挪来）：配置一类的事，按原来的权限可见。
import {useState} from 'react';
import {rpc,useViews,type Me,type User} from '../../api';
import {ActionDialog,Badge,Loading,can,type Field} from '../../ui';
import {ArrAdmin} from '../../arr';
import {AldineManual} from '../../aldineManual';
import {t} from '../../i18n';
import {type Row,f,options,useActions} from './shared';
import {DirectionRouting} from './DirectionRouting';
import {MailSettings} from './MailSettings';
import {SiteContact} from './SiteContact';

export function RecruitSettings({me}:{me:Me}){
 const hr=can(me,'hr.manage');
 return <><Quotas director={me.role==='director'}/>{hr&&<Interviewers/>}<MailTemplates canEdit={me.role==='director'||can(me,'recruit.manage')}/>{hr&&<MailSettings me={me}/>}</>;
}
// 年度名额（0124）：博士、博士后、研究助理按年度定名额，没定的送不了决定
interface Quota{year:number;kind:string;kind_label:string;quota:number|null;used:number}
function Quotas({director}:{director:boolean}){
 const {data,error,reload}=useViews<{quota:Quota[]}>({quota:['admission_quota']});
 const a=useActions(reload);if(!data)return <Loading error={error}/>;
 return <>{a.error}<section className="card"><h3>{t('年度名额')}</h3><p className="hint">{t('由中心负责人确定。没确定名额的类别，送不了决定；已用的含在办和已录用的。')}</p>
  <table><thead><tr><th>{t('年度')}</th><th>{t('类别')}</th><th className="r">{t('名额')}</th><th className="r">{t('已用')}</th><th/></tr></thead><tbody>{data.quota.map(x=><tr key={x.year+x.kind}><td>{x.year}</td><td>{x.kind_label}</td><td className="r">{x.quota??t('未确定')}</td><td className="r">{x.used}</td>
   <td className="r">{director&&<button className="sm ghost" onClick={()=>a.setAct({title:t('{year} 年度{kind_label}名额',{year:x.year,kind_label:x.kind_label}),fields:[f('q',t('名额（人）'),{type:'number',value:x.quota==null?'':String(x.quota)})],run:v=>rpc('set_admission_quota',{year:x.year,kind:x.kind,quota:v.q})})}>{t('确定名额')}</button>}</td></tr>)}</tbody></table></section>{a.dialog}</>;
}
// 面试官、方向和办理账号
function Interviewers(){
 const {data,error,reload}=useViews<{settings:Row[];users:Row[];people:Row[]}>({settings:['hr_recruit_settings'],users:['hr_option'],people:['hr_people']});
 const a=useActions(reload);if(!data)return <Loading error={error}/>;
 const s=data.settings[0],name=(id:string)=>data.users.find(u=>u.id===id)?.name??t('未指定');
 return <>{a.error}<section className="card"><div className="top"><h3>{t('二面')}</h3><button className="ghost sm" onClick={()=>a.setAct({title:t('二面由谁办'),hint:t('改了只对之后的申请生效。'),
  fields:[f('teacher',t('主持二面的老师'),{options:options(data.users.filter(x=>x.teacher)),value:s?.teacher_id}),f('coordinator',t('安排二面时间的人'),{options:options(data.users),value:s?.coordinator_id})],run:v=>rpc('hr_set_recruit_settings',v)})}>{t('修改')}</button></div>
  <p>{t('主持 {0}，排时间 {1}',{0:name(s?.teacher_id),1:name(s?.coordinator_id)})}</p></section>
  <DirectionRouting people={data.people} trial={!!s?.intent_trial} onSaved={reload}/>{a.dialog}</>;
}

// 给申请人的信（0560）：正文由管招聘的人或中心负责人确认，确认前不发
interface MailTpl{key:string;label:string;sort:number;subject:string|null;body:string;draft:string;enabled:boolean}
function MailTemplates({canEdit}:{canEdit:boolean}){
 const {data,reload}=useViews<{tpl:MailTpl[]}>({tpl:['hr_mail_tpl']});
 const [act,setAct]=useState<{title:string;hint:string;fields:Field[];run:(v:Record<string,string>)=>Promise<unknown>}|null>(null);
 if(!data||data.tpl.length===0)return null;
 return <section className="card"><h3>{t('给申请人的信')}</h3>
  <p className="hint">{t('不录用、面试没有通过、面试时间定下来后，经招聘邮箱给申请人发信。正文确认过的才发。正文里可以用 {{姓名}}，时间信还可以用 {{轮次}}、{{时间}}、{{会议}}。')}</p>
  <table><tbody>{[...data.tpl].sort((a,b)=>a.sort-b.sort).map(x=><tr key={x.key}><td>{t(x.label)}</td><td><Badge tone={x.enabled?'ok':'warn'}>{x.enabled?t('已启用'):t('正文待确认')}</Badge></td>
   <td className="r">{canEdit&&<button className="sm ghost" onClick={()=>setAct({title:t('确认正文：{label}',{label:t(x.label)}),hint:x.enabled?t('清空正文即停发这类信。'):t('下面先填好了建议正文，改好后保存即启用。'),
    fields:[{name:'subject',label:t('标题'),value:x.subject??''},{name:'body',label:t('正文'),type:'area',required:false,value:x.body||x.draft}],run:v=>rpc('set_hr_mail_tpl',{key:x.key,subject:v.subject,body:v.body})})}>{x.enabled?t('修改正文'):t('确认正文')}</button>}</td></tr>)}</tbody></table>
  {act&&<ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={t('保存')} onSubmit={async v=>{await act.run(v);reload();}} onClose={()=>setAct(null)}/>}</section>;
}

// 中心网站和飞书通讯录、ARR 担保、Aldine 上要人办的事
export function PeopleSettings({me}:{me:Me}){
 const {data,error}=useViews<{users:User[]}>({users:['users']});
 if(!data)return <Loading error={error}/>;
 return <><AldineManual kind="token"/>{can(me,'people.manage')&&<SiteContact/>}<ArrAdmin me={me} users={data.users}/></>;
}
