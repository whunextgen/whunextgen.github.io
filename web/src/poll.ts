// 轮询（12-14，减轻数据库负担）：页面在后台不取，回到页面立即取一次；
// fn 返回 false 表示这次没有变化，间隔逐次放长（每次乘 1.5，最长 max）；返回别的或出错复原到 ms（出错时也放长）。
import { useEffect, useRef } from 'react';

export function usePoll(fn: () => unknown, ms: number, opts: { max?: number; on?: boolean; now?: boolean } = {}) {
  const run = useRef(fn); run.current = fn;
  const { max = ms, on = true, now = false } = opts;
  useEffect(() => {
    if (!on) return;
    let gap = ms, timer: ReturnType<typeof setTimeout> | null = null, stop = false, busy = false, last = 0;
    const hidden = () => typeof document !== 'undefined' && document.hidden;
    const plan = () => { if (timer) clearTimeout(timer); timer = stop || hidden() ? null : setTimeout(tick, gap); };
    const tick = async () => {
      timer = null;
      if (stop || busy) return;
      if (hidden()) return;   // 回到页面时由 visibilitychange 接着取
      busy = true; last = Date.now();
      try {
        const changed = await run.current();
        gap = changed === false ? Math.min(max, Math.round(gap * 1.5)) : ms;
      } catch { gap = Math.min(Math.max(max, ms * 4), gap * 2); }
      busy = false;
      plan();
    };
    const back = () => { if (!hidden()) { gap = ms; if (Date.now() - last > ms / 2) void tick(); else plan(); } else if (timer) { clearTimeout(timer); timer = null; } };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    if (now) void tick(); else plan();
    return () => { stop = true; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, [ms, max, on, now]);
}
