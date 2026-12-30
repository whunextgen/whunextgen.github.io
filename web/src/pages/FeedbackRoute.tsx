import { useViews, type Me } from '../api';
import { Badge, Empty, Loading } from '../ui';
import { t } from '../i18n';

// 反馈 › 轮转（0651，原来的「分工」一栏，地址仍是 #/feedback/routes）：反馈不再按页面分给岗位（中心负责人 2026-12-17「不分岗位，轮转修 issue」）。
// 议题从轮转池里定负责人：手上未完成的议题最少的，一样多的最近一次指派早的先。轮转池是助理岗名单上、GitHub 账号已确认的人，
// 名单在「中心 › 任务 › 轮转」由中心负责人维护。原来的分工表保留数据，这里不再显示。
interface Pool { user_id: string; name: string; open_n: number; last_at: string | null; rank: number }
const bj = (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

export function FeedbackRoutePage({ me }: { me: Me }) {
  const { data, error } = useViews<{ pool: Pool[] }>({ pool: ['feedback_rotation'] });
  if (!data) return <Loading error={error} />;
  const pool = [...data.pool].sort((a, b) => a.rank - b.rank);
  return (
    <div className="wb">
      <h2>{t('反馈轮转')}</h2>
      <p className="hint">{t('新反馈留在正则里处理，不再转成 GitHub 议题。GitHub 议题轮转分派：手上未完成的议题最少的人先轮到，一样多的按最近一次指派早的先。')}</p>
      <p className="hint">{t('轮转池是助理岗名单上、GitHub 账号已确认的人。')}{me.role === 'director' ? <a href="#/tasks/rotation">{t('助理岗名单在「中心 › 任务 › 轮转」')}</a> : t('助理岗名单在「中心 › 任务 › 轮转」，由中心负责人维护。')}</p>
      <section className="card">
        <h3>{t('轮转池')} <span className="h3sub">{pool.length} {t('人')}</span></h3>
        {pool.length === 0 ? <Empty>{t('轮转池里还没有人：新的反馈由中心负责人兜底。')}</Empty> : <div className="scroll"><table>
          <thead><tr><th>{t('顺序')}</th><th>{t('成员')}</th><th className="r">{t('手上未完成的议题')}</th><th>{t('最近一次指派')}</th></tr></thead>
          <tbody>{pool.map((p) => <tr key={p.user_id}>
            <td>{p.rank}</td>
            <td>{p.name} {p.rank === 1 && <Badge tone="pri">{t('下一位')}</Badge>}</td>
            <td className="r">{p.open_n}</td>
            <td className="sub2">{bj(p.last_at)}</td>
          </tr>)}</tbody>
        </table></div>}
      </section>
    </div>
  );
}
