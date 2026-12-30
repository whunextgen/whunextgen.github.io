// 共享翻页的写入，和取稿子的重试（不碰页面，便于单独测）。
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// 写位置：一次只发一个，前一个回来再发下一个，中间翻过的只留最后一个，所以落在库里的总是最后翻到的。
// soft 是放大、拖动这类连着来的：每 gap 毫秒最多一次，停下来的那一次一定发。没写成的等一会儿再写一次，还不成才报；这时已经翻到别处的不重写旧的
export function latestWriter<T>({ send, fail, gap = 300, wait = 600 }: { send: (v: T) => Promise<unknown>; fail: (e: unknown) => void; gap?: number; wait?: number }) {
  let next: { v: T; soft: boolean } | null = null, busy = false, turn = 0, last = -Infinity, timer: ReturnType<typeof setTimeout> | null = null;
  const plan = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (busy || !next) return;
    const ms = next.soft ? last + gap - Date.now() : 0;
    if (ms > 0) timer = setTimeout(go, ms); else void go();
  };
  const go = async () => {
    timer = null;
    if (busy || !next) return;
    const v = next.v; next = null; busy = true; last = Date.now();
    try { await send(v); }
    catch {
      await sleep(wait);
      if (!next) try { await send(v); } catch (e) { if (!next) fail(e); }
    }
    busy = false; turn++; plan();
  };
  return {
    put(v: T, soft = false) { next = { v, soft: soft && (!next || next.soft) }; turn++; plan(); },
    flush() { if (next) { next.soft = false; plan(); } },
    // 读位置前后各取一次：没在写、中间也没写过，读到的才算数
    mark: () => (busy || next ? null : turn),
  };
}

// 取一份文件：没取成的按 waits 等一会儿再取；got 的第二个参数是「还会再取」。返回停下的函数
export const WAITS = [3000, 8000, 20000];
export function keepTrying<T>(get: () => Promise<T>, bad: (x: T) => boolean, got: (x: T, again: boolean) => void, waits = WAITS) {
  let on = true, n = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const go = async () => {
    const x = await get(); if (!on) return;
    const again = bad(x) && n < waits.length;
    if (again) timer = setTimeout(go, waits[n++]);
    got(x, again);
  };
  void go();
  return () => { on = false; clearTimeout(timer); };
}
// 两个位置是不是同一个：库里存的 jsonb 会换键的先后
const sorted = (_: string, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);
export const same = (a: unknown, b: unknown) => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
