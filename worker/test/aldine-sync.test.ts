// 正则 → Aldine 同步（0372）：经 Aldine 的 MCP 接口（JSON-RPC）以负责人身份建项目、写批注、读回批注；
// 用负责人存下的授权（0710）：没连接的留着不记失败；Aldine 不接受的、共享没有工具的记为终态失败并带直达链接；建项目、写批注没等到回话的不重发；模板不认时把可用清单记下
import { aldineSync, anchorQuote, findShareTool, shareArgs, resetShareToolCache, parseComments, FALLBACK_QUOTE } from '../src/aldine-sync.ts';
import { AldineError, AldineSession } from '../src/aldine-agent.ts';
import { AldineNotConnected } from '../src/aldine-connect.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, more = '') => { n++; if (!c) { bad++; console.log('FAIL', name, more); } };
const SITE = 'https://clain-finance.pages.dev';

// ---------- 批注锚点 ----------
const TEX = '\\documentclass{article}\n\\begin{document}\n\\maketitle\n% 注释\nshort\nLarge language models are evaluated here.\n\\section{Intro}\n';
ok(anchorQuote(TEX).quote === 'Large language models are evaluated here.' && anchorQuote(TEX).occurrence === undefined, '取 \\begin{document} 后第一行正文');
ok(anchorQuote('\\begin{document}\nRepeated sentence here.\nRepeated sentence here.\n').occurrence === 1, '重复的带第几次');
ok(anchorQuote('no document here').quote === FALLBACK_QUOTE && anchorQuote('\\begin{document}\n\\end{document}').quote === FALLBACK_QUOTE, '找不到的退回 \\begin{document}');

// ---------- 共享工具 ----------
ok(findShareTool([{ name: 'add_comment' }, { name: 'list_people' }]) === null, '没有共享工具');
const st = { name: 'share_project', inputSchema: { properties: { project: {}, email: {}, action: {}, role: {} } } };
ok(findShareTool([{ name: 'list_people' }, st])?.name === 'share_project', '找到共享工具');
ok(JSON.stringify(shareArgs(st, 'p1', 'a@example.com', true)) === '{"project":"p1","email":"a@example.com","action":"add","role":"edit"}', '共享参数');
ok(shareArgs({ name: 'invite', inputSchema: { properties: { email: {} } } }, 'p1', 'a@example.com', false) === null, '说不清怎么移出的不猜');
ok(parseComments({ comments: [{ id: 'c1', status: 'resolved', replies: [{ authorName: '甲', text: 'x' }] }] })[0].replies[0].author === '甲', '批注解析');

// ---------- 假的 Aldine：MCP 走 JSON-RPC（有的回 SSE），可要求 Bearer 令牌 ----------
type Call = { name: string; args: any };
function fakeAldine(opt: { refuse?: number; drop?: string; tools?: any[]; templateBad?: boolean } = {}) {
  const calls: Call[] = []; const seen: string[] = [];
  const reply = (id: number, result: unknown, sse = false) => sse
    ? new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`, { headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-1' } })
    : new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' } });
  const text = (v: unknown, isError = false) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }], ...(isError ? { isError: true } : {}) });
  const svc = { fetch: async (req: Request) => {
    const u = new URL(req.url); const p = u.pathname.replace(/^\/nas\/aldine/, '');
    seen.push(`${req.method} ${p}`);
    if (p !== '/mcp') return new Response('{}', { status: 404 });
    if (opt.refuse) return new Response('{}', { status: opt.refuse });
    ok(req.headers.get('authorization') === 'Bearer demo-owner1' || req.headers.get('authorization') === 'Bearer demo-owner2', 'MCP 带负责人本人的授权'); ok(!req.headers.get('cookie'), '不带登录会话');
    const m = await req.json() as any;
    if (m.method === 'initialize') return reply(m.id, { protocolVersion: '2025-03-26', capabilities: {} });
    if (m.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (m.method === 'tools/list') return reply(m.id, { tools: opt.tools ?? [{ name: 'create_project' }, { name: 'add_comment' }, { name: 'list_people' }] });
    if (m.method !== 'tools/call') return new Response('{}', { status: 400 });
    ok(req.headers.get('mcp-session-id') === 'sess-1', '带上 MCP 会话');
    const { name, arguments: args } = m.params; calls.push({ name, args });
    if (name === opt.drop) return new Response('bad gateway', { status: 502 });
    if (name === 'create_project') return opt.templateBad ? reply(m.id, text('Unknown template "clain-arxiv". Available: acl, neurips, clain-arxiv-2026', true)) : reply(m.id, text({ id: 'newproj01', contentVersion: 1 }), true);
    if (name === 'project_structure') return reply(m.id, text({ rootFile: 'paper.tex', files: ['paper.tex', 'refs.bib'] }));
    if (name === 'read_file') return reply(m.id, text(TEX));
    if (name === 'add_comment') return reply(m.id, text({ id: 'c-9' }));
    if (name === 'assign_comment') return reply(m.id, text('ok'));
    if (name === 'list_comments') return reply(m.id, { structuredContent: { comments: [{ id: 'c-0', resolved: true, replies: [{ author: '虚构负责人', body: '已改' }] }] }, content: [] });
    if (name === 'share_project') return reply(m.id, text('ok'));
    return reply(m.id, text('no such tool', true));
  } };
  return { svc, calls, seen };
}
const loginWith = (svc: any) => (uid: string) => ({ raw: async (path: string, init: any = {}) => svc.fetch(AldineSession.request(SITE, path, { ...init, headers: { ...init.headers, authorization: `Bearer demo-${uid}` } })) });
const mkOps = () => [
  { id: 1, kind: 'create_project', unit_id: 'u1', unit_name: 'DEMO-01', aldine: null, act_as: 'owner1', owner_name: '虚构负责人', user_id: null, user_name: null, email: null, query_id: null, body: null, payload: { name: 'DEMO-01', template: 'clain-arxiv' } },
  { id: 2, kind: 'share_add', unit_id: 'u2', unit_name: 'DEMO-02', aldine: 'demoproj02', act_as: 'owner1', owner_name: '虚构负责人', user_id: 'm1', user_name: '虚构甲', email: 'a@example.com', query_id: null, body: null, payload: {} },
  { id: 3, kind: 'comment_add', unit_id: 'u2', unit_name: 'DEMO-02', aldine: 'demoproj02', act_as: 'owner1', owner_name: '虚构负责人', user_id: 'owner1', user_name: null, email: null, query_id: 'q1', body: '研讨会质疑（理）：虚构', payload: {} },
  { id: 4, kind: 'share_remove', unit_id: 'u3', unit_name: 'DEMO-03', aldine: 'demoproj03', act_as: 'owner2', owner_name: '虚构乙', user_id: 'm2', user_name: '虚构丙', email: null, query_id: null, body: null, payload: {} },
];
const fakeRun = (ops: any[]) => {
  const done: any[][] = [], synced: any[][] = [];
  const run = async (_u: string | null, sql: string, p: unknown[]) => {
    if (sql.includes('aldine_op_take')) return ops;
    if (sql.includes('aldine_op_done')) { done.push(p); return []; }
    if (sql.includes('aldine_comment_watch')) return [{ query_id: 'q0', aldine: 'demoproj02', comment_id: 'c-0', act_as: 'owner1' }];
    if (sql.includes('aldine_comment_sync')) { synced.push(p); return []; }
    return [];
  };
  return { run, done, synced };
};

// 一、带负责人的授权；没有共享工具的记为终态失败，带直达链接
{
  resetShareToolCache();
  const a = fakeAldine(), f = fakeRun(mkOps());
  const r = await aldineSync(f.run, loginWith(a.svc), SITE);
  ok(r.done === 2 && r.failed === 2 && r.polled === 1, '建项目、写批注办成；两件共享失败；读回一条', JSON.stringify(r));
  ok(f.done.find((d) => d[0] === 1)?.[2] === '{"id":"newproj01","contentVersion":1}', '建成的项目编号交回（SSE 回复也认）', String(f.done.find((d) => d[0] === 1)?.[2]));
  ok(JSON.stringify(a.calls.find((c) => c.name === 'create_project')?.args) === '{"name":"DEMO-01","template":"clain-arxiv"}', 'create_project 的参数');
  const ac = a.calls.find((c) => c.name === 'add_comment')?.args;
  ok(ac?.project === 'demoproj02' && ac.path === 'paper.tex' && ac.quote === 'Large language models are evaluated here.' && ac.body === '研讨会质疑（理）：虚构', '批注挂在主文件里实有的一句', JSON.stringify(ac));
  ok(JSON.stringify(a.calls.find((c) => c.name === 'assign_comment')?.args) === '{"project":"demoproj02","comment_id":"c-9","to":"me"}', '指派给负责人本人');
  ok(JSON.parse(String(f.done.find((d) => d[0] === 3)?.[2])).comment_id === 'c-9', '批注编号交回');
  const f2 = f.done.find((d) => d[0] === 2)!;
  ok(f2[1] === false && f2[4] === true && String(f2[3]).includes(`${SITE}/nas/aldine/p/demoproj02`) && String(f2[3]).includes('a@example.com'), '没有共享工具：终态失败，带直达链接', String(f2[3]));
  const f4 = f.done.find((d) => d[0] === 4)!;
  ok(f4[1] === false && /没有登记邮箱/.test(String(f4[3])) && f4[4] === true, '没有邮箱：终态失败');
  ok(a.calls.some((c) => c.name === 'list_comments') && f.synced[0]?.[0] === 'q0' && f.synced[0]?.[1] === true && f.synced[0]?.[3] === '已改', '经 list_comments 读回解决和回复');
  ok(a.seen.includes('POST /mcp') && !a.seen.some((x) => /\/api\/projects/.test(x)), '只走 MCP，不调猜的 REST 路径');
}
// 二、有共享工具的用它；模板不认的把可用清单记下
{
  resetShareToolCache();
  const a = fakeAldine({ tools: [{ name: 'list_people' }, st], templateBad: true }), f = fakeRun(mkOps().slice(0, 2));
  await aldineSync(f.run, loginWith(a.svc), SITE);
  ok(JSON.stringify(a.calls.find((c) => c.name === 'share_project')?.args) === '{"project":"demoproj02","email":"a@example.com","action":"add","role":"edit"}', '用找到的共享工具');
  ok(f.done.find((d) => d[0] === 2)?.[1] === true, '共享办成');
  const f1 = f.done.find((d) => d[0] === 1)!;
  ok(f1[1] === false && f1[4] === true && /Available: acl, neurips, clain-arxiv-2026/.test(String(f1[3])), '模板不认：终态失败并记下可用清单', String(f1[3]));
}
// 三、授权换新后仍被退回（401、403）：终态失败，带直达链接
for (const code of [401, 403]) {
  resetShareToolCache();
  const a = fakeAldine({ refuse: code }), f = fakeRun(mkOps().slice(0, 3));
  await aldineSync(f.run, loginWith(a.svc), SITE);
  ok(f.done.length === 3 && f.done.every((d) => d[1] === false && d[4] === true && String(d[3]).startsWith('Aldine 没有接受这次授权')), `${code}：都记为终态失败`, JSON.stringify(f.done));
  ok(String(f.done.find((d) => d[0] === 3)?.[3]).includes(`${SITE}/nas/aldine/p/demoproj02`), `${code}：带直达链接`);
  ok(!a.seen.some((x) => /oauth/.test(x)), `${code}：不自注册、不授权、不换令牌`);
}
// 四、暂时连不上：都记为可重试的失败
{
  const f = fakeRun([mkOps()[0]]);
  await aldineSync(f.run, () => ({ raw: async () => { throw new AldineError('连不上', 502); } }), SITE);
  ok(f.done.length === 1 && f.done[0][1] === false && f.done[0][4] === false, '连不上下轮再试');
}
// 五、没连接的：建项目、写批注不回报（留在排队里等授权），共享照旧转手动
{
  resetShareToolCache();
  const f = fakeRun(mkOps().slice(0, 3));
  const r = await aldineSync(f.run, () => ({ raw: async () => { throw new AldineNotConnected('none'); } }), SITE);
  ok(r.failed === 1 && f.done.length === 1 && f.done[0][0] === 2 && f.done[0][4] === true && /手动|分享设置/.test(String(f.done[0][3])), '没连接的留着，共享转手动', JSON.stringify(f.done));
}
// 六、写入没等到回话：可能已经办成，不自动重发
for (const [tool, op] of [['create_project', 0], ['add_comment', 2]] as const) {
  const a = fakeAldine({ drop: tool }), f = fakeRun([mkOps()[op]]);
  await aldineSync(f.run, loginWith(a.svc), SITE);
  ok(f.done[0][1] === false && f.done[0][4] === true && /可能已经办成/.test(String(f.done[0][3])), `${tool} 结果不明：不重发`, JSON.stringify(f.done));
}

console.log(`aldine-sync: ${n - bad}/${n}`);
if (bad) process.exit(1);
