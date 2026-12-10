// 正则 → Aldine 同步（0372）：按负责人分组登录，建项目、改共享、写批注、读回批注；接口不认的记为终态失败
import { aldineSync, shareWith, ALDINE_API } from '../src/aldine-sync.ts';
import { AldineError, type AldineSession } from '../src/aldine-agent.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string) => { n++; if (!c) { bad++; console.log('FAIL', name); } };

// 共享名单
ok(shareWith({ collaborators: ['a@example.com'] }, 'B@example.com', true)?.collaborators?.join() === 'a@example.com,b@example.com', '加人');
ok(shareWith({ collaborators: ['a@example.com'] }, 'a@example.com', true) === null, '已有不改');
ok(shareWith({ collaborators: ['a@example.com'], roles: { 'a@example.com': 'viewer' } }, 'a@example.com', true)?.roles?.['a@example.com'] === undefined, '只读的改成可编辑');
ok(shareWith({ collaborators: ['a@example.com', 'b@example.com'] }, 'a@example.com', false)?.collaborators?.join() === 'b@example.com', '移出');
ok(shareWith({ collaborators: [] }, 'a@example.com', false) === null, '不在名单不改');
let threw = false; try { shareWith({ collaborators: Array.from({ length: 50 }, (_, i) => `u${i}@example.com`) }, 'z@example.com', true); } catch { threw = true; }
ok(threw, '超过 50 人不加');

// 一轮同步
const ops = [
  { id: 1, kind: 'create_project', unit_id: 'u1', unit_name: 'DEMO-01', aldine: null, act_as: 'owner1', owner_name: '虚构负责人', user_id: null, user_name: null, email: null, query_id: null, body: null, payload: { name: 'DEMO-01', template: 'clain-arxiv' } },
  { id: 2, kind: 'share_add', unit_id: 'u2', unit_name: 'DEMO-02', aldine: 'demoproj02', act_as: 'owner1', owner_name: '虚构负责人', user_id: 'm1', user_name: '虚构甲', email: 'a@example.com', query_id: null, body: null, payload: {} },
  { id: 3, kind: 'comment_add', unit_id: 'u2', unit_name: 'DEMO-02', aldine: 'demoproj02', act_as: 'owner1', owner_name: '虚构负责人', user_id: 'owner1', user_name: null, email: null, query_id: 'q1', body: '研讨会质疑（理）：虚构', payload: {} },
  { id: 4, kind: 'share_remove', unit_id: 'u3', unit_name: 'DEMO-03', aldine: 'demoproj03', act_as: 'owner2', owner_name: '虚构乙', user_id: 'm2', user_name: '虚构丙', email: null, query_id: null, body: null, payload: {} },
];
const done: unknown[][] = [], synced: unknown[][] = [];
const run = async (_u: string | null, text: string, p: unknown[]) => {
  if (text.includes('aldine_op_take')) return ops;
  if (text.includes('aldine_op_done')) { done.push(p); return []; }
  if (text.includes('aldine_comment_watch')) return [{ query_id: 'q0', aldine: 'demoproj02', comment_id: 'c-0', act_as: 'owner1' }];
  if (text.includes('aldine_comment_sync')) { synced.push(p); return []; }
  return [];
};
const calls: string[] = []; const logins: string[] = [];
let shared: unknown = null;
const session = {
  json: async (path: string, init: { method?: string; body?: any } = {}) => {
    calls.push(`${init.method ?? 'GET'} ${path}`);
    if (path === ALDINE_API.createProject) return { id: 'newproj01' };
    if (path === ALDINE_API.share('demoproj02')) { if (init.method === 'PUT') { shared = init.body; return {}; } return { collaborators: ['x@example.com'] }; }
    if (path === ALDINE_API.project('demoproj02')) return { rootFile: 'paper.tex' };
    if (path === ALDINE_API.addComment('demoproj02')) { ok(init.body.path === 'paper.tex' && init.body.quote.length >= 8, '批注挂在主文件'); return { id: 'c-9' }; }
    if (path.endsWith('/assign')) return {};
    if (path === ALDINE_API.comments('demoproj02')) return [{ id: 'c-0', resolved: true, replies: [{ author: '虚构负责人', body: '已改' }] }];
    throw new AldineError('Not found', 404);
  },
} as unknown as AldineSession;
const login = async <T,>(uid: string, fn: (s: AldineSession) => Promise<T>) => { logins.push(uid); return fn(session); };
const r = await aldineSync(run, login);
ok(r.done === 3 && r.failed === 1 && r.polled === 1, '三件办成、一件失败、读回一条');
ok(logins.filter((x) => x === 'owner1').length === 2 && logins.includes('owner2'), '按负责人登录');
ok(done.find((d) => d[0] === 1)?.[2] === '{"id":"newproj01"}', '建成的项目编号交回');
ok(JSON.stringify((shared as any)?.collaborators) === '["x@example.com","a@example.com"]', '共享加了邮箱');
ok(JSON.parse(String(done.find((d) => d[0] === 3)?.[2])).comment_id === 'c-9', '批注编号交回');
const f4 = done.find((d) => d[0] === 4)!;
ok(f4[1] === false && /没有登记邮箱/.test(String(f4[3])) && f4[4] === true, '没有邮箱：终态失败');
ok(synced[0]?.[0] === 'q0' && synced[0]?.[1] === true && synced[0]?.[2] === 1 && synced[0]?.[3] === '已改', '读回解决和回复');

// 登录不上：都记为可重试的失败
const done2: unknown[][] = [];
const run2 = async (_u: string | null, text: string, p: unknown[]) => text.includes('aldine_op_take') ? [ops[0]] : text.includes('aldine_op_done') ? (done2.push(p), []) : [];
await aldineSync(run2, async () => { throw new AldineError('登录失败', 502); });
ok(done2.length === 1 && done2[0][1] === false && done2[0][4] === false, '登录失败下轮再试');

console.log(`aldine-sync: ${n - bad}/${n}`);
if (bad) process.exit(1);
