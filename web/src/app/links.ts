// 旧链接接到新路由上：
//   一、地址带 #/…（群通知、私信卡片、收藏、登录回来的 /#/<页>）：打开时和 hashchange 时换成路径（不留历史）；
//   二、页面里的 <a href="#/…"> 和站内路径链接：点击时交给路由，不整页刷新；
//   三、#sec-… 这类页内锚点不动。
import type { AnyRouter } from '@tanstack/react-router';
import { isServerPath, recordStep, setClicked, setHistory, setNavigator, toPath } from '../bridge';

export function installLinks(router: AnyRouter) {
  const nav = (path: string, replace: boolean) => {
    if (replace) router.history.replace(path); else router.history.push(path);
  };
  setNavigator(nav);
  setHistory(router.history);
  const at = (l: { pathname: string; search: string }) => `${l.pathname}${l.search}`;
  recordStep(at(router.history.location), 'POP');
  router.history.subscribe(({ location: l, action }: { location: { pathname: string; search: string }; action: { type: string } }) => recordStep(at(l), action.type === 'PUSH' || action.type === 'REPLACE' ? action.type : 'POP'));
  const fromHash = () => {
    if (!location.hash.startsWith('#/')) return;
    nav(toPath(location.hash), true);
  };
  fromHash();
  addEventListener('hashchange', fromHash);
  // 边栏、标签栏、工具栏和分段切换是换地方，不算点进去；其余的（内容、弹窗、搜索结果）算，页面上会给「回到来处」
  document.addEventListener('click', (e) => { const x = e.target as Element | null; setClicked(!x?.closest?.('[data-sidebar=sidebar], [data-tabbar], [role=radiogroup], [role=tablist]') && !(x?.closest?.('header') && !x.closest('[data-shell-title]'))); }, true);
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a');
    if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
    const href = a.getAttribute('href') ?? '';
    let path: string;
    if (href.startsWith('#/') || href === '#') path = toPath(href);
    else if (href.startsWith('/') && !href.startsWith('//')) path = href;
    else return;
    if (isServerPath(path)) return;   // 登录、接口、NAS 等由服务器处理，照常整页打开
    e.preventDefault();
    const [p, anchor] = path.split('#');
    if (`${location.pathname}${location.search}` === p) { if (anchor) document.getElementById(anchor)?.scrollIntoView(); return; }
    // 电脑上分栏的名单一直在左边：在里面换一项只是换右边的内容，不多记一步，后退一次就离开这一页
    const cur = location.pathname, to = p.split('?')[0], up = to.slice(0, to.lastIndexOf('/'));
    const near = to === cur || up === cur || up === cur.slice(0, cur.lastIndexOf('/')) && up !== '' || (cur.split('/').length > 2 && to.startsWith(`${cur}/`));
    const list = near && a.matches('[data-row]') && a.closest('nav, [data-list]') && innerWidth >= 768;
    nav(path, !!list);
  });
}
