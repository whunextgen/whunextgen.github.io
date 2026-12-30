import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { Badge, Empty, Loading } from '../ui';
import { t, tn } from '../i18n';

// 群通知记录（0282）：正则发到飞书群的通知，系统自动发的和人写的（组内宣传「发通知」）放在一起。
// 视图 api.group_notice_log 只给审批人和中心负责人返回内容，别人看到的是空表。
type State = 'queued' | 'sending' | 'sent' | 'failed' | 'held' | 'merged' | 'log';
interface Log {
  id: number; target: string; chat_name: string | null; title: string | null; preview: string | null; at_all: boolean;
  created_at: string; sent_at: string | null; status: State; last_error: string | null; attempts: number | null;
  manual: boolean; promotion_seq: number | null; direct: boolean; user_name: string | null; decided_by_name: string | null;
  edit_state: State | null; edit_error: string | null; edited_at: string | null;
  can_resend?: boolean; edit_id?: number | null; can_resend_edit?: boolean;   // 发送失败的可以重发（0341）
}

const ST: Record<State, [string, string]> = { queued: [t('排队中'), 'warn'], sending: [t('发送中'), 'warn'], sent: [t('已发出'), 'ok'], failed: [t('发送失败'), 'bad'], held: [t('等 9:00 合并'), 'warn'], merged: [t('已并进 9:00 那一条'), 'ok'], log: [t('没有发，只留记录'), ''] };
const EDIT: Record<State, string> = { queued: t('修改排队中'), sending: t('修改排队中'), sent: t('已修改'), failed: t('修改失败'), held: t('修改排队中'), merged: t('已修改'), log: t('没有改') };
// 库里是 UTC，按北京时间显示
const when = (v: string | null | undefined) => {
  const tv = v ? Date.parse(v) : NaN;
  return Number.isNaN(tv) ? '—' : new Date(tv + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');
};

// 每页条数。api.group_notice_log 没有 limit/offset 参数，先全量取回再在前端切页，这样不用改视图签名
const PAGE = 50;

// 本人发出的、没送达的通知（0540）：发送失败的可以重发；收件人收不到飞书消息的，对方有了飞书身份或指定了接手人后自动补发
interface Ret { id: number; kind: 'failed' | 'undelivered'; recipient: string; text: string; reason: string | null; created_at: string; outbox_id: number | null; can_resend: boolean }
export function NoticeReturn() {
  const { data, reload } = useViews<{ rows: Ret[] }>({ rows: ['notice_return'] });
  const [err, setErr] = useState('');
  if (!data || data.rows.length === 0) return null;
  const act = async (f: () => Promise<unknown>) => { setErr(''); try { await f(); reload(); } catch (e) { setErr((e as Error).message); } };
  return (
    <section className="card">
      <h3>{t('我发出的没送达的通知')} <span className="h3sub">{data.rows.length} {t('条')}</span></h3>
      <p className="hint">{t('你办事时正则替你发出的通知，有的没送到：发送失败的可以重发；对方账号停用或没有飞书身份的，对方有了飞书身份或指定了消息接手人后自动补发。知道了的点「知道了」，待办里就不再列。')}</p>
      {err && <p className="msg bad">{err}</p>}
      <div className="tw"><table>
        <thead><tr><th>{t('收件人')}</th><th>{t('内容')}</th><th>{t('原因')}</th><th>{t('时间')}</th><th /></tr></thead>
        <tbody>{data.rows.map((r) => (
          <tr key={r.id}>
            <td>{r.recipient}</td>
            <td className="wrap" style={{ maxWidth: 360 }}>{r.text}</td>
            <td className="sub2">{r.kind === 'failed' ? t('发送失败') : t('对方收不到飞书消息')}{r.reason ? ` · ${r.reason}` : ''}</td>
            <td className="sub2">{when(r.created_at)}</td>
            <td className="r">
              {r.can_resend && r.outbox_id != null && <button className="sm" onClick={() => act(() => rpc('outbox_resend', { id: r.outbox_id }))}>{t('重发')}</button>}{' '}
              <button className="ghost sm" onClick={() => act(() => rpc('notice_return_ack', { id: r.id }))}>{t('知道了')}</button>
            </td>
          </tr>))}</tbody>
      </table></div>
    </section>
  );
}

export function GroupNoticePage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ rows: Log[] }>({ rows: ['group_notice_log'] });
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState('');
  // 重发：失败的那一条重新排队，下一轮（约 5 分钟内）发出
  const resend = async (id: number) => {
    setBusy(id); setErr('');
    try { await rpc('outbox_resend', { id }); reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  const [only, setOnly] = useState<'' | 'manual' | 'system' | 'failed'>('');
  const [page, setPage] = useState(0);
  if (!data) return <Loading error={error} />;
  const all = [...data.rows].sort((a, b) => b.id - a.id);
  const hit = all.filter((r) => only === '' || (only === 'manual' ? r.manual : only === 'system' ? !r.manual : r.status === 'failed' || r.edit_state === 'failed'));
  const failed = all.filter((r) => r.status === 'failed' || r.edit_state === 'failed').length;
  // 换了筛选或记录变少时，当前页可能已经越界，收回最后一页
  const pages = Math.max(1, Math.ceil(hit.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const rows = hit.slice(cur * PAGE, cur * PAGE + PAGE);
  return (
    <div className="wb">
      <h2>{t('群通知记录')}</h2>
      <NoticeReturn />
      <p className="hint">
        {t('正则发到飞书群的通知：系统自动发的和组内宣传里「发通知」发的放在一起。人写的通知另列申请人和审批人；发出后改过的，看「修改」一列。发送失败的会自动重试，仍未发出的可点「重发」。')}
        {me.role === 'director' ? '' : t('只有审批人和中心负责人能看。')}
      </p>
      <div className="actions" style={{ margin: '0 0 12px', justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        {([['', t('全部')], ['manual', t('人写的')], ['system', t('系统自动')], ['failed', t('发送失败')]] as const).map(([k, label]) => (
          <button key={k} className={only === k ? 'sm' : 'ghost sm'} onClick={() => { setOnly(k); setPage(0); }}>
            {label}{k === 'failed' && failed > 0 ? ` (${failed})` : ''}
          </button>
        ))}
      </div>
      {err && <p className="msg bad">{err}</p>}
      {rows.length === 0 ? <Empty>{all.length === 0 ? t('还没有记录，或者你没有查看权限：只有审批人和中心负责人能看。') : t('没有符合条件的记录。')}</Empty> : (
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>{t('群')}</th><th>{t('标题')}</th><th>{t('时间')}</th><th>{t('状态')}</th><th>{t('来源')}</th>
                <th>{t('申请人')}</th><th>{t('审批人')}</th><th>{t('修改')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.chat_name ?? r.target}{r.at_all && <span className="sub2"> · {t('@所有人')}</span>}</td>
                  <td>
                    <b>{r.title ?? '—'}</b>
                    {r.preview && <div className="sub2" style={{ whiteSpace: 'pre-wrap', maxWidth: 360 }}>{r.preview}</div>}
                  </td>
                  <td className="sub2">
                    {when(r.created_at)}
                    {r.sent_at && <div>{tn('发出 {0}', { 0: when(r.sent_at) })}</div>}
                  </td>
                  <td>
                    <Badge tone={ST[r.status]?.[1] ?? ''}>{ST[r.status]?.[0] ?? r.status}</Badge>
                    {r.last_error && <div className="msg bad" style={{ marginTop: 4 }}>{r.last_error}</div>}
                    {(r.attempts ?? 0) > 1 && <div className="sub2">{t('已试 {n} 次', { n: r.attempts })}</div>}
                    {r.can_resend && <button className="ghost sm" style={{ marginTop: 4 }} disabled={busy === r.id} onClick={() => resend(r.id)}>{t('重发')}</button>}
                  </td>
                  <td className="sub2">
                    {r.manual ? (r.promotion_seq != null ? t('组内宣传第 {seq} 号', { seq: r.promotion_seq }) : t('人写的')) : t('系统自动')}
                    {r.direct && <div>{t('直接发')}</div>}
                  </td>
                  <td>{r.manual ? r.user_name ?? '—' : '—'}</td>
                  <td>{r.manual ? (r.direct ? t('（直接发，不经审批）') : r.decided_by_name ?? '—') : '—'}</td>
                  <td className="sub2">
                    {r.edit_state ? <>{EDIT[r.edit_state] ?? r.edit_state} · {when(r.edited_at)}</> : '—'}
                    {r.edit_error && <div className="msg bad" style={{ marginTop: 4 }}>{r.edit_error}</div>}
                    {r.can_resend_edit && r.edit_id != null && <button className="ghost sm" style={{ marginTop: 4 }} disabled={busy === r.edit_id} onClick={() => resend(r.edit_id!)}>{t('重新修改')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && pages > 1 && (
        <div className="actions" style={{ margin: '12px 0 0', justifyContent: 'flex-start' }}>
          <button className="ghost sm" disabled={cur <= 0} onClick={() => setPage(cur - 1)}>{t('上一页')}</button>
          <span className="sub2">{t('第 {0}/{1} 页，共 {2} 条', { 0: cur + 1, 1: pages, 2: hit.length })}</span>
          <button className="ghost sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>{t('下一页')}</button>
        </div>
      )}
    </div>
  );
}
