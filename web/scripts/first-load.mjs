// 首屏（12-25）：原来是 HTML → 入口 → 页面脚本 → 本人信息 → 数据，一段等一段，每段都要到服务器来回一次。
// 这里在 index.html 里写两样：一、入口和当前地址那一页要的脚本，拿到 HTML 就全部开始下；二、本人信息和这一页的数据，同时发出去（api.ts early 接过来用）。
// 只写地址和请求参数，不写任何数据；没登录的人照旧得到 401。

// 地址开头 → 那一页的源文件。没列的页只提前下入口，其余照旧用到才下
export const PAGES = {
  '/people': 'native/people/PeoplePage.tsx', '/people/*': 'native/people/PersonPage.tsx', '/recruit': 'native/people/RecruitPage.tsx', '/recruit/*': 'native/people/CandidatePage.tsx',
  '/': 'routes/index.tsx',
};

// 一个分包连同它静态引入的全部分包和样式
export function closure(bundle, file, seen = new Set()) {
  const c = bundle[file];
  if (!c || seen.has(file)) return seen;
  seen.add(file);
  for (const x of c.viteMetadata?.importedCss ?? []) seen.add(x);
  for (const x of c.imports ?? []) closure(bundle, x, seen);
  return seen;
}
const chunks = (bundle) => Object.values(bundle).filter((c) => c.type === 'chunk');
// 页面源文件所在的分包（路由文件会被路由插件拆成带参数的几份，取全部）
const holds = (src) => (c) => c.moduleIds.some((m) => m.split('?')[0].endsWith(`/src/${src}`));
export function pageFiles(bundle, src) {
  const own = chunks(bundle).filter(holds(src));
  return own.reduce((s, c) => closure(bundle, c.fileName, s), new Set());
}

// 浏览器里跑的那一段。写成普通脚本，不依赖任何分包
export function boot(files, pages) {
  const path = (location.hash.startsWith('#/') ? location.hash.slice(1) : location.pathname).split('?')[0];
  // 外壳是旧版、脚本已经不在了：刷新一次（刷新会绕过边上的缓存）。一分钟内刷过的不再刷
  addEventListener('error', (e) => {
    if (e.target?.tagName !== 'SCRIPT') return;
    try { if (Date.now() - Number(sessionStorage.getItem('fp_stale') || 0) < 60000) return; sessionStorage.setItem('fp_stale', String(Date.now())); } catch { return; }
    location.reload();
  }, true);
  if (/^\/hr-(personal|form)\//.test(path)) return;
  document.documentElement.dataset.boot = '1';
  const [, top, id] = path.split('/');
  try { const v = localStorage.getItem('zz-theme'); if (v === 'dark' || (v === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark'); } catch { /* 无痕模式 */ }
  const add = (i) => { const f = files[i], l = document.createElement('link'); if (/\.css$/.test(f)) { l.rel = 'preload'; l.as = 'style'; } else l.rel = 'modulepreload'; l.crossOrigin = ''; l.href = `/${f}`; document.head.appendChild(l); };
  (pages[id ? `/${top}/*` : `/${top}`] || []).forEach(add);
  const early = {}, at = Date.now();
  const get = (url, body) => { early[url + (body || '')] = { at, res: fetch(url, body ? { credentials: 'same-origin', method: 'POST', headers: { 'content-type': 'application/json' }, body } : { credentials: 'same-origin' }) }; early[url + (body || '')].res.catch(() => {}); };
  window.__early = early;
  get('/api/v/me');
  if (top === 'people' && !id) get('/api/rpc/people_list', '{"filter":{"status":"all","limit":500}}');
  if (top === 'people' && /^[0-9a-f-]{36}$/.test(id || '')) { get('/api/rpc/person_card', `{"id":"${id}"}`); get('/api/rpc/people_actions', `{"kind":"person","id":"${id}"}`); }
}

// 提前渲染的框架：HTML 一到就画出来，脚本好了由 React 换掉。只有灰块，没有数据；深色按本人存的选择
const CSS = `#zz-boot{display:none}html[data-boot] #zz-boot{display:flex;min-height:100dvh;background:#f5f5f7}#zz-boot i{display:block;border-radius:8px;background:#0000000d}#zz-boot aside{width:256px;padding:16px;display:grid;gap:10px;align-content:start}#zz-boot aside i{height:28px}#zz-boot main{flex:1;padding:20px 32px;display:grid;gap:12px;align-content:start}#zz-boot main i{height:40px}#zz-boot main i:first-child{width:160px;height:28px;margin-bottom:12px}html[data-boot].dark #zz-boot{background:#161618}html.dark #zz-boot i{background:#ffffff12}@media(max-width:767px){#zz-boot aside{display:none}#zz-boot main{padding:16px}}`;
export const frame = `<div id="zz-boot" aria-hidden="true"><aside>${'<i></i>'.repeat(7)}</aside><main>${'<i></i>'.repeat(10)}</main></div>`;

export function firstLoad() {
  return {
    name: 'first-load', apply: 'build',
    transformIndexHtml: { order: 'post', handler(html, { bundle }) {
      if (!html.includes('<div id="root"></div>')) throw new Error('index.html 里没有空的 #root');
      const entry = chunks(bundle).find(holds('app/entry.tsx'));
      if (!entry) throw new Error('找不到入口分包 app/entry.tsx');
      const base = closure(bundle, entry.fileName);
      for (const f of pageFiles(bundle, 'routes/$.tsx')) base.add(f);   // 多数页面都经兜底路由
      const list = [], at = (f) => { const i = list.indexOf(f); return i >= 0 ? i : list.push(f) - 1; };
      const pages = Object.fromEntries(Object.entries(PAGES).map(([p, src]) => {
        const files = [...pageFiles(bundle, src)];
        if (!files.length) throw new Error(`找不到 ${p} 的分包（${src}）`);
        return [p, files.filter((f) => !base.has(f)).map(at)];
      }));
      const css = (f) => f.endsWith('.css');
      return { html: html.replace('<div id="root"></div>', `<div id="root">${frame}</div>`), tags: [
        { tag: 'style', children: CSS, injectTo: 'head' },
        ...[...base].map((f) => ({ tag: 'link', attrs: css(f) ? { rel: 'preload', as: 'style', crossorigin: '', href: `/${f}` } : { rel: 'modulepreload', crossorigin: '', href: `/${f}` }, injectTo: 'head' })),
        { tag: 'script', children: `(${boot})(${JSON.stringify(list)},${JSON.stringify(pages)})`, injectTo: 'head' },
      ] };
    } },
  };
}
