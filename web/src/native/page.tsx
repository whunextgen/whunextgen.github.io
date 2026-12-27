// 按需载入的页面：没载入时交给外层的 Suspense；已经载入（预取过或来过一次）的直接显示，不闪「加载中」。
// preload：指到链接时先把代码取回来（app/Shell.tsx）
import { lazy, useEffect, useState, type ComponentType, type ReactNode } from 'react';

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
// wait：没载入时显示这个，代码一到马上换上。不给的交给外层 Suspense（React 从占位换到内容至少等 0.3 秒，栏与栏之间来回切时看得出来）
export function page<P extends object>(load: () => Promise<ComponentType<P>>, wait?: ReactNode): Page<P> {
  let got: ComponentType<P> | null = null;
  const get = () => load().then((c) => { got = c; return { default: c }; });
  const Lazy = lazy(() => get().catch(stale)) as unknown as ComponentType<P>;
  const Wait = (props: P) => {
    const [err, setErr] = useState<unknown>(null), [, here] = useState(false);
    useEffect(() => { let on = true; get().catch(stale).then(() => on && here(true), (e) => on && setErr(e ?? new Error())); return () => { on = false; }; }, []);
    if (err) throw err;   // 由外层的 PageGuard 显示，与 lazy 出错时相同
    return got ? <Ready {...props} /> : wait;
  };
  const Ready = (props: P) => { const C = got!; return <C {...props} />; };
  // 头一次画时有没有代码定下用哪种，之后不换：换了会把已经画好的页面拆掉重来
  const One = wait === undefined ? (props: P) => { const C = got ?? Lazy; return <C {...props} />; }
    : (props: P) => { const [had] = useState(() => !!got); return had ? <Ready {...props} /> : <Wait {...props} />; };
  return Object.assign(One, { preload: () => { if (!got) get().catch(() => {}); } });
}
