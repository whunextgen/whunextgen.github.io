import {useState} from 'react';
import {useViews,type Me} from '../../api';
import {can,Loading,Scholar} from '../../ui';
import {type Row,date} from './shared';
import {PersonalForm} from './PersonalForm';
import { t } from '../../i18n';
import { ObjectEvents } from '../../objectEvents';
import {topicHref} from '../../nav';
export function Profile({me,id}:{me:Me;id:string}){
 const {data,error,reload}=useViews<{people:Row[];status:Row[];members:Row[];projects:Row[];aldine:Row[];github:Row[];mine:Row[]}>({people:['hr_people'],status:['hr_personal_status'],members:['project_member'],projects:['project'],aldine:['aldine_people'],github:['github_account'],mine:['coin_mine']});
 const [form,setForm]=useState(false);if(!data)return <Loading error={error}/>;
 const p=id==='self'?data.people.find(p=>p.user_id===me.id):data.people.find(p=>p.id===id);
 if(!p)return <section className='card'><h2>{t('信息收集')}</h2><p>{t('尚未关联人员档案，请联系人事确认后再填写。')}</p></section>;
 const editable=p.user_id===me.id||can(me,'hr.manage'),status=data.status.find(s=>s.person_id===p.id);
 const same=(m:Row)=>(!!p.id&&m.person_id===p.id)||(!!p.user_id&&m.user_id===p.user_id);
 const joined=data.members.filter(m=>same(m)&&!m.left_on);
 const byId=new Map<string,Row>(data.projects.map((x:Row)=>[String(x.id),x] as [string,Row]));
 const uniq=(xs:Row[])=>Array.from(new Map(xs.map(x=>[String(x.id),x] as [string,Row])).values());
 const unitRows=uniq(joined.map(m=>byId.get(String(m.project_id))).filter((x):x is Row=>!!x&&x.layer==='paper'));
 const ownedTopics=data.projects.filter(x=>x.layer==='big'&&((p.user_id&&x.owner_id===p.user_id)||(p.id&&x.owner_id===p.id)));
 const topicRows=uniq([...joined.map(m=>byId.get(String(m.project_id))).filter((x):x is Row=>!!x&&x.layer==='big'),...ownedTopics]);
 const aldine=data.aldine.filter(x=>p.user_id&&x.user_id===p.user_id);
 const gh=data.github.filter(x=>p.user_id&&x.user_id===p.user_id);
 const scholar=p.user_id===me.id?me.scholar_url:joined.find(m=>m.scholar_url)?.scholar_url;
 const mine=p.user_id===me.id?data.mine[0]:undefined;
 return <div><section className='card'><div className='top'><h2>{p.name} {t('· 信息收集')}</h2><a href='#/people'>{t('人员档案')}</a></div><p>{t('此表关联现有人员档案，不会新建重复人员。学校与研究方向会同步到档案，姓名如需更正请联系人事核对。')}</p><p className='hint'>{t('证件、手机、银行卡、合同等私密资料不会公开展示，加密保存。提交不会改变账号权限或人员身份。')}</p><p>{status?.submitted_at?t('最近提交：')+date(status.submitted_at):t('尚未提交资料')}</p>{editable&&<button onClick={()=>setForm(!form)}>{form?t('收起资料表'):t('填写 / 更新资料')}</button>}{p.user_id===me.id&&<a className='btn ghost' href='#/'>{t('我的事项')}</a>}</section>{form&&editable&&<PersonalForm person={p.id} onSaved={reload}/>}<section className='card'><div className='top'><h2>{p.name} {t('· 当前在做的事')}</h2><a href='#/people'>{t('人员档案')}</a></div><p className='hint'>{t('以下取自现有名单、课题、Aldine、GitHub 和账号资料；双周汇报按研究单元登记，个人维度正在开发，先在这里预留。')}</p><h3>{t('参与的研究单元')}</h3>{unitRows.length>0?<ul className='path-hist'>{unitRows.map(x=><li key={String(x.id)}><a href={`#/unit/${x.id}`}>{[x.code,x.name].filter(Boolean).join(' ') || String(x.id)}</a></li>)}</ul>:<p className='sub2' style={{marginLeft:0}}>{t('当前没有在名单中的研究单元。')}</p>}<h3>{t('负责或参与的课题')}</h3>{topicRows.length>0?<ul className='path-hist'>{topicRows.map(x=><li key={String(x.id)}><a href={topicHref(String(x.id))}>{[x.code,x.name].filter(Boolean).join(' ') || String(x.id)}</a>{x.owner_id===p.user_id&&<span className='sub2'>{t(' · 负责人')}</span>}</li>)}</ul>:<p className='sub2' style={{marginLeft:0}}>{t('当前没有负责或参与的课题。')}</p>}<h3>{t('双周汇报')}</h3><p className='sub2' style={{marginLeft:0}}>{t('双周汇报正在按研究单元接入，个人维度暂以占位显示；接口上线后这里会直接展示本人近期汇报。')}</p><h3>{t('个人页面与账号')}</h3><ul className='path-hist'><li>{t('Google Scholar：')}<Scholar url={scholar}/>{!scholar&&<span className='sub2'>{t('尚未登记')}</span>}</li><li>{t('Aldine：')}{aldine.length>0?aldine.map(x=><span key={String(x.user_id||x.aldine_sub||x.name)} className='sub2' style={{marginLeft:0}}>{x.aldine_names||x.aldine_sub||t('已关联')}{' '}</span>):<span className='sub2'>{t('尚未关联')}</span>}</li><li>{t('GitHub：')}{gh.length>0?gh.map(x=><a key={String(x.user_id||x.login)} href={`https://github.com/${x.login}`} target='_blank' rel='noreferrer'>{x.login||x.name}</a>):<span className='sub2'>{t('尚未关联')}</span>}</li><li>{t('名义币：')}{p.user_id===me.id?t('名义币 {n}', {n:String(mine?.nominal??'—')}):<span className='sub2'>{t('个人名义币仅本人可见')}</span>}</li></ul></section><ObjectEvents kind='person' id={String(p.id)}/></div>;
}
