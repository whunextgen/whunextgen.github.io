// 按需载入的页面：没载入时交给外层的 Suspense；已经载入（预取过或来过一次）的直接显示，不闪「加载中」。
// preload：指到链接时先把代码取回来（app/Shell.tsx）
import { lazy, type ComponentType } from 'react';

// 发过新版后，开着的旧页面要的分包已经不在了：整页刷新一次换成新版。一分钟内刷过还不行的，照常报错
function stale(e: unknown): Promise<never> {
  try {
    if (Date.now() - Number(sessionStorage.getItem('fp_stale') ?? 0) < 60_000) throw e;
    sessionStorage.setItem('fp_stale', String(Date.now()));
  } catch { throw e; }
  location.reload();
  return new Promise(() => {});
}

export type Page<P> = ComponentType<P> & { preload: () => void };
export function page<P extends object>(load: () => Promise<ComponentType<P>>): Page<P> {
  let got: ComponentType<P> | null = null;
  const get = () => load().then((c) => { got = c; return { default: c }; });
  const Lazy = lazy(() => get().catch(stale)) as unknown as ComponentType<P>;
  const One = (props: P) => { const C = got ?? Lazy; return <C {...props} />; };
  return Object.assign(One, { preload: () => { if (!got) get().catch(() => {}); } });
}
