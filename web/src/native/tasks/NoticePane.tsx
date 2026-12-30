// 任务 › 群通知记录（0282、0341、0540）：正则发到飞书群的通知一行一条，点进去看全文和处理；没送达的私信列在最上面。
// 视图 api.group_notice_log 只给审批人和中心负责人返回内容；重发走 outbox_resend，知道了走 notice_return_ack
import { useState } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { go } from '../../bridge';
import { t } from '../../i18n';
import { Loading, Segmented, notify } from '../kit';
import { Group } from '../group';
import { DataTable } from '../table';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import { ActRow, Mini } from '../dir';

type State = 'queued' | 'sending' | 'sent' | 'failed' | 'held' | 'merged' | 'log';
interface Log {
  id: number; target: string; chat_name: string | null; title: string | null; preview: string | null; at_all: boolean;
  created_at: string; sent_at: string | null; status: State; last_error: string | null; attempts: number | null;
  manual: boolean; promotion_seq: number | null; direct: boolean; user_name: string | null; decided_by_name: string | null;
  edit_state: State | null; edit_error: string | null; edited_at: string | null; can_resend?: boolean; edit_id?: number | null; can_resend_edit?: boolean;
}
interface Ret { id: number; kind: 'failed' | 'undelivered'; recipient: string; text: string; reason: string | null; created_at: string; outbox_id: number | null; can_resend: boolean }
const ST: Record<State, string> = { queued: t('排队中'), sending: t('发送中'), sent: t('已发出'), failed: t('发送失败'), held: t('等 9:00 合并'), merged: t('已并进 9:00 那一条'), log: t('没有发，只留记录') };
const EDIT: Record<State, string> = { queued: t('修改排队中'), sending: t('修改排队中'), sent: t('已修改'), failed: t('修改失败'), held: t('修改排队中'), merged: t('已修改'), log: t('没有改') };
const when = (v: string | null | undefined) => { const n = v ? Date.parse(v) : NaN; return Number.isNaN(n) ? '—' : new Date(n + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' '); };
const PAGE = 50;
type Only = '' | 'manual' | 'system' | 'failed';

export function NoticePane({ id }: { me: Me; id?: string }) {
  const { data, error, reload } = useViews<{ rows: Log[]; back: Ret[] }>({ rows: ['group_notice_log'], back: ['notice_return'] });
  const [only, setOnly] = useState<Only>('');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  if (!data) return <Loading error={error} />;
  const run = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); notify.ok(t('已办')); reload(); } catch (e) { notify.err(e); } setBusy(false); };
  const all = [...data.rows].sort((a, b) => b.id - a.id), bad = (r: Log) => r.status === 'failed' || r.edit_state === 'failed';
  const from = (r: Log) => (r.manual ? (r.promotion_seq != null ? t('组内宣传第 {seq} 号', { seq: r.promotion_seq }) : t('人写的')) : t('系统自动')) + (r.direct ? ` · ${t('直接发')}` : '');
  const back = { label: t('群通知记录'), href: '#/tasks/notice' };

  if (id) {
    const r = all.find((x) => String(x.id) === id);
    if (!r) return <Blank action={<Btn href="#/tasks/notice">{t('看全部记录')}</Btn>}>{t('没有这条记录。')}</Blank>;
    return <div><PaneHead title={r.title ?? t('群通知')} sub={`${r.chat_name ?? r.target}${r.at_all ? ` · ${t('@所有人')}` : ''}`} back={back}
      actions={r.can_resend || (r.can_resend_edit && r.edit_id != null) ? <>{r.can_resend && <Btn disabled={busy} onClick={() => run(() => rpc('outbox_resend', { id: r.id }))}>{t('重发')}</Btn>}
        {r.can_resend_edit && r.edit_id != null && <Btn disabled={busy} onClick={() => run(() => rpc('outbox_resend', { id: r.edit_id! }))}>{t('重新修改')}</Btn>}</> : undefined} />
      <Facts rows={[[t('内容'), r.preview], [t('状态'), `${ST[r.status] ?? r.status}${(r.attempts ?? 0) > 1 ? ` · ${t('已试 {n} 次', { n: r.attempts })}` : ''}`], [t('没发出的原因'), r.last_error], [t('排队时间'), when(r.created_at)], [t('发出时间'), r.sent_at && when(r.sent_at)],
        [t('来源'), from(r)], [t('申请人'), r.manual && r.user_name], [t('审批人'), r.manual && (r.direct ? t('直接发，不经审批') : r.decided_by_name)],
        [t('修改'), r.edit_state && `${EDIT[r.edit_state] ?? r.edit_state} · ${when(r.edited_at)}`], [t('没改成的原因'), r.edit_error]]} /></div>;
  }

  const hit = all.filter((r) => only === '' || (only === 'manual' ? r.manual : only === 'system' ? !r.manual : bad(r))), failed = all.filter(bad).length;
  const pages = Math.max(1, Math.ceil(hit.length / PAGE)), cur = Math.min(page, pages - 1), rows = hit.slice(cur * PAGE, cur * PAGE + PAGE);
  return <div>
    <PaneHead title={t('群通知记录')} />
    {data.back.length > 0 && <><SectionHead note={t('{0} 条', { 0: data.back.length })}>{t('我发出的没送达的通知')}</SectionHead>
      <Group className="mb-6">{data.back.map((r) => <ActRow key={r.id} title={`${r.recipient} · ${r.text}`} sub={`${r.kind === 'failed' ? t('发送失败') : t('对方收不到飞书消息')}${r.reason ? ` · ${r.reason}` : ''} · ${when(r.created_at)}`}>
        {r.can_resend && r.outbox_id != null && <Mini disabled={busy} onClick={() => run(() => rpc('outbox_resend', { id: r.outbox_id }))}>{t('重发')}</Mini>}<Mini disabled={busy} onClick={() => run(() => rpc('notice_return_ack', { id: r.id }))}>{t('知道了')}</Mini></ActRow>)}</Group></>}
    <Segmented<Only> className="mb-3 max-md:w-full" value={only} onChange={(k) => { setOnly(k); setPage(0); }} label={t('只看')} options={[['', t('全部')], ['manual', t('人写的')], ['system', t('系统自动')], ['failed', failed ? t('没发出 {0}', { 0: failed }) : t('没发出')]]} />
    {rows.length === 0 ? <Blank action={all.length === 0 ? <Btn href="#/promotion">{t('去发通知')}</Btn> : <Btn onClick={() => setOnly('')}>{t('看全部')}</Btn>}>{all.length === 0 ? t('还没有记录。只有审批人和中心负责人能看。') : t('没有符合条件的记录。')}</Blank>
      : <DataTable label={t('群通知记录')} rows={rows} id={(r) => String(r.id)} href={(r) => `#/tasks/notice/${r.id}`} initial={['at', 'desc']} cols={[
        { key: 'title', label: t('标题'), main: true, cell: (r) => r.title ?? r.preview?.slice(0, 40) ?? '—', sort: (r) => r.title },
        { key: 'to', label: t('群'), cell: (r) => r.chat_name ?? r.target, sort: (r) => r.chat_name ?? r.target },
        { key: 'from', label: t('来源'), wide: true, cell: from, sort: from },
        { key: 'st', label: t('状态'), cell: (r) => <span className="text-foreground">{bad(r) && r.status !== 'failed' ? EDIT.failed : ST[r.status] ?? r.status}</span>, sort: (r) => r.status },
        { key: 'at', label: t('时间'), right: true, cell: (r) => when(r.sent_at ?? r.created_at), sort: (r) => r.sent_at ?? r.created_at },
      ]} phone={(r) => ({ title: r.title ?? r.preview?.slice(0, 40) ?? '—', sub: `${r.chat_name ?? r.target} · ${when(r.sent_at ?? r.created_at)}`, value: ST[r.status] ?? r.status })} />}
    {pages > 1 && <div className="mt-3 flex items-center gap-3"><Btn disabled={cur <= 0} onClick={() => setPage(cur - 1)}>{t('上一页')}</Btn><span className="text-sub text-muted-foreground tabular-nums">{cur + 1} / {pages}</span><Btn disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>{t('下一页')}</Btn></div>}
  </div>;
}
