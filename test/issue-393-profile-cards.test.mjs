// #393：双选卡片折叠、研究单元成员入口、个人页资料与人事姓名入口。全部为静态页面断言，不含账号或业务数据。
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const sel = readFileSync('web/src/select.tsx', 'utf8');
assert.ok(sel.includes("members: ['project_member']"), '双选页读取名单视图');
assert.ok(sel.includes('openIntro'), '双选页有介绍展开状态');
assert.ok(sel.includes('openMembers'), '双选页有成员展开状态');
assert.ok(sel.includes('展开介绍'), '双选页介绍默认收起并可展开');
assert.ok(sel.includes('成员（{n} 人）'), '研究单元卡片有成员按钮');
assert.ok(sel.includes('#/profile/${m.person_id}'), '研究单元成员可进入个人页');

const profile = readFileSync('web/src/pages/hr/Profile.tsx', 'utf8');
assert.ok(profile.includes('当前在做的事'), '个人页有当前在做的事');
assert.ok(profile.includes('aldine_people'), '个人页读取 Aldine 视图');
assert.ok(profile.includes('github_account'), '个人页读取 GitHub 视图');
assert.ok(profile.includes('project_member'), '个人页读取名单视图');
assert.ok(profile.includes('Scholar'), '个人页展示学术主页');
assert.ok(profile.includes('双周汇报'), '个人页双周汇报先预留');
assert.ok(profile.includes('个人名义币仅本人可见'), '名义币不向他人暴露');

const people = readFileSync('web/src/pages/People.tsx', 'utf8');
assert.ok(people.includes('#/profile/${p.id}'), '人事姓名可进入个人页');

const project = readFileSync('web/src/pages/Project.tsx', 'utf8');
assert.ok(project.includes('#/profile/${m.person_id}'), '成员名单姓名可进入个人页');

console.log('issue-393-profile-cards: 静态断言通过');
