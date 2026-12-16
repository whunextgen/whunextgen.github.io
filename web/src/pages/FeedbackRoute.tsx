import { useState } from 'react';
import { rpc, useViews, type FeedbackIssueFailed, type Me } from '../api';
import { can, Loading } from '../ui';
import { t, tn } from '../i18n';

// 系统 › 反馈分工（0184）：头像菜单「反馈」（原来的「遇到问题？」）提交的反馈按页面分给岗位负责人，转成议题时在协助群 @ 他。
// 中心负责人可以改；分到的人停用或已不在协助群的，改 @ 兜底人。不在表里的页面由济民（中台程序）处理。
interface Route { page: string; label: string; owner_id: string | null; owner_name: string | null; sort: number; updated_by_name: string | null; updated_at: string }
interface U { id: string; name: string; active: boolean; role: string }

// 能不能改与函数 set_feedback_route 用同一权限点 feedback.route（0400）
export function FeedbackRoutePage({ me }: { me: Me }) {
  const edit = can(me, 'feedback.route');
  const { data, error, reload } = useViews<{ routes: Route[]; users: U[]; failed: FeedbackIssueFailed[] }>(edit
    ? { routes: ['feedback_route'], users: ['users'], failed: ['feedback_issue_failed'] } : { routes: ['feedback_route'], users: ['feedback_route'], failed: ['feedback_issue_failed'] });
  const [err, setErr] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const people = edit ? data.users.filter((u) => u.active).sort((a, b) => a.name.localeCompare(b.name, 'zh')) : [];
  const rows = [...data.routes].sort((a, b) => a.sort - b.sort);
  const byOwner = new Map<string, number>();
  for (const r of rows) if (r.page !== '*') byOwner.set(r.owner_name ?? t('济民（中台程序）'), (byOwner.get(r.owner_name ?? t('济民（中台程序）')) ?? 0) + 1);
  const set = async (page: string, owner: string) => { setErr(null); try { await rpc('set_feedback_route', { page, owner: owner || null }); reload(); } catch (e) { setErr((e as Error).message); } };
  const retry = async (id: string) => { setErr(null); try { await rpc('retry_feedback_issue', { id }); reload(); } catch (e) { setErr((e as Error).message); } };
  const failed = [...data.failed].sort((a, b) => a.seq - b.seq);
  return (
    <div className="wb">
      <h2>{t('反馈分工')}</h2>
      <p className="hint">{t('从头像菜单「反馈」提交的反馈，按提交时所在的页面分给岗位负责人：转成 GitHub 议题时写明负责人，并在协助群 @ 他认领。分到的人账号停用、或已不在协助群的，改 @ 兜底人。表里没有的页面（我的事项、使用指南、智能体接入等）由济民（中台程序）处理，不 @ 人。')}{edit ? t('中心负责人可以在下表直接改，改完即生效。') : t('由中心负责人调整。')}</p>
      <p className="hint">{tn('现在的分工：{0}。', { 0: [...byOwner].map(([k, n]) => t('{k} {n} 个页面', { k, n })).join(t('，')) })}</p>
      {err && <p className="err">{err}</p>}
      {failed.length > 0 && <section className="card">
        <h3>{t('没能转成议题的反馈')} <span className="h3sub">{failed.length} {t('条')}</span></h3>
        <p className="hint">{t('正则每 10 分钟试一次，试满 10 次还没在 GitHub 建成议题的（或议题在 GitHub 上被删除、转到别的仓库的）列在这里，负责人和中心负责人都收到了通知。查明原因后点「重新提交」，正则会再试；挂着的回复在议题建成后补发。')}</p>
        <div className="scroll"><table>
          <thead><tr><th>{t('反馈')}</th><th>{t('页面')}</th><th>{t('负责人')}</th><th>{t('原因')}</th><th /></tr></thead>
          <tbody>{failed.map((f) => <tr key={f.id}>
            <td className="wrap">{t('第 {seq} 号', { seq: f.seq })} · {f.user_name}<br /><span className="sub2">{f.body.length > 60 ? f.body.slice(0, 60) + '…' : f.body}</span></td>
            <td className="sub2">{f.page_title || f.page || '—'}</td><td>{f.owner_name ?? '—'}</td>
            <td className="wrap sub2">{f.last_error ?? '—'}</td>
            <td className="r">{f.can_retry && <button className="sm" onClick={() => retry(f.id)}>{t('重新提交')}</button>}</td>
          </tr>)}</tbody>
        </table></div>
      </section>}
      <div className="scroll"><table>
        <thead><tr><th>{t('页面')}</th><th>{t('地址')}</th><th>{t('负责人')}</th><th>{t('最近调整')}</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.page} style={r.page === '*' ? { background: 'var(--brand-soft, #fbefeb)' } : undefined}>
            <td>{r.label}</td><td className="sub2">{r.page === '*' ? '—' : `#/${r.page}`}</td>
            <td>{edit ? <select value={r.owner_id ?? ''} onChange={(e) => set(r.page, e.target.value)} aria-label={t('{label}的负责人', { label: r.label })}>
                <option value="">{r.page === '*' ? t('（不设兜底）') : t('济民（中台程序，不 @ 人）')}</option>
                {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select> : (r.owner_name ?? (r.page === '*' ? t('不设兜底') : t('济民（中台程序）')))}</td>
            <td className="sub2">{r.updated_by_name ? `${r.updated_by_name} ${r.updated_at.slice(5, 16).replace('T', ' ')}` : '—'}</td>
          </tr>))}</tbody>
      </table></div>
    </div>
  );
}
