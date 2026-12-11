// 反馈转 GitHub issue：标题带编号和第一行，正文写身份类别、岗位和页面，不写姓名
import { feedbackIssue } from '../src/index.ts';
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
console.log(bad ? `feedback: ${bad}/${n} failed` : `feedback: all passed (${n})`);
if (bad) process.exit(1);
