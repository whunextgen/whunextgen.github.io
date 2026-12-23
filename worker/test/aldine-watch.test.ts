// Aldine → 正则（0480）：每天以负责人身份读绑定项目。只用 Aldine 已有的接口（项目清单、项目、提交记录、MCP list_comments），
// 只带登录会话；读不到（404、403）的报 aldine_watch_miss，登录不上的不算读不到；批注解析出被指派的人和正文
import { aldineWatch, parseWatchComments, scanLog, memoryList, type ScanState } from '../src/aldine-watch.ts';
import { AldineError, AldineSession } from '../src/aldine-agent.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, more = '') => { n++; if (!c) { bad++; console.log('FAIL', name, more); } };
const SITE = 'https://clain-finance.pages.dev';
const H = (c: string) => c.repeat(40);

// ---------- 解析 ----------
const pc = parseWatchComments({ comments: [
  { id: 'c1', assignee: { name: '虚构甲' }, body: '请改', path: 'main.tex', line: 3, replies: [{ body: '@虚构乙 也看看' }] },
  { id: 'c2', resolved: true, assignee: '虚构甲', body: 'x' },
  { id: 'c3', assignedTo: '虚构乙', text: 'y' },
] });
ok(pc.length === 2 && pc[0].assignee === '虚构甲' && pc[0].text.includes('@虚构乙') && pc[0].line === 3 && pc[1].assignee === '虚构乙', '批注：被指派的人、连同回复的正文、跳过已解决', JSON.stringify(pc));
const log = [{ hash: H('c'), date: '2026-12-09T00:00:00Z', author: '甲', message: '改引言\n细节' }, { hash: H('b'), date: '2026-12-05T00:00:00Z', author: '乙', onBehalfOf: '丙' }, { hash: H('a'), date: '2026-11-01T00:00:00Z', author: '丁' }];
{
  const once = async () => log;
  const r = await scanLog(once, H('a'), '2026-12-01T00:00:00Z');
  ok(r.commits.map((c) => c.author).join() === '甲,丙' && JSON.stringify(r.scan) === '{}', '上次那条以来的；代办的记请求人；读完', JSON.stringify(r));
  ok((await scanLog(once, null, '2026-12-01T00:00:00Z')).commits.length === 2, '没有记号的按时间');
  ok(r.commits[0].message === '改引言', '提交说明取第一行');
  ok((await scanLog(once, H('b'), '2026-10-01T00:00:00Z')).commits.length === 3, '上次那条以下、since 以后的再看一遍（补合写人和合并进来的旧提交）');
  const co = await scanLog(async () => [{ hash: H('e'), date: '2026-12-09T00:00:00Z', author: '甲', coAuthors: ['乙', 'Claude (for 丙)', 'Assistant'] }, { hash: H('f'), date: '2026-12-08T00:00:00Z', author: 'Aldine' }], null, '2026-12-01T00:00:00Z');
  ok(co.commits[0].people.join() === '甲,乙,丙' && co.commits[1].people.length === 0, '合写的每人都在；系统和智能体署名不算人', JSON.stringify(co.commits));
}
// 翻页、单次上限、下一轮接着读
{
  const mk = (n: number, tag: string, day = '2026-12-09') => Array.from({ length: n }, (_, i) => ({ hash: tag + String(i).padStart(39, '0'), date: `${day}T00:00:00Z`, author: '甲' }));
  let list = mk(1100, 'a'); let reads = 0;
  const read = async (skip: number) => { reads++; return list.slice(skip, skip + 250); };
  const all = await scanLog(read, null, '2026-12-01T00:00:00Z');
  ok(all.commits.length === 1100 && reads === 5 && JSON.stringify(all.scan) === '{}', '超过一页的翻页读全', `${all.commits.length} ${reads}`);
  const got = new Set<string>(); let st: ScanState | null = null; let rounds = 0;
  for (; rounds < 10; rounds++) {
    const r = await scanLog(read, 'z', '2026-12-01T00:00:00Z', st, 2);
    r.commits.forEach((c) => got.add(c.hash));
    if (!('skip' in r.scan!)) break;
    st = JSON.parse(JSON.stringify(r.scan));
    list = [...mk(30, 'bcdefg'[rounds]), ...list];   // 两轮之间又来 30 条
  }
  ok(list.every((c) => got.has(c.hash)) && rounds > 1, '超出上限的下一轮接着读，中间新来的也不漏', `${got.size}/${list.length} 轮 ${rounds + 1}`);
  // 日期不按顺序：最上面一整页是旧日期，下面还有新的
  list = [...mk(250, 'b', '2026-10-01'), ...mk(10, 'c'), { hash: H('d'), date: '2026-12-08T00:00:00Z', author: '甲' }];
  ok((await scanLog(read, H('d'), '2026-12-01T00:00:00Z')).commits.length === 261, '没碰到上次那条，整页旧日期也不停');
  // 历史被改写，上一遍的 top 没了：从头读，照样读全
  list = mk(600, 'e');
  const re = await scanLog(read, 'z', '2026-12-01T00:00:00Z', { top: 'gone', skip: 500, since: '2026-12-01T00:00:00Z', last: null, seen: false });
  ok(re.commits.length === 600 && JSON.stringify(re.scan) === '{}', '历史改写后从头读全');
  // 出错：一页没读到的位置不动；读到一半的记下已读的，下一轮接着
  ok((await scanLog(async () => { throw new Error('x'); }, null, '2026-12-01T00:00:00Z')).scan === null, '一页没读到：位置不动');
  const half = await scanLog(async (k) => { if (k) throw new Error('x'); return list.slice(0, 250); }, null, '2026-12-01T00:00:00Z');
  ok(half.commits.length === 250 && (half.scan as ScanState).skip === 250, '读到一半出错：记下位置');
}
ok(memoryList({ memory: ['TASKS.md', 'DECISIONS.md', 'notes.md'] }).join() === 'TASKS.md,DECISIONS.md' && memoryList({ memory: { 'FINDINGS.md': true, 'RESULTS.md': false } }).join() === 'FINDINGS.md' && memoryList({}).length === 0, '记忆文件：只认四个');

// ---------- 假的 Aldine ----------
function fakeAldine(opt: { gone?: string[]; forbid?: string[]; mcpRefuse?: boolean } = {}) {
  const seen: string[] = []; const calls: any[] = [];
  const j = (v: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...h } });
  const svc = { fetch: async (req: Request) => {
    const u = new URL(req.url); const p = u.pathname.replace(/^\/nas\/aldine/, '');
    seen.push(`${req.method} ${p}${u.search}`);
    ok(/aldine_session=sid-1/.test(req.headers.get('cookie') ?? '') && !req.headers.get('authorization'), '只带登录会话');
    if (p === '/api/projects') return j([{ id: 'demoproj01', ownerName: '虚构负责人', access: 'owner' }]);
    const m = /^\/api\/projects\/([a-z0-9]+)(\/log)?$/.exec(p);
    if (m) {
      if (opt.gone?.includes(m[1])) return j({ error: 'Project not found' }, 404);
      if (opt.forbid?.includes(m[1])) return j({ error: 'Forbidden' }, 403);
      if (m[2]) return j(log);
      return j({ id: m[1], ownerName: '别人', access: 'member' });
    }
    if (p === '/mcp') {
      if (opt.mcpRefuse) return j({}, 401);
      const r = await req.json() as any;
      if (r.method === 'initialize') return j({ jsonrpc: '2.0', id: r.id, result: {} }, 200, { 'mcp-session-id': 's1' });
      if (r.method === 'notifications/initialized') return new Response(null, { status: 202 });
      calls.push(r.params);
      if (r.params?.name === 'project_structure') return j({ jsonrpc: '2.0', id: r.id, result: { content: [{ type: 'text', text: JSON.stringify({ files: ['main.tex', 'TASKS.md'], memory: ['TASKS.md'] }) }] } });
      if (r.params?.name === 'read_file') return j({ jsonrpc: '2.0', id: r.id, result: { content: [{ type: 'text', text: '- [ ] 2026-12-10 补实验（虚构甲）' }] } });
      return j({ jsonrpc: '2.0', id: r.id, result: { content: [{ type: 'text', text: JSON.stringify({ comments: [{ id: 'c1', assignee: '虚构甲', body: '改', replies: [] }] }) }] } });
    }
    return j({}, 404);
  } };
  return { svc, seen, calls };
}
const loginWith = (svc: any) => async <T,>(_uid: string, fn: (s: AldineSession) => Promise<T>) => fn(new AldineSession(svc, SITE, 'sid-1'));
const fakeRun = (rows: any[]) => {
  const saves: any[][] = [], misses: any[][] = [], extras: any[][] = [];
  const run = async (_u: string | null, sql: string, p: unknown[]) => {
    if (sql.includes('aldine_watch_list')) return rows;
    if (sql.includes('aldine_watch_save')) { saves.push(p); return []; }
    if (sql.includes('aldine_watch_miss')) { misses.push(p); return [{ gone: false }]; }
    if (sql.includes('aldine_watch_extra')) { extras.push(p); return []; }
    return [];
  };
  return { run, saves, misses, extras };
};
const rows = [
  { unit_id: 'u1', aldine: 'demoproj01', act_as: 'o1', last_hash: H('a'), since: '2026-11-26T00:00:00Z' },
  { unit_id: 'u2', aldine: 'demoproj02', act_as: 'o1', last_hash: null, since: '2026-12-01T00:00:00Z' },
  { unit_id: 'u3', aldine: 'demoproj03', act_as: 'o2', last_hash: null, since: '2026-12-01T00:00:00Z' },
];

// 一、读到的交 save（提交、批注、所有者）；读不到的交 miss
{
  const a = fakeAldine({ gone: ['demoproj03'] }), f = fakeRun(rows);
  const r = await aldineWatch(f.run, loginWith(a.svc));
  ok(r.read === 2 && r.missing === 1 && r.failed === 0, '读到两个、一个读不到', JSON.stringify(r));
  const s1 = f.saves.find((x) => x[0] === 'u1')!;
  ok(JSON.parse(String(s1[2])).length === 2 && s1[6] === '{}' && JSON.parse(String(s1[3]))[0].assignee === '虚构甲' && s1[4] === 'owner' && s1[5] === '虚构负责人', '提交、批注、所有者交给数据库', JSON.stringify(s1));
  const s2 = f.saves.find((x) => x[0] === 'u2')!;
  ok(s2[4] === 'member', '清单里没有的再问一次项目');
  ok(f.misses.length === 1 && f.misses[0][0] === 'u3' && f.misses[0][2] === 404, '404 报读不到', JSON.stringify(f.misses));
  ok(a.calls.every((c) => ['list_comments', 'project_structure', 'read_file'].includes(c.name)), '只调只读的工具：list_comments、project_structure、read_file');
  const e1 = f.extras.find((x) => x[0] === 'u1')!;
  ok(JSON.parse(String(e1[2]))[0].message === '改引言' && JSON.parse(String(e1[3]))[0].file === 'TASKS.md' && /补实验/.test(JSON.parse(String(e1[3]))[0].body), '提交说明和记忆文件交给 aldine_watch_extra', JSON.stringify(e1));
  ok(!a.seen.some((x) => /^(POST|PUT|DELETE|PATCH) \/api/.test(x)), '不改 Aldine 上的任何东西');
}
// 二、403 同样算读不到；MCP 不认会话的批注传 null（不动待办）
{
  const a = fakeAldine({ forbid: ['demoproj02'], mcpRefuse: true }), f = fakeRun(rows.slice(0, 2));
  await aldineWatch(f.run, loginWith(a.svc));
  ok(f.misses.length === 1 && f.misses[0][2] === 403, '403 报读不到');
  ok(f.saves.length === 1 && f.saves[0][3] === null, '读不到批注传 null');
  ok(f.extras.length === 1 && f.extras[0][3] === null, 'MCP 不认会话的记忆文件传 null（不动已记的）');
}
// 三、登录不上：不报读不到，下轮再读
{
  const f = fakeRun(rows);
  const r = await aldineWatch(f.run, async () => { throw new AldineError('登录失败', 502); });
  ok(r.failed === 3 && f.misses.length === 0 && f.saves.length === 0, '登录不上不算读不到');
}

console.log(`aldine-watch: ${n - bad}/${n}`);
if (bad) process.exit(1);
