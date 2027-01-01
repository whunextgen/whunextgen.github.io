// 年终报告的页面（0809；web/src/native/year）：授权、分屏、英文、少屏、信、菜单里的一项、滚轮。数据都是虚构的
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const esbuild = wreq('esbuild'), SRC = path.resolve('web/src');
globalThis.FIX = {};
const api = `export const useViews = (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v]]) => [k, globalThis.FIX[v] ?? []])), error: undefined, reload: () => {} });
export const rpc = () => Promise.resolve(null), rpcRead = rpc, prefetch = () => {}, view = () => Promise.resolve([]), subjectsOf = () => [], list = (v) => v ?? [], readPresence = () => null, personLabel = (x) => String(x?.name ?? '');
export class ApiError extends Error {}
export const viewQuery = (v) => ({ queryKey: [v] }), logout = rpc, queryClient = {}, viewKey = (v) => [v];`;
const out = await esbuild.build({ stdin: { contents: `export * from './native/year/YearReport'; export * from './native/year/YearSettings'; export * from './native/year/pages'; export { yearRoute } from './native/year/route'; export { YEAR_EN } from './native/year/words'; export { sideNav, menuPages, itemTabs } from './nav'; export { renderToStaticMarkup } from 'react-dom/server'; export { createElement } from 'react';`, resolveDir: SRC, loader: 'ts' },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.woff2': 'empty' },
  define: { 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
  plugins: [{ name: 'src', setup(b) {
    b.onResolve({ filter: /^@\// }, (a) => b.resolve('./' + a.path.slice(2), { resolveDir: SRC, kind: a.kind }));
    b.onLoad({ filter: /web\/src\/api\.ts$/ }, () => ({ contents: api, loader: 'ts' }));
  } }] });
const store = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
Object.assign(globalThis, { window: globalThis, localStorage: store, sessionStorage: store, location: { hash: '', search: '', pathname: '/' }, history: { replaceState() {}, state: null }, addEventListener() {}, removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), document: { createTextNode: () => ({}), getElementsByTagName: () => [{ appendChild() {} }], documentElement: { dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, style: {} }, addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, body: {} } });
const mod = { exports: {} }; new Function('require', 'module', 'exports', out.outputFiles[0].text)(wreq, mod, mod.exports);
const { YearScreen, YearViewer, YearConsent, NativeYearReport, yearActs, YearSettings, yearPages, yearRoute, longDate, wheelStep, YEAR_EN, sideNav, menuPages, itemTabs, renderToStaticMarkup, createElement: h } = mod.exports;
const text = (el) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
let n = 0; const has = (s, ...xs) => { for (const x of xs) { assert.ok(s.includes(x), `缺「${x}」：${s}`); n++; } }, no = (s, ...xs) => { for (const x of xs) { assert.ok(!s.includes(x), `不该有「${x}」：${s}`); n++; } }, eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

const center = { items: [{ n: 9, u: '篇', t: '虚构中心的一句' }, { n: 0, u: '次', t: '零次的' }], map: { title: ['虚构一问', '虚构二问'], groups: [{ t: '组甲', q: '一句话', xs: [['方向甲', 9], ['方向乙', 2]] }], next: ['下一步', '还有一段'] },
  en: { items: [{ n: 9, u: 'papers', t: 'A made-up line' }], map: { title: ['Q1'], groups: [{ t: 'Group A', q: 'q', xs: [['Direction A', 9], ['Direction B', 2]] }], next: [] } } };
const letter = { ps: ['第一段有**重点**。', { h: '虚构小标题' }, '<img src=x onerror=alert(1)>'], sign: 'data:image/png;base64,QUJD', name: '虚构老师', date: '2026 年 12 月 31 日', en: { ps: ['Hello.'], name: 'Prof. Fake', date: 'December 31, 2026' } };
const row = (data, o = {}) => ({ year: 2026, name: '档案姓名', data, center, letter, letter_ready: true, open: true, ...o });
const full = { name: '虚构成员', joined: '2025-03-09', day: 663, mine: ['方向甲'], screens: [
  { k: 'came', items: [{ n: 12, u: '场', t: '讲座和研讨会' }, { n: 0, u: '次', t: '没有的事' }], foot: '口径说明' }, { k: 'wrote', items: [{ n: 0, u: '篇', t: '没有' }] },
  { k: 'projects', n: 3, groups: [{ t: '负责', xs: ['虚构项目一'], strong: true }, { t: '参与', xs: ['虚构项目二'] }], foot: '项目说明' },
  { k: 'question', big: ['大问题'], ps: ['一段话'] }, { k: 'dates', rows: [['3 月 9 日', '虚构的一天']] }, { k: 'mates', names: ['虚构同伴'], text: '谢谢他们' }, { k: 'future', x: 1 }] };
const html = (el) => renderToStaticMarkup(el), screens = (ps, en = false) => ps.map((p) => html(h(YearScreen, { p, en })));

// ---------- 分屏 ----------
let ps = yearPages(row(full));
eq(ps.map((p) => p.title), ['年终报告', '你来过', '你的项目', '你在想的问题', '你的几个日子', '和你一起做研究的人', '同一年里的中心', '我们在研究什么', '虚构老师的信'], '没有内容的、不认得的屏不出现');
let s = screens(ps).join('|'); has(s, '2026', '虚构成员', '2025 年 3 月 9 日', '663', '12', '虚构项目二', '大问题', '虚构的一天', '虚构同伴', '虚构中心的一句', '下一步', '虚构小标题'); no(s, '没有的事', '零次的', '>0<');
const map = screens(ps)[7]; assert.match(map, /text-brand">方向甲/); assert.doesNotMatch(map, /text-brand">方向乙/); n += 2;
const L = screens(ps)[8]; has(L, '<b class="font-semibold">重点</b>', '&lt;img src=x', 'src="data:image/png;base64,QUJD"', '2026 年 12 月 31 日'); no(L, '<img src=x');
eq(yearPages(row(full, { letter: null })).at(-1).title, '我们在研究什么', '信没有返回就没有这一屏');
eq(yearPages(row(full, { letter: { ...letter, sign: 'https://example.com/a.png' } })).at(-1).sign, null, '签名只认图片数据');
// 很少的屏、没有加入日、自己写屏名
ps = yearPages(row({ screens: [{ k: 'question', title: '你的研究', big: ['只有一问'] }] }, { center: {}, letter: null }));
eq(ps.map((p) => p.title), ['年终报告', '你的研究']); has(screens(ps).join(), '档案姓名'); no(screens(ps).join(), '加入中心', '第 ');
eq(yearPages(row({}, { center: null, letter: null })).length, 1, '只有封面也能开');
// 英文：固定的字、中心、信都用英文，没有英文的用中文
ps = yearPages(row({ ...full, lang: 'en' })); s = screens(ps, true).join('|');
eq([ps[0].title, ps[1].title, ps.at(-1).title], ['Year-End Report', 'You were there', 'A letter from Prof. Fake']); has(s, 'You joined the Center on Feishu on ', 'March 9, 2025', 'Group A', 'Hello.'); no(s, '虚构小标题', '组甲');
assert.match(screens(ps, true)[7], /text-brand">Direction A/); n++;
ps = yearPages(row({ ...full, lang: 'en' }, { center: { ...center, en: undefined }, letter: { ...letter, en: undefined } })); has(screens(ps, true).join(), '组甲', '虚构小标题');
eq([longDate(false, '2025-03-09'), longDate(true, '2025-12-01')], ['2025 年 3 月 9 日', 'December 1, 2025']);
// 英文的固定字和界面词典一致（「个」别处也用，词典里是 units）
const dict = readFileSync('web/src/i18n-en.ts', 'utf8'); for (const [k, v] of Object.entries(YEAR_EN)) if (k !== '个') has(dict, `${JSON.stringify(k)}: ${JSON.stringify(v)}`);

// 封面写加入的是中心还是中心的飞书；项目一屏可以换屏名和单位
{ const mk = (data) => yearPages({ year: 2026, name: '虚构', data, center: {}, letter: null, letter_ready: false, open: true }), see = (p) => text(h(YearScreen, { p, en: false }));
  has(see(mk({ joined: '2026-03-01' })[0]), '你加入中心的飞书。'); const c = see(mk({ joined: '2026-03-01', joined_in: 'center' })[0]); has(c, '你加入中心。'); no(c, '飞书');
  const u = mk({ screens: [{ k: 'projects', title: '你的研究单元', n: 2, u: '项' }] })[1]; has(u.title, '你的研究单元'); has(see(u), '2', '项'); }

// ---------- 授权 ----------
const C = text(h(YearConsent, { onAgree() {}, onLater() {} }));
has(C, '讲座和研讨会的签到', '飞书会议的场数和时长', '新建飞书文档的篇数', '论文提交和阶段稿', '项目与成果登记', '两周计划', '投稿登记', '只用数量和登记内容，不读聊天和文档正文', '由中心事先整理好', '中心负责人核对过内容', '只有你本人能打开它', '随时撤回', '授权并查看', '暂不'); no(html(h(YearConsent, { onAgree() {}, onLater() {} })), 'checkbox');
globalThis.FIX = { year_report_entry: [{ year: 2026, open: true, agreed: false }], year_report: [row(full)] };
const P = text(h(NativeYearReport, { year: null })); has(P, '授权并查看'); no(P, '虚构成员');
globalThis.FIX = {}; has(text(h(NativeYearReport, { year: null })), '现在没有可以看的年终报告');
const files = ['YearReport.tsx', 'YearSettings.tsx', 'pages.ts'].map((f) => readFileSync(`web/src/native/year/${f}`, 'utf8')).join(''); no(files, 'dangerouslySetInnerHTML', 'innerHTML', 'setInterval');

// ---------- 中心负责人的开关 ----------
const adm = { year: 2026, opened_at: null, closes_on: null, has_letter: true, letter_ready: false, reports: 5, agreed: 2 };
globalThis.FIX = { year_report_admin: [adm] }; s = text(h(YearSettings)); has(s, '没有开放，成员看不到', '成员读不到', '2 / 5 人'); no(s, '看自己的这一份');
globalThis.FIX = { year_report_admin: [{ ...adm, opened_at: '2027-01-01T00:00:00Z', closes_on: '2020-01-02' }] }; has(text(h(YearSettings)), '已在 2020-01-02 结束');
has(text(yearActs(adm).open.hint), '不会自动发通知', '信还没有设成成员可读'); no(text(yearActs({ ...adm, letter_ready: true }).open.hint), '信还没有');

// ---------- 菜单、地址 ----------
const me = { perms: [] };
eq(sideNav(me).some((x) => x.key === 'year'), false, '没有的人菜单照旧'); const it = sideNav({ ...me, year_report: 2026 }); eq(it.length, sideNav(me).length + 1); eq([it.at(-1).label, it.at(-1).href], ['2026年终报告', '/year-report']);
eq(menuPages({ ...me, year_report: 2026 }).some(([to]) => to === '/year-report'), false, '不收进「我的」一组，手机由外壳另加');
eq([itemTabs('admin', { role: 'director', perms: [] }, false).some(([k]) => k === 'year'), itemTabs('admin', { role: 'finance', perms: ['read.finance'] }, false).some(([k]) => k === 'year')], [true, false], '开关只在中心负责人的设置里');
eq(['/year-report', '/year-report/', '/year-report/2026', '/year-report?x=1', '/year-reports', '/year-report/abc'].map(yearRoute), [{ year: null }, { year: null }, { year: 2026 }, { year: null }, null, null]);

// ---------- 滚轮：一次只翻一屏 ----------
const roll = () => ({ at: 0, flip: 0, from: true, size: 0 }), w = roll();
let flips = 0; for (let t = 1000, d = 100; d > 1; t += 16, d *= 0.95) flips += wheelStep(w, d, true, t); eq(flips, 1, '惯性只翻一屏');
eq(wheelStep(w, 40, true, 9000), 1, '停下再滚，翻下一屏'); eq(wheelStep(w, -40, true, 12000), -1);
const w2 = roll(); eq([wheelStep(w2, 40, false, 1000), wheelStep(w2, 40, true, 1016)], [0, 0], '滚到底的那一下不翻'); eq(wheelStep(w2, 40, true, 3000), 1);
console.log(`year-report-page：${n} 项通过`);
