// 双周表与 Aldine 联动、读取超时：上一期的提交按人汇总（次数、文件、增删行）、对不上名单的列出、成员分工初稿不超过 500 字；
// 读取到时中止并报 AldineTimeout；编译等待的提示分段。只用虚构数据
import { AldineTimeout, biweeklyPrefill, memoryExcerpt, commitDiff, commitsBetween, compileWaitStage, divisionDraft, periodChanges, withTimeout, type AldineCommit } from '../../web/src/aldine-core.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string) => { n++; if (!c) { bad++; console.log('FAIL', name); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${name}：${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

const h = (i: number) => String(i).padStart(40, '0');
const A = 'u-a', B = 'u-b', C = 'u-c';
const roster: [string, string][] = [[A, '甲同学'], [B, '乙同学'], [C, '丙同学']];
const from = '2026-11-23T00:00:00+08:00', to = '2026-12-07T00:00:00+08:00';
// 从新到旧
const log: AldineCommit[] = [
  { hash: h(9), date: '2026-12-07T09:00:00+08:00', author: '甲同学', files: [{ path: 'main.tex', additions: 99, deletions: 0 }] },   // 本期，不算
  { hash: h(8), date: '2026-12-06T23:59:00+08:00', author: '甲同学', files: [{ path: 'main.tex', additions: 10, deletions: 2 }, { path: 'refs.bib', additions: 3, deletions: 0 }] },
  { hash: h(7), date: '2026-12-01T10:00:00+08:00', author: 'Assistant', onBehalfOf: '乙同学', files: [{ path: 'sections/method.tex', insertions: 20, deletions: 5 }] },
  { hash: h(6), date: '2026-11-30T10:00:00+08:00', author: '乙同学', coAuthors: ['Claude (for 甲同学) <noreply@example.com>'], stats: { additions: 4, deletions: 1 }, files: ['main.tex'] },
  { hash: h(5), date: '2026-11-28T10:00:00+08:00', author: '路人', files: ['notes.md'] },
  { hash: h(4), date: '2026-11-25T10:00:00+08:00', author: 'Aldine' },
  { hash: h(3), date: '2026-11-23T00:00:00+08:00', author: '甲同学 <demo@example.com>' },   // 正好上一期开始，算
  { hash: h(2), date: '2026-11-22T23:59:00+08:00', author: '丙同学', files: ['main.tex'] },   // 更早，不算
];

// ---------- 改动明细 ----------
eq(commitDiff(log[1]), { files: ['main.tex', 'refs.bib'], added: 13, removed: 2 }, '按文件累加增删行');
eq(commitDiff(log[2]), { files: ['sections/method.tex'], added: 20, removed: 5 }, 'insertions 也认');
eq(commitDiff(log[3]), { files: ['main.tex'], added: 4, removed: 1 }, '文件只有名字的，行数取 stats 合计');
eq(commitDiff(log[5]), { files: [], added: null, removed: null }, '没有明细的记 null');
eq(commitDiff({ hash: h(1), date: '', author: 'x', files: [{ path: 'a.tex', additions: -3, deletions: 'x' }] }), { files: ['a.tex'], added: null, removed: null }, '不像行数的不算');
eq(commitsBetween(log, from, to).map((c) => c.hash), [h(8), h(7), h(6), h(5), h(4), h(3)], '上一期：含开始那一刻，不含这一个登记日');

// ---------- 按人汇总 ----------
const r = periodChanges(log, from, to, roster);
eq(r.commits, 6, '上一期共 6 次提交（系统提交也计数）');
eq(r.people.map((p) => [p.id, p.commits]), [[A, 3], [B, 2]], '甲 3 次（含一起写的），乙 2 次（含 Assistant 代办），按次数排');
const a = r.people.find((p) => p.id === A)!, b = r.people.find((p) => p.id === B)!;
eq([a.files, a.added, a.removed], [['main.tex', 'refs.bib'], 17, 3], '甲：文件按改的次数排，行数累加');
eq([b.files, b.added, b.removed], [['main.tex', 'sections/method.tex'], 24, 6], '乙：代办的算到本人');
eq(r.unmatched, [{ name: '路人', commits: 1 }], '对不上名单的列出，带次数');
ok(r.lines, '有增删行');
eq(periodChanges(log, from, to, [[A, '甲同学'], [B, '同名'], [C, '同名']]).people.map((p) => p.id), [A], '名单里同名的不猜');
eq(periodChanges(log, from, to, [[A, '甲同学'], [B, '同名'], [C, '同名']]).unmatched.map((x) => x.name), ['乙同学', '路人'], '名单外的乙也列出');
eq(periodChanges(log, from, to, [[A, '甲同学'], [B, '乙同学'], [B, '乙同学']]).people.map((p) => [p.id, p.commits]), [[A, 3], [B, 2]], '同一人在名单里两行（离开又加回来）不算同名');
{ const s = periodChanges(log, from, to, roster, { name: '路人', id: C });
  ok(s.people.some((p) => p.id === C) && s.unmatched.length === 0, '本人在 Aldine 的显示名对得上本人'); }
ok(!periodChanges([{ hash: h(1), date: '2026-12-01T00:00:00+08:00', author: '甲同学' }], from, to, roster).lines, '没有行数时标出');
eq(periodChanges([], from, to, roster), { commits: 0, people: [], unmatched: [], ambiguous: [], lines: false }, '没有提交');

// ---------- 成员分工初稿 ----------
const line = (p: { name: string; commits: number }) => `${p.name}：提交 ${p.commits} 次`;
const more = (k: number) => `另有 ${k} 人`;
eq(divisionDraft(r.people, line, 500, more), '甲同学：提交 3 次\n乙同学：提交 2 次', '一人一行');
const many = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, name: `成员${i}号`, commits: 60 - i, files: [], added: null, removed: null }));
{ const d = divisionDraft(many, line, 500, more);
  ok([...d].length <= 500, `不超过 500 字（${[...d].length}）`);
  ok(/另有 \d+ 人$/.test(d), '放不下的人收在最后一行'); }
{ const d = divisionDraft([{ ...many[0], name: '长'.repeat(600) }], line, 500, more);
  ok([...d].length === 500 && d.endsWith('…'), '单行太长的截断'); }
eq(divisionDraft([], line, 500, more), '', '没有人');

// ---------- 读取超时 ----------
{ const t0 = Date.now(); let aborted = false;
  try { await withTimeout((sig) => new Promise((_, no) => sig.addEventListener('abort', () => { aborted = true; no(new Error('AbortError')); })), 30); ok(false, '应当超时'); }
  catch (e) { ok(e instanceof AldineTimeout, '到时报 AldineTimeout'); }
  ok(aborted, '到时中止请求'); ok(Date.now() - t0 < 1000, '按时结束'); }
{ try { await withTimeout(() => new Promise(() => {}), 20); ok(false, '应当超时'); } catch (e) { ok(e instanceof AldineTimeout, '不理会 signal 的也按时结束'); } }
eq(await withTimeout(async () => 7, 1000), 7, '按时返回的照常');
{ try { await withTimeout(async () => { throw new Error('别的错'); }, 1000); } catch (e) { ok(!(e instanceof AldineTimeout) && (e as Error).message === '别的错', '别的错照原样'); } }
eq([compileWaitStage(5), compileWaitStage(59), compileWaitStage(60), compileWaitStage(179), compileWaitStage(180)], ['normal', 'normal', 'slow', 'slow', 'long'], '编译等待提示分段');

// ---------- 双周表按 Aldine 预填（0621） ----------
const findings = '# Findings\n\n- 2026-11-30 旧结论\n- 2026-12-09 新基线在三个数据集上更好\n  续行：附表 2\n- 2026-12-15 消融实验显示模块 A 必要\n';
eq(memoryExcerpt(findings, '2026-12-07', 500), '- 2026-12-09 新基线在三个数据集上更好\n  续行：附表 2\n- 2026-12-15 消融实验显示模块 A 必要', '带日期的只取上一期起的，续行并进上一条，标题不要');
eq(memoryExcerpt('- [x] 2026-12-01 做完的\n- [ ] 2026-11-20 还开着的旧任务\n- [ ] 补实验', '2026-12-07', 500, true), '- [ ] 2026-11-20 还开着的旧任务\n- [ ] 补实验', '任务只取没勾掉的，不论日期');
eq(memoryExcerpt('第一段\n\n第二段\n\n第三段很长很长', '2026-12-07', 10), '第三段很长很长', '没日期的取末尾，放不下留后面的');
const pre = biweeklyPrefill(
  [{ hash: 'abc1234', at: '2026-12-15T02:00:00Z', author: '甲同学', message: '补充消融实验' }, { hash: 'abc1235', at: '2026-12-08T16:30:00Z', author: '乙同学', message: null }],
  [{ file: 'FINDINGS.md', body: findings, read_at: '' }, { file: 'DECISIONS.md', body: '- 2026-12-10 改用新基线（甲同学）', read_at: '' }, { file: 'TASKS.md', body: '- [ ] 写引言（乙同学）', read_at: '' }],
  '2026-12-07', { done: 2000, changed: 1000, next: 1000 },
  { commits: (f, k) => `提交（${f} 起，${k} 次）：`, more: (k) => `另有 ${k} 次`, file: (f) => `摘自 ${f}：` });
ok(pre.done.startsWith('提交（12-07 起，2 次）：\n- 12-15 甲同学：补充消融实验\n- 12-09 乙同学') && pre.done.includes('摘自 FINDINGS.md：\n- 2026-12-09'), `已完成栏：提交按北京时间日期列出，再接记忆文件\n${pre.done}`);
eq([pre.changed, pre.next], ['- 2026-12-10 改用新基线（甲同学）', '- [ ] 写引言（乙同学）'], '判断栏取 DECISIONS.md，下一轮取 TASKS.md');
const manyC = Array.from({ length: 200 }, (_, i) => ({ hash: `h${i}`, at: '2026-12-15T02:00:00Z', author: '甲同学', message: '一次很长的提交说明'.repeat(3) }));
const pre2 = biweeklyPrefill(manyC, [], '2026-12-07', { done: 2000, changed: 1000, next: 1000 }, { commits: (f, k) => `提交 ${k} 次：`, more: (k) => `另有 ${k} 次`, file: (f) => f });
ok([...pre2.done].length <= 2000 && /另有 \d+ 次$/.test(pre2.done) && pre2.changed === '' && pre2.files.length === 0, '提交多的截到 2000 字以内并写明另有几次；没有记忆文件的其余栏空着');

console.log(bad ? `aldine-biweekly: ${bad}/${n} failed` : `aldine-biweekly: ${n} ok`);
if (bad) process.exit(1);
