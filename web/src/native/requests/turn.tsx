// 单据页里接着办：办完一张给「下一张等你办的」，上下键或按钮翻上一张、下一张，不用退回列表。
// 先后照刚才那张列表；直接打开的（通知、收藏）没有列表，只给「下一张等你办的」
import { useEffect } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useViews, type Me, type Req } from '../../api';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { Button } from '@/components/ui/button';
import { warmFinance } from '../finance/warm';
import { queue, rowDo } from './acts';

const NEXT = t('下一张等你办的');
let arrived = '';
// 换掉地址而不是往前走一步：左上角返回仍回到列表
export const turnTo = (id: string) => { arrived = id; go(`#/requests/${id}`, true); };

// 页面画好以后把焦点放到某个按钮上，接着按回车就能办；期间本人动了键盘或鼠标的不抢
function land(find: () => HTMLElement | null | undefined) {
  let left = 20;
  const stop = () => { left = 0; };
  for (const k of ['keydown', 'pointerdown']) addEventListener(k, stop, { once: true, capture: true });
  const look = () => { if (left-- <= 0) return; const b = find(); if (b && (document.activeElement === document.body || !document.activeElement)) b.focus({ preventScroll: true }); setTimeout(look, 100); };
  setTimeout(look, 50);
}
export const landNext = () => land(() => [...document.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === NEXT && b.offsetParent !== null));

/** 下一张等本人办的：先按列表里的先后往下找，到底了从头找；列表里没有的按日期新的在前。这一页自己的内容先到，单据名单后取 */
export function useNext(me: Me, id: string, ready: boolean): { id?: string; reload: () => void } {
  const { data, reload } = useViews<{ reqs: Req[] }>(ready ? { reqs: ['request'] } : {} as { reqs: [string] }, 'next');
  const todo = (data?.reqs ?? []).filter((r) => r.id !== id && rowDo(me, r)), at = new Map(queue.ids.map((x, i) => [x, i])), n = at.size, here = at.get(id) ?? -1;
  const place = (r: Req) => { const i = at.get(r.id); return i == null ? n * 2 : i > here ? i : i + n; };
  return { id: todo.sort((a, b) => place(a) - place(b) || b.created_at.localeCompare(a.created_at))[0]?.id, reload };
}

const typing = (e: EventTarget | null) => e instanceof HTMLElement && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName));
/** 上下键翻页：页面还能往那边滚的先滚，到头了再翻；正在填写、开着小单子的不翻 */
export function useTurn(id: string, ready: boolean) {
  useEffect(() => {
    if (ready && arrived === id) { arrived = ''; land(() => document.querySelector<HTMLElement>('[data-primary-action]')); }
  }, [id, ready]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || typing(e.target) || document.querySelector('[role=dialog], [role=alertdialog], [role=menu], [role=listbox]')) return;
      const s = document.scrollingElement!, down = e.key === 'ArrowDown';
      if (down ? s.scrollTop + s.clientHeight < s.scrollHeight - 2 : s.scrollTop > 2) return;
      const i = queue.ids.indexOf(id), to = i < 0 ? undefined : queue.ids[i + (down ? 1 : -1)];
      if (to) { e.preventDefault(); turnTo(to); }
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [id]);
}

/** 上一张、下一张和现在是第几张。没有列表的不出 */
export function Turn({ id }: { id: string }) {
  const i = queue.ids.indexOf(id), up = queue.ids[i - 1], down = queue.ids[i + 1];
  useEffect(() => { if (i >= 0 && down) warmFinance(`/requests/${down}`); }, [i, down]);
  if (i < 0 || queue.ids.length < 2) return null;
  const cls = 'size-8 rounded-full p-0 max-md:size-11';
  return <span className="inline-flex items-center gap-1" role="group" aria-label={t('翻单据')}>
    <Button type="button" variant="secondary" className={cls} aria-label={t('上一张')} title={t('上一张（上键）')} disabled={!up} onClick={() => turnTo(up)}><ChevronUp aria-hidden className="size-4" /></Button>
    <span className="min-w-14 text-center text-small text-muted-foreground tabular-nums">{i + 1} / {queue.ids.length}</span>
    <Button type="button" variant="secondary" className={cls} aria-label={t('下一张')} title={t('下一张（下键）')} disabled={!down} onClick={() => turnTo(down)}><ChevronDown aria-hidden className="size-4" /></Button></span>;
}
