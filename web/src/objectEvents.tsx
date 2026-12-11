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
};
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
              <b>{EVENT[e.event] ?? e.event}</b>
              {(e.from_state || e.to_state) && <span className="sub2"> · {e.from_state ?? '—'} → {e.to_state ?? '—'}</span>}
              {' '}<span className="sub2">· {e.actor_name ?? t('正则')}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
