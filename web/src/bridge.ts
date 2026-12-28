// 旧写法与新路由之间的桥（NAS 版前端，TanStack Router）。
// 地址原来全在 # 后面（#/unit/…），现在是真实路径（/unit/…）。页面里的链接、帮手函数（unitHref、topicHref…）仍写 #/…：
//   点链接由 app/links.ts 截下来交给路由；location.hash = '/x'、location.replace('#/x') 经 hashchange 换成 /x；
//   页面要自己换地址的调 go()，路由起来之前（或在测试里）照旧改 location。
type Navigate = (path: string, replace: boolean) => void;
let navigate: Navigate | null = null;
export const setNavigator = (f: Navigate | null) => { navigate = f; };

// 服务器自己处理的路径，不归页面路由：接口、登录、OIDC、NAS 转发、MCP、回调、公开表单的接口
const SERVER = /^\/(api|auth|oidc|nas|mcp|feishu|github|health|public|\.well-known|demo)(\/|$|\?)/;
export const isServerPath = (p: string) => SERVER.test(p);

// '#/x?y' → '/x?y'；'/x' 不变；'#' → '/'
export const toPath = (href: string) => (href.startsWith('#/') ? href.slice(1) : href === '#' || href === '' ? '/' : href);

export function go(href: string, replace = false) {
  const p = toPath(href);
  if (navigate && p.startsWith('/') && !isServerPath(p)) { navigate(p, replace); return; }
  if (replace) location.replace(href); else location.assign(href);
}

// ---------- 返回：从哪来，回哪去，原样还在 ----------
// 走过的每一步按浏览器历史里的序号记着（刷新后还在）：地址、那一页的名字。「返回」往回找最近的、不是同一个对象也不是同类下一张的那一页，
// 真的后退到那里，所以筛选、排序、勾选和位置都是离开时的样子；找不到的（从通知、收藏直接打开）换到上一层，不留历史。
export interface Step { path: string; page?: string; name?: string; deep?: boolean; into?: boolean }   // deep：直接进到某一个对象的（不是在分栏的名单里选的）；into：从页面内容里点进来的（不是边栏、标签栏切过来的）
export interface Up { label: string; href: string }
interface Hist { location: { state: { __TSR_index?: number; __TSR_key?: string } }; go: (n: number) => void; back: () => void; block?: (b: { blockerFn: (a: { action: string }) => boolean; enableBeforeUnload: boolean }) => () => void }
let hist: Hist | null = null, trail: (Step | undefined)[] = [];
const TRAIL = 'fp_trail';
const keep = () => { try { sessionStorage.setItem(TRAIL, JSON.stringify(trail)); } catch { /* 存不了，刷新后按上一层返回 */ } };
export const setHistory = (h: Hist | null) => { hist = h; trail = []; try { trail = JSON.parse(sessionStorage.getItem(TRAIL) ?? '[]') as Step[]; } catch { /* 从空的开始 */ } };
const here = () => hist?.location.state.__TSR_index ?? 0;
export const entryKey = () => hist?.location.state.__TSR_key ?? '';
const ID = /\/([0-9a-f]{8}-[0-9a-f-]{27}|\d+)(?=\/|$)/gi;
const pathOf = (p: string) => p.split(/[?#]/)[0].replace(/(.)\/$/, '$1');
const WHOLE = /[?&](form|batch)=1$/;   // 占一整页的表单、批量表：算另一页
const kindOf = (p: string) => pathOf(p).replace(ID, '/*') + (WHOLE.exec(p)?.[1] ?? '');
let clicked = false;   // 最近一次点的是不是页面内容（links.ts 记）
export const setClicked = (inside: boolean) => { clicked = inside; };
export function recordStep(path: string, how: 'PUSH' | 'REPLACE' | 'POP') {
  const i = here(), was = trail[i];
  if (how === 'PUSH') { trail.length = i; trail[i] = { path, deep: pathOf(path).search(ID) >= 0, into: clicked }; }
  else if (how === 'REPLACE') trail[i] = { ...(was && pathOf(was.path) === pathOf(path) ? was : {}), path, deep: was ? was.deep : pathOf(path).search(ID) >= 0, into: was?.into };
  else if (was?.path !== path) trail[i] = { path };
  if (trail.length > 200) for (let k = 0; k < trail.length - 200; k++) trail[k] = undefined;
  keep();
}
export function nameStep(x: { page?: string; name?: string }) { const s = trail[here()]; if (s && Object.entries(x).some(([k, v]) => s[k as 'page'] !== v)) { Object.assign(s, x); keep(); } }

export function findBack(steps: (Step | undefined)[], i: number, href: string): number | null {
  const cur = steps[i]?.path, up = toPath(href);
  if (!cur) return null;
  const inner = pathOf(up) === pathOf(cur) && !WHOLE.test(cur), deepUp = pathOf(up).split('/').length > 2;
  for (let k = i - 1; k >= 0; k--) {
    const p = steps[k]?.path;
    if (!p) return null;
    if (p === up) return k;
    if (inner) continue;                                                     // 同一对象里的一节：只回它自己的目录
    if (kindOf(p) === kindOf(cur)) continue;                                 // 同一对象，或同类的上一张
    if (deepUp && pathOf(p).startsWith(`${pathOf(up)}/`)) continue;          // 同一对象里并排的另一项
    return k;
  }
  return null;
}
/** 返回到哪里、按钮上写什么 */
export function backTo(back: Up): Up {
  const k = findBack(trail, here(), back.href), s = k == null ? undefined : trail[k];
  if (!s || pathOf(s.path) === pathOf(toPath(back.href))) return back;
  return { label: s.name ?? s.page ?? back.label, href: `#${s.path}` };
}
/** 分栏页（名单一直在左边）平时不用返回；从别的页直接进到这一个对象的才给 */
export function strayBack(back: Up): Up | undefined {
  if (!trail[here()]?.deep) return undefined;
  const to = backTo(back), root = `/${pathOf(toPath(back.href)).split('/')[1]}`;
  return to === back || pathOf(toPath(to.href)) === root ? undefined : to;
}
/** 页面自己没写返回的：从别的页的内容里点进来的，也给一个「回到来处」；边栏、标签栏切过来的不给 */
function autoStep() {
  const i = here(), s = trail[i];
  if (s?.into) for (let k = i - 1; k >= 0 && trail[k]; k--) if (kindOf(trail[k]!.path) !== kindOf(s.path)) return k;
  return null;
}
export function autoBack(): Up | undefined { const k = autoStep(), s = k == null ? undefined : trail[k]; return s && { label: s.name ?? s.page ?? '', href: `#${s.path}` }; }
export const stepUp = () => { const k = autoStep(); if (k != null) leaving(k - here()); };
let ours = false;
const leaving = (n: number) => { ours = true; setTimeout(() => { ours = false; }, 400); if (hist) hist.go(n); else history.go(n); };
export const stepBack = () => leaving(-1);
export function goBack(href: string) {
  const i = here(), k = findBack(trail, i, href);
  if (k != null) leaving(k - i); else go(href, true);
}
/** 小单子、确认框开着时按后退（手机的返回手势也是）：只关掉它，不离开这一页 */
export function holdBack(close: () => void) {
  return hist?.block?.({ enableBeforeUnload: false, blockerFn: ({ action }) => { if (ours || (action !== 'BACK' && action !== 'GO')) return false; close(); return true; } });
}

// 旧页面按 location.hash 读地址里的编号和参数（如 ?case=…、/from/<编号>）：有 #/ 的照旧，否则用路径拼成原来的样子
export const routeHash = () => (typeof location === 'undefined' ? '' : location.hash.startsWith('#/') ? location.hash : `#${location.pathname}${location.search}`);
// 当前页面的地址（路径加参数），即旧写法里 # 后面那一段
export const currentRoute = () => routeHash().slice(1) || '/';
