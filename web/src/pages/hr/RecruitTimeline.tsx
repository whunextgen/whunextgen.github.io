import {type Row,time} from './shared';
import './timeline.css';
import { t, tn } from '../../i18n';
const nodes=[
 {label:t('申请入库'),actions:['create'],states:['new']},
 {label:t('邀约与候选人填表'),actions:['invite','collect','candidate_form'],states:['collecting']},
 {label:t('博士一选时'),actions:['first_slots'],states:['direction_pending','judge1']},
 {label:t('博士二选时'),actions:['second_slots'],states:['judge2']},
 {label:t('人事确认初面时间'),actions:['confirm'],states:['hr_confirm']},
 {label:t('初面与两位博士评价'),actions:['score_submit','submit','held'],states:['scheduled','scoring']},
 {label:t('老师 / 人事确认是否进入二面'),actions:['first_approved_by_hr','approval_first_approved','approval_first_rejected','approval_first_returned'],states:['first_approval']},
 {label:t('二面协调人排期 · 老师主持二面'),actions:['second_schedule'],states:['second']},
 {label:t('确认二面结束'),actions:['second_finish'],states:[]},
 {label:t('老师 / 二面协调人确认二面结果'),actions:['second_conclusion'],states:[]},
 {label:t('人事接收并执行结果'),actions:['announce_result'],states:[]},
 {label:t('招聘结束 · 转入独立入职流程'),actions:['onboard'],states:['onboarding','completed']}
];
const actionNames:Record<string,string>={refuse_interview:t('使用拒绝卡'),recuse_interview:t('申请回避'),volunteer_interview:t('主动申请担任面试官'),insufficient_interviewers:t('因面试官不足简历拒绝'),close_interview:t('人事关闭面试流程'),first_approved_by_hr:t('人事确认初面通过'),urge_work:t('催办当前办理人'),create:t('登记申请'),invite:t('登记邀约'),collect:t('人事补录时段'),candidate_form:t('候选人提交收集表'),direction_dispatch:t('按方向分派面试官'),first_slots:t('第一位面试官提交时段'),second_slots:t('第二位面试官提交时段'),confirm:t('确认初面时间'),submit:t('提交初面评价'),score_submit:t('提交 / 更新初面评价'),held:t('登记初面结束'),urge_scores:t('催交评价'),second_schedule:t('安排 / 更新二面时间'),rollback:t('回退招聘流程'),request_replacement:t('申请更换面试官'),replace_interviewer:t('人事更换面试官'),ack_reminder:t('已知悉初面提醒'),second_finish:t('确认二面结束'),second_conclusion:t('确认二面结果'),announce_result:t('宣布结果'),onboard:t('启动独立入职流程'),approval_first_approved:t('同意二面'),approval_first_rejected:t('拒绝二面'),approval_first_returned:t('退回补充')};
export function RecruitTimeline({app,events}:{app:Row;events:Row[]}){
 const sorted=events.filter(e=>e.application_id===app.id).sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime());
 return <section aria-label={t('候选人招聘流程时间轴')}><h3>{t('此人的招聘流程')}</h3><p className="hint">{t('节点按实际办理记录显示；回退前的记录保留在历史中。二面结论与结果通知分别留痕。未发生的节点不标记完成。')}</p><ol className="hr-timeline">{nodes.map((node,i)=>{
 const records=sorted.filter(e=>node.actions.includes(e.action));
 if(i===0&&!records.length)records.push({id:'created',created_at:app.created_at,actor_name:t('系统'),action:'create'});
 const current=(node.states.includes(app.state)&&!(i===7&&app.second_start))||(i===8&&app.state==='second'&&app.second_start&&!app.second_finished_at)||(i===9&&app.state==='second'&&app.second_finished_at)||(i===10&&app.second_result&&!app.result_announced_at);
 const status=records.length?t('已留痕'):current?t('当前待办'):app.state==='rejected'?t('流程已终止'):t('待办理');
 return <li key={node.label} className={`${records.length?'recorded':''} ${current?'current':''}`}><div className="timeline-dot"/><div><div className="top"><b>{node.label}</b><small>{status}</small></div>{records.map(e=><p className="hint" key={e.id}>{time(e.created_at)} · {e.action==='candidate_form'?t('候选人（免登录表单）'):e.actor_name} · {actionNames[e.action]||e.action}</p>)}{i===5&&app.confirmed_start&&<p className="hint">{tn('初面：{0} ～', { 0: time(app.confirmed_start) })} {time(app.confirmed_end)}</p>}{i===7&&app.second_start&&<p className="hint">{tn('二面：{0} ～', { 0: time(app.second_start) })} {time(app.second_end)}</p>}{i===9&&app.second_result&&<p>{t('结论：')}{app.second_result==='pass'?t('通过'):t('拒绝')}</p>}</div></li>;
 })}</ol><details><summary>{t('全部操作记录（含催办与修改）')}</summary>{sorted.map(e=><p className="hint" key={e.id}>{time(e.created_at)} · {e.action==='candidate_form'?t('候选人'):e.actor_name} · {actionNames[e.action]||e.action}</p>)}</details></section>;
}
