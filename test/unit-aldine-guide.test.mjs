// 研究单元主页把稿子放进 Aldine 的入口（议题 #336）：反馈说「还是找不到如何上传到 aldine」。
// 绑定规则本身早在 0370 就有，缺的是从研究单元主页能走到 Aldine、看得到编号从哪里来、在哪写稿、怎么交。
// 这里核对四件事，只用虚构数据：
//   一、研究单元主页「Aldine 项目」一行：已绑定的链到那个 Aldine 项目，未绑定的写「未绑定」，两种都有「打开 Aldine」和使用指南「怎么写稿、交阶段稿」；
//   二、「绑定 Aldine 项目」对话框的说明写明编号从哪来（打开 Aldine、模板、/p/ 后面）、怎么交、留空解除绑定，并给 Aldine 和使用指南两个链接；
//   三、使用指南的 aldine 一条写明同样的步骤，条目编号还是 aldine（链接 #/guide/aldine 打得开）；
//   四、docs/manual 的研究单元负责人手册、成员通用手册同步写了这一段。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块：TypeScript 转成 CommonJS，接口层用假的 ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const { renderToStaticMarkup } = wreq('react-dom/server');
const React = wreq('react');
globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
const SRC = path.resolve('web/src');
const apiMock = {
  useViews: () => ({ data: {}, error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null), view: () => Promise.resolve([]), prefetch: () => {},
  ApiError: class extends Error {},
};
const cache = new Map();
function load(file) {
  if (file === path.join(SRC, 'api.ts')) return apiMock;
  if (cache.has(file)) return cache.get(file).exports;
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  cache.set(file, module);
  const req = (m) => {
    if (m === 'react') return React;
    if (!m.startsWith('.')) return wreq(m);
    const base = path.resolve(path.dirname(file), m);
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((p) => existsSync(p) && !p.endsWith('/'));
    if (!hit || /\.css$/.test(hit)) return {};
    return load(hit);
  };
  new Function('require', 'module', 'exports', js)(req, module, module.exports);
  return module.exports;
}
const { UnitBasics, bindAldineHint } = load(path.join(SRC, 'unitBasics.tsx'));
const h = React.createElement;
const html = (el) => renderToStaticMarkup(el);

// 虚构的研究单元（Project 里这里用得到的列）
const unitOf = (aldine) => ({
  id: '11111111-2222-3333-4444-555555555555', code: 'DEMO-U-01', name: '虚构研究单元', kind: 'project',
  owner_id: 'aaaaaaaa-0000-0000-0000-000000000001', owner_name: '虚构负责人', active: true, mine: true,
  labor_cap_ratio: null, layer: 'paper', parent_id: null, parent_code: 'DEMO-T-01', parent_name: '虚构课题',
  parent_owner_id: null, seen: true, member: true, can_roster: true, members: 2, direct_members: 0,
  unit_status: 'active', recruiting: false, aldine_main: aldine, repo_url: null, target_venue: null,
  can_edit_basics: true, can_manage_unit: true, target_due: null,
});
const basics = (aldine) => html(h(UnitBasics, { unit: unitOf(aldine), director: false, onChange: () => {} }));

// ---------- 一、研究单元主页「Aldine 项目」一行 ----------
let s = basics('demoproj01');
assert.ok(s.includes('href="/nas/aldine/p/demoproj01"'), '已绑定的：链到那个 Aldine 项目'); n++;
assert.ok(s.includes('href="/nas/aldine/"'), '「打开 Aldine」在页面上'); n++;
assert.ok(s.includes('href="#/guide/aldine"'), '「怎么写稿、交阶段稿」链到使用指南的 aldine 一条'); n++;
assert.ok(s.includes('打开 Aldine') && s.includes('怎么写稿、交阶段稿'), '两个入口的文字都在'); n++;
s = basics(null);
assert.ok(s.includes('未绑定'), '未绑定的写「未绑定」'); n++;
assert.ok(s.includes('href="/nas/aldine/"') && s.includes('href="#/guide/aldine"'), '未绑定的也有这两个入口，不必先找到负责人'); n++;
assert.ok(!s.includes('/nas/aldine/p/'), '未绑定的不链到某个项目'); n++;

// ---------- 二、绑定对话框的说明 ----------
// React 在相邻的两段文字之间插 <!-- -->，先去掉再对文字
const hint = html(bindAldineHint()).replace(/<!-- -->/g, '');
for (const [what, re] of [
  ['规则本身', /一个研究单元绑定一个 Aldine 项目/],
  ['模板', /CLAIN arXiv preprint/],
  ['编号从哪来', /\/nas\/aldine\/p\/ 后面那一段就是编号/],
  ['先打开 Aldine 登录、新建项目', /打开 Aldine 用正则登录/],
  ['怎么交', /交本期阶段稿/],
  ['留空解除绑定', /留空即解除绑定/],
  ['每项内容之间不粘在一起', /。 编号从哪里来/],
]) { assert.ok(re.test(hint), `对话框说明少了：${what}`); n++; }
assert.ok(hint.includes('href="/nas/aldine/"') && hint.includes('href="#/guide/aldine"'), '对话框里也有打开 Aldine 和使用指南两个链接'); n++;

// ---------- 三、使用指南 ----------
const guide = readFileSync('web/src/guide.tsx', 'utf8');
assert.ok(/\{ id: 'aldine',/.test(guide), '指南里 aldine 一条的编号不变，#/guide/aldine 打得开'); n++;
const topic = guide.slice(guide.indexOf("{ id: 'aldine',"), guide.indexOf("note:", guide.indexOf("{ id: 'aldine',")));
assert.ok(topic.includes('CLAIN arXiv preprint') && topic.includes('/p/'), 'aldine 一条写着新建项目的模板和 /p/ 取编号'); n++;
const unitHome = guide.slice(guide.indexOf("{ id: 'unit-home'"), guide.indexOf("{ id: 'aldine',"));
assert.ok(/打开 Aldine/.test(unitHome) && /怎么写稿、交阶段稿/.test(unitHome), '研究单元那一条写到这两个入口'); n++;
assert.ok(/还没绑定就交阶段稿的，选的那个项目会自动绑上/.test(unitHome), '研究单元那一条写明没绑定也可以先交'); n++;

// ---------- 四、手册 ----------
const owner = readFileSync('docs/manual/unit-owner.md', 'utf8');
assert.ok(owner.includes('### 用 Aldine 写研究单元的稿件') && owner.includes('`/p/` 后面那一段就是编号'), '研究单元负责人手册：编号从哪来'); n++;
assert.ok(owner.includes('还没绑定就交阶段稿的') && owner.includes('「怎么写稿、交阶段稿」'), '研究单元负责人手册：没绑定可以先交、入口在哪'); n++;
const member = readFileSync('docs/manual/member.md', 'utf8');
assert.ok(member.includes('`/p/` 后面那一段就是项目编号') && member.includes('怎么写稿、交阶段稿'), '成员通用手册：编号和入口'); n++;

console.log(`unit-aldine-guide：${n} 项断言全部通过`);
