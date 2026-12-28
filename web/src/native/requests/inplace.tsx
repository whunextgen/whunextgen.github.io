// 单据在列表里就地办：行里一个按钮，点开一张小单子，办完焦点落到下一行（和「点格子就改」finance/cell.tsx 同一种做法，存用原来的 rpc）。
//   InPlace  一个按钮或一格，点开的内容由调用方给；电脑上是贴着的小单子，手机上从底部弹出
//   RowAct   行里的主操作；同一张小单子里还能退回、驳回。没有内容要填的，再按一次就办（这些事后台没有撤回，所以先让人看一眼）
//   DoForm   一件事的填写：入账的凭证号在最前，日期、金额先填好，经费卡和科目写明
//   DoSheet  单据页用的同一张单子
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { rpc, subjectsOf, useViews, type CardPick, type Req, type Subject } from '../../api';
import { money, num } from '../../ui';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { FormSheet, notify } from '../kit';
import { MiniForm } from '../finance/cell';
import type { FinAct } from '../finance/kit';
import { keepPostedOn, postedOn } from './acts';

export type Close = (said?: ReactNode, then?: () => void) => void;
/** col：同一列里上下键走，办完落到下一行。children 点开才算 */
export function InPlace({ col, label, title, face, btn, right, wide, className, children }: { col: string; label: string; title: string; face: ReactNode; btn?: boolean; right?: boolean; wide?: boolean; className?: string; children: (close: Close) => ReactNode }) {
  const mobile = useIsMobile(), [open, setOpen] = useState(false), at = useRef<HTMLButtonElement>(null), next = useRef(false);
  const all = () => [...document.querySelectorAll<HTMLElement>(`[data-fin-cell="${col}"]`)];
  const step = (n: number) => { const xs = all(), i = at.current ? xs.indexOf(at.current) : -1; (xs[i + n] ?? xs[i])?.focus(); };
  // 办完的这一行多半要离开列表：先落到下一行，没有下一行的落到上一行
  // 先找下面同一件事的（核对完落到下一张待核对的），免得连着按回车时办成了别的事
  const land = () => { const xs = all(), i = at.current ? xs.indexOf(at.current) : -1, same = xs.find((x, k) => k > i && x.textContent === at.current?.textContent); if (next.current && i >= 0) ((btn ? same : undefined) ?? xs[i + 1] ?? xs[i - 1] ?? xs[i]).focus(); else at.current?.focus(); next.current = false; };
  const close: Close = (said, then) => { next.current = said != null; setOpen(false); if (said != null) notify.ok(said); if (mobile) setTimeout(land, 0); then?.(); };
  const button = <button ref={at} type="button" data-fin-cell={col} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
    onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } }}
    className={cn(btn ? '-my-1 ml-auto flex min-h-7 w-fit items-center justify-center rounded-lg bg-[var(--zz-fill)] px-2.5 text-sub font-medium whitespace-nowrap text-foreground hover:bg-[var(--zz-fill-2)] max-md:my-0 max-md:min-h-11 max-md:px-3.5'
      : cn('-mx-2 -my-1 block min-h-7 w-[calc(100%+1rem)] rounded-md px-2 py-1 hover:bg-[var(--zz-fill-2)] focus-visible:bg-[var(--zz-fill-2)] max-md:min-h-11', right ? 'text-right tabular-nums' : 'text-left'), open && 'bg-[var(--zz-fill-2)]', className)}>{face}</button>;
  // 按住回车不放时不连着办下去
  const held = (e: React.KeyboardEvent) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); };
  if (mobile) return <>{button}<FormSheet open={open} onClose={() => setOpen(false)} title={title}><div className="pt-1 pb-2">{open && children(close)}</div></FormSheet></>;
  return <Popover open={open} onOpenChange={setOpen}><PopoverAnchor asChild>{button}</PopoverAnchor>
    {open && <PopoverContent align={right || btn ? 'end' : 'start'} aria-label={title} className={cn('gap-3 rounded-xl p-3.5 text-left whitespace-normal', wide ? 'w-96' : 'w-80')} onClick={(e) => e.stopPropagation()} onKeyDownCapture={held} onCloseAutoFocus={(e) => { e.preventDefault(); land(); }}>
      <p className="text-sub font-semibold">{title}</p>{children(close)}</PopoverContent>}</Popover>;
}

/** 从哪张经费卡、哪个科目出：入账时照原来的，不能在这里换，只写明 */
function Where({ r }: { r: Req }) {
  const { data } = useViews<{ cards: CardPick[]; subjects: Subject[] }>({ cards: ['card_pick'], subjects: ['subject'] });
  const card = data?.cards.find((c) => c.id === r.card_id)?.name, sub = data?.subjects.find((s) => s.id === r.subject_id)?.name;
  return <span className="block min-h-5">{data && [card ?? r.fund_project_name ?? t('没有经费卡'), sub].filter(Boolean).join(' · ')}</span>;
}

/** 填写一件事。r 给了而且是入账的，用入账的写法 */
export function DoForm({ act, r, onDone }: { act: FinAct; r?: Req; onDone: () => void }) {
  const asked = useRef(false), post = r && act.label === t('入账');
  // 没有要填的，焦点直接在按钮上，回车就办
  const box = useRef<HTMLDivElement>(null), bare = act.fields.length === 0;
  useEffect(() => { if (!bare) return; const tm = setTimeout(() => box.current?.querySelector<HTMLElement>('button[type=submit]')?.focus({ preventScroll: true }), 30); return () => clearTimeout(tm); }, [bare]);
  if (!post) return <div ref={box}><MiniForm key={act.label} blank fields={act.fields} submit={act.label} hint={act.hint} save={async (v) => { await act.run(v); onDone(); }} /></div>;
  const ask = num(r.amount), day0 = postedOn();
  const fields = act.fields.map((f) => (f.name === 'posted_on' ? { ...f, value: day0 } : f));
  return <MiniForm key="post" blank submit={t('入账')} fields={[...fields.filter((f) => f.name === 'voucher_no'), ...fields.filter((f) => f.name !== 'voucher_no')]}
    hint={(v) => { const d = num(v.amount) - ask; return <><Where r={r} /><span className="block">{t('申请 {0}', { 0: money(ask) })}{v.amount && Math.abs(d) >= 0.005 ? <b className="font-semibold text-foreground">{d > 0 ? t('，多入 {0}', { 0: money(d) }) : t('，少入 {0}', { 0: money(-d) })}</b> : ''}</span></>; }}
    save={async (v) => {
      // 凭证号可以不填，但入账后不能撤回：空着的先提醒一次，再按才存
      if (!v.voucher_no.trim() && !asked.current) { asked.current = true; throw new Error(t('还没填凭证号。确实没有的，再按一次「入账」。')); }
      await act.run(v); keepPostedOn(v.posted_on); onDone();
    }} />;
}

/** 行里的主操作。turns 是同一张小单子里的退回、驳回 */
export function RowAct({ name, act, turns = [], r, reload }: { name: string; act: FinAct; turns?: FinAct[]; r?: Req; reload: () => void }) {
  const title = `${act.label}${t('：')}${name}`;
  return <InPlace col="act" btn label={title} title={title} face={act.label}>{(close) => <Body act={act} turns={turns} r={r} close={(l) => close(t('已办：{0}', { 0: `${name}，${l}` }), reload)} />}</InPlace>;
}
function Body({ act, turns, r, close }: { act: FinAct; turns: FinAct[]; r?: Req; close: (label: string) => void }) {
  const [at, setAt] = useState<FinAct>(act), back = at !== act;
  return <div className="space-y-2.5">
    {back && <p className="text-sub font-medium">{at.title}</p>}
    <DoForm key={at.label} act={at} r={r} onDone={() => close(at.label)} />
    {(back || turns.length > 0) && <div className="flex flex-wrap gap-2">{back ? <Button type="button" variant="secondary" className="max-md:h-11" onClick={() => setAt(act)}>{t('返回')}</Button>
      : turns.map((x) => <Button key={x.label} type="button" variant="secondary" className="max-md:h-11" onClick={() => setAt(x)}>{x.label}</Button>)}</div>}
  </div>;
}

/** 单据页上的同一张单子 */
export function DoSheet({ act, r, onClose, onDone }: { act: FinAct; r?: Req; onClose: () => void; onDone: () => void }) {
  return <FormSheet open onClose={onClose} title={act.title}><div className="pt-1 pb-2"><DoForm act={act} r={r} onDone={() => { onClose(); onDone(); }} /></div></FormSheet>;
}

/** 退回的单据换一张经费卡：可选的卡和科目点开才算 */
export function MoveAct({ r, reload }: { r: Req; reload: () => void }) {
  const title = `${t('变更经费卡')}${t('：')}${r.title}`;
  return <InPlace col="act" btn wide label={title} title={title} face={t('变更经费卡')}>{(close) => <MoveForm r={r} onDone={() => close(t('已办：{0}', { 0: `${r.title}，${t('变更经费卡')}` }), reload)} />}</InPlace>;
}
function MoveForm({ r, onDone }: { r: Req; onDone: () => void }) {
  const { data, error } = useViews<{ cards: CardPick[]; subjects: Subject[] }>({ cards: ['card_pick'], subjects: ['subject'] });
  if (!data) return <p className="min-h-40 text-sub text-muted-foreground">{error ? error.message : t('加载中…')}</p>;
  const now = data.subjects.find((s) => s.id === r.subject_id)?.name;
  const all = data.cards.filter((c) => c.status === 'active' && c.id !== r.card_id).flatMap((c) => subjectsOf(data.subjects, c).map((s) => ({ k: `${c.id}|${s.id}`, name: `${c.name} · ${s.name}`, same: s.name === now })));
  if (!all.length) return <p className="text-sub text-muted-foreground">{t('没有别的在用经费卡可换，先在「项目 › 经费卡」开卡。')}</p>;
  return <MiniForm blank submit={t('变更经费卡')} fields={[{ name: 'target', label: t('目标经费卡和科目'), options: [...all.filter((x) => x.same), ...all.filter((x) => !x.same)].map((x): [string, string] => [x.k, x.same ? `${x.name}${t('（同科目）')}` : x.name]) }]}
    hint={t('{what}。目标经费卡须允许该类支出、可用额度充足，且预计入账日不晚于其单据截止日。', { what: `${t('学校退回：{0}', { 0: r.return_note ?? '—' })}` })}
    save={async (v) => { const [card_id, subject_id] = v.target.split('|'); await rpc('move_request', { id: r.id, card_id, subject_id }); onDone(); }} />;
}

/** 手机列表的一行：左边点进去看，右边一个办理按钮 */
export const PhoneRow = ({ href, title, sub, act }: { href?: string; title: ReactNode; sub?: ReactNode; act: ReactNode }) => {
  const body = <><span className="block text-body">{title}</span>{sub != null && <span className="mt-0.5 block text-small text-muted-foreground tabular-nums">{sub}</span>}</>;
  return <div className="flex min-h-14 items-center gap-2 pr-2.5">{href ? <a href={href} className="min-w-0 flex-1 py-2.5 pl-3.5">{body}</a> : <span className="min-w-0 flex-1 py-2.5 pl-3.5">{body}</span>}<span className="shrink-0">{act}</span></div>;
};
