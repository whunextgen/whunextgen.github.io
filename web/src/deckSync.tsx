import { useCallback, useEffect, useRef, useState } from 'react';
import { rpc, view } from './api';
import { usePoll } from './poll';
import { t } from './i18n';

// 会议幻灯的翻页（研讨会、财务人事会议共用，#280）。两种模式，在顶栏切换，只影响这台设备：
//   同步翻页（与会者叫「跟随讲者」，默认）：开会的人翻页写进服务端，与会者每 2 秒读一次位置跟着翻；
//   自由浏览：自己翻自己的，不写位置，别人的屏幕不动；切回来即回到大家正在看的那一页。与会者自己翻页时自动进入自由浏览。
export interface DeckPos { key: string }
export function useDeckSync<T extends DeckPos>({ id, open, organizer, start, compose, onError }: { id: string; open: boolean; organizer: boolean; start: T; compose?: (next: T, base: T) => T; onError: (s: string) => void }) {
  const [pos, setPos] = useState<T>(start);                // 自己看的这一页
  const [remote, setRemote] = useState<T | null>(null);    // 开会的人翻到的那一页
  const [free, setFreeState] = useState(false);
  const wrote = useRef(0);
  const leading = organizer && open && !free;              // 我翻页，大家跟着翻
  const shown: T = !free && remote ? remote : pos;
  // 页面在后台不读；位置一直没变的，间隔逐渐放长到 5 秒，一有变化回到 2 秒（12-14）
  const seen = useRef('');
  useEffect(() => { seen.current = ''; }, [id]);
  usePoll(() => view<{ pos: T; updated_at: string }>('meeting_deck', { event_id: id }, { fresh: true }).then((r) => {
    const at = String(r[0]?.updated_at ?? ''), changed = at !== seen.current;
    seen.current = at;
    if (Date.now() - wrote.current < 3000) return true;
    if (r[0]?.pos) setRemote(r[0].pos);
    return changed;
  }), 2000, { max: 5000, now: true });
  const go = useCallback((next: T) => {
    setPos(next);
    if (!leading) { setFreeState(true); return; }
    const full = compose ? compose(next, remote ?? pos) : next;
    setPos(full); setRemote(full); wrote.current = Date.now();
    rpc('deck_set', { event: id, pos: full }).catch((e) => onError((e as Error).message));
  }, [leading, compose, remote, pos, id, onError]);
  // 进入自由浏览时停在正在看的那一页
  const setFree = (on: boolean) => { if (on) setPos(shown); setFreeState(on); };
  return { shown, free, setFree, leading, go };
}

export function ModeSwitch({ free, setFree, organizer }: { free: boolean; setFree: (on: boolean) => void; organizer: boolean }) {
  return <span className="dk-mode" role="group" aria-label={t('翻页模式')}>
    <button type="button" aria-pressed={!free} title={organizer ? t('你翻页，与会者的屏幕跟着翻') : t('屏幕跟着开会的人翻')} onClick={() => setFree(false)}>{organizer ? t('同步翻页') : t('跟随讲者')}</button>
    <button type="button" aria-pressed={free} title={t('只翻自己的屏幕，别人不受影响')} onClick={() => setFree(true)}>{t('自由浏览')}</button>
  </span>;
}

// 翻页键：← → 空格 PageUp PageDown；在输入框里、弹层开着时不翻
export function useDeckKeys(step: (d: 1 | -1) => void, off: boolean) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (off || (e.target as HTMLElement).closest('input,textarea,select,dialog,[role=dialog]')) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); step(1); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); step(-1); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  });
}
export const toggleFullscreen = (el: HTMLElement | null) => { if (!el) return; if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.().catch(() => null); };
