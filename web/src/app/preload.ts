// 指到（或按住）站内链接时，先把那一页的代码取回来；人员名单里停在一个人上，连他的档案一起取；财务各页连数据一起取。点下去时多半已经到了。
import { useEffect, type RefObject } from 'react';
import type { ReactElement } from 'react';
import type { ShellState } from '../main';
import { toPath } from '../bridge';
import { nativePage } from '../native/registry';
import type { Page } from '../native/page';
import { warmPerson } from '../native/people/reads';
import { warmFinance } from '../native/finance/warm';

const DWELL = 90;   // 只是划过的不取
export function preloadPage(path: string, shell: ShellState) {
  const el = nativePage(path, shell) as ReactElement<object, Page<object>> | null;
  el?.type?.preload?.();
}

export function usePreload(shell: RefObject<ShellState | null>) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, last = '';
    const at = (e: Event) => {
      const el = e.target as Element | null;
      // 行里能就地改的格子、勾选框，不是要进这一行
      const a = el?.closest?.('a[href]') ?? (el?.closest?.('button, [data-pick]') ? null : el?.closest?.('tr')?.querySelector('a[href]'));
      const href = a?.getAttribute('href') ?? '';
      if (!href.startsWith('#/') && !/^\/[^/]/.test(href)) { clearTimeout(timer); last = ''; return; }
      if (href === last && e.type !== 'pointerdown') return;
      last = href; clearTimeout(timer);
      const run = () => { const s = shell.current, path = toPath(href); if (!s) return; preloadPage(path, s); warmPerson(path); warmFinance(path); };
      if (e.type === 'pointerover') timer = setTimeout(run, DWELL); else run();
    };
    const kinds = ['pointerover', 'pointerdown', 'focusin'] as const;
    for (const k of kinds) document.addEventListener(k, at, { passive: true });
    return () => { clearTimeout(timer); for (const k of kinds) document.removeEventListener(k, at); };
  }, [shell]);
}
