import { useState } from 'react';
import { rpc, useViews } from '../api';
import { Legacy } from '@/components/legacy';
import { ActHost, Bar, Button, Loading, Note, SectionHead, Status, Table } from '../native/kit';
import { t, tn, LOCALE } from '../i18n';
import { AdoptPoll } from './Palette';

interface NameOption { id: string; name: string; note: string | null; created_at: string; votes: number; mine: boolean; closes_at: string; open: boolean; total_votes: number }

// 中台征名：可以给已有的名字投票，也可以提新的名字。每人一票，截止前可以改投。不显示谁提的、谁投的。
// 征名已结束（第二轮整理第 5 步下线）：只读显示在设置「投票结果」一栏（readOnly），不出提名、投票、撤回按钮
export function Naming({ readOnly }: { readOnly?: boolean } = {}) {
  const { data, error, reload } = useViews<{ names: NameOption[]; poll: { closes_at: string; open: boolean; total_votes: number }[] }>({ names: ['name_option'], poll: ['name_poll'] });
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data) return <Loading error={error} />;
  const names = [...data.names].sort((a, b) => b.votes - a.votes || a.created_at.localeCompare(b.created_at));
  const first = data.poll[0], open = !readOnly && !!first?.open, total = first?.total_votes ?? 0, top = Math.max(1, ...names.map((n) => n.votes));
  const closes = first ? new Date(first.closes_at).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const vote = async (id: string | null) => {
    setBusy(true); setMsg('');
    try { await rpc('vote_name', { option: id }); reload(); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return (
    <>
      {/* 设置「投票结果」按 section.card 分节（native/finance/Sections.tsx） */}
      <section className="card">
        <h3 className="flex items-center justify-between gap-3 text-body font-semibold">{t('候选名字')}<span className="h3sub text-small font-normal text-muted-foreground">{names.length} {tn('个 · 已投 {total} 票 ·', { total })} {open ? t('进行中') : t('已截止')}</span>
          {open && <Button onClick={() => setAdding(true)}>{t('提一个新名字')}</Button>}</h3>
        {!readOnly && <p className="mb-2 max-w-prose px-1 text-sub text-muted-foreground">{tn('给这个中台起个名字，从《楚辞》里取。可以给已有的名字投票，也可以提新的。每人一票，截止前可以改投；{0}。', { 0: open ? t('北京时间 {closes} 截止', { closes }) : t('征名已截止') })}</p>}
        <p className="mb-3 text-sub text-muted-foreground">{t('匿名：页面上不显示名字是谁提的、票是谁投的。系统只为保证每人一票记下账号，不对外展示。')}</p>
        <Legacy><AdoptPoll kind="name" open={!!first?.open} label={(v) => v ?? '—'} /></Legacy>
        {names.length === 0 ? <p className="text-sub text-muted-foreground">{t('还没有人提名，点右上角「提一个新名字」提第一个。')}</p> : (
          <Table stack label={t('候选名字')} align={['l', 'l', 'l', 'r']} head={[t('名字'), t('出处与寓意'), t('票数'), ...(open ? [''] : [])]}
            rows={names.map((n) => [<b className="font-semibold whitespace-nowrap">{n.name}{n.mine && <span className="block text-small font-normal text-muted-foreground">{t('已投')}</span>}</b>,
              <span className="whitespace-pre-wrap">{n.note ?? '—'}</span>,
              <span className="flex min-w-40 items-center gap-2"><Bar value={n.votes} max={top} className="flex-1" label={t('票数')} /><span className="w-12 shrink-0 text-right tabular-nums">{n.votes} {t('票')}</span></span>,
              ...(open ? [n.mine ? <Button size="sm" disabled={busy} onClick={() => vote(null)}>{t('撤回')}</Button> : <Button size="sm" disabled={busy} onClick={() => vote(n.id)}>{t('投这个')}</Button>] : [])])} />
        )}
        {msg && <Note tone="bad" className="mt-3">{msg}</Note>}
      </section>
      <ActHost act={adding ? { title: t('提一个新名字'), submitLabel: t('提交'),
        hint: t('名字从《楚辞》里取，不超过 8 个字；请写明出处和寓意。提交后所有人都能看到并投票，不显示是谁提的。每人最多提 3 个。提名不等于投票，需要另点「投这个」。'),
        fields: [{ name: 'name', label: t('名字') }, { name: 'note', label: t('出处与寓意'), type: 'area' }],
        run: (v) => rpc('propose_name', { name: v.name, note: v.note }) } : null} onDone={reload} onClose={() => setAdding(false)} />
    </>
  );
}
