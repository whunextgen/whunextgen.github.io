import { routeHash } from '../../bridge';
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
import { t, tn } from '../../i18n';
import type { HireNav } from './Talent';
// nav：放进改版后的招录页（native/hr/HirePages.tsx）时，分段和选中的一条由地址定，见 Talent.tsx 的 HireNav
export function Recruit({me,nav}:{me:Me;nav?:HireNav}){
 const {data,error,reload}=useViews<{apps:Row[];users:Row[];scores:Row[];approvals:Row[];people:Row[];templates:Row[];inbox:Row[];timeline:Row[];invitations:Row[];settings:Row[];replacement:Row[];refusals:Row[];opportunities:Row[];projects:Row[]}>({projects:['project'],opportunities:['hr_interview_opportunity'],replacement:['hr_replacement_option'],refusals:['hr_interview_refusal_balance'],settings:['hr_recruit_settings'],apps:['hr_application'],users:['hr_option'],scores:['hr_score'],approvals:['hr_approval'],people:['hr_people'],templates:['hr_template'],inbox:['hr_inbox'],timeline:['hr_timeline'],invitations:['hr_invitation']});
 const [appointment,setAppointment]=useState<'first'|'second'|null>(null);
 const [schedule,setSchedule]=useState<'collect'|'first_slots'|'second_slots'|null>(null),[formLink,setFormLink]=useState(''),[linkOpen,setLinkOpen]=useState(false);
 const [sel0,setSel0]=useState(new URLSearchParams(routeHash().split('?')[1]||'').get('case')||''),[query,setQuery]=useState(''),[tab0,setTab0]=useState('申请');
 const selected=nav?nav.id:sel0,tab=nav?(nav.tab==='route'?'方向指派':'申请'):tab0,setSelected=(id:string)=>nav?nav.go('',id):setSel0(id),setTab=(k:string)=>nav?nav.go(k==='方向指派'?'route':'',''):setTab0(k);const a=useActions(reload);if(!data)return <Loading error={error}/>;
 const units:[string,string][]=data.projects.filter(x=>x.layer==='paper'&&x.active).sort((x,y)=>String(x.name).localeCompare(String(y.name),'zh')).map(x=>[String(x.id),String(x.name)]);
 const mgr=can(me,'hr.manage'),users=data.users,app=data.apps.find(x=>x.id===selected),teacher=options(users.filter(x=>x.teacher)),userOptions=options(users);

 const appAct=(title:string,action:string,fields:ReturnType<typeof f>[]=[],parse?:(v:Record<string,string>)=>Row)=>{if(app)a.setAct({title,fields,run:v=>call('application',app.id,action,parse?parse(v):v,app.revision)});};
 const scoreRows=app?data.scores.filter(s=>s.application_id===app.id):[],average=scoreRows.length?scoreRows.reduce((n,s)=>n+Number(s.overall),0)/scoreRows.length:0;
 const approvalHistory=app?data.approvals.filter(x=>x.object_id===app.id):[];
 return <><div className="top"><h2>{t('招录管理')}</h2><a className="btn ghost sm" href="#/hire/calendar">{t('面试日历')}</a>{mgr&&<><button className="ghost" onClick={()=>a.setAct({title:t('招录办理账号'),hint:t('审批老师和人事均可通过初面；谢老师主持二面，二面协调人负责二面排期。本地使用虚构账号代替，正式接入时关联真实账号。修改仅对新申请生效。'),fields:[f('teacher',t('审批老师的账号'),{options:teacher,value:data.settings[0]?.teacher_id}),f('coordinator',t('二面协调人的账号'),{options:userOptions,value:data.settings[0]?.coordinator_id})],run:v=>rpc('hr_set_recruit_settings',v)})}>{t('招录办理账号')}</button><a className="btn" href="#/hire">{t('人才库 · 新建人才')}</a></>}</div>{!nav&&<Notice/>}{a.error}{!(nav&&app)&&<><Inbox items={data.inbox.filter(x=>x.object_kind==='application')} me={me}/><div className="tabs">{['申请',...(mgr?['方向指派']:[])].map(tv=><button key={tv} aria-pressed={tv===tab} className={tv===tab?'on':''} onClick={()=>setTab(tv)}>{t(tv)}</button>)}</div></>}
 {tab==='方向指派'?<DirectionRouting people={data.people} trial={!!data.settings[0]?.intent_trial} onSaved={reload}/>:<>
 {!(nav&&app)&&data.opportunities.length>0&&<section className="card"><h3>{t('可主动申请的面试')}</h3>
  {data.opportunities.map(row=><div className="top" key={row.application_id}>
   <span>{row.direction} · {row.interview_intent==='lead'?t('独立牵头项目'):t('先跟随项目学习')}</span>
   <button className="ghost sm" disabled={row.volunteered} onClick={()=>a.run(()=>rpc('hr_volunteer_interview',{id:row.application_id}))}>{row.volunteered?t('已申请'):t('申请担任面试官')}</button>
  </div>)}
 </section>}
 {nav?!app&&<><div className="talent-filter"><input aria-label={t('搜索候选人')} placeholder={t('搜索候选人或方向')} value={query} onChange={e=>setQuery(e.target.value)}/></div>{nav.list(data.apps.filter(x=>(x.candidate_name+x.direction).includes(query)).map(x=>({...x,owner_name:label(users,x.owner_id)})),'application')}</>:<section className="card"><input aria-label={t('搜索候选人')} placeholder={t('搜索候选人或方向')} value={query} onChange={e=>setQuery(e.target.value)}/><div className="scroll"><table><thead><tr><th>{t('候选人')}</th><th>{t('类型 / 方向')}</th><th>{t('当前阶段')}</th><th>{t('经办')}</th><th/></tr></thead><tbody>{data.apps.filter(x=>(x.candidate_name+x.direction).includes(query)).map(x=><tr key={x.id}><td><b>{x.candidate_name}</b></td><td>{KIND[x.kind]} · {x.direction}</td><td>{x.closed_at?t('已关闭'):STATE[x.state]}{x.pause_invite?t(' · 暂停邀约'):''}</td><td>{label(users,x.owner_id)}</td><td><button className="sm" onClick={()=>setSelected(x.id)}>{t('查看办理')}</button></td></tr>)}</tbody></table></div>{!data.apps.length&&<Empty>{t('没有你可以查看的招录事项。')}</Empty>}</section>}
 {app&&nav?.head(app.candidate_name,[KIND[app.kind],app.direction,app.closed_at?t('已关闭'):STATE[app.state]].filter(Boolean).join(' · '))}
 {app&&<section className={nav?'card zz-hire-one':'card'}><div className="top"><h3>{app.candidate_name} · {app.closed_at?t('已关闭'):STATE[app.state]}</h3><button className="ghost sm" onClick={()=>setSelected('')}>{t('收起')}</button></div>{app.state==='onboarding'&&<div className="hr-next-step">
 <div><b>{t('二面已通过')}</b><p>{t('转为加入申请：一步提交。建档后自动发起入职；填了拟加入的研究单元的，单元负责人会收到「开始试做或加入名单」的任务。')}</p></div>
 {mgr&&app.owner_id===me.id&&<>
 <button onClick={()=>a.setAct({title:t('转为加入申请'),fields:[
  f('kind',t('加入类别'),{options:[['ri',t('研究实习生')],['ra',t('研究助理（中心负责人决定）')],['master',t('硕士研究生')],['phd',t('博士研究生（中心负责人决定）')],['postdoc',t('博士后（中心负责人决定）')],['visitor',t('访问学生')]],value:app.kind==='intern'?'ri':String(app.kind||'ri')}),
  f('intro',t('推荐理由（选填，留空写二面结论）'),{type:'area',required:false}),
  f('unit',t('拟加入的研究单元（选填）'),{required:false,options:units})],
  run:v=>rpc('hr_admit_candidate',{id:app.id,revision:app.revision,kind:v.kind||null,intro:v.intro||null,unit:v.unit||null})})}>{t('转为加入申请')}</button>
 {app.candidate_id&&<a className="btn ghost" href={'#/hire/candidate?case='+app.candidate_id}>{t('打开招聘候选人')}</a>}
 </>}
 </div>}<ApprovalButtons items={data.approvals} objectId={app.id} me={me} actions={a}/><div className="hr-candidate-card"><div><span className="hr-profile-kicker">CANDIDATE</span><h2>{app.candidate_name}</h2><p>{KIND[app.kind]} · {app.direction||t('方向待选择')}</p><a href={'mailto:'+app.email}>{app.email||t('邮箱待登记')}</a></div><dl><div><dt>{t('材料')}</dt><dd>{app.material_ref||t('未登记')}</dd></div><div><dt>{t('初面面试官')}</dt><dd>{!app.judge1_id||!app.judge2_id?t('候选人选方向后由系统匹配'):t('{0}、{1}', { 0: label(users,app.judge1_id), 1: label(users,app.judge2_id) })}</dd></div><div><dt>{t('进组目标')}</dt><dd>{app.interview_intent==='lead'?t('独立牵头项目'):app.interview_intent==='learn'?t('先跟随项目学习'):t('未登记')}</dd></div><div><dt>{t('二面主面老师')}</dt><dd>{label(users,app.approver_id)}</dd></div><div><dt>{t('二面协调')}</dt><dd>{label(users,app.second_manager_id)}</dd></div></dl><div className="hr-appointment-cards"><article><small>{t('初面 · 线上')}</small><p>{app.confirmed_start?t('{0} ～ {1}', { 0: time(app.confirmed_start), 1: time(app.confirmed_end) }):t('尚未确认时间')}</p></article><article><small>{t('二面 · 线上')}</small><p>{app.second_start?t('{0} ～ {1}', { 0: time(app.second_start), 1: time(app.second_end) }):t('尚未排期')}</p>{app.second_meeting_note&&<p>{app.second_meeting_note}</p>}<b>{app.second_result?t('结果：{0}', { 0: app.second_result==='pass'?t('通过'):t('未通过') }):app.second_finished_at?t('已结束，等待老师或二面协调人给出结果'):app.state==='second'?t('排期 / 准备中'):''}</b></article></div></div>
 {formLink&&<div className="msg"><p>{t('复制此链接发给候选人，无需登录即可选择研究方向、填写时间与备注。提交一次后关闭；重新生成会使旧链接失效。')}</p><input aria-label={t('候选人收集链接')} readOnly value={formLink} onFocus={e=>e.target.select()}/><a href={formLink} target="_blank" rel="noreferrer">{t('预览收集表')}</a></div>}<details className="hr-notes"><summary>{t('沟通备注')}</summary><div className="hr-form-grid">{[[t('候选人'),app.candidate_note],[t('第一位面试官'),app.first_note],[t('第二位面试官'),app.second_note]].map(([title,note])=><article className="card" key={title}><b>{title}</b><p>{note||t('暂无备注')}</p></article>)}</div></details>
 <div className="acts">
 {mgr&&app.state==='replacement_pending'&&<button onClick={()=>appAct(t('更换面试官'),'replace_interviewer',[f('judge_id',t('符合方向资格的面试官'),{options:options(data.replacement.filter(row=>row.application_id===app.id).sort((a,b)=>a.priority-b.priority||Number(b.volunteered)-Number(a.volunteered)||a.name.localeCompare(b.name,'zh-CN')))})])}>{t('处理换面试官申请')}</button>}
 {app.interview_intent&&((app.state==='judge1'&&app.judge1_id===me.id)||(app.state==='judge2'&&app.judge2_id===me.id))&&<button className="ghost" disabled={!data.refusals[0]?.remaining} onClick={()=>appAct(t('使用一张拒绝卡'),'refuse_interview')}>{t('拒绝面试')} · {data.refusals[0]?.remaining??0}/3</button>}
 {app.interview_intent&&((app.state==='judge1'&&app.judge1_id===me.id)||(app.state==='judge2'&&app.judge2_id===me.id))&&<button className="ghost" onClick={()=>appAct(t('因私人关系申请回避'),'recuse_interview')}>{t('申请回避')}</button>}
 {mgr&&app.interview_intent&&['direction_pending','replacement_pending'].includes(app.state)&&<button className="ghost" onClick={()=>appAct(t('确认无法凑齐面试官，简历拒绝'),'insufficient_interviewers')}>{t('面试官不足 · 简历拒绝')}</button>}
 {mgr&&!['rejected','completed'].includes(app.state)&&<button className="ghost" onClick={()=>a.setAct({
  title:t('确认关闭面试流程'),
  hint:t('关闭后选时链接失效，待办和待发送邀约会取消。已发送或正在投递的邮件无法撤回。系统保留已填写的评价和流程记录。'),
  fields:[f('note',t('关闭原因（选填）'),{type:'area',required:false})],
  run:v=>rpc('hr_close_interview',{id:app.id,revision:app.revision,note:v.note})
 })}>{t('关闭面试流程')}</button>}
 {mgr&&!app.closed_at&&!['new','completed'].includes(app.state)&&<button className="ghost" onClick={()=>appAct(t('回退招聘流程'),'rollback',[f('target',t('回退到节点'),{options:[['collecting',t('重新收集时间')],['judge1',t('博士一选时')],['judge2',t('博士二选时')],['hr_confirm',t('人事确认时间')],['scoring',t('重新评价')],['second',t('重新办理二面')]]}),f('note',t('备注（选填）'),{required:false})])}>{t('回退流程')}</button>}
 {data.inbox.some(w=>w.object_id===app.id&&w.text==='初面开始提醒'&&w.assignee_id===me.id&&w.state==='open')&&<button className="ghost" onClick={()=>a.run(()=>call('application',app.id,'ack_reminder',{},app.revision))}>{t('已知悉初面提醒')}</button>}
 {mgr&&app.state==='direction_pending'&&<button onClick={()=>a.run(()=>rpc('hr_dispatch_direction',{id:app.id}))}>{t('按已配置方向分派面试官')}</button>}
 {mgr&&app.pause_invite&&['new','collecting'].includes(app.state)&&<button onClick={()=>appAct(t('解除此申请的博士邀约暂停'),'resume',[f('note',t('本次例外原因'))])}>{t('解除暂停')}</button>}
 {mgr&&!app.pause_invite&&['new','collecting'].includes(app.state)&&<button onClick={()=>appAct(t('登记人工邀约已发送'),'invite',[f('template_id',t('使用模板'),{options:options(data.templates)}),f('note',t('发送时间、渠道及回执说明'),{type:'area'})])}>{t('登记邀约')}</button>}
 {mgr&&!app.pause_invite&&['new','collecting','judge1','judge2','hr_confirm','scheduled','direction_pending'].includes(app.state)&&<><button onClick={()=>a.run(async()=>{const b=await rpc('hr_create_collection',{id:app.id}) as {token:string};setFormLink(`${location.origin}/#/hr-form/${b.token}`);setLinkOpen(true);})}>{t('生成免登录收集表链接')}</button><button className="ghost" onClick={()=>setSchedule('collect')}>{t('人工补录时段')}</button><button className="ghost" onClick={()=>a.run(()=>rpc('hr_revoke_collection',{id:app.id}))}>{t('撤销收集链接')}</button></>}
 {((app.state==='judge1'&&app.judge1_id===me.id)||(app.state==='judge2'&&app.judge2_id===me.id))&&<button onClick={()=>setSchedule(app.state==='judge1'?'first_slots':'second_slots')}>{t('打开日历选择可用时间')}</button>}
 {mgr&&app.state==='hr_confirm'&&<button onClick={()=>setAppointment('first')}>{t('确认最终时间')}</button>}
 {['scheduled','scoring','first_approval'].includes(app.state)&&[app.judge1_id,app.judge2_id].includes(me.id)&&<button onClick={()=>a.setAct({title:t('提交本人初面评价'),fields:[...['准备程度','专业基础','研究思路','沟通表达'].map(k=>f(k,t('{k}（1–5）', { k: t(k) }),{type:'number',value:String(scoreRows.find(s=>s.judge_id===me.id)?.dimensions?.[k]??'')})),f('overall',t('独立综合分（1–5）'),{type:'number',value:String(scoreRows.find(s=>s.judge_id===me.id)?.overall??'')}),...(['master','intern'].includes(app.kind)?[f('bonus',t('独立加分（0–5）'),{type:'number',value:'0'})]:[]),f('reason',t('评价依据'),{type:'area',value:scoreRows.find(s=>s.judge_id===me.id)?.reason||''})],run:v=>call('score',null,'submit',{application_id:app.id,overall:Number(v.overall),bonus:Number(v.bonus||0),dimensions:Object.fromEntries(['准备程度','专业基础','研究思路','沟通表达'].map(k=>[k,Number(v[k])])),reason:v.reason})})}>{t('填写 / 更新我的评价')}</button>}
 {mgr&&['scheduled','scoring','first_approval'].includes(app.state)&&<button className="ghost" onClick={()=>a.run(()=>call('application',app.id,'urge_scores',{},app.revision))}>{t('催交未提交评价')}</button>}
 {app.state==='second'&&!app.second_finished_at&&app.second_manager_id===me.id&&<button onClick={()=>setAppointment('second')}>{t('安排 / 修改二面时间')}</button>}
 {app.state==='second'&&app.owner_id===me.id&&!app.second_finished_at&&<button className="ghost" onClick={()=>a.run(()=>call('application',app.id,'prepare_second',{},app.revision))}>{t('已知悉，二面准备就绪')}</button>}
 {app.state==='second'&&app.second_start&&!app.second_finished_at&&[app.owner_id,app.second_manager_id,app.approver_id].includes(me.id)&&<button onClick={()=>appAct(t('确认二面已经结束'),'second_finish')}>{t('确认二面结束（可提前）')}</button>}
 {app.state==='second'&&app.second_finished_at&&[app.second_manager_id,app.approver_id].includes(me.id)&&<button onClick={()=>appAct(t('确认二面结果'),'second_conclusion',[f('result',t('二面结果'),{options:[['pass',t('通过')],['fail',t('拒绝')]]})])}>{t('二面结果 · 通过 / 拒绝')}</button>}
 {app.state==='result_pending'&&app.owner_id===me.id&&<button onClick={()=>appAct(t('已通知未通过结果，结束招聘'),'announce_result')}>{t('已通知拒绝结果，结束流程')}</button>}

 {app.state==='completed'&&app.person_id&&<a className="btn ghost" href="#/onboard">{t('查看入职办理')}</a>}

 </div> {(['scheduled','scoring','first_approval','second','onboarding','completed','result_pending'].includes(app.state)||scoreRows.length>0)&&<section className="hr-evaluation-card"><h3>{t('初面评价')}{scoreRows.length?'':t(' · 暂未提交')}</h3><p className="hint">{tn('评价提交后可继续修改，直至进入二面；两份收齐自动送老师。当前可见 {length} 份；', { length: scoreRows.length })}{scoreRows.length===2?t('综合参考分 {0} / 5', { 0: average.toFixed(2) }):t('收齐两位评委后才形成综合参考分')}</p>{scoreRows.map(s=><p key={s.id}><b>{label(users,s.judge_id)} · {s.overall}/5</b> {s.reason}<span className="sub2">{Object.entries(s.dimensions||{}).map(([k,v])=>`${k} ${v}/5`).join(' · ')}</span>{Number(s.bonus)>0?t('（独立加分 {bonus}）', { bonus: s.bonus }):''}</p>)}</section>}{app.replacement_stage&&<p className="msg">{app.replacement_stage==='judge1'?t('第一位面试官'):t('第二位面试官')}{t('申请更换面试官：')}{app.replacement_note||t('没有共同空闲时间')}</p>}<PendingWork key={app.id+':'+app.revision} kind="application" id={app.id} me={me}/><RecruitTimeline app={app} events={data.timeline}/>
 <details className="hr-schedule-material"><summary>{t('查看已收集的排期材料')}</summary><div className="hr-form-grid">{[[t('候选人'),app.slots],[t('第一位面试官'),app.first_slots],[t('第二位面试官'),app.second_slots]].map(([name,slots])=><div key={String(name)}><b>{String(name)}</b>{(slots as Row[]).map((s,i)=><p key={i}>{time(s.start)} {t('～')} {time(s.end)}</p>)}</div>)}</div></details>

 {approvalHistory.map(x=><p key={x.id}>{x.stage==='first'?t('初面'):x.stage==='acceptance'?t('最终接收'):x.stage}{tn('：{0} ·', { 0: STATE[x.state] })} {x.note||'—'}</p>)}<p className="hint">{t('二面结果由老师或二面协调人确认，人事接收并办理。通过后推荐加入并完成建档后，可使用该档案启动入职办理。')}</p></section>}
 </>}{a.dialog}{app&&appointment&&<AppointmentDialog app={app} second={appointment==='second'} onClose={()=>setAppointment(null)} onSaved={reload}/>} {linkOpen&&formLink&&<CollectionLinkDialog link={formLink} onClose={()=>setLinkOpen(false)}/>} {app&&schedule&&<ScheduleDialog app={app} trial={!!data.settings[0]?.intent_trial} stage={schedule} onClose={()=>setSchedule(null)} onSaved={reload}/>}</>;
}
