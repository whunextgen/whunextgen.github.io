import {type Row,time} from './shared';
import './timeline.css';
const nodes=[
 {label:'申请入库',actions:['create'],states:['new']},
 {label:'邀约与候选人填表',actions:['invite','collect','candidate_form'],states:['collecting']},
 {label:'博士一选时',actions:['first_slots'],states:['direction_pending','judge1']},
 {label:'博士二选时',actions:['second_slots'],states:['judge2']},
 {label:'人事确认初面时间',actions:['confirm'],states:['hr_confirm']},
 {label:'初面与两位博士评价',actions:['score_submit','submit','held'],states:['scheduled','scoring']},
 {label:'老师 / 人事确认是否进入二面',actions:['first_approved_by_hr','approval_first_approved','approval_first_rejected','approval_first_returned'],states:['first_approval']},
 {label:'二面协调人排期 · 老师主持二面',actions:['second_schedule'],states:['second']},
 {label:'确认二面结束',actions:['second_finish'],states:[]},
 {label:'老师 / 二面协调人确认二面结果',actions:['second_conclusion'],states:[]},
 {label:'人事接收并执行结果',actions:['announce_result'],states:[]},
 {label:'招聘结束 · 转入独立入职流程',actions:['onboard'],states:['onboarding','completed']}
];
const actionNames:Record<string,string>={close_interview:'人事关闭面试流程',first_approved_by_hr:'人事确认初面通过',urge_work:'催办当前办理人',create:'登记申请',invite:'登记邀约',collect:'人事补录时段',candidate_form:'候选人提交收集表',direction_dispatch:'按方向分派面试博士',first_slots:'提交博士一时段',second_slots:'提交博士二时段',confirm:'确认初面时间',submit:'提交初面评价',score_submit:'提交 / 更新初面评价',held:'登记初面结束',urge_scores:'催交评价',second_schedule:'安排 / 更新二面时间',rollback:'回退招聘流程',request_replacement:'申请更换面试官',replace_interviewer:'人事更换面试官',ack_reminder:'已知悉初面提醒',second_finish:'确认二面结束',second_conclusion:'确认二面结果',announce_result:'宣布结果',onboard:'启动独立入职流程',approval_first_approved:'同意二面',approval_first_rejected:'拒绝二面',approval_first_returned:'退回补充'};
export function RecruitTimeline({app,events}:{app:Row;events:Row[]}){
 const sorted=events.filter(e=>e.application_id===app.id).sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime());
 return <section aria-label="候选人招聘流程时间轴"><h3>此人的招聘流程</h3><p className="hint">节点按实际办理记录显示；回退前的记录保留在历史中。二面结论与结果通知分别留痕。未发生的节点不标记完成。</p><ol className="hr-timeline">{nodes.map((node,i)=>{
 const records=sorted.filter(e=>node.actions.includes(e.action));
 if(i===0&&!records.length)records.push({id:'created',created_at:app.created_at,actor_name:'系统',action:'create'});
 const current=(node.states.includes(app.state)&&!(i===7&&app.second_start))||(i===8&&app.state==='second'&&app.second_start&&!app.second_finished_at)||(i===9&&app.state==='second'&&app.second_finished_at)||(i===10&&app.second_result&&!app.result_announced_at);
 const status=records.length?'已留痕':current?'当前待办':app.state==='rejected'?'流程已终止':'待办理';
 return <li key={node.label} className={`${records.length?'recorded':''} ${current?'current':''}`}><div className="timeline-dot"/><div><div className="top"><b>{node.label}</b><small>{status}</small></div>{records.map(e=><p className="hint" key={e.id}>{time(e.created_at)} · {e.action==='candidate_form'?'候选人（免登录表单）':e.actor_name} · {actionNames[e.action]||e.action}</p>)}{i===5&&app.confirmed_start&&<p className="hint">初面：{time(app.confirmed_start)} ～ {time(app.confirmed_end)}</p>}{i===7&&app.second_start&&<p className="hint">二面：{time(app.second_start)} ～ {time(app.second_end)}</p>}{i===9&&app.second_result&&<p>结论：{app.second_result==='pass'?'通过':'拒绝'}</p>}</div></li>;
 })}</ol><details><summary>全部操作记录（含催办与修改）</summary>{sorted.map(e=><p className="hint" key={e.id}>{time(e.created_at)} · {e.action==='candidate_form'?'候选人':e.actor_name} · {actionNames[e.action]||e.action}</p>)}</details></section>;
}
