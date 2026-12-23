// 页面部件按角色显示（web/src/lens.ts、nav.ts itemTabs）。只用虚构的权限组合，不连数据库。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const ts = createRequire(new URL('../web/package.json', import.meta.url))('typescript');
const load = (file, mods) => {
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)((m) => mods[m] ?? {}, module, module.exports);
  return module.exports;
};
const can = (me, ...codes) => codes.some((c) => me.perms?.includes(c));
const { onPost, courseAudience } = load('web/src/lens.ts', { './ui': { can } });
const { itemTabs } = load('web/src/nav.ts', { './i18n': { t: (s) => s } });
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
eq(onPost({ role: 'member', perms: [] }), false, '成员没有岗位');
eq(onPost({ role: 'leader', perms: ['request.process'] }), false, '课题负责人按本人单元看');
for (const p of ['read.finance', 'budget.evaluate', 'people.manage']) eq(onPost({ role: 'member', perms: [p] }), true, `${p} 算有岗位`);
eq(onPost({ role: 'director', perms: [] }), true, '中心负责人');
for (const [r, a] of [['Intern', 'intern'], ['Assistant', 'assistant'], ['Researcher', 'researcher'], ['Rising Star', 'researcher'], ['PI', 'researcher'], [null, null]]) eq(courseAudience({ rank_label: r }), a, `${r} 的课程`);
const keys = (me, at) => itemTabs('tasks', me, false, at).map(([k]) => k);
eq(keys({ perms: [] }), ['', 'main', 'meet'], '成员的任务没有轮转');
eq(keys({ perms: [] }, 'rotation'), ['', 'rotation', 'main', 'meet'], '助理从首页点进轮转照常打开');
eq(keys({ perms: ['user.manage'] }).includes('rotation'), true, '管账号的人列出轮转');
console.log(`role-lens：${n} 项断言全部通过`);
