import { useViews, type ObjectEvent } from './api';
import { Empty, Loading } from './ui';
import { t } from './i18n';

// 对象的「动态」（0340）：读 api.object_events，按时间倒序列出这个对象的状态变化（谁、何时、从什么到什么）。
// 各对象页（人员档案、研究单元、课题、经费卡、支出申请……）放一块即可：<ObjectEvents kind="unit" id={id} />
// 事件由各办事函数写（emit_event），这里只读；看不到的（人事类只给能看档案的人和本人）视图里已经滤掉
const EVENT: Record<string, string> = {
  created: t('建立'), submitted: t('提交'), approved: t('批准'), rejected: t('退回'), returned: t('退回'), withdrawn: t('撤回'),
  confirmed: t('确认'), checked: t('核对'), issued: t('下达'), settled: t('结清'), closed: t('关闭'), reopened: t('重开'),
  started: t('开始'), ended: t('结束'), left: t('离开'), joined: t('加入'), updated: t('修改'), assigned: t('指派'),
  cancelled: t('取消'), done: t('办结'), effective: t('生效'), voted: t('表决'), posted: t('入账'), paid: t('支付'),
  // 研究单元、课题（12-16 改版：动态里不再露出事件代码）
  applied: t('申请成立'), reapplied: t('重新申请'), established: t('成立'), member_added: t('加入名单'), member_removed: t('移出名单'),
  owner_changed: t('换负责人'), renamed: t('改名'), recruiting_changed: t('在招募开关'), nas_bound: t('登记 NAS 目录'), qos_set: t('设集群配额'),
  resources_recall: t('收回资源'), aldine_bound: t('绑定 Aldine 项目'), aldine_unbound: t('解除 Aldine 绑定'), aldine_queued: t('Aldine 排队'),
  aldine_failed: t('Aldine 操作失败'), aldine_commits: t('读到 Aldine 提交'), aldine_comment_assigned: t('Aldine 批注指派'), aldine_comment_closed: t('Aldine 批注关闭'),
  biweekly_task_failed: t('双周表任务没建成'), biweekly_task_ticked: t('双周表任务勾了完成'),
  budget_submitted: t('提交预算'), budget_withdrawn: t('撤回预算'), budget_returned: t('退回预算'), tier_settled: t('评定完成'), cap_set: t('定上限'),
  lines_placed: t('预算行放到经费卡'), unissued: t('撤回下达'), reviewed: t('复盘'), proposal_withdrawn: t('撤回立项'),
  site_synced: t('同步到网站'), arxiv_version: t('arXiv 新版本'), arxiv_withdrawn: t('arXiv 撤稿'),
  // 其他对象（人员档案、经费卡、支出申请……）
  authors_changed: t('改作者'), final_saved: t('存定稿'), restored: t('恢复'), admitted: t('录取'), declined: t('婉拒'), exhausted: t('额度用完'), expired: t('过期'),
  revoked: t('撤销'), linked: t('关联'), examiner_joined: t('考核人加入'), task_due_soon: t('任务快到期'), task_overdue: t('任务逾期'), adjust_approved: t('调整通过'),
  adjust_returned: t('调整退回'), adjust_submitted: t('提交调整'), allocation_recalled: t('撤回放卡'), fixed_changed: t('改核定数'), items_saved: t('存明细'),
  request_blocked: t('申请被拦'), topped_up: t('补足'), topup_needed: t('需补足'), unrejected: t('撤回驳回'), due_changed: t('改截止日'), legacy_reopened: t('重开旧年度'),
  opened: t('开启'), plan_withdrawn: t('撤回方案'), stage_changed: t('换阶段'), tiers_unsettled: t('撤回评定'), status_changed: t('改状态'), bound: t('绑定'),
  frozen: t('冻结'), unfrozen: t('解冻'), awarded: t('发币'), added: t('加入'), removed: t('移出'), overdue: t('逾期'), booked: t('预约'), line_submitted: t('提交明细'),
  adopt_paid: t('采纳发币'), adopt_revoked: t('撤回采纳'), issue_failed: t('议题没建成'), issue_opened: t('建议题'), issue_retry: t('重建议题'), cutoff_earlier: t('截止提前'),
  moved: t('迁移'), school_applied: t('报学校'), school_issue_undone: t('撤回学校下达'), school_issued: t('学校下达'), school_no_set: t('登记学校编号'),
  school_reject_resolved: t('学校退回已处理'), school_rejected: t('学校退回'), ci_failed: t('检查没通过'), ci_passed: t('检查通过'), cleared: t('清除'),
  deactivated: t('停用'), registered: t('登记'), interview_scheduled: t('约面试'), interviewer_credited: t('面试官记功'), interviewer_participated: t('面试官参加'),
  interviewer_reassigned: t('换面试官'), result_announced: t('公布结果'), rolled_back: t('回退'), decided: t('决定'), completed: t('完成'),
  executor_assigned: t('指定执行人'), progress_reported: t('报进展'), materials_confirmed: t('材料确认'), minted: t('铸币'), milestone_unlinked: t('解除里程碑'),
  deleted: t('删除'), unposted: t('撤回入账'),
  changed: t('修改'), aldine_linked: t('关联 Aldine'), duty_changed: t('改岗位'), feishu_left: t('离开飞书'), kind_changed: t('改类别'), path_done: t('路径完成'),
  pending: t('待确认'), personal_link_sent: t('发个人链接'), profile_changed: t('改档案'), rank_changed: t('改级别'), rescheduled: t('改期'), unscheduled: t('取消排期'),
  advanced: t('推进'), failed: t('失败'), site_live: t('网站上线'), aldine_commented: t('Aldine 批注'), join_asked: t('申请加入'), join_declined: t('谢绝加入'),
  expiring: t('快到期'), perms_changed: t('改权限'), answered: t('答复'), asked: t('提问'), deployed: t('部署'), sent: t('发出'), skipped: t('跳过'),
  balance_reported: t('报余额'), llm_quota: t('模型额度'), llm_selected: t('选模型'), stocked: t('入库'), fulfilled: t('发放'), short: t('库存不足'), adopted: t('采纳'),
  unconfirmed: t('撤回确认'), minutes_recorded: t('记纪要'), speaker_set: t('定报告人'), transcript_confirmed: t('确认转写'), unopened: t('撤回开会'),
  vc_owner_fallback: t('换会议主持'), pdf_perm_denied: t('PDF 无权限'), reassigned: t('改派'), saved: t('保存'), goals_checked: t('核对目标'), concluded: t('结论'),
  extended: t('延长'), mentor_changed: t('换指导人'), invested: t('投入'),
};
// 状态和排队的操作也用中文；对不上的（如负责人换人时的编号）不显示
const STATE: Record<string, string> = {
  applying: t('申请中'), active: t('进行中'), ended: t('已结束'), stalled: t('停滞'), open: t('打开'), closed: t('关上'),
  draft: t('草稿'), submitted: t('已提交'), returned: t('已退回'), decided: t('已评定'), rejected: t('未通过'), issued: t('已下达'), fixed: t('评定完成'), declare: t('申报'),
  create_project: t('建项目'), share_add: t('加共享'), share_remove: t('撤共享'), merged: t('已合并'),
};
const state = (v: string | null) => v == null ? null : STATE[v] ?? (/^[0-9a-f-]{36}$/.test(v) ? null : v);
// 库里是 UTC，按北京时间显示
const when = (v: string) => { const tv = Date.parse(v); return Number.isNaN(tv) ? v : new Date(tv + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' '); };

export function ObjectEvents({ kind, id, title = t('动态'), limit = 30 }: { kind: string; id: string; title?: string; limit?: number }) {
  const { data, error } = useViews<{ rows: ObjectEvent[] }>({ rows: ['object_events', { obj_kind: kind, obj_id: id }] }, `${kind}:${id}`);
  return (
    <section className="card obj-events" aria-label={title}>
      <h3>{title}</h3>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <Empty>{t('还没有动态记录。')}</Empty> : (
        <ol className="ov-list">
          {[...data.rows].sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id).slice(0, limit).map((e) => (
            <li key={e.id}>
              <span className="sub2">{when(e.at)}（{t('北京时间')}）</span>{' '}
              <b>{EVENT[e.event] ?? t('变更')}</b>
              {(() => { const a = state(e.from_state), b = state(e.to_state); return (a || b) && <span className="sub2"> · {a ? `${a} → ` : ''}{b ?? '—'}</span>; })()}
              {' '}<span className="sub2">· {e.actor_name ?? t('正则')}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
