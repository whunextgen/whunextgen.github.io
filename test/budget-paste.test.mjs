// 预算整表导入的要求（#290：看不懂预算整表导入的要求）。只用虚构数据。核对：
// 一、粘贴的每一行怎么认：表头、四期金额、千分位；哪些行不导入；
// 二、报错写「粘贴内容第几行」和原因，行号与 Excel 里看到的对得上，多行有错时一次列出；
// 三、对话框里的说明逐条写明列次序、科目名、必填、追加和资源计划。
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0;

// ---------- 载入 web/src 的模块：TypeScript 转成 CommonJS，视图数据用空数组代替（这里只调纯函数） ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const ts = wreq('typescript');
const React0 = wreq('react');
globalThis.location = { replace: () => {}, hash: '' };
globalThis.history = { replaceState: () => {} };
const React = { ...React0, useEffect: (f) => { f(); } };
const SRC = path.resolve('web/src');
const apiMock = {
  useViews: () => ({ data: undefined, error: undefined, reload: () => {} }),
  rpc: () => Promise.resolve(null),
  subjectsOf: () => [], prefetch: () => {}, view: () => Promise.resolve([]), list: (v) => (Array.isArray(v) ? v : []),
  ApiError: class extends Error {}, personLabel: (x) => String(x?.name ?? x ?? ''),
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
    if (m.startsWith('@/')) m = path.resolve('web/src', m.slice(2));
    if (!/^[./]/.test(m)) return wreq(m);
    const base = path.resolve(path.dirname(file), m);
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((p) => existsSync(p) && !p.endsWith('/'));
    if (!hit || /\.css$/.test(hit)) return {};
    return load(hit);
  };
  new Function('require', 'module', 'exports', js)(req, module, module.exports);
  return module.exports;
}
const { pasteRows, pasteRules } = load(path.join(SRC, 'pages/Budget.tsx'));

// 虚构的预算科目：两个在用、一个停用
const CATS = [
  { id: 'c1', name: '虚构设备费', active: true, sort: 1 },
  { id: 'c2', name: '虚构材料费', active: true, sort: 2 },
  { id: 'c3', name: '虚构停用科目', active: false, sort: 3 },
];
const QN = ['第1季度（11–1月）', '第2季度（2–4月）', '第3季度（5–7月）', '第4季度（8–10月）'];
const head = ['科目', '用途', ...QN].join('\t');

// ---------- 一、读得进的行 ----------
{
  // 从 Excel 复制：制表符分隔，连表头一起粘
  const r = pasteRows([head, '虚构设备费\t买服务器\t0\t12000\t0\t0'].join('\n'), CATS);
  assert.deepEqual(r.bad, [], '正常的一行没有报错'); n++;
  assert.deepEqual(r.rows, [{ line: 2, cat: 'c1', name: '虚构设备费', purpose: '买服务器', q: [0, 12000, 0, 0] }], '表头跳过后第一行数据认成设备费，四期金额到位'); n++;

  // 模板本身是逗号分隔、每一列一个科目、金额空着
  const csv = ['﻿' + ['科目', '用途', ...QN].join(','), '虚构材料费,,,,,', '虚构设备费,买耗材,100,0,0,0'].join('\n') + '\n';
  const c = pasteRows(csv, CATS);
  assert.deepEqual(c.bad, [], '模板格式也能读'); n++;
  assert.deepEqual(c.rows.map((x) => [x.line, x.cat, x.q]), [[3, 'c1', [100, 0, 0, 0]]], '空着的科目行跳过，填了金额的读进来，行号照粘贴内容算'); n++;

  // 千分位、货币符号、全角空格都认
  const k = pasteRows(['虚构设备费\t买服务器\t1,200\t¥300\t0\t0'].join('\n'), CATS);
  assert.deepEqual(k.rows.map((x) => x.q), [[1200, 300, 0, 0]], '金额可带千分位和 ¥'); n++;

  // 不带表头直接粘数据行也行
  const nh = pasteRows('虚构设备费\t买服务器\t0\t0\t500\t0', CATS);
  assert.deepEqual(nh.rows.map((x) => [x.line, x.q]), [[1, [0, 0, 500, 0]]], '不带表头：第一行就是数据，行号从 1 起'); n++;
}

// ---------- 二、不导入的行 ----------
{
  const only = pasteRows(head, CATS);
  assert.deepEqual([only.rows, only.bad], [[], []], '只有表头：没有行，也不算错'); n++;
  const zero = pasteRows(['虚构设备费\t买服务器\t\t\t\t', '虚构材料费\t买耗材\t0\t0\t0\t0'].join('\n'), CATS);
  assert.deepEqual([zero.rows, zero.bad], [[], []], '四期金额都空、都写 0 的行跳过，不报错'); n++;
  const en = pasteRows(['Budget category,Purpose,' + QN.join(','), '虚构设备费,买服务器,100,0,0,0'].join('\n'), CATS);
  assert.deepEqual(en.rows.map((x) => x.line), [2], '英文模板的表头行也跳过（没有金额）'); n++;
}

// ---------- 三、报错：行号与 Excel 对得上，写明原因 ----------
{
  const miss = pasteRows([head, '虚构设备费\t买服务器\t0\t100\t0\t0', '虚构没有这个科目\t买耗材\t0\t100\t0\t0'].join('\n'), CATS);
  assert.equal(miss.bad.length, 1, '科目名不对：一行报错'); n++;
  assert.equal(miss.bad[0].line, 3, '报的是粘贴内容第 3 行（表头第 1 行、第二条数据）'); n++;
  assert.ok(miss.bad[0].why.includes('虚构没有这个科目') && miss.bad[0].why.includes('预算科目'), '报错写明是哪个科目、须与中台同名'); n++;

  const off = pasteRows('虚构停用科目\t买耗材\t0\t100\t0\t0', CATS);
  assert.equal(off.rows.length, 0, '停用的科目不认'); n++;

  const noPurpose = pasteRows('虚构设备费\t\t0\t100\t0\t0', CATS);
  assert.deepEqual(noPurpose.bad, [{ line: 1, why: '未填写用途' }], '没写用途：报未填写用途'); n++;

  const neg = pasteRows('虚构设备费\t买服务器\t0\t-100\t0\t0', CATS);
  assert.deepEqual(neg.bad, [{ line: 1, why: '金额不能为负' }], '负数：报金额不能为负，不说成不是数字'); n++;

  const text = pasteRows('虚构设备费\t买服务器\t0\t很多\t0\t0', CATS);
  assert.deepEqual(text.bad, [{ line: 1, why: '金额「很多」不是数字' }], '文字金额：报错带上写了什么'); n++;

  const many = pasteRows([head, '虚构设备费\t\t0\t100\t0\t0', '虚构设备费\t买服务器\t0\t100\t0\t0', '虚构材料费\t买耗材\t-1\t0\t0\t0'].join('\n'), CATS);
  assert.deepEqual(many.bad.map((b) => b.line), [2, 4], '多行有错：一次把各行都列出来，行号各自对得上'); n++;
}

// ---------- 四、对话框里的说明 ----------
{
  const rules = pasteRules(QN, CATS);
  assert.equal(rules.length, 3, '说明分三条'); n++;
  assert.ok(rules[0].includes('六格') && rules[0].includes('科目、用途') && QN.every((q) => rules[0].includes(q)), '第一条写清六格的次序和四个季度'); n++;
  assert.ok(rules[0].includes('虚构设备费　买服务器　0　12000　0　0'), '第一条带一个填好的例子（第一列用中台的科目名）'); n++;
  assert.ok(rules[1].includes('一字不差') && rules[1].includes('虚构设备费') && rules[1].includes('虚构材料费') && rules[1].includes('用途必填') && rules[1].includes('不能为负'), '第二条写清科目名、用途必填、金额不能为负，并列出可用科目'); n++;
  assert.ok(!rules[1].includes('虚构停用科目'), '第二条不列停用的科目'); n++;
  assert.ok(rules[2].includes('表头') && rules[2].includes('追加') && rules[2].includes('资源计划') && rules[2].includes('「修改」'), '第三条写清表头、只追加、导入的行要补资源计划'); n++;
}

// ---------- 五、页面接上：对话框用这些说明和报错，指南和手册写明要求 ----------
{
  const src = readFileSync('web/src/pages/Budget.tsx', 'utf8');
  assert.ok(src.includes('pasteRules(QN, data.cats).map((s) => <div key={s}>{s}</div>)'), '整表导入对话框显示 pasteRules 的三条'); n++;
  assert.ok(src.includes('onClick={downloadTemplate}') && src.includes('URL.createObjectURL') && !src.includes('data:text/csv'), '对话框里能直接下载模板（Blob 下载，不用 data: 链接）'); n++;
  assert.ok(src.includes('t(\'有 {n} 行不能导入，全部未导入：{0}\''), '有错时整批不导入并说明'); n++;
  const en = readFileSync('web/src/i18n-en.ts', 'utf8');
  for (const l of ['一行一条预算行，每行依次填六格：科目、用途、{0}。例：{1}　买服务器　0　12000　0　0（不用的季度填 0 或留空）。', '金额不能为负', '粘贴内容第 {line} 行：{why}', '也可以先下载模板：']) {
    assert.ok(en.includes(`\n  ${JSON.stringify(l)}:`), `英文词典里有「${l.slice(0, 12)}…」`); n++;
  }
  const guide = readFileSync('web/src/guide.tsx', 'utf8');
  assert.ok(guide.includes('填明细：点「新增预算行」逐行填') && guide.includes('整表导入') && guide.includes('一字不差'), '系统内指南写明整表导入的要求'); n++;
  const manual = readFileSync('docs/manual/topic-owner.md', 'utf8');
  assert.ok(manual.includes('每行依次填六格') && manual.includes('用途必填') && manual.includes('整批都不导入'), '课题负责人手册写明整表导入的要求'); n++;
}

console.log(`budget-paste：${n} 项断言全部通过`);
