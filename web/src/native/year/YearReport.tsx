// 年终报告（0808）：先是授权，本人点了「授权并查看」才去取内容；之后整屏打开，一屏一屏翻。
// 上滑、滚轮、方向键、下面的按钮都能翻；一屏放不下的先在这一屏里滚，到头再翻。不自动翻页。内容由库里来，按纯文字显示。
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type TouchEvent, type WheelEvent } from 'react';
import { Dialog } from 'radix-ui';
import { cn } from '@/lib/utils';
import { queryClient, rpc, useViews } from '../../api';
import { goBack } from '../../bridge';
import { t } from '../../i18n';
import { yearName } from '../../nav';
import { useToolbar } from '../../app/Toolbar';
import { BackIcon, CloseIcon, NextIcon } from '../icons';
import { Button, Card, ConfirmDialog, Empty, Loading, Note, Page, Tag } from '../kit';
import { longDate, wheelStep, word, yearPages, type EntryRow, type ReportRow, type YearPage } from './pages';

// 固定的字里夹着标红的数：按占位拼起来
const fill = (s: string, v: Record<string, ReactNode>) => s.split(/(\{\w+\})/).map((x, i) => { const k = x.match(/^\{(\w+)\}$/)?.[1]; return <span key={i}>{k && k in v ? v[k] : x}</span>; });
// 信里的 **粗体**，其余原样
const Bold = ({ children }: { children: string }) => <>{children.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? <b key={i} className="font-semibold">{x}</b> : x))}</>;
const Lines = ({ xs }: { xs: string[] }) => <>{xs.map((x, i) => <span key={i} className="block">{x}</span>)}</>;
const Big = ({ n, u }: { n: ReactNode; u?: string }) => <p className="zz-song text-stage font-bold text-brand tabular-nums">{n}{u && <span className="ml-2 text-title">{u}</span>}</p>;

export function YearScreen({ p, en }: { p: YearPage; en: boolean }) {
  const w = (k: string) => word(en, k);
  switch (p.kind) {
    case 'cover': return <div className="flex min-h-full flex-col">
      <p data-year-cover="" className="zz-song mt-12 text-stage font-bold text-brand tabular-nums">{p.year}</p>
      <p className="zz-song mt-4 text-large font-bold">{w('年终报告')}</p>
      <p className="mt-2 text-body text-muted-foreground">{p.name}</p>
      {(p.joined || p.day) && <p className="mt-8 text-body leading-loose">
        {p.joined && <span className="block">{fill(w(p.feishu ? '{date}，你加入中心的飞书。' : '{date}，你加入中心。'), { date: longDate(en, p.joined) })}</span>}
        {!!p.day && <span className="block">{fill(w('到 {year} 年最后一天，是第 {n} 天。'), { year: p.year, n: <b className="font-semibold text-brand tabular-nums">{p.day}</b> })}</span>}</p>}
      <p className="mt-auto pt-8 text-center text-sub text-muted-foreground">{w('上滑，看看你的这一年')}</p>
    </div>;
    case 'items': return <div className="space-y-8 pt-4">
      {p.items.map((x, i) => <div key={i}><Big n={x.n} u={x.u} /><p className="mt-2 text-body">{x.t}</p></div>)}
      {p.text && <p className="text-body leading-loose">{p.text}</p>}</div>;
    case 'projects': return <div className="pt-4"><Big n={p.n} u={p.u || w('个')} />
      {p.groups.map((g, i) => <section key={i} className="mt-6"><h3 className="text-sub text-muted-foreground">{g.t}</h3>
        {g.xs.length > 0 && <ul className={cn('mt-1 text-body', g.strong && 'font-semibold')}>{g.xs.map((x, j) => <li key={j} className="py-1 break-words">{x}</li>)}</ul>}</section>)}</div>;
    case 'question': return <div className="pt-12">
      {p.big.length > 0 && <p className="zz-song text-large leading-normal font-bold"><Lines xs={p.big} /></p>}
      <div className="mt-8 space-y-4">{p.ps.map((x, i) => <p key={i} className="text-body leading-loose">{x}</p>)}</div></div>;
    case 'dates': return <div className="pt-12"><p className="zz-song text-large leading-normal font-bold">{w('这一年，有几天值得记住。')}</p>
      <dl className="mt-8 space-y-6">{p.rows.map(([d, x], i) => <div key={i} className="flex gap-4 text-body"><dt className="w-24 shrink-0 font-medium tabular-nums">{d}</dt><dd className="min-w-0 flex-1 break-words">{x}</dd></div>)}</dl></div>;
    case 'mates': return <ul className={cn('zz-song grid grid-cols-2 gap-4 pt-12', p.names.some((x) => x.length > 5) ? 'text-title' : 'text-large')}>{p.names.map((x, i) => <li key={i} className="break-words">{x}</li>)}</ul>;
    case 'map': return <div className="pt-4">
      {p.heads.length > 0 && <p className="zz-song text-large leading-snug font-bold"><Lines xs={p.heads} /></p>}
      <div className="mt-4">{p.groups.map((g, i) => <section key={i} className="border-t border-sep py-3">
        <h3><span className="zz-song mr-3 text-title font-bold">{g.t}</span>{g.q && <span className="text-sub text-muted-foreground">{g.q}</span>}</h3>
        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sub">{g.xs.map((x, j) => <span key={j} className={cn('tabular-nums', x.mine && 'font-semibold text-brand')}>{x.t} {x.n}</span>)}</p></section>)}</div>
      {p.next.length > 0 && <div className="border-t border-sep pt-4"><p className="zz-song text-title font-bold">{p.next[0]}</p>{p.next.slice(1).map((x, i) => <p key={i} className="mt-1 text-sub text-muted-foreground">{x}</p>)}</div>}</div>;
    case 'letter': return <article className="zz-song pt-4 pb-8 text-body">
      {p.ps.map((x, i) => (typeof x === 'string' ? <p key={i} className="mt-4 leading-loose break-words first:mt-0"><Bold>{x}</Bold></p> : <h3 key={i} className="mt-12 text-title font-bold">{x.h}</h3>))}
      <footer className="mt-12 text-right">{p.sign ? <img src={p.sign} alt={p.name} className="ml-auto w-48 dark:invert" /> : p.name && <p>{p.name}</p>}
        {p.date && <p className="mt-3 text-sub text-muted-foreground">{p.date}</p>}</footer></article>;
  }
}
const footOf = (p: YearPage, en: boolean): ReactNode => (p.kind !== 'map' ? p.foot
  : p.mine ? fill(word(en, '{red}是你参与的方向，数字是研究单元数'), { red: <span className="text-brand">{word(en, '红色')}</span> }) : word(en, '数字是研究单元数'));

const SWIPE = 48;   // 手指划过多远算一次

export function YearViewer({ year, pages, en, preview, note, onClose, onWithdraw }: { year: number; pages: YearPage[]; en: boolean; preview?: boolean; note?: string; onClose: () => void; onWithdraw: () => void }) {
  const [at, setAt] = useState(0), [way, setWay] = useState(1), [more, setMore] = useState(false);
  const root = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  const wheel = useRef({ at: 0, flip: 0, from: true, size: 0 }), touch = useRef<{ x: number; y: number; top: boolean; end: boolean } | null>(null);
  const i = Math.min(at, pages.length - 1), p = pages[i], foot = footOf(p, en);
  const to = (n: number) => { const x = Math.max(0, Math.min(pages.length - 1, n)); if (x !== i) { setWay(x > i ? 1 : -1); setAt(x); } };
  const atTop = () => (box.current?.scrollTop ?? 0) <= 1;
  const atEnd = () => { const b = box.current; return !b || b.scrollTop + b.clientHeight >= b.scrollHeight - 2; };

  // 换屏后：按钮因为到头不能点了的，焦点收回来，方向键照用；这一屏下面还有的，底边淡出
  useEffect(() => {
    const f = document.activeElement as HTMLButtonElement | null;
    if (!root.current?.contains(f) || f?.disabled) root.current?.focus();
    const b = box.current; if (!b) return;
    const look = () => setMore(!atEnd());
    look(); b.addEventListener('scroll', look, { passive: true });
    const ro = new ResizeObserver(look); ro.observe(b); if (b.firstElementChild) ro.observe(b.firstElementChild);
    return () => { b.removeEventListener('scroll', look); ro.disconnect(); };
  }, [i]);

  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const b = box.current, roll = (d: 1 | -1) => { if (d > 0 ? atEnd() : atTop()) { if (!e.repeat) to(i + d); } else b?.scrollBy({ top: d * (e.key.startsWith('Arrow') ? 80 : b.clientHeight * 0.9) }); };
    const act: Record<string, () => void> = { ArrowDown: () => roll(1), PageDown: () => roll(1), ArrowUp: () => roll(-1), PageUp: () => roll(-1), ArrowRight: () => to(i + 1), ArrowLeft: () => to(i - 1), Home: () => to(0), End: () => to(pages.length - 1) };
    if (!(e.target as HTMLElement).closest('button')) act[' '] = () => roll(e.shiftKey ? -1 : 1);   // 焦点在按钮上的，空格是按按钮
    if (!Object.hasOwn(act, e.key)) return;
    e.preventDefault(); act[e.key]();
  };
  const onWheel = (e: WheelEvent) => { const d = wheelStep(wheel.current, e.deltaY, e.deltaY > 0 ? atEnd() : atTop(), Date.now()); if (d) to(i + d); };
  const onStart = (e: TouchEvent) => { touch.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, top: atTop(), end: atEnd() } : null; };
  const onEnd = (e: TouchEvent) => {
    const s = touch.current, c = e.changedTouches[0]; touch.current = null;
    if (!s || !c) return;
    const dy = s.y - c.clientY;
    if (Math.abs(dy) < SWIPE || Math.abs(dy) < Math.abs(s.x - c.clientX) * 1.2) return;
    if (dy > 0 ? s.end : s.top) to(i + Math.sign(dy));
  };

  return <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}><Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-50 bg-background" />
    <Dialog.Content ref={root} tabIndex={-1} data-year="" aria-describedby={undefined} lang={en ? 'en' : undefined} onKeyDown={onKey} onOpenAutoFocus={(e) => { e.preventDefault(); root.current?.focus(); }}
      className="fixed inset-0 z-50 mx-auto flex max-w-[480px] flex-col overscroll-none bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-foreground outline-none">
      <Dialog.Title className="sr-only">{yearName(year)}</Dialog.Title>
      <header className="flex shrink-0 items-center gap-1 px-6 pt-3">
        {preview && <Tag>{t('预览')}</Tag>}
        <Button kind="quiet" size="sm" className="ml-auto text-muted-foreground" onClick={onWithdraw}>{t('撤回授权')}</Button>
        <Button kind="quiet" size="icon" aria-label={t('关闭')} title={t('关闭')} onClick={onClose}><CloseIcon className="size-5" aria-hidden /></Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col" onWheel={onWheel} onTouchStart={onStart} onTouchEnd={onEnd} onTouchCancel={() => { touch.current = null; }}>
        <section key={p.key} aria-label={p.title} className={cn('flex min-h-0 flex-1 animate-in flex-col duration-300 fade-in-0 motion-reduce:animate-none', way > 0 ? 'slide-in-from-bottom-8' : 'slide-in-from-top-8')}>
          {p.kind !== 'cover' && <h2 className="shrink-0 px-8 pt-1 pb-2 text-sub text-muted-foreground">{p.title}</h2>}
          <div ref={box} className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-8 pb-4', more && '[mask-image:linear-gradient(to_bottom,#000_calc(100%_-_48px),transparent)]')}><YearScreen p={p} en={en} /></div>
          {(foot || (note && p.kind === 'letter')) && <p className={cn('shrink-0 px-8 pt-3 pb-1', p.kind === 'mates' ? 'text-body' : 'text-small text-muted-foreground')}>{foot || note}</p>}
        </section>
      </div>
      <nav aria-label={t('翻页')} className="flex shrink-0 items-center justify-between gap-3 px-6 py-3">
        <Button kind="quiet" disabled={i === 0} onClick={() => to(i - 1)}><BackIcon aria-hidden />{t('上一屏')}</Button>
        <span className="text-sub text-muted-foreground tabular-nums" aria-hidden>{i + 1} / {pages.length}</span>
        <span className="sr-only" aria-live="polite">{t('第 {0} 屏，共 {1} 屏：{2}', { 0: i + 1, 1: pages.length, 2: p.title })}</span>
        <Button kind="quiet" disabled={i === pages.length - 1} onClick={() => to(i + 1)}>{t('下一屏')}<NextIcon aria-hidden /></Button>
      </nav>
    </Dialog.Content></Dialog.Portal></Dialog.Root>;
}

// ---------- 授权 ----------
const USES = [t('讲座和研讨会的签到'), t('飞书会议的场数和时长'), t('新建飞书文档的篇数'), t('论文提交和阶段稿'), t('项目与成果登记'), t('两周计划'), t('投稿登记')];
export function YearConsent({ preview, busy, error, onAgree, onLater }: { preview?: boolean; busy?: boolean; error?: string; onAgree: () => void; onLater: () => void }) {
  return <Page className="max-w-[560px]">
    <Card className="p-6">
      {preview && <div className="mb-3"><Tag>{t('预览')}</Tag></div>}
      <p className="text-body">{t('这份报告写的是你这一年，由中心事先整理好。你同意后才会打开。')}</p>
      <h3 className="mt-6 text-body font-semibold">{t('会用到你的这些记录')}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-6 text-body marker:text-label-3">{USES.map((x) => <li key={x}>{x}</li>)}</ul>
      <p className="mt-3 text-sub text-muted-foreground">{t('只用数量和登记内容，不读聊天和文档正文。')}</p>
      <p className="mt-6 text-body">{t('整理时，中心负责人核对过内容。上线以后，正则里只有你本人能打开它。授权可以随时撤回，撤回后就打不开了，想看时可以再授权。')}</p>
      {error && <Note tone="bad" className="mt-4">{error}</Note>}
      <div className="mt-6 flex flex-wrap gap-3"><Button kind="primary" disabled={busy} onClick={onAgree}>{busy ? t('处理中…') : t('授权并查看')}</Button><Button onClick={onLater}>{t('暂不')}</Button></div>
    </Card></Page>;
}

// 内容：授权以后才装上这一块，才去取
function Report({ year, onClose, onGone }: { year: number; onClose: () => void; onGone: () => void }) {
  const { data, error, reload } = useViews<{ r: ReportRow[] }>({ r: ['year_report', { year: String(year) }] }, 'year-report');
  const [ask, setAsk] = useState(false), [bad, setBad] = useState('');
  if (!data) return <Loading error={error} rows={3} />;
  const r = data.r[0];
  if (!r) return <Empty action={<Button onClick={() => { reload(); onGone(); }}>{t('重新加载')}</Button>}>{t('现在没有可以看的年终报告。')}</Empty>;
  const withdraw = async () => { try { await rpc('withdraw_year_report', { year }); setAsk(false); onGone(); } catch (e) { setBad((e as Error).message); } };
  return <>
    <YearViewer year={year} pages={yearPages(r)} en={r.data.lang === 'en'} preview={!r.open} note={r.letter_ready ? undefined : t('信还没有给成员看')} onClose={onClose} onWithdraw={() => { setBad(''); setAsk(true); }} />
    <ConfirmDialog open={ask} title={t('撤回授权？')} body={t('撤回后马上看不到这份报告，想看时可以再授权。')} action={t('撤回授权')} error={bad} onConfirm={withdraw} onClose={() => setAsk(false)} />
  </>;
}

export function NativeYearReport({ year }: { year: number | null }) {
  const { data, error, reload } = useViews<{ has: EntryRow[] }>({ has: ['year_report_entry'] }, 'year-entry');
  const [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const x = data?.has.filter((r) => !year || r.year === year).sort((a, b) => Number(b.open) - Number(a.open) || b.year - a.year)[0];
  useToolbar({ title: x ? yearName(x.year) : t('年终报告') }, [x?.year]);
  const close = () => goBack('#/');
  if (!data) return <Loading error={error} rows={3} />;
  if (!x) return <Empty action={<Button href="#/">{t('回首页')}</Button>}>{t('现在没有可以看的年终报告。')}</Empty>;
  const agree = async () => { setBusy(true); setBad(''); try { await rpc('agree_year_report', { year: x.year }); reload(); } catch (e) { setBad((e as Error).message); } setBusy(false); };
  // 撤回后把取过的内容从这个窗口里也清掉
  const gone = () => { queryClient.removeQueries({ queryKey: ['view', 'year_report'] }); reload(); };
  return x.agreed ? <Report year={x.year} onClose={close} onGone={gone} /> : <YearConsent preview={!x.open} busy={busy} error={bad} onAgree={agree} onLater={close} />;
}
