// 反馈与 GitHub 议题（0786）：不再新建议题，只把已关的状态对回来；改派照旧。只用虚构数据
import { feedbackSync } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
{
  const env = { GITHUB_ISSUE_TOKEN: 't', GITHUB_ISSUE_REPO: 'example/repo' } as any;
  let open = [11, 12, 13, 14]; const saved: any[] = [], sqls: string[] = [];
  const run = async (_uid: string | null, sql: string, params: unknown[]) => { sqls.push(sql);
    if (sql.includes('feedback_issue_open')) return open.map((x) => ({ issue_number: x }));
    saved.push(JSON.parse(String(params[0]))); return [{ n: saved.at(-1).length }]; };
  const reqs: { url: string; method: string; body: unknown }[] = [];
  const go = async (url: string, init: any) => { reqs.push({ url, method: init?.method ?? 'GET', body: init?.body });
    const j = url.includes('?') ? [{ number: 11, state: 'closed', state_reason: 'completed', closed_at: '2026-11-27T04:02:00Z' }, { number: 12, state: 'open', closed_at: null },
      { number: 13, state: 'closed', state_reason: 'not_planned', closed_at: '2026-11-27T05:00:00Z' }, { number: 99, state: 'closed', closed_at: '2026-11-27T05:00:00Z' }]
      : { number: 14, state: 'closed', state_reason: null, closed_at: '2026-11-28T05:00:00Z' };
    return { ok: true, status: 200, json: async () => j } as any; };
  const k = await feedbackSync(env, run as any, go as any);
  ok(k === 3 && JSON.stringify(saved[0].map((x: any) => [x.number, x.reason])) === '[[11,"completed"],[13,"not_planned"],[14,null]]', '关了的都对回来，没标签的单独看', JSON.stringify(saved));
  ok(reqs.length === 2 && reqs.every((r) => r.method === 'GET' && r.body === undefined), '只读 GitHub，不建议题、不发正文', JSON.stringify(reqs));
  ok(!sqls.some((x) => /feedback_todo|feedback_issue_save/.test(x)), '不再取反馈正文');
  open = []; reqs.length = 0; await feedbackSync(env, run as any, go as any); ok(reqs.length === 0, '没有要对的就不请求');
  open = [11]; saved.length = 0;
  let err = ''; await feedbackSync(env, run as any, (async () => ({ ok: false, status: 401, json: async () => ({}) })) as any).catch((e) => { err = e.message; });
  ok(/401/.test(err) && !saved.length, '读不到时报错、什么都不改', err);
  err = ''; await feedbackSync({} as any, run as any, go as any).catch((e) => { err = e.message; }); ok(/未配置/.test(err), '没配置时报错');
}
// 改派（0651）：PATCH 议题的 assignees 为新的人；GitHub 没接受的记失败
{
  const { assistReassignSync } = await import('../src/index.ts');
  const env = { GITHUB_ISSUE_TOKEN: 't', GITHUB_ISSUE_REPO: 'example/repo' } as any;
  const saved: unknown[][] = [];
  const run = async (_uid: string | null, sql: string, params: unknown[]) => {
    if (sql.includes('assist_reassign_todo')) return [{ id: 'r1', issue: 51, login: 'octo-a' }, { id: 'r2', issue: 52, login: 'octo-b' }];
    saved.push(params); return [];
  };
  const reqs: { url: string; method: string; body: any }[] = [];
  const go = async (url: string, init: any) => {
    const body = JSON.parse(init.body); reqs.push({ url, method: init.method, body });
    return { ok: true, status: 200, json: async () => ({ assignees: url.endsWith('/51') ? [{ login: 'Octo-A' }] : [] }) } as any;
  };
  await assistReassignSync(env, run as any, go as any);
  ok(reqs.length === 2 && reqs[0].method === 'PATCH' && reqs[0].url === 'https://api.github.com/repos/example/repo/issues/51' && JSON.stringify(reqs[0].body) === '{"assignees":["octo-a"]}', '改派用 PATCH 整体替换指派', JSON.stringify(reqs));
  ok(saved[0][0] === 'r1' && saved[0][1] === null && saved[1][0] === 'r2' && /没有接受/.test(String(saved[1][1])), 'GitHub 接受的记成功，没接受的记原因', JSON.stringify(saved));
}
console.log(bad ? `feedback: ${bad}/${n} failed` : `feedback: all passed (${n})`);
if (bad) process.exit(1);
