// 从 Aldine 提交阶段稿（0293）：表单校验、PDF 文件头；提交记录里哪些算本期（版本号比较）、算谁的、对到名单上的谁；编译结果能不能用。只用虚构数据
import { aldineCommitKnown, isPdfBytes, parseAldineSnapshotForm, tinyPdf, PERSONAL_GONE } from '../src/index.ts';
import { aldineProjectOfLink, authorsSince, commitPeople, commitsSince, compileOutcome, matchAuthors, normName, previousVersion, safeOutputUrl, type AldineCommit } from '../../web/src/aldine-core.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string) => { n++; if (!c) { bad++; console.log('FAIL', name); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${name}：${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

// ---------- 表单 ----------
const U = '11111111-2222-4333-8444-555555555555', V = '66666666-7777-4888-8999-aaaaaaaaaaaa';
const form = (o: Record<string, string | Blob | null> = {}) => {
  const f = new FormData();
  const base: Record<string, string | Blob | null> = { project: U, aldine: 'demoproj01', commit: 'A'.repeat(40), note: ' 本期改了第三节 ', authors: `${U},${V}`, file: new Blob([tinyPdf('x')], { type: 'application/pdf' }), ...o };
  for (const [k, v] of Object.entries(base)) if (v !== null) f.append(k, v);
  return f;
};
{ const r = parseAldineSnapshotForm(form());
  ok(!('error' in r) && r.commit === 'a'.repeat(40) && r.note === '本期改了第三节' && r.authors.length === 2, '合法的表单：版本号转小写、说明去空白'); }
ok('error' in parseAldineSnapshotForm(null), '没有表单');
ok('error' in parseAldineSnapshotForm(form({ project: 'x' })), '研究单元不是编号');
ok('error' in parseAldineSnapshotForm(form({ aldine: '../../etc' })), 'Aldine 项目编号不对');
ok('error' in parseAldineSnapshotForm(form({ commit: 'abc123' })), '版本号不是 40 位');
ok('error' in parseAldineSnapshotForm(form({ authors: `${U},x` })), '成员不是编号');
ok('error' in parseAldineSnapshotForm(form({ note: '字'.repeat(501) })), '说明太长');
ok('error' in parseAldineSnapshotForm(form({ file: null })), '没有 PDF');
ok('error' in parseAldineSnapshotForm(form({ file: 'not a file' })), 'PDF 是文字');
{ const r = parseAldineSnapshotForm(form({ authors: '', note: '' })); ok(!('error' in r) && r.authors.length === 0 && r.note === null, '可以不勾成员、不写说明'); }
// 本人稿件已并入研究单元（0304）：kind=person、带 title 的旧表单给清楚的去处；当场提交（0294）
for (const o of [{ kind: 'person', title: ' 综述 ', authors: '' }, { kind: 'person' }, { title: '综述' }]) {
  const r = parseAldineSnapshotForm(form(o)); ok('error' in r && r.error === PERSONAL_GONE, `本人稿件的旧表单报错：${JSON.stringify(o)}`); }
{ const r = parseAldineSnapshotForm(form()); ok(!('error' in r) && r.kind === 'unit' && !('title' in r), '不写 kind 的按研究单元'); }
{ const r = parseAldineSnapshotForm(form({ kind: 'unit' })); ok(!('error' in r) && r.kind === 'unit', 'kind=unit 照收'); }
ok('error' in parseAldineSnapshotForm(form({ kind: 'team' })), 'kind 不对');
{ const r = parseAldineSnapshotForm(form({ session: V })); ok(!('error' in r) && r.session === V, '当场提交带上场次'); }
ok('error' in parseAldineSnapshotForm(form({ session: 'x' })), '场次不是编号');
ok(isPdfBytes(tinyPdf('x')), 'PDF 文件头');
ok(!isPdfBytes(new TextEncoder().encode('<html>login</html>')), '登录页不是 PDF');

// ---------- 版本号比较：自上一份阶段稿以来的提交 ----------
const h = (c: string) => c.repeat(40);
const log: AldineCommit[] = [   // 从新到旧
  { hash: h('e'), date: '2026-12-05T10:00:00+08:00', author: '虚构甲' },
  { hash: h('d'), date: '2026-12-03T10:00:00+08:00', author: 'Assistant', onBehalfOf: '虚构乙', client: 'Claude Code' },
  { hash: h('c'), date: '2026-12-01T09:00:00+08:00', author: '虚构丙', coAuthors: ['Claude (for 虚构丁)', '虚构戊'] },
  { hash: h('b'), date: '2026-11-30T23:59:00+08:00', author: '虚构己' },   // 上一期最后一天（北京时间）
  { hash: h('a'), date: '2026-11-20T10:00:00+08:00', author: '虚构庚' },
];
eq(commitsSince(log, { hash: h('c'), at: '2026-12-07T00:00:00+08:00' }).commits.map((c) => c.hash[0]), ['e', 'd'], '上一份的版本号之后');
eq(commitsSince(log, { hash: h('c'), at: '2026-12-07T00:00:00+08:00' }).basis, 'hash', '按版本号');
eq(commitsSince(log, { hash: h('e'), at: '2026-12-07T00:00:00+08:00' }).commits.length, 0, '没有新提交');
eq(commitsSince(log, { hash: null, at: '2026-12-01T00:00:00+08:00' }).commits.map((c) => c.hash[0]), ['e', 'd', 'c'], '没有上一份：本期开始（北京时间 0 点）以后');
{ const r = commitsSince(log, { hash: h('9'), at: '2026-12-01T00:00:00+08:00' }); eq([r.basis, r.commits.length], ['time', 3], '上一份的版本号找不到：按本期开始时间'); }
// 北京时间 0 点是 UTC 前一天 16 点
eq(commitsSince([{ hash: h('1'), date: '2026-11-30T16:30:00Z', author: 'x' }], { at: '2026-12-01T00:00:00+08:00' }).commits.length, 1, 'UTC 写的时间按北京时间比');

// ---------- 提交算谁的 ----------
eq(commitPeople(log[0]), ['虚构甲'], '本人写的');
eq(commitPeople(log[1]), ['虚构乙'], 'Assistant 代办的算请求人');
eq(commitPeople({ hash: h('1'), date: '', author: 'Claude', onBehalfOf: '虚构乙, 虚构丙' }), ['虚构乙', '虚构丙'], '老版本的 Claude 作者、几位请求人');
eq(commitPeople({ hash: h('1'), date: '', author: 'Assistant' }), [], '代办的没写请求人：不算任何人');
eq(commitPeople(log[2]), ['虚构丙', '虚构丁', '虚构戊'], '一起写的、Claude 代某某写的');
eq(commitPeople({ hash: h('1'), date: '', author: 'Aldine' }), [], 'Aldine 的系统提交不算');
eq(commitPeople({ hash: h('1'), date: '', author: 'demo@example.org' }), ['demo'], '名字是邮箱的取 @ 前面');

// ---------- 对到名单 ----------
const roster: [string, string][] = [['id-甲', '虚构甲'], ['id-乙', '虚构 乙'], ['id-丙', '虚构丙'], ['id-丙2', '虚构丙'], ['id-Ann', 'Ann Demo']];
{ const r = matchAuthors(['虚构甲', '虚构乙', '虚构丙', '旁人', 'ann  demo'], roster);
  eq(r.ids.sort(), ['id-Ann', 'id-乙', 'id-甲'].sort(), '名字一样的勾上（空白、大小写不计）');
  eq(r.ambiguous, ['虚构丙'], '名单里同名的不猜');
  eq(r.unmatched, ['旁人'], '对不上的列出来'); }
eq(matchAuthors(['Aldine 里改过的名字'], roster, { name: 'Aldine 里改过的名字', id: 'id-甲' }).ids, ['id-甲'], '本人在 Aldine 里改过名也认得出');
eq(matchAuthors(['本人'], roster, { name: '本人', id: 'id-不在名单' }).unmatched, ['本人'], '本人不在名单里的不勾');
ok(normName('ＡＢＣ　虚构') === normName('abc虚构'), '全角半角统一');
{ const r = authorsSince(log, { hash: h('b'), at: '2026-12-07T00:00:00+08:00' }, roster);
  eq([r.commits, r.basis], [3, 'hash'], '合起来：提交数和依据');
  eq(r.ids.sort(), ['id-乙', 'id-甲'].sort(), '合起来：勾上的');
  eq(r.unmatched.sort(), ['虚构丁', '虚构戊'].sort(), '合起来：对不上的'); }

// ---------- 上一份阶段稿 ----------
const snaps = [
  { period_start: '2026-11-09', seq: 1, aldine_project: 'demoproj01', aldine_commit: h('a') },
  { period_start: '2026-11-23', seq: 2, aldine_project: 'demoproj01', aldine_commit: h('b') },
  { period_start: '2026-12-07', seq: 3, aldine_project: 'demoproj01', aldine_commit: h('e') },   // 本期的不算（更新阶段稿时）
  { period_start: '2026-11-30', seq: 9, aldine_project: 'otherproj1', aldine_commit: h('c') },
];
eq(previousVersion(snaps, 'demoproj01', '2026-12-07')?.seq, 2, '本期以前、同一个项目里最近的');
eq(previousVersion(snaps, 'newproj001', '2026-12-07'), null, '换了项目：没有上一份');
eq(previousVersion([{ period_start: '2026-11-23', seq: 1, aldine_project: null, aldine_commit: null }], 'demoproj01', '2026-12-07'), null, '上一份是贴链接的：没有');

// ---------- 编译结果 ----------
const P = 'demoproj01';
eq(compileOutcome({ ok: true, pdf: '.aldine-out/main.pdf', pdfUrl: '/nas/aldine/api/projects/demoproj01/output?branch=main&path=.aldine-out%2Fmain.pdf&t=3', pages: 12 }, P),
  { kind: 'ok', pdfUrl: '/nas/aldine/api/projects/demoproj01/output?branch=main&path=.aldine-out%2Fmain.pdf&t=3', pages: 12, problems: 0 }, '编译成功');
eq(compileOutcome({ ok: true, pdf: '.aldine-out/main.pdf', pdfUrl: null }, P).kind, 'ok', '没给地址的按输出路径拼');
ok((compileOutcome({ ok: true, pdf: '.aldine-out/main.pdf', pdfUrl: null }, P) as { pdfUrl: string }).pdfUrl.endsWith('path=.aldine-out%2Fmain.pdf'), '拼出的地址');
{ const r = compileOutcome({ ok: false, pdf: '.aldine-out/main.pdf', pdfUrl: '/nas/aldine/api/projects/demoproj01/output?x', errors: [{ type: 'error', line: 3, message: 'Undefined control sequence', file: 'main.tex' }] }, P);
  eq([r.kind, (r as { problems: number }).problems], ['ok', 1], '有报错但 PDF 编到了最后：可以交，提示有几处'); }
{ const r = compileOutcome({ ok: false, pdf: null, pdfUrl: '/nas/aldine/api/projects/demoproj01/output?old', pdfStale: true, errors: [{ type: 'error', line: 7, message: 'Missing $ inserted', file: 'sec/intro.tex' }, { type: 'warning', message: 'Overfull' }] }, P);
  eq(r, { kind: 'failed', error: null, errors: [{ file: 'sec/intro.tex', line: 7, message: 'Missing $ inserted' }] }, '编译失败：上一次的 PDF 不算，警告不列'); }
eq(compileOutcome({ ok: false, pdf: '.aldine-out/main.pdf', pdfUrl: '/x', pdfTruncated: true }, P).kind, 'failed', '编到一半的不算');
eq(compileOutcome({ ok: false, pdf: null, pdfUrl: null, timedOut: true }, P), { kind: 'failed', error: 'timeout', errors: [] }, '超时');
eq(compileOutcome({ ok: false, quotaExceeded: true, error: 'Monthly typeset limit reached' }, P).kind, 'quota', '编译额度用完');
eq(compileOutcome({ ok: false, pdf: null, pdfUrl: null, error: 'Compiler unavailable' }, P), { kind: 'failed', error: 'Compiler unavailable', errors: [] }, '编译服务不可用');
ok(safeOutputUrl('/nas/aldine/api/projects/demoproj01/output?branch=main', P) && !safeOutputUrl('https://evil.example/x.pdf', P) && !safeOutputUrl('/nas/aldine/api/projects/other0001/output?x', P), '只取本项目的输出');
eq([aldineProjectOfLink('https://clain-finance.pages.dev/nas/aldine/p/demoproj01'), aldineProjectOfLink('https://demo.feishu.cn/docx/x'), aldineProjectOfLink(null)], ['demoproj01', null, null], '从链接认 Aldine 项目');

// ---------- 交稿时回核对版本号（#275）----------
ok(aldineCommitKnown([{ hash: h('c') }, { hash: h('d') }], h('d')), '记录里有这个版本号');
ok(!aldineCommitKnown([{ hash: h('c') }, { hash: h('d') }], h('9')), '记录里没有这个版本号');
ok(aldineCommitKnown([{ hash: h('c').toUpperCase() }], h('c')), '记录里写成大写也认');
ok(aldineCommitKnown([{ hash: h('c') }], ` ${h('c').toUpperCase()} `), '交上来的带空白、大写也认');
ok(aldineCommitKnown([{ hash: null }, { hash: h('c') }], h('c')), '记录里有空行不影响');
ok(!aldineCommitKnown([], h('c')), '记录是空的');
ok(!aldineCommitKnown(null, h('c')), '没拿到记录（不是数组）：不算有');
ok(!aldineCommitKnown({ hash: h('c') }, h('c')), '记录不是数组：不算有');
ok(!aldineCommitKnown([{ hash: h('c') }], 'abc123'), '交上来的不是 40 位：不算有');
ok(!aldineCommitKnown([{ hash: h('c') }], ''), '交上来的是空的：不算有');
ok(!aldineCommitKnown([{ hash: 40 }], h('c')), '记录里的不是字符串：不算有');

console.log(bad ? `aldine-snapshot: ${bad}/${n} failed` : `aldine-snapshot: ${n} ok`);
if (bad) process.exit(1);
