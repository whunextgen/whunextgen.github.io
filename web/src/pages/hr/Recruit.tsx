import {AppointmentDialog} from './AppointmentDialog';
import {DirectionRouting} from './DirectionRouting';
import { CollectionLinkDialog } from './CollectionLinkDialog';
import { RecruitTimeline } from './RecruitTimeline';
import { ScheduleDialog } from './ScheduleDialog';
import { rpc } from '../../api';
import { useState } from 'react';
import { useViews,type Me } from '../../api';
import { can,Loading,Empty } from '../../ui';
import { type Row,STATE,KIND,f,options,label,date,time,call,useActions,Notice,Inbox,ApprovalButtons,PendingWork } from './shared';
export function Recruit({me}:{me:Me}){
 const {data,error,reload}=useViews<{apps:Row[];users:Row[];scores:Row[];approvals:Row[];people:Row[];templates:Row[];inbox:Row[];timeline:Row[];invitations:Row[];settings:Row[]}>({settings:['hr_recruit_settings'],apps:['hr_application'],users:['hr_option'],scores:['hr_score'],approvals:['hr_approval'],people:['hr_people'],templates:['hr_template'],inbox:['hr_inbox'],timeline:['hr_timeline'],invitations:['hr_invitation']});
 const [appointment,setAppointment]=useState<'first'|'second'|null>(null);
 const [schedule,setSchedule]=useState<'collect'|'first_slots'|'second_slots'|null>(null),[formLink,setFormLink]=useState(''),[linkOpen,setLinkOpen]=useState(false);
 const [selected,setSelected]=useState(new URLSearchParams(location.hash.split('?')[1]||'').get('case')||''),[query,setQuery]=useState(''),[tab,setTab]=useState('申请');const a=useActions(reload);if(!data)return <Loading error={error}/>;
 const mgr=can(me,'hr.manage'),users=data.users,app=data.apps.find(x=>x.id===selected),teacher=options(users.filter(x=>x.teacher)),userOptions=options(users);

 const appAct=(title:string,action:string,fields:ReturnType<typeof f>[]=[],parse?:(v:Record<string,string>)=>Row)=>{if(app)a.setAct({title,fields,run:v=>call('application',app.id,action,parse?parse(v):v,app.revision)});};
 const scoreRows=app?data.scores.filter(s=>s.application_id===app.id):[],average=scoreRows.length?scoreRows.reduce((n,s)=>n+Number(s.overall),0)/scoreRows.length:0;
 const approvalHistory=app?data.approvals.filter(x=>x.object_id===app.id):[];
 return <><div className="top"><h2>招录管理</h2><a className="btn ghost sm" href="#/hr/calendar">面试日历</a>{mgr&&<><button className="ghost" onClick={()=>a.setAct({title:'招录办理账号',hint:'审批老师和人事均可通过初面；谢老师主持二面，二面协调人负责二面排期。本地使用虚构账号代替，正式接入时关联真实账号。修改仅对新申请生效。',fields:[f('teacher','审批老师的账号',{options:teacher,value:data.settings[0]?.teacher_id}),f('coordinator','二面协调人的账号',{options:userOptions,value:data.settings[0]?.coordinator_id})],run:v=>rpc('hr_set_recruit_settings',v)})}>招录办理账号</button><a className="btn" href="#/hr/talent">人才库 · 新建人才</a></>}</div><Notice/>{a.error}<Inbox items={data.inbox.filter(x=>x.object_kind==='application')} me={me}/><div className="tabs">{['申请',...(mgr?['方向指派']:[])].map(t=><button key={t} className={t===tab?'on':''} onClick={()=>setTab(t)}>{t}</button>)}</div>
 {tab==='方向指派'?<DirectionRouting users={users} onSaved={reload}/>:<>
 <section className="card"><input aria-label="搜索候选人" placeholder="搜索候选人或方向" value={query} onChange={e=>setQuery(e.target.value)}/><div className="scroll"><table><thead><tr><th>候选人</th><th>类型 / 方向</th><th>当前阶段</th><th>经办</th><th/></tr></thead><tbody>{data.apps.filter(x=>(x.candidate_name+x.direction).includes(query)).map(x=><tr key={x.id}><td><b>{x.candidate_name}</b></td><td>{KIND[x.kind]} · {x.direction}</td><td>{x.closed_at?'已关闭':STATE[x.state]}{x.pause_invite?' · 暂停邀约':''}</td><td>{label(users,x.owner_id)}</td><td><button className="sm" onClick={()=>setSelected(x.id)}>查看办理</button></td></tr>)}</tbody></table></div>{!data.apps.length&&<Empty>没有你可以查看的招录事项。</Empty>}</section>
 {app&&<section className="card"><div className="top"><h3>{app.candidate_name} · {app.closed_at?'已关闭':STATE[app.state]}</h3><button className="ghost sm" onClick={()=>setSelected('')}>收起</button></div>{app.state==='onboarding'&&<div className="hr-next-step">
 <div><b>二面已通过</b><p>先在招聘推荐加入。加入申请建档后，回来使用该人员档案办理入职。</p></div>
 {mgr&&app.owner_id===me.id&&<>
 {app.candidate_id?<a className="btn ghost" href={'#/recruit?case='+app.candidate_id}>打开招聘候选人</a>:
 <button onClick={()=>a.setAct({title:'关联招聘候选人',fields:[f('resume_link','飞书简历链接（选填）',{required:false})],run:async v=>{
  const id=await rpc('hr_handoff_candidate',{id:app.id,revision:app.revision,resume_link:v.resume_link||null});
  location.hash='/recruit?case='+id;
 }})}>转到招聘推荐加入</button>}
 {app.candidate_id&&<button onClick={()=>a.run(async()=>{
  const id=await call('application',app.id,'onboard',{},app.revision);
  location.hash='/hr/onboarding?case='+id;
 })}>使用加入档案办理入职</button>}
 </>}
 </div>}<ApprovalButtons items={data.approvals} objectId={app.id} me={me} actions={a}/><div className="hr-candidate-card"><div><span className="hr-profile-kicker">CANDIDATE</span><h2>{app.candidate_name}</h2><p>{KIND[app.kind]} · {app.direction||'方向待选择'}</p><a href={'mailto:'+app.email}>{app.email||'邮箱待登记'}</a></div><dl><div><dt>材料</dt><dd>{app.material_ref||'未登记'}</dd></div><div><dt>初面博士</dt><dd>{!app.judge1_id||!app.judge2_id?'候选人选方向后由系统匹配':`${label(users,app.judge1_id)}、${label(users,app.judge2_id)}`}</dd></div><div><dt>二面主面老师</dt><dd>{label(users,app.approver_id)}</dd></div><div><dt>二面协调</dt><dd>{label(users,app.second_manager_id)}</dd></div></dl><div className="hr-appointment-cards"><article><small>初面 · 线上</small><p>{app.confirmed_start?`${time(app.confirmed_start)} ～ ${time(app.confirmed_end)}`:'尚未确认时间'}</p></article><article><small>二面 · 线上</small><p>{app.second_start?`${time(app.second_start)} ～ ${time(app.second_end)}`:'尚未排期'}</p>{app.second_meeting_note&&<p>{app.second_meeting_note}</p>}<b>{app.second_result?`结果：${app.second_result==='pass'?'通过':'未通过'}`:app.second_finished_at?'已结束，等待老师或二面协调人给出结果':app.state==='second'?'排期 / 准备中':''}</b></article></div></div>
 {formLink&&<div className="msg"><p>复制此链接发给候选人，无需登录即可选择研究方向、填写时间与备注。提交一次后关闭；重新生成会使旧链接失效。</p><input aria-label="候选人收集链接" readOnly value={formLink} onFocus={e=>e.target.select()}/><a href={formLink} target="_blank" rel="noreferrer">预览收集表</a></div>}<details className="hr-notes"><summary>沟通备注</summary><div className="hr-form-grid">{[['候选人',app.candidate_note],['博士一',app.first_note],['博士二',app.second_note]].map(([title,note])=><article className="card" key={title}><b>{title}</b><p>{note||'暂无备注'}</p></article>)}</div></details>
 <div className="acts">
 {mgr&&app.state==='replacement_pending'&&<button onClick={()=>appAct('更换面试官','replace_interviewer',[f('judge_id','替代博士（需配置此方向资格）',{options:options(users.filter(u=>u.kind==='phd'&&![app.judge1_id,app.judge2_id].includes(u.id)))})])}>处理换面试官申请</button>}
 {mgr&&!['rejected','completed'].includes(app.state)&&<button className="ghost" onClick={()=>a.setAct({
  title:'确认关闭面试流程',
  hint:'关闭后选时链接失效，待办和待发送邀约会取消。已发送或正在投递的邮件无法撤回。系统保留已填写的评价和流程记录。',
  fields:[f('note','关闭原因（选填）',{type:'area',required:false})],
  run:v=>rpc('hr_close_interview',{id:app.id,revision:app.revision,note:v.note})
 })}>关闭面试流程</button>}
 {mgr&&!app.closed_at&&!['new','completed'].includes(app.state)&&<button className="ghost" onClick={()=>appAct('回退招聘流程','rollback',[f('target','回退到节点',{options:[['collecting','重新收集时间'],['judge1','博士一选时'],['judge2','博士二选时'],['hr_confirm','人事确认时间'],['scoring','重新评价'],['second','重新办理二面']]}),f('note','备注（选填）',{required:false})])}>回退流程</button>}
 {data.inbox.some(w=>w.object_id===app.id&&w.text==='初面开始提醒'&&w.assignee_id===me.id&&w.state==='open')&&<button className="ghost" onClick={()=>a.run(()=>call('application',app.id,'ack_reminder',{},app.revision))}>已知悉初面提醒</button>}
 {mgr&&app.state==='direction_pending'&&<button onClick={()=>a.run(()=>rpc('hr_dispatch_direction',{id:app.id}))}>按已配置方向分派博士</button>}
 {mgr&&app.pause_invite&&['new','collecting'].includes(app.state)&&<button onClick={()=>appAct('解除此申请的博士邀约暂停','resume',[f('note','本次例外原因')])}>解除暂停</button>}
 {mgr&&!app.pause_invite&&['new','collecting'].includes(app.state)&&<button onClick={()=>appAct('登记人工邀约已发送','invite',[f('template_id','使用模板',{options:options(data.templates)}),f('note','发送时间、渠道及回执说明',{type:'area'})])}>登记邀约</button>}
 {mgr&&!app.pause_invite&&['new','collecting','judge1','judge2','hr_confirm','scheduled','direction_pending'].includes(app.state)&&<><button onClick={()=>a.run(async()=>{const b=await rpc('hr_create_collection',{id:app.id}) as {token:string};setFormLink(`${location.origin}/#/hr-form/${b.token}`);setLinkOpen(true);})}>生成免登录收集表链接</button><button className="ghost" onClick={()=>setSchedule('collect')}>人工补录时段</button><button className="ghost" onClick={()=>a.run(()=>rpc('hr_revoke_collection',{id:app.id}))}>撤销收集链接</button></>}
 {((app.state==='judge1'&&app.judge1_id===me.id)||(app.state==='judge2'&&app.judge2_id===me.id))&&<button onClick={()=>setSchedule(app.state==='judge1'?'first_slots':'second_slots')}>打开日历选择可用时间</button>}
 {mgr&&app.state==='hr_confirm'&&<button onClick={()=>setAppointment('first')}>确认最终时间</button>}
 {['scheduled','scoring','first_approval'].includes(app.state)&&[app.judge1_id,app.judge2_id].includes(me.id)&&<button onClick={()=>a.setAct({title:'提交本人初面评价',fields:[...['准备程度','专业基础','研究思路','沟通表达'].map(k=>f(k,`${k}（1–5）`,{type:'number',value:String(scoreRows.find(s=>s.judge_id===me.id)?.dimensions?.[k]??'')})),f('overall','独立综合分（1–5）',{type:'number',value:String(scoreRows.find(s=>s.judge_id===me.id)?.overall??'')}),...(['master','intern'].includes(app.kind)?[f('bonus','独立加分（0–5）',{type:'number',value:'0'})]:[]),f('reason','评价依据',{type:'area',value:scoreRows.find(s=>s.judge_id===me.id)?.reason||''})],run:v=>call('score',null,'submit',{application_id:app.id,overall:Number(v.overall),bonus:Number(v.bonus||0),dimensions:Object.fromEntries(['准备程度','专业基础','研究思路','沟通表达'].map(k=>[k,Number(v[k])])),reason:v.reason})})}>填写 / 更新我的评价</button>}
 {mgr&&['scheduled','scoring','first_approval'].includes(app.state)&&<button className="ghost" onClick={()=>a.run(()=>call('application',app.id,'urge_scores',{},app.revision))}>催交未提交评价</button>}
 {app.state==='second'&&!app.second_finished_at&&app.second_manager_id===me.id&&<button onClick={()=>setAppointment('second')}>安排 / 修改二面时间</button>}
 {app.state==='second'&&app.owner_id===me.id&&!app.second_finished_at&&<button className="ghost" onClick={()=>a.run(()=>call('application',app.id,'prepare_second',{},app.revision))}>已知悉，二面准备就绪</button>}
 {app.state==='second'&&app.second_start&&!app.second_finished_at&&[app.owner_id,app.second_manager_id,app.approver_id].includes(me.id)&&<button onClick={()=>appAct('确认二面已经结束','second_finish')}>确认二面结束（可提前）</button>}
 {app.state==='second'&&app.second_finished_at&&[app.second_manager_id,app.approver_id].includes(me.id)&&<button onClick={()=>appAct('确认二面结果','second_conclusion',[f('result','二面结果',{options:[['pass','通过'],['fail','拒绝']]})])}>二面结果 · 通过 / 拒绝</button>}
 {app.state==='result_pending'&&app.owner_id===me.id&&<button onClick={()=>appAct('已通知未通过结果，结束招聘','announce_result')}>已通知拒绝结果，结束流程</button>}

 {app.state==='completed'&&app.person_id&&<a className="btn ghost" href="#/hr/onboarding">查看入职办理</a>}

 </div> {(['scheduled','scoring','first_approval','second','onboarding','completed','result_pending'].includes(app.state)||scoreRows.length>0)&&<section className="hr-evaluation-card"><h3>初面评价{scoreRows.length?'':' · 暂未提交'}</h3><p className="hint">评价提交后可继续修改，直至进入二面；两份收齐自动送老师。当前可见 {scoreRows.length} 份；{scoreRows.length===2?`综合参考分 ${average.toFixed(2)} / 5`:'收齐两位评委后才形成综合参考分'}</p>{scoreRows.map(s=><p key={s.id}><b>{label(users,s.judge_id)} · {s.overall}/5</b> {s.reason}<span className="sub2">{Object.entries(s.dimensions||{}).map(([k,v])=>`${k} ${v}/5`).join(' · ')}</span>{Number(s.bonus)>0?`（独立加分 ${s.bonus}）`:''}</p>)}</section>}{app.replacement_stage&&<p className="msg">{app.replacement_stage==='judge1'?'博士一':'博士二'}申请更换面试官：{app.replacement_note||'没有共同空闲时间'}</p>}<PendingWork key={app.id+':'+app.revision} kind="application" id={app.id} me={me}/><RecruitTimeline app={app} events={data.timeline}/>
 <details className="hr-schedule-material"><summary>查看已收集的排期材料</summary><div className="hr-form-grid">{[['候选人',app.slots],['博士一',app.first_slots],['博士二',app.second_slots]].map(([name,slots])=><div key={String(name)}><b>{String(name)}</b>{(slots as Row[]).map((s,i)=><p key={i}>{time(s.start)} ～ {time(s.end)}</p>)}</div>)}</div></details>

 {approvalHistory.map(x=><p key={x.id}>{x.stage==='first'?'初面':x.stage==='acceptance'?'最终接收':x.stage}：{STATE[x.state]} · {x.note||'—'}</p>)}<p className="hint">二面结果由老师或二面协调人确认，人事接收并办理。通过后推荐加入并完成建档后，可使用该档案启动入职办理。</p></section>}
 </>}{a.dialog}{app&&appointment&&<AppointmentDialog app={app} second={appointment==='second'} onClose={()=>setAppointment(null)} onSaved={reload}/>} {linkOpen&&formLink&&<CollectionLinkDialog link={formLink} onClose={()=>setLinkOpen(false)}/>} {app&&schedule&&<ScheduleDialog app={app} stage={schedule} onClose={()=>setSchedule(null)} onSaved={reload}/>}</>;
}
