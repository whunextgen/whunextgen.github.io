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

// 页面里的「返回」（分栏页手机左上角、内容页标题上方）：上一步正是从上一层点进来的，走浏览器的后退；
// 直接打开这一层的（通知、收藏），换到上一层，不留历史。上一步由 app/links.ts 记
let cameFrom: string | null = null;
export const setCameFrom = (p: string | null) => { cameFrom = p; };
export function goBack(href: string) {
  if (cameFrom !== null && cameFrom === toPath(href)) history.back(); else go(href, true);
}

// 旧页面按 location.hash 读地址里的编号和参数（如 ?case=…、/from/<编号>）：有 #/ 的照旧，否则用路径拼成原来的样子
export const routeHash = () => (typeof location === 'undefined' ? '' : location.hash.startsWith('#/') ? location.hash : `#${location.pathname}${location.search}`);
// 当前页面的地址（路径加参数），即旧写法里 # 后面那一段
export const currentRoute = () => routeHash().slice(1) || '/';
