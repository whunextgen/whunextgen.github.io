// 反馈转 GitHub issue：标题带编号和第一行，正文写身份类别、岗位和页面，不写姓名
import { feedbackIssue, feedbackPostIssue } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const base = { seq: 7, body: '双选页的筛选点了没反应\n第二行细节', page: '#/select', page_title: '双选', created_at: '2026-11-26T02:30:00Z' };
const i = feedbackIssue({ ...base, submitter: '成员', owner_label: '双选', names: ['成员甲', '示例甲'] });
ok(i.title === '[反馈 #7] 双选页的筛选点了没反应', '标题', i.title);
ok(i.body.includes('**提交人**：成员') && !i.body.includes('成员甲'), '提交人只写身份类别，不写姓名', i.body);
ok(i.body.includes('**负责**：双选（按页面所属岗位自动分派）') && !i.body.includes('示例甲'), '负责只写岗位，不写姓名', i.body);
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
}
console.log(bad ? `feedback: ${bad}/${n} failed` : `feedback: all passed (${n})`);
if (bad) process.exit(1);
