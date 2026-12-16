import { routeHash } from './bridge';
import { useEffect, useState } from 'react';
import { rpc, view, useViews, type Me } from './api';
import { ActionDialog, Badge, Empty, Loading } from './ui';
import { t, tn, LOCALE } from './i18n';
import { feedbackPage } from './nav';

// 反馈：写下问题或建议，自动记下提交人、时间和所在页面；中台转成 GitHub 议题，转好后通知本人。
// 改版（12-16）去掉右下角的浮动按钮「遇到问题？」，入口只在头像菜单「反馈」：菜单调 openFeedback()，外壳里的 FeedbackHost 弹出同一个表单，
// 原来的功能都在：记下当时所在的页面和页名（并成一项的栏记原来的地址）、列出本人最近的反馈和回复、提交后提示议题编号
const OPEN = 'zz-feedback';
export function openFeedback() { window.dispatchEvent(new Event(OPEN)); }
interface Mine { id: string; seq: number; body: string; created_at: string; issue_number: number | null; issue_url: string | null; mine: boolean; replies?: Reply[] | string | null }
export function FeedbackHost({ me, title }: { me: Me; title: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const on = () => setOpen(true); window.addEventListener(OPEN, on); return () => window.removeEventListener(OPEN, on); }, []);
  const [mine, setMine] = useState<Mine[]>([]);
  const [done, setDone] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => { if (open) view('feedback').then((r) => setMine((r as Mine[]).filter((x) => x.mine).sort((a, b) => b.seq - a.seq))).catch(() => setMine([])); }, [open]);
  useEffect(() => { if (!done) return; const tv = setTimeout(() => setDone(''), 6000); return () => clearTimeout(tv); }, [done]);
  // 并成一项的页里的栏记原来那一页的地址，反馈照旧分给那一页的负责人（第 5 步，见 nav.ts feedbackPage）
  const page = feedbackPage(routeHash() || '#/');
  const now = new Date().toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return <>
    {done && <div className="feedback-toast" role="status">{done}</div>}
    {open && <ActionDialog title={t('反馈问题或建议')} submitLabel={t('提交')}
      hint={<>{tn('自动记下：提交人 {name} · {now} · 页面「{title}」（{page}）。提交后转成 GitHub 议题，转好后正则通知你。', { name: me.name, now, title, page })}
        {mine.length > 0 && <span style={{ display: 'block', marginTop: 8 }}>{tn('我的反馈（{length} 条）：', { length: mine.length })}{(all ? mine : mine.slice(0, 5)).map((f) => <span key={f.id} style={{ display: 'block' }}>{tn('第 {seq} 号 · {0}{1} ·', { seq: f.seq, 0: f.body.slice(0, 30), 1: f.body.length > 30 ? '…' : '' })} {f.issue_url ? <a href={f.issue_url} target="_blank" rel="noreferrer">{t('议题 #')}{f.issue_number}</a> : t('待转议题')}{replies(f.replies).length > 0 && <> · <a href="#/feedback" onClick={() => setOpen(false)}>{t('{n} 条回复', { n: replies(f.replies).length })}</a></>}</span>)}
          <a href="#/feedback" onClick={() => setOpen(false)} style={{ display: 'block', marginTop: 4 }}>{t('在「反馈」页查看全部反馈与回复')}</a>
          {mine.length > 5 && <button type="button" className="sm ghost" onClick={() => setAll(!all)}>{all ? t('只看最近 5 条') : t('显示全部 {length} 条', { length: mine.length })}</button>}</span>}</>}
      fields={[{ name: 'body', label: t('遇到什么问题，或有什么建议（越具体越好：做了什么、看到什么、期望什么）'), type: 'area' }]}
      onSubmit={(v) => rpc('submit_feedback', { body: v.body, page, title }).then((seq) => setDone(t('已提交第 {seq} 号反馈，转成 GitHub 议题后会通知你', { seq })))}
      onClose={() => setOpen(false)} />}
  </>;
}

// ---------- 「反馈」页（0284）：本人看自己提的反馈和回复；反馈的负责人、中心负责人在这里回复 ----------
// 回复由正则发到 GitHub 议题下（署名只写角色），提交人收到私信；选「回复并关闭」的同时关闭议题
interface Reply { id: string; body: string; close: boolean; status: 'queued' | 'sent' | 'failed'; tries: number; last_error: string | null; comment_url: string | null;
  created_at: string; sent_at: string | null; author_role: 'owner' | 'director'; author_name: string | null }
interface Row extends Mine { page: string | null; page_title: string | null; user_name: string | null; owner_name: string | null; can_reply: boolean; needs_kind?: boolean }
const replies = (v: unknown): Reply[] => { if (Array.isArray(v)) return v as Reply[]; if (typeof v === 'string') { try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; } } return []; };
// 北京时间
const bj = (v: string | null) => (v ? new Date(v).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const STATUS: Record<Reply['status'], [string, string]> = { queued: [t('待发出'), 'warn'], sent: [t('已发到 GitHub'), 'ok'], failed: [t('未发出'), 'bad'] };

export function FeedbackPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ rows: Row[] }>({ rows: ['feedback'] });
  const [only, setOnly] = useState<'all' | 'mine' | 'reply'>('all');
  if (!data) return <Loading error={error} />;
  const all = [...data.rows].sort((a, b) => b.seq - a.seq);
  const canAny = all.some((r) => r.can_reply);
  const rows = all.filter((r) => only === 'mine' ? r.mine : only === 'reply' ? r.can_reply && !replies(r.replies).some((x) => x.status !== 'failed') : true);
  return (
    <div className="wb">
      <h2>{t('反馈')}</h2>
      <p className="hint">{canAny
        ? t('你提的反馈，以及分给你处理的反馈（中心负责人看得到全部）。回复由正则发到 GitHub 议题下，署名只写「反馈负责人」或「中心负责人」，不写姓名；提交人会收到正则的私信。选「回复并关闭」的同时关闭议题。')
        : t('你提的反馈和处理进展。负责人回复或关闭议题时，正则会私信告诉你；点私信里的「查看回复」直达 GitHub 上的回复。')}</p>
      {canAny && <p style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {([['all', t('全部')], ['mine', t('我提的')], ['reply', t('待我回复')]] as const).map(([k, label]) =>
          <button key={k} type="button" className={`sm ${only === k ? '' : 'ghost'}`} onClick={() => setOnly(k)}>{label}</button>)}
      </p>}
      {rows.length === 0 ? <Empty>{only === 'reply' ? t('没有待回复的反馈') : t('还没有反馈。在出问题的页面点右上角头像，选「反馈」即可提交。')}</Empty>
        : rows.map((r) => <FeedbackItem key={r.id} r={r} me={me} onDone={reload} />)}
    </div>
  );
}

const CLOSE_KIND: [string, string][] = [['fixed', t('已修复')], ['adopted', t('已采纳')], ['wontfix', t('不需要改')], ['duplicate', t('重复')]];

function FeedbackItem({ r, onDone }: { r: Row; me: Me; onDone: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const list = replies(r.replies);
  const [kind, setKind] = useState('fixed');
  const send = async (close: boolean) => {
    setErr(null); setBusy(true);
    try { await rpc('submit_feedback_reply', { feedback: r.id, body: text, close, kind: close ? kind : null }); setText(''); onDone(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="card" style={{ marginBottom: 12, padding: '12px 16px' }}>
      <p style={{ margin: 0 }}><b>{t('第 {seq} 号', { seq: r.seq })}</b>
        <span className="sub2"> · {bj(r.created_at)} {t('北京时间')} · {r.page_title || r.page || '—'}{r.user_name && !r.mine ? ` · ${t('提交人 {name}', { name: r.user_name })}` : ''} · {t('负责：{name}', { name: r.owner_name ?? t('中心负责人') })}</span>
        {' · '}{r.issue_url ? <a href={r.issue_url} target="_blank" rel="noreferrer">{t('议题 #')}{r.issue_number}</a> : t('待转议题')}</p>
      <p style={{ whiteSpace: 'pre-wrap', margin: '8px 0' }}>{r.body}</p>
      {list.length > 0 && <div style={{ borderLeft: '3px solid var(--line, #ddd)', paddingLeft: 12 }}>
        {list.map((x) => <div key={x.id} style={{ marginBottom: 8 }}>
          <p className="sub2" style={{ margin: 0 }}>{t('{name}（{role}）', { name: x.author_name ?? '—', role: x.author_role === 'director' ? t('中心负责人') : t('反馈负责人') })} · {bj(x.created_at)} {t('北京时间')}{' '}
            <Badge tone={STATUS[x.status][1]}>{STATUS[x.status][0]}</Badge>{x.close && <> <Badge>{t('回复并关闭')}</Badge></>}
            {x.comment_url && <> · <a href={x.comment_url} target="_blank" rel="noreferrer">{t('查看回复')}</a></>}</p>
          <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0' }}>{x.body}</p>
          {x.status !== 'sent' && x.last_error && <p className="sub2" style={{ margin: 0 }}>{t('已试 {n} 次，最近一次：{err}', { n: x.tries, err: x.last_error })}</p>}
        </div>)}
      </div>}
      {/* 在 GitHub 以完成关闭、没有关联的合并 PR 的（0541）：负责人选关闭方式，选已修复或已采纳的才记采纳币 */}
      {r.can_reply && r.needs_kind && <p style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '8px 0 0' }}>
        <span className="sub2">{t('已在 GitHub 以完成关闭，没有关联的合并 PR。请选关闭方式：')}</span>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('关闭方式')}>
          {CLOSE_KIND.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <button type="button" className="sm" disabled={busy} onClick={async () => {
          setErr(null); setBusy(true);
          try { await rpc('feedback_set_close_kind', { feedback: r.id, kind }); onDone(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}>{t('确定')}</button>
      </p>}
      {r.can_reply && <div style={{ marginTop: 8 }}>
        {!r.issue_number && <p className="sub2">{t('这条反馈还没转成议题，回复先存在正则，转好后发出。')}</p>}
        <textarea value={text} maxLength={4000} rows={3} style={{ width: '100%' }} placeholder={t('写回复（提交人会收到私信；GitHub 上署名只写角色）')} onChange={(e) => setText(e.target.value)} />
        {err && <p className="err">{err}</p>}
        <p style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '6px 0 0' }}>
          {/* 关闭方式（0323）：已修复、已采纳的给提交人记 8 名义币（每人每季度最多 20 次）；不需要改、重复的不记 */}
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('关闭方式')}>
            {CLOSE_KIND.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <button type="button" disabled={busy || !text.trim()} onClick={() => send(true)}>{t('回复并关闭')}</button>
          <button type="button" className="ghost" disabled={busy || !text.trim()} onClick={() => send(false)}>{t('仅回复')}</button>
        </p>
      </div>}
    </section>
  );
}
