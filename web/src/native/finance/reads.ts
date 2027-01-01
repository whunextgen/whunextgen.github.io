// 财务各页打开时要读的视图，按地址写在一处：首屏提前取（web/scripts/first-load.mjs 写进 index.html 的那一段）和指到链接时预取（warm.ts）用同一份。
// 视图和筛选必须与页面里 useViews 写的一致，否则会取两遍（web/scripts/first-load.test.mjs 核对）；页面改了取数，这里跟着改。
// 只有视图名和筛选，没有数据；看不看得到由后台按本人的权限判断。本文件不引用别的文件：构建时和测试里也要读。
export type Spec = [view: string, filter?: Record<string, string>];
// at：地址（去掉参数和末尾的斜杠），筛选里的 $1 换成第一个括号里的一段，地址没写年度的换成当年度（中心年度，11 月起算）；$0 是上一年度。
// files：这一页的源文件，第一个就是这一栏载入的那个（tabs.tsx）；first：打开就要的；more：等上一批回来才轮到的
export interface FinRoute { at: string; files: string[]; first: Spec[]; more?: Spec[] }

// 外壳每次打开都读的（app/Shell.tsx）
export const SHELL: Spec[] = [['hr_navigation'], ['site_setting'], ['promotion_navigation'], ['finmeet_navigation'], ['year_report_entry'], ['project'], ['project_tag']];

const v = (...names: string[]): Spec[] => names.map((n) => [n]);
const by = (key: string, ...names: string[]): Spec[] => names.map((n) => [n, { [key]: '$1' }]);
const ID = '([0-9a-f-]{36})', YEAR = '^/budget-year(?:/(\\d{4}))?';

// 预算：框架（pages/BudgetYear.tsx）→ 工具栏（Budget.tsx）和这一步的正文 → 核算表
const YEAR_BASE = v('budget_year', 'budget_plan', 'budget_tier', 'tier_pick', 'project_budget', 'budget_module', 'project', 'project_cap', 'cap_request', 'budget_shift', 'line_exec', 'topic_issue');
const YEAR_BAR = [...by('year', 'budget_account_year', 'school_project', 'school_apply'), ...v('coin_quarter')];
const PLAN = v('budget_source', 'fund_project', 'card', 'budget_category', 'users', 'tier_token');
const DETAIL = v('budget_source', 'module_topic', 'budget_category', 'budget_line', 'card', 'resource_pick', 'special_budget_open');
const ACCOUNT: Spec[] = [...by('year', 'line_exec', 'budget_alloc', 'topic_issue', 'budget_source', 'line_adjust', 'api_recharge', 'line_item', 'school_apply_reject', 'fixed_change', 'budget_change_open'), ['budget_alloc', { year: '$0' }], ...v('category_subject', 'subject', 'fund_project')];
const YEAR_FILES = ['native/finance/Budget.tsx', 'pages/BudgetYear.tsx'];
const step = (no: string, more: Spec[], ...files: string[]): FinRoute => ({ at: `${YEAR}/${no}$`, files: [...YEAR_FILES, ...files], first: YEAR_BASE, more: [...YEAR_BAR, ...more] });

export const FIN_ROUTES: FinRoute[] = [
  { at: '^/s-finance$', files: ['native/finance/Overview.tsx'], first: v('card', 'fund_project', 'line_exec', 'project', 'budget_year', 'budget_plan', 'tier_pick', 'my_todo', 'request') },
  // 预算。没写哪一步的，要等年度读回才知道走到哪步，这一步的正文由 Budget.tsx 再一次取齐
  step('0[13]', PLAN, 'pages/Plan.tsx'), step('02', DETAIL, 'pages/Budget.tsx'), step('0[46]', [...DETAIL, ...ACCOUNT], 'pages/Budget.tsx', 'pages/Issue.tsx'),
  step('05', by('year', 'budget_alloc', 'api_recharge')), step('07', v('finance_param'), 'finparam.ts'),
  step('08', v('finance_param', 'budget_category', 'budget_alloc', 'budget_revision', 'budget_review', 'year_check', 'fixed_change', 'budget_change_open'), 'finparam.ts', 'pages/Review.tsx'),
  step('settings', v('budget_category', 'category_subject', 'subject', 'card'), 'pages/Desk.tsx'),
  { at: `${YEAR}$`, files: YEAR_FILES, first: YEAR_BASE, more: YEAR_BAR },
  // 单据
  { at: '^/requests/petty(?:/.*)?$|^/petty/.+$', files: ['native/requests/Petty.tsx'], first: v('petty_cash', 'request') },
  { at: '^/requests/ask(?:/.*)?$', files: ['native/requests/Ask.tsx'], first: v('rule_lookup', 'reimb_ask', 'expense_type', 'card_pick') },
  { at: '^/requests/school(?:/.*)?$', files: ['native/finance/School.tsx'], first: [...v('request', 'card_pick', 'fund_event', 'procurement_event', 'card'), ['request_event', { kind: 'return' }]] },
  { at: `^/req(?:uests)?/${ID}$`, files: ['native/finance/Requests.tsx', 'objectEvents.tsx'],
    first: [['request', { id: '$1' }], ...by('request_id', 'request_event', 'procurement_event'), ...v('expense_type', 'rule_lookup', 'card_pick', 'subject', 'users', 'line_pick', 'project', 'project_tag')],
    more: [['object_events', { obj_kind: 'expense', obj_id: '$1' }]] },
  // 不在课题里的成员从这个地址落到「咨询」，它要的两张一起取
  { at: '^/requests(?:/new)?$', files: ['native/finance/Requests.tsx', 'native/requests/Ask.tsx'], first: v('request', 'card_pick', 'subject', 'expense_type', 'users', 'project_tag', 'line_pick', 'project', 'budget_year'), more: v('rule_lookup', 'reimb_ask') },
  // 库
  { at: '^/resource/cluster$', files: ['pages/Cluster.tsx', 'pages/ClusterSync.tsx'], first: v('cluster_sync', 'cluster_quota', 'cluster_topic', 'cluster_node', 'cluster_account', 'cluster_request', 'cluster_usage', 'sync_heartbeat') },
  { at: '^/resource/api$', files: ['pages/Api.tsx', 'pages/ApiSync.tsx', 'pages/System.tsx'], first: v('resource', 'unit_api_key', 'api_quarter', 'api_grant', 'unit_key_access', 'unit_key_op', 'sync_heartbeat', 'api_sync'), more: v('llm_usage', 'transcript_llm_setting') },
  { at: '^/resource/pool$', files: ['pages/Resource.tsx'], first: v('resource', 'resource_request', 'resource_plan', 'resource_waiting', 'expense_draft') },
  { at: `^/res(?:ource/stock)?/${ID}$`, files: ['native/finance/ResOne.tsx', 'pages/ResourceOne.tsx'], first: [['resource', { id: '$1' }]], more: by('resource_id', 'allocation', 'resource_stock', 'resource_request') },
  { at: '^/resource/stock$', files: ['pages/Resource.tsx'], first: v('resource', 'allocation', 'people_pick', 'resource_stock', 'secret_access', 'request', 'year_check', 'api_quarter', 'unit_api_key') },
  { at: '^/resource(?:/[^/]+)?$', files: ['native/finance/Library.tsx'], first: v('allocation', 'resource_plan', 'resource_request', 'project', 'project_tag', 'line_pick', 'resource_pick', 'resource') },
  // 项目
  { at: `^/(?:funds/cards|card)/${ID}$`, files: ['native/finance/Cards.tsx', 'pages/Card.tsx', 'pages/Legacy.tsx', 'objectEvents.tsx'],
    first: [...by('card_id', 'card_settle_state', 'card'), ...v('card', 'fund_project', 'template', 'users')],
    more: [...by('card_id', 'card_subject_map', 'card_income', 'card_school_subject', 'cell', 'node', 'cap', 'budget_change', 'request', 'settlement', 'legacy_budget_adjust'), ['object_events', { obj_kind: 'fund_card', obj_id: '$1' }]] },
  { at: '^/funds/cards$', files: ['native/finance/Cards.tsx'], first: v('card', 'node', 'fund_project') },
  { at: '^/funds/ledger$', files: ['native/finance/Cards.tsx'], first: v('card', 'fund_project') },
  { at: '^/funds/settle$', files: ['native/finance/Cards.tsx'], first: v('card_settle_state', 'card', 'year_actual', 'settle_check', 'settlement') },
  { at: '^/funds(?:/[^/]+)?$|^/fund/[^/]+$', files: ['native/finance/Funds.tsx'], first: v('fund_project', 'card', 'template', 'users', 'subject') },
  // 工资
  { at: '^/staff/salary(?:/.*)?$', files: ['native/finance/Salary.tsx'], first: v('pay_grade', 'salary_month', 'salary_line', 'salary_people', 'labor_entry', 'labor_line') },
  { at: '^/staff$', files: ['pages/Staff.tsx'], first: v('person', 'pay_type', 'staff', 'payroll_sheet', 'card_pick', 'subject', 'payroll_check') },
  { at: '^/finmeet(?:/.*)?$', files: ['native/finance/FinMeetPage.tsx', 'schedule.tsx'], first: v('finmeet', 'finmeet_item', 'finmeet_topic', 'finmeet_roster', 'people_pick'), more: v('meeting_series') },
  // 课题的预算
  { at: '^/topic/[^/]+/budget(?:/(\\d{4}))?$', files: ['native/topic/TopicPage.tsx', 'native/topic/panes.tsx', 'pages/Apply.tsx', 'pages/EquipPlan.tsx', 'pages/Labor.tsx', 'pages/Budget.tsx', 'pages/Review.tsx', 'finparam.ts'],
    first: v('finance_param', 'request', 'resource_request', 'unit_apply', 'coin_quarter', 'budget_coin_exchange', 'project_tag', 'topic_unit_exec', 'project_budget', 'project', 'budget_year', 'budget_line', 'line_exec', 'budget_category', 'budget_shift', 'project_member',
      'topic_member_effective', 'people_pick', 'person_pick', 'unit_share', 'project_cap', 'cap_request', 'topic_asset', 'project_allocation', 'research_unit', 'unit_progress', 'tier_pick', 'budget_tier', 'module_topic', 'budget_alloc', 'line_adjust'),
    more: [...v('budget_plan', 'fixed_change', 'budget_change_open', 'resource', 'budget_source', 'budget_module', 'card', 'resource_pick', 'special_budget_open', 'budget_revision', 'budget_review', 'year_check'), ...by('year', 'line_item', 'labor_line', 'labor_entry')] },
];

// 中心年度（北京时间，11 月起算下一年）
export function yearNow(at: number = Date.now()): string {
  const d = new Date(at + 8 * 3600e3);
  return String(d.getUTCFullYear() + (d.getUTCMonth() >= 10 ? 1 : 0));
}
const fill = (rows: Spec[], arg: string): Spec[] => rows.map(([n, f]) => (f ? [n, Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x === '$1' ? arg : x === '$0' ? String(Number(arg) - 1) : x]))] : [n]));
export function finReads(path: string, now = yearNow()): { files: string[]; first: Spec[]; more: Spec[] } | null {
  const p = path.split('?')[0].replace(/\/$/, '');
  for (const r of FIN_ROUTES) {
    const m = p.match(r.at);
    if (m) return { files: r.files, first: fill(r.first, m[1] ?? now), more: fill(r.more ?? [], m[1] ?? now) };
  }
  return null;
}
