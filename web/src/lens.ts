import { can } from './ui';
import type { Me } from './api';

// 页面部件按角色显示（12-23）：和本人职责、本人单元无关的部件不显示。这里只管显示，权限照旧由接口判断。
// 有岗位的人：中心负责人、财务岗、秘书岗、管人员的人，看全中心的部件；其他人只看和自己有关的。
export const onPost = (me: Me) => me.role === 'director' || can(me, 'read.finance', 'budget.evaluate', 'people.manage', 'user.manage');
// 课程的对象：Intern、Assistant 各看各的，Researcher 及以上看 Researcher 的；身份不明的看全部
export function courseAudience(me: Me): string | null {
  const r = (me.rank_label ?? '').toLowerCase();
  return !r ? null : r.startsWith('intern') ? 'intern' : r.startsWith('assistant') ? 'assistant' : 'researcher';
}
