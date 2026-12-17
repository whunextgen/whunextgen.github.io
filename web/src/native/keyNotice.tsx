// 关键通知（0644）：
//   KeyNoticeSheet  本人有没知晓的关键通知：每页先弹出全文，只有「我已知晓」一个按钮，关不掉；一次一条，先发的在前（api.my_key_notice）
//   UnitAlertBar    每页顶部的深色状态条：本人所在研究单元已停滞、今天是登记日没登双周表、本期还差几项（api.my_unit_alert）。不能关，办完自动消失
//   KeyNoticePage   「任务 › 关键通知」：中心负责人发关键通知，看每条已知晓几人、谁还没知晓
// 颜色：状态条用近黑压住全页；朱红只给主操作（我已知晓、去研究单元）和已知晓的进度。
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cn } from 'cn';
import { rpc, useViews, viewQuery, type Me, type PeoplePick } from '../api';
import { t } from '../i18n';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ActDialog, Empty, Loading, PageHeader, notify } from './kit';

interface MyNotice { id: string; title: string; body: string; audience: 'all' | 'users'; publish_at: string; created_at: string; created_by_name: string | null }
interface UnitAlert { project_id: string; code: string; name: string; kind: 'stalled' | 'register' | 'missing'; title: string; hint: string; missing: string[]; days_left: number; btn: string; href: string }
interface Notice { id: string; title: string; body: string; audience: 'all' | 'users'; created_at: string; publish_at: string; created_by_name: string | null; published: boolean; total: number; acked: number }
interface Unacked { notice_id: string; user_id: string; name: string; rank_label: string | null; units: { id: string; code: string; name: string; stalled: boolean }[]; dms: number; last_dm_at: string | null }

const POLL = 5 * 60_000;   // 停留在一页上时，每 5 分钟看一次有没有新的（9 点发出的那一刻起弹出）
// 北京时间 MM-DD
const bjDay = (v: string) => new Date(Date.parse(v) + 8 * 3600e3).toISOString().slice(5, 10);
const bjAt = (v: string) => new Date(Date.parse(v) + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');

// ---------- 弹出全文 ----------
export function KeyNoticeSheet() {
  const q = useQuery({ ...viewQuery<MyNotice>('my_key_notice'), refetchInterval: POLL, refetchOnWindowFocus: true });
  const [busy, setBusy] = useState(false);
  const n = q.data?.[0];
  if (!n) return null;
  const ack = async () => {
    setBusy(true);
    try { await rpc('ack_key_notice', { id: n.id }); await q.refetch(); } catch (e) { notify.err(e); } finally { setBusy(false); }
  };
  const left = (q.data?.length ?? 0) - 1;
  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}
        style={{ maxWidth: 'min(560px, calc(100vw - 2rem))' }} className="max-h-[calc(100dvh-2rem)] gap-3 overflow-y-auto rounded-2xl p-6">
        <p className="text-xs font-bold tracking-wider text-brand">{t('关键通知')} · {bjDay(n.publish_at)}</p>
        <DialogTitle className="text-xl leading-snug font-semibold">{n.title}</DialogTitle>
        <DialogDescription className="text-[13px]">
          {n.audience === 'all' ? t('发给全中心。看完点最下面的按钮。') : t('看完点最下面的按钮。')}
          {left > 0 && ` ${t('之后还有 {0} 条。', { 0: left })}`}
        </DialogDescription>
        <div className="text-sm leading-relaxed whitespace-pre-wrap text-foreground">{n.body}</div>
        <Button size="lg" className="mt-2 h-12 w-full rounded-xl bg-brand text-base font-semibold text-white hover:bg-brand/90" disabled={busy} onClick={ack}>{t('我已知晓')}</Button>
      </DialogContent>
    </Dialog>
  );
}

// ---------- 顶部状态条 ----------
const TAG: Record<UnitAlert['kind'], string> = { stalled: t('已停滞'), register: t('今天是登记日'), missing: t('本期有缺项') };
export function UnitAlertBar() {
  const q = useQuery({ ...viewQuery<UnitAlert>('my_unit_alert'), refetchInterval: POLL, refetchOnWindowFocus: true });
  const rows = q.data ?? [];
  if (rows.length === 0) return null;
  return (
    <div role="status" aria-live="polite" className="bg-[#1d1d1f] pt-[env(safe-area-inset-top)] text-white">
      {rows.map((a, i) => (
        <div key={a.project_id} className={cn('mx-auto flex max-w-[1480px] flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:gap-4 md:px-8', i > 0 && 'border-t border-white/10')}>
          <span className="self-start rounded-md border border-white/50 px-2 py-0.5 text-[11px] tracking-wider whitespace-nowrap md:self-center">{TAG[a.kind]}</span>
          <div className="min-w-0 flex-1">
            <b className="block text-[15px] leading-snug font-semibold">{a.title}</b>
            <p className="mt-0.5 text-[13px] text-white/70">{a.hint}</p>
          </div>
          <a href={a.href} className="inline-flex h-9 items-center justify-center rounded-full bg-brand px-4 text-[13px] font-semibold whitespace-nowrap text-white hover:bg-brand/90">{a.btn}</a>
        </div>
      ))}
    </div>
  );
}

// ---------- 中心负责人：发、看谁还没知晓 ----------
export function KeyNoticePage({ me }: { me: Me }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ list: Notice[]; un: Unacked[]; people: PeoplePick[] }>({ list: ['key_notice'], un: ['key_notice_unacked'], people: ['people_pick'] });
  const [open, setOpen] = useState(false);
  if (!director) return <Empty>{t('关键通知由中心负责人发，这里只有中心负责人看得到。')}</Empty>;
  if (!data) return <Loading error={error} />;
  return (
    <div className="space-y-4">
      <PageHeader title={t('关键通知')} description={t('发出后，飞书在北京时间早上 9 点发全员群（@所有人）和每人私信，正则每页先弹出全文，本人点「我已知晓」为止。没知晓的，24 小时后再私信一次，之后每天 9 点一次。')}
        actions={<Button onClick={() => setOpen(true)}>{t('发关键通知')}</Button>} />
      {data.list.length === 0 && <Empty>{t('还没有发过关键通知。')}</Empty>}
      {data.list.map((n) => {
        const un = data.un.filter((u) => u.notice_id === n.id);
        const pct = n.total ? Math.round((n.acked / n.total) * 100) : 0;
        return (
          <section key={n.id} className="rounded-2xl border bg-card p-5">
            <div className="flex flex-wrap items-start gap-3">
              <h3 className="min-w-0 flex-1 text-base font-semibold">{n.title}</h3>
              <span className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
                {n.published ? t('{0} 发出', { 0: bjAt(n.publish_at) }) : t('{0} 发出（北京时间）', { 0: bjAt(n.publish_at) })} · {n.audience === 'all' ? t('全中心') : t('指定的人')}
              </span>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <div className="h-2 flex-1 overflow-hidden rounded bg-secondary"><i className="block h-full bg-brand" style={{ width: `${pct}%` }} /></div>
              <b className="text-sm tabular-nums">{t('{0} / {1} 已知晓', { 0: n.acked, 1: n.total })}</b>
            </div>
            <details className="mt-2 text-sm text-muted-foreground"><summary className="cursor-pointer">{t('正文')}</summary><p className="mt-2 whitespace-pre-wrap text-foreground">{n.body}</p></details>
            {n.published && un.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead><tr className="text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">{t('还没知晓')}</th><th className="py-2 pr-3 font-medium">{t('身份')}</th>
                    <th className="py-2 pr-3 font-medium">{t('所在研究单元')}</th><th className="py-2 font-medium">{t('提醒')}</th>
                  </tr></thead>
                  <tbody>{un.map((u) => (
                    <tr key={u.user_id} className="border-t">
                      <td className="py-2 pr-3">{u.name}</td>
                      <td className="py-2 pr-3">{u.rank_label ?? '—'}</td>
                      <td className="py-2 pr-3">{u.units.length ? u.units.map((x) => `${x.code}${x.stalled ? t('（已停滞）') : ''}`).join('、') : '—'}</td>
                      <td className="py-2">{u.dms ? t('私信 {0} 次', { 0: u.dms }) : t('没有飞书身份，未私信')}</td>
                    </tr>))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
      {open && <ActDialog title={t('发关键通知')} wide submitLabel={t('发出')}
        hint={t('飞书在下一个北京时间早上 9 点发出（现在不到 9 点的是今天 9 点，否则明天 9 点），网页同时弹出。发出后不能改。')}
        fields={[
          { name: 'title', label: t('标题（60 字以内）') },
          { name: 'body', label: t('正文'), type: 'area' },
          { name: 'users', label: t('只发给这些人（不选即发给全中心）'), type: 'multi', required: false, options: data.people.map((p) => [p.id, p.name]) },
          { name: 'by', label: t('署名'), required: false, value: t('联席会议') },
        ]}
        onSubmit={async (v) => { await rpc('create_key_notice', { title: v.title, body: v.body, users: v.users || null, by: v.by || null }); notify.ok(t('已登记，北京时间 9 点发出')); reload(); }}
        onClose={() => setOpen(false)} />}
    </div>
  );
}
