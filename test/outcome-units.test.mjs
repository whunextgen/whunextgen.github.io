// 成果页一行一个研究单元（12-30 定：一篇论文就是一个研究单元，投稿、录用、发表是它的几个阶段）。只用虚构数据。核对：
// 一、归法（native/outcome/articles.ts 的 unitRows）：取本稿里最近的一篇，只有前作的取前作并标明，其余的篇数写出来；
// 二、旧地址 #/outcome/<研究单元>/<编号> 转到研究单元页的「投稿和成果」；
// 三、研究单元页头打开、绑定 Aldine；绑定用的是基本信息里的同一个动作。
import { build } from '../web/node_modules/esbuild/lib/main.js';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };

// ---------- 一、归法 ----------
// 归法用到的几个小函数在界面文件里，这里换成同样结果的小替身，不拉进整个前端
const stub = { api: '', base: 'export const day = (s) => s.slice(0, 10);', i18n: "export const t = (s, p = {}) => s.replace(/\\{(\\w+)\\}/g, (_, k) => p[k]);",
  review: "export const SUB_STATUS = { review: '在审', rejected: '未录用', accepted: '已录用' };",
  milestones: "export const cycleText = (m) => [m.venue, m.cycle?.slice(0, 7)].filter(Boolean).join(' '); export const kindText = (m) => ({ submit: '投稿', accept: '录用', publish: '发表', kickoff: '开题' })[m.kind]; export const sortDesc = (a, b) => (b.on_date ?? '').localeCompare(a.on_date ?? '');" };
const out = await build({ entryPoints: [fileURLToPath(new URL('../web/src/native/outcome/articles.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'neutral',
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /^\.\.\/\.\.\// }, (a) => ({ path: a.path.slice(6), namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: stub[a.path] })); } }] });
const { articlesOf, articlesText, unitRows, unitRowNote } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
let seq = 0;
const sub = (project_id, venue, cycle, title, o = {}) => ({ id: `s${++seq}`, project_id, relation: 'self', venue, cycle, title, submitted_on: null, status: 'review', prev_id: null, mean_overall: null, scale: '5', ...o });
const ach = (project_id, title, o = {}) => ({ id: `a${++seq}`, project_id, title, venue: 'ACL', year: 2027, status: 'accepted', accept_on: null, publish_on: null, submission_id: null, created_at: '2027-01-01', ...o });
const ms = (project_id, kind, on_date, o = {}) => ({ id: `m${++seq}`, project_id, kind, on_date, relation: 'self', submission_id: null, achievement_id: null, venue: null, cycle: null, ...o });
const rowsOf = (s, a = [], m = []) => { const x = articlesOf(s, a, m); return { ...x, rows: unitRows(x.articles, x.loose) }; };

// 本稿加前作：写本稿，前作日期更近也不顶替
let r = rowsOf([sub('甲', 'ACL ARR', '2026-10-01', '虚构题目一'), sub('甲', 'EMNLP', '2026-12-01', '虚构前作', { relation: 'prior', status: 'accepted' })]).rows;
eq(r.map((x) => [x.unit, x.title, x.venue, x.state, x.prior, x.more]), [['甲', '虚构题目一', 'ACL ARR 2026-10', '在审', false, 1]], '本稿加前作：一行，写本稿，另有 1 篇');
eq(unitRowNote(r[0], '虚构单元甲'), '虚构题目一 · 另有 1 篇', '题目和单元名不同的写在小字里');
eq(unitRowNote({ ...r[0], more: 0 }, ' 虚构题目一 '), '', '题目就是单元名的不重复写');
// 只有前作：取最近一篇，标「前作」
r = rowsOf([sub('乙', 'NAACL', '2026-06-01', '虚构前作甲', { relation: 'prior', status: 'rejected' }), sub('乙', 'EMNLP', '2026-09-01', '虚构前作乙', { relation: 'prior' })]).rows;
eq(r.map((x) => [x.title, x.prior, x.more]), [['虚构前作乙', true, 1]], '只有前作：取最近一篇');
eq(unitRowNote(r[0], '虚构单元乙'), '前作 · 虚构前作乙 · 另有 1 篇', '标明是前作');
// 同一篇几轮：还是一篇，写最近一轮；各轮都还在这一篇下面
const s1 = sub('丙', 'ACL ARR', '2026-08-01', '虚构题目三', { status: 'rejected', mean_overall: '2.5' }), s2 = sub('丙', 'ACL ARR', '2026-10-01', '虚构题目三（改）', { prev_id: s1.id });
r = rowsOf([s2, s1]).rows;
eq(r.map((x) => [x.venue, x.state, x.date, x.more, x.article.subs.length, x.article.score.id]), [['ACL ARR 2026-10', '在审', '2026-10-01', 0, 2, s1.id]], '同一篇的几轮不算另一篇，评分取最近出分的一轮');
// 两篇本稿：取日期最近的，另一篇数出来
r = rowsOf([sub('丁', 'ACL', '2026-05-01', '虚构题目四')], [ach('丁', '虚构期刊稿', { accept_on: '2026-12-03', venue: '虚构期刊', year: 2026 })]).rows;
eq(r.map((x) => [x.title, x.venue, x.state, x.date, x.more]), [['虚构期刊稿', '虚构期刊 2026', '已录用', '2026-12-03', 1]], '没登投稿的录用也算一篇');
// 什么都没有、只有开题的不列；前作只记了录用点的照列
const x = rowsOf([sub('甲', 'ACL', '2026-05-01', '虚构题目五')], [], [ms('戊', 'kickoff', '2026-12-01'), ms('己', 'accept', '2026-11-02', { relation: 'prior', venue: '虚构会议' })]);
eq(x.rows.map((y) => [y.unit, y.state, y.prior, !!y.article]), [['甲', '在审', false, true], ['己', '录用', true, false]], '没有投稿、录用、发表的研究单元不列');
eq(unitRows([], []), [], '全空');
eq([articlesText([]), articlesText(articlesOf([sub('乙', 'EMNLP', '2026-09-01', '虚构前作', { relation: 'prior' })], [], []).articles)], ['没有稿件', '前作 1 篇'], '研究单元目录里的一句：只有前作的不写成没有稿件');
// 哪一篇都没丢：各行的 1 + more 加起来等于稿件总数
const all = rowsOf([sub('甲', 'ACL', '2026-05-01', 'a'), sub('甲', 'EMNLP', '2026-06-01', 'b'), sub('甲', 'KDD', '2026-07-01', 'c', { relation: 'prior' }), sub('乙', 'ACL', '2026-05-01', 'd')], [ach('乙', 'e')]);
eq(all.rows.reduce((k, y) => k + 1 + y.more, 0), all.articles.length, '篇数对得上');

// ---------- 二、旧地址 ----------
const main = readFileSync('web/src/main.tsx', 'utf8'), at = main.indexOf('export function movedRoute');
const moved = new Function(main.slice(at, main.indexOf('\n}\n', at) + 2).replace('export function movedRoute(route: string): string | null', 'return function (route)'))();
const U = '11111111-2222-3333-4444-555555555555', K = '66666666-7777-8888-9999-000000000000';
for (const [from, to] of [[`/outcome/${U}`, `/unit/${U}/outcome`], [`/outcome/${U}/${K}`, `/unit/${U}/outcome/${K}`], [`/outcome/${U}/m-${K}`, `/unit/${U}/outcome/m-${K}`], [`/outcome/${U}/l-2`, `/unit/${U}/outcome/l-2`],
  ['/outcome', null], ['/outcome/milestones', null], ['/outcome/arr', null], [`/outcome/arr/${K}`, null], ['/milestones?kind=accept', '/outcome?kind=accept']]) eq(moved(from), to, `${from} → ${to}`);

// ---------- 三、界面 ----------
const read = (f) => readFileSync(`web/src/native/${f}`, 'utf8'), page = read('unit/UnitPage.tsx'), parts = read('unit/parts.tsx'), list = read('outcome/OutcomePage.tsx');
ok(page.includes('href={aldineProjectPath(r.aldine_main)} target="_blank"') && page.includes("t('打开 Aldine')"), '页头打开 Aldine，开新页');
ok(/r\.can_manage_unit && r\.unit_status !== 'ended' \? <Button[^]*?setAct\(bindAct\(r\)\)/.test(page), '没绑定的：能管单元、单元没结束的才有「绑定 Aldine」');
eq((parts.match(/set_unit_aldine/g) ?? []).length + (page.match(/set_unit_aldine/g) ?? []).length, 1, '绑定的动作只有一份');
ok(!list.includes('OutcomePane') && !/#\/outcome\/\$\{/.test(list), '成果页没有单独的稿件页');
console.log(`outcome-units：${n} 项断言全部通过`);
