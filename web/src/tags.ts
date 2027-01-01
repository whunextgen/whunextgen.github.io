// 页面数据缓存的归类（12-14，减轻数据库负担）：每张视图归一类，每个写操作清掉它那一类和没有归类的视图。
// 只分三类彼此独立的：人事（hr）、经费（finance）、会议现场（meeting）。其余视图都算「other」，任何写操作之后都重取。
// 认不出类别的写操作返回 null，清掉全部（与原来一样）。分错类的后果是别的页面最多晚 freshMs 毫秒看到改动，本页 reload 照常重取。

// 会议现场的视图：签到、质疑、发言、表决都在这里写，开会时写得最频繁
const MEETING_VIEWS = /^(meeting_(deck|pitch|sync|transcript)|pitch_|speak_order|query|query_draft|query_join_ask|challenge_mine|praise_mine|attend_)/;
// 经费的视图：经费卡、项目、支出、预算、工资、学校科目
const FINANCE_VIEWS = /^(card|card_|cell|node|cap|cap_request|rule|ruling|rule_lookup|fund_|request|request_|expense_|subject|budget_|salary_|pay_|payroll_|staff|settle|settlement|labor_|school_|line_|tier_|petty_cash|emergency|legacy_|template|template_cap|year_(?!report)|category_subject|reimb_ask|procurement_event|special_|module_topic|project_budget|project_cap|fixed_change|budget_change_open|api_recharge|finmeet)/;

export type Domain = 'hr' | 'finance' | 'meeting' | 'other';
export function viewDomain(v: string): Domain {
  if (v.startsWith('hr_')) return 'hr';
  if (MEETING_VIEWS.test(v)) return 'meeting';
  if (FINANCE_VIEWS.test(v)) return 'finance';
  return 'other';
}

// 写操作的类别：按名字里的词认
const HR_RPC = /^hr_|_hr_|(^|_)(talent|interview|invitation|onboard|recruit_mail)(_|$)/;
const MEETING_RPC = /^(live_|sign_|cast_|second_|vote_|speak_|deck_|hand_|call_mark)|(^|_)(query|query_draft|pitch_card|challenge|praise|speech|ballot|motion_vote)(_|$)/;
const FINANCE_RPC = /(^|_)(card|cards|cell|ledger|expense|request|requests|reimb|petty|salary|payroll|labor|school|fund|budget|subject|settle|settlement|tier|cap|emergency|procurement|ruling|rule|voucher|finmeet)(_|$)/;
export function rpcScope(fn: string): Domain[] | null {
  if (/_card_settle$/.test(fn)) return null;   // 提交、撤回结清还动「决定」，都重取
  if (HR_RPC.test(fn)) return ['hr'];
  if (MEETING_RPC.test(fn)) return ['meeting'];
  if (FINANCE_RPC.test(fn)) return ['finance'];
  return null;
}

// 新鲜期：期内再读不到服务器取。本人信息（会话续期靠它）、轮询读的几张不缓存；其余 30 秒
const NO_CACHE = new Set(['me', 'meeting_deck', 'hr_mail_job', 'hr_mail_runner_state']);
export const FRESH_MS = 30_000;
export const freshMs = (v: string) => (NO_CACHE.has(v) ? 0 : FRESH_MS);
