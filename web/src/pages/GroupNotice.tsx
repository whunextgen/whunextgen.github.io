import { useState } from 'react';
import { rpc, useViews, type Me, type NoticeDraft, type Outbox, type PersonPick } from '../api';
import { ActionDialog, Badge, Empty, Loading, type Field } from '../ui';
import { t, tn } from '../i18n';

// 群通知记录（0282）：正则发到飞书群的通知，系统自动发的和人写的（组内宣传「发通知」）放在一起。
// 视图 api.group_notice_log 只给审批人和中心负责人返回内容，别人看到的是空表。
type State = 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled';
interface Log {
  id: number; target: string; chat_name: string | null; title: string | null; preview: string | null; at_all: boolean;
  created_at: string; sent_at: string | null; status: State; last_error: string | null; attempts: number | null;
  manual: boolean; promotion_seq: number | null; direct: boolean; user_name: string | null; decided_by_name: string | null;
  edit_state: State | null; edit_error: string | null; edited_at: string | null;
  can_resend?: boolean; edit_id?: number | null; can_resend_edit?: boolean;   // 发送失败的可以重发（0341）
}

const ST: Record<State, [string, string]> = { queued: [t('排队中'), 'warn'], sending: [t('发送中'), 'warn'], sent: [t('已发出'), 'ok'], failed: [t('发送失败'), 'bad'], cancelled: [t('已撤回，未发出'), ''] };
const EDIT: Record<State, string> = { queued: t('修改排队中'), sending: t('修改排队中'), sent: t('已修改'), failed: t('修改失败'), cancelled: t('已取消') };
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

// 中心负责人发群通知、私信、撤回（0671）。全员群先存草稿，看过再发；时间不填的，下一个早 9 点统一发
type Dlg = { title: string; label: string; hint?: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown>; danger?: boolean };
export function DirectorNotice() {
  const { data, reload } = useViews<{ out: Outbox[]; drafts: NoticeDraft[]; people: PersonPick[] }>({ out: ['outbox'], drafts: ['notice_draft', { status: 'draft' }], people: ['person_pick'] });
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [msg, setMsg] = useState('');
  if (!data) return null;
  const people = data.people.filter((p) => p.linked).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const mine = data.out.filter((o) => o.by_director && !o.recall_of);
  const done = (r: unknown) => { const x = r as { status?: string; send_at?: string } | null; setMsg(x?.status === 'draft' ? t('已存为草稿，看过后点「发出」。') : x?.send_at ? t('已排队，{0} 发出。', { 0: x.send_at }) : x?.status === 'recalling' ? t('已排撤回，几分钟内在飞书上撤下。') : t('已办好。')); };
  const common: Field[] = [
    { name: 'title', label: t('标题（选填，不超过 40 字）'), required: false }, { name: 'text', label: t('正文'), type: 'area' },
    { name: 'at', label: t('发送时间（北京时间，如 2026-12-23 09:00；不填则下一个早 9 点）'), required: false },
    { name: 'url', label: t('按钮链接（选填，https:// 或 #/ 开头）'), required: false }, { name: 'btn', label: t('按钮文字（选填）'), required: false }];
  const group = (): Dlg => ({ title: t('发群通知'), label: t('保存'), hint: t('发到全员群的先存成草稿，在下面看过再发；协助群、联席会议群的直接排队。'),
    fields: [{ name: 'group', label: t('群'), options: [['group', t('全员群')], ['assist', t('协助群')], ['council', t('联席会议群')]], value: 'group' },
      { name: 'all', label: t('@所有人'), type: 'check', required: false, value: 'false' }, { name: 'who', label: t('@ 指定的人（选了 @所有人的不用选）'), type: 'multi', required: false, options: people }, ...common],
    run: (v) => rpc('notice_post', { group: v.group, text: v.text, mention: v.all === 'true' ? 'all' : (v.who ?? '').split(',').filter(Boolean), at: v.at || null, url: v.url || null, btn: v.btn || null, title: v.title || null, draft: null }).then(done) });
  const dm = (): Dlg => ({ title: t('私信成员'), label: t('发送'), fields: [{ name: 'person', label: t('收件人'), options: people }, ...common],
    run: (v) => rpc('notify_person', { person: v.person, text: v.text, at: v.at || null, url: v.url || null, btn: v.btn || null, title: v.title || null }).then(done) });
  const send = (d: NoticeDraft): Dlg => ({ title: t('发到{0}', { 0: d.group_name }), label: t('发出'), hint: d.body,
    fields: [{ name: 'at', label: t('发送时间（北京时间，如 2026-12-23 09:00；不填则下一个早 9 点）'), required: false, value: d.send_at ? new Date(d.send_at).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 16) : '' }],
    run: (v) => rpc('notice_draft_send', { id: d.id, at: v.at || null }).then(done) });
  const drop = (d: NoticeDraft): Dlg => ({ title: t('作废草稿'), label: t('作废'), danger: true, hint: d.body, fields: [], run: () => rpc('notice_draft_drop', { id: d.id }).then(done) });
  const recall = (o: Outbox): Dlg => ({ title: t('撤回'), label: t('撤回'), danger: true, hint: o.status === 'queued' ? t('还没发出，撤回后不再发。') : t('已发出，撤回后群里或私信里看不到这一条。'), fields: [], run: () => rpc('notice_recall', { outbox_id: o.id }).then(done) });
  const at = (d: { at_all?: boolean; mention: string[] }) => d.at_all ? t('@所有人') : d.mention.length ? '@' + d.mention.join(t('、')) : '';
  return (
    <section className="card">
      <h3>{t('发通知')}</h3>
      <p className="hint">{t('以正则的名义发到全员群、协助群、联席会议群，或私信一位成员。正文和收件人只有中心负责人能看，每次办理记入操作记录。')}</p>
      <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setDlg(group())}>{t('发群通知')}</button><button className="ghost sm" onClick={() => setDlg(dm())}>{t('私信成员')}</button></div>
      {msg && <p className="msg ok">{msg}</p>}
      {data.drafts.length > 0 && <><h4>{t('草稿')}</h4>{data.drafts.map((d) => <div key={d.id} style={{ borderTop: '1px solid var(--line)', padding: '10px 0' }}>
        <b>{d.title ?? t('（无标题）')}</b> <span className="sub2">{d.group_name}{at(d) ? ` · ${at(d)}` : ''}{d.send_at ? ` · ${when(d.send_at)}` : ` · ${t('下一个早 9 点')}`}</span>
        <div style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{d.body}</div>{d.url && <div className="sub2">{d.btn ?? t('前往查看')}{t('：')}{d.url}</div>}
        <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setDlg(send(d))}>{t('发出')}</button><button className="ghost sm" onClick={() => setDlg(drop(d))}>{t('作废')}</button></div></div>)}</>}
      {mine.length > 0 && <div className="tw"><table>
        <thead><tr><th>{t('发给')}</th><th>{t('内容')}</th><th>{t('时间')}</th><th>{t('状态')}</th><th /></tr></thead>
        <tbody>{mine.slice(0, 30).map((o) => <tr key={o.id}>
          <td>{o.target}{o.mention && <div className="sub2">@{o.mention}</div>}</td><td className="wrap" style={{ maxWidth: 360, whiteSpace: 'pre-wrap' }}>{o.text}</td>
          <td className="sub2">{when(o.sent_at ?? o.next_at ?? o.created_at)}</td>
          <td><Badge tone={o.recall_state === 'recalled' ? '' : ST[o.status as State]?.[1] ?? ''}>{o.recall_state === 'recalled' ? t('已撤回') : o.recall_state === 'recalling' ? t('撤回中') : ST[o.status as State]?.[0] ?? t('已过期')}</Badge>
            {o.recall_state === 'failed' && <div className="sub2">{t('撤回没有成功')}</div>}{o.last_error && <div className="sub2">{o.last_error}</div>}</td>
          <td className="r">{(o.status === 'queued' || o.status === 'sent') && (!o.recall_state || o.recall_state === 'failed') && <button className="ghost sm" onClick={() => setDlg(recall(o))}>{t('撤回')}</button>}</td></tr>)}</tbody>
      </table></div>}
      {dlg && <ActionDialog title={dlg.title} hint={dlg.hint} fields={dlg.fields} submitLabel={dlg.label} danger={dlg.danger} onSubmit={(v) => dlg.run(v).then(reload)} onClose={() => setDlg(null)} />}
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
      {me.role === 'director' && <DirectorNotice />}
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
