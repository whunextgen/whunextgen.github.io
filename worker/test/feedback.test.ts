// 反馈转 GitHub issue：标题带编号和第一行，正文写身份类别、「轮转分派」和页面，不写姓名（0651）
import postgres from 'postgres';
import { feedbackIssue, feedbackPostIssue, feedbackSync, PG_TYPES } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const base = { seq: 7, body: '双选页的筛选点了没反应\n第二行细节', page: '#/select', page_title: '双选', created_at: '2026-11-26T02:30:00Z', names: null };
const i = feedbackIssue({ ...base, submitter: '成员', owner_label: '轮转分派', names: ['成员甲', '示例甲'] });
ok(i.title === '[反馈 #7] 双选页的筛选点了没反应', '标题', i.title);
ok(i.body.includes('**提交人**：成员') && !i.body.includes('成员甲'), '提交人只写身份类别，不写姓名', i.body);
ok(i.body.includes('**负责**：轮转分派\n') && !i.body.includes('按页面') && !i.body.includes('示例甲'), '负责只写「轮转分派」，不写姓名、不写岗位', i.body);
ok(feedbackIssue({ ...base }).body.includes('**负责**：中心负责人\n'), '池里没人时写中心负责人');
ok(!('assignees' in i), '负责人没绑定 GitHub 账号时不指派', JSON.stringify(i));
ok(i.body.includes('2026-11-26 10:30（北京时间）') && i.body.includes('双选（https://clain-finance.pages.dev/#/select）') && i.body.includes('第二行细节'), '正文', i.body);
ok(feedbackIssue({ ...base, seq: 8, body: 'x', page: null, page_title: null, submitter: '成员', created_at: new Date() }).body.includes('**页面**：未记录'), '没有页面');

{ const j = feedbackIssue({ ...base, seq: 8, submitter: '成员', owner_label: '资源申领', owner_login: 'octo-example' });
  ok(JSON.stringify(j.assignees) === '["octo-example"]', '负责人绑定了 GitHub 账号时指派给这个账号', JSON.stringify(j)); }
ok(!('assignees' in feedbackIssue({ ...base, owner_label: '资源申领', owner_login: 'not a login' })), '账号格式不对的不指派');

// 标题（第一行）和正文里的成员姓名都替换成「某成员」
{ const k = feedbackIssue({ seq: 9, body: '成员甲 说 成员乙 的课题金额不对\n成员乙 也在', page: '#/budget', page_title: '预算编制', created_at: '2026-11-26T02:30:00Z', submitter: '成员', owner_label: '预算编制', names: ['成员甲', '成员乙'] });
  ok(k.title === '[反馈 #9] 某成员 说 某成员 的课题金额不对', '标题里的姓名不公开', k.title);
  ok(!k.body.includes('成员甲') && !k.body.includes('成员乙') && k.body.split('某成员').length === 4, '正文里的姓名不公开', k.body); }
{ const l = feedbackIssue({ seq: 10, body: '张三丰和张三都提了', page: '#/x', page_title: '张三丰', created_at: new Date(), names: ['张三', '张三丰'] });
  ok(l.title === '[反馈 #10] 某成员和某成员都提了' && l.body.includes('页面**：某成员（'), '先替换长的姓名，页面标题也不带姓名', l.title + l.body); }
{ const m = feedbackIssue({ ...base, seq: 11, page: '#/project/成员甲/x', page_title: '项目', names: ['成员甲'] });
  ok(!m.body.includes('成员甲') && m.body.includes('/project/某成员/x'), '页面路径里的姓名也不公开', m.body); }

// 建议题：请求体带上 assignees；GitHub 返回 422（账号不可指派或没有写权限）时去掉 assignees 重建
{
  const env = { GITHUB_ISSUE_TOKEN: 't', GITHUB_ISSUE_REPO: 'example/repo' } as any;
  const calls: string[] = [];
  const go = async (_url: string, init: any) => { calls.push(String(init.body)); return { ok: true, status: 201, json: async () => ({ number: 42, html_url: 'https://github.com/example/repo/issues/42' }) } as any; };
  const out = await feedbackPostIssue(env, { ...base, submitter: '成员', owner_label: '资源申领', owner_login: 'octo-example' }, go as any);
  const sent = JSON.parse(calls[0] ?? '{}');
  ok(calls.length === 1 && JSON.stringify(sent.assignees) === '["octo-example"]' && sent.title.startsWith('[反馈 #7]') && sent.labels[0] === '反馈',
    '建议题的请求体带上 assignees 和标题、标签', calls.join(' | '));
  ok(out.num === 42 && out.err === null, '建议题成功时返回编号', JSON.stringify(out));
}
{
  const env = { GITHUB_ISSUE_TOKEN: 't', GITHUB_ISSUE_REPO: 'example/repo' } as any;
  const bodies: any[] = [];
  const go = async (_url: string, init: any) => {
    const body = JSON.parse(init.body); bodies.push(body);
    return (bodies.length === 1
      ? { ok: false, status: 422, json: async () => ({ message: 'Validation Failed' }) }
      : { ok: true, status: 201, json: async () => ({ number: 43, html_url: 'https://github.com/example/repo/issues/43' }) }) as any;
  };
  const out = await feedbackPostIssue(env, { ...base, owner_label: '资源申领', owner_login: 'nobody' }, go as any);
  ok(bodies.length === 2 && 'assignees' in bodies[0] && !('assignees' in bodies[1]) && out.num === 43,
    '指派失败（422）时去掉 assignees 重建，反馈照常转出', JSON.stringify({ bodies, out }));
  ok(typeof out.err === 'string' && /422/.test(out.err!) && /没有指派/.test(out.err!), '指派失败写进 err，存到反馈的 last_error，不再悄无声息', String(out.err));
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
// 库里的 text[] 在驱动层还原成数组；还原不了的不转议题，不带姓名发出去
{
  const c = postgres('postgres://demo@127.0.0.1:1/demo', { fetch_types: false, prepare: false, types: PG_TYPES });
  const parse = c.options.parsers[1009] as any, ser = c.options.serializers[1009] as any;
  ok(JSON.stringify(parse('{成员甲,"成员 乙",NULL}')) === '["成员甲","成员 乙",null]' && JSON.stringify(parse('{}')) === '[]', '驱动把 text[] 还原成数组', JSON.stringify(parse('{成员甲}')));
  ok(ser('{a,b}') === '{a,b}' && ser(['a', 'x"y']) === '{"a","x\\"y"}', '写入数组：文本原样，数组转成数组文本', ser(['a', 'x"y']));
  const s = feedbackIssue({ ...base, body: '成员甲 和 成员乙', names: '{成员甲,成员乙}' });
  ok(!/成员[甲乙]/.test(s.title + s.body), '姓名清单是数组文本时照样隐去', s.body);
  const throws = (names: any) => { try { feedbackIssue({ ...base, body: '成员甲', names }); return false; } catch (e) { return !/成员甲/.test(String(e)); } };
  ok(throws('成员甲') && throws('{成员甲') && throws(undefined) && throws({ a: 1 }) && throws([{ name: '成员甲' }]), '姓名清单读不出来时不生成议题，报错里不带姓名');

  const env = { GITHUB_ISSUE_TOKEN: 't', GITHUB_ISSUE_REPO: 'example/repo' } as any;
  const saved: any[][] = [], sent: string[] = [];
  const run = async (_u: string | null, sql: string, params: unknown[]) => {
    if (sql.includes('feedback_todo')) return [{ ...base, id: 'f1', body: '成员甲 提的', names: '成员甲' }, { ...base, id: 'f2', body: '成员乙 提的', names: '{成员乙}' }];
    saved.push(params); return [];
  };
  const go = async (_url: string, init: any) => { sent.push(init.body); return { ok: true, status: 201, json: async () => ({ number: 44, html_url: 'https://github.com/example/repo/issues/44' }) } as any; };
  await feedbackSync(env, run as any, go as any);
  ok(sent.length === 1 && !/成员[甲乙]/.test(sent[0]), '读不出姓名清单的一条不发，后面的照常发', sent.join('|'));
  ok(saved[0][0] === 'f1' && saved[0][1] === null && /姓名清单/.test(saved[0][3]) && saved[1][0] === 'f2' && saved[1][1] === '44' && saved[1][3] === null, '没发的记原因，发了的记编号', JSON.stringify(saved));
}
console.log(bad ? `feedback: ${bad}/${n} failed` : `feedback: all passed (${n})`);
if (bad) process.exit(1);
