import { useState } from 'react';
import { rpc, useViews, type FeedbackIssueFailed, type Me } from '../api';
import { Badge, Empty, Loading } from '../ui';
import { t } from '../i18n';

// 反馈 › 轮转（0651，原来的「分工」一栏，地址仍是 #/feedback/routes）：反馈不再按页面分给岗位（中心负责人 2026-12-17「不分岗位，轮转修 issue」）。
// 转成议题时从轮转池里定负责人：手上未完成的议题最少的，一样多的最近一次指派早的先。轮转池是助理岗名单上、GitHub 账号已确认的人，
// 名单在「中心 › 任务 › 轮转」由中心负责人维护。原来的分工表保留数据，这里不再显示。
interface Pool { user_id: string; name: string; open_n: number; last_at: string | null; rank: number }
const bj = (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

export function FeedbackRoutePage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ pool: Pool[]; failed: FeedbackIssueFailed[] }>({ pool: ['feedback_rotation'], failed: ['feedback_issue_failed'] });
  const [err, setErr] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const retry = async (id: string) => { setErr(null); try { await rpc('retry_feedback_issue', { id }); reload(); } catch (e) { setErr((e as Error).message); } };
  const failed = [...data.failed].sort((a, b) => a.seq - b.seq);
  const pool = [...data.pool].sort((a, b) => a.rank - b.rank);
  return (
    <div className="wb">
      <h2>{t('反馈轮转')}</h2>
      <p className="hint">{t('从头像菜单「反馈」提交的反馈不再按页面分给岗位，转成 GitHub 议题时轮转分派：手上未完成的议题最少的人先轮到，一样多的按最近一次指派早的先。议题正文只写「轮转分派」，不写姓名；议题指派给这个人确认过的 GitHub 账号，协助群里 @ 他认领。轮转池里没人时由中心负责人兜底，议题不指派。')}</p>
      <p className="hint">{t('轮转池是助理岗名单上、GitHub 账号已确认的人。')}{me.role === 'director' ? <a href="#/tasks/rotation">{t('助理岗名单在「中心 › 任务 › 轮转」')}</a> : t('助理岗名单在「中心 › 任务 › 轮转」，由中心负责人维护。')}</p>
      {err && <p className="err">{err}</p>}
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
      {failed.length > 0 && <section className="card">
        <h3>{t('没能转成议题的反馈')} <span className="h3sub">{failed.length} {t('条')}</span></h3>
        <p className="hint">{t('正则每 10 分钟试一次，试满 10 次还没在 GitHub 建成议题的（或议题在 GitHub 上被删除、转到别的仓库的）列在这里，负责人和中心负责人都收到了通知。查明原因后点「重新提交」，正则会再试；挂着的回复在议题建成后补发。')}</p>
        <div className="scroll"><table>
          <thead><tr><th>{t('反馈')}</th><th>{t('页面')}</th><th>{t('负责人')}</th><th>{t('原因')}</th><th /></tr></thead>
          <tbody>{failed.map((f) => <tr key={f.id}>
            <td className="wrap">{t('第 {seq} 号', { seq: f.seq })} · {f.user_name}<br /><span className="sub2">{f.body.length > 60 ? f.body.slice(0, 60) + '…' : f.body}</span></td>
            <td className="sub2">{f.page_title || f.page || '—'}</td><td>{f.owner_name ?? t('中心负责人')}</td>
            <td className="wrap sub2">{f.last_error ?? '—'}</td>
            <td className="r">{f.can_retry && <button className="sm" onClick={() => retry(f.id)}>{t('重新提交')}</button>}</td>
          </tr>)}</tbody>
        </table></div>
      </section>}
    </div>
  );
}
