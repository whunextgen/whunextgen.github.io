// 成员看得到的叫法，集中在这一处（#204，2026-12-01 中心负责人定的术语表）。改叫法先改这个文件：页面上的按钮、标题、说明和使用指南的术语表都从这里取；
// 数据库里通知、卡片的文字由 scripts/terms-sql.mjs 按这里的叫法另出一个迁移（只改文字，不改表和函数名）。
// 每一项：word 是叫法；explain 是给术语表和页面首次出现处的一句白话解释（没有的不进术语表）；
// 数据库里的旧说法怎么换，见文末 SQL_PAIRS。
export interface Term { word: string; explain?: string }
// 研讨会报告申请相关的函数：「投稿」只在这些函数里换（成果投稿、ARR 投稿另有所指，不换）
const SEMINAR_FNS = ['calendar_push_todo', 'daily_card_json', 'meeting_schedule_tick', 'session_card_json', 'session_card_text', 'session_cfp_text', 'session_host_dm',
  'set_seminar_organizers', 'trg_organizer_pending', 'undo_pitch_decision', 'withdraw_snapshot', 'record_turn', 'pitch_snapshot', 'decide_pitch'];
export const TERMS = {
  todo: { word: '我的待办' },
  snapshot: { word: '阶段稿', explain: '本期交的那一版稿件。每两周一期，每期交一次，本期内可以修改或撤回（原来叫「快照」）' },
  draft: { word: '稿件', explain: '写论文或成果的那份飞书文档本身，研究单元的和本人成长主线上的（开题稿、综述等）都叫稿件；阶段稿是它在某一期的样子（原来叫草稿、写作草稿、主线草稿）' },
  pitch: { word: '报告申请', explain: '把本期阶段稿交给一个或几个主题研讨会，申请在会上报告；组织者决定接收为口头报告、海报，或不接收；到截止时一场都没有报告申请的会自动取消（原来叫投稿、提交研讨会）' },
  pitchSubmit: { word: '提交报告申请' },
  material: { word: '附件', explain: '会上放的 PDF 或 PPT，由报告人（报告申请接收以后）或组织者上传；没传的放阶段稿导出的 PDF（原来叫报告材料）' },
  query: { word: '质疑', explain: '会上对一份阶段稿提出的问题，每条指明针对理、据、体、用中的哪一问；没回应的全中心公开，组队去回应' },
  queryWrite: { word: '写质疑' },
  queryCard: { word: '质疑' },
  queryAnswer: { word: '回应质疑' },
  prior: { word: '未回应的质疑' },
  close: { word: '办结', explain: '一份报告讨论完，组织者办结：剩下的质疑记在提出人名下；此前未回应的质疑本次无人再提的即为已回应，每条 16 名义币由队员平分（原来叫结算）' },
  closeAct: { word: '办结这份报告' },
  signinCode: { word: '签到码', explain: '开会时的四位数，在会上共享屏幕的第一页；打开会议现场页满 10 分钟也会自动签到' },
  axes: { word: '理据体用', explain: '质疑针对的四问。理：这个问题值不值得做；据：为什么别人没解决；体：方法和证据站不站得住；用：结果对别人有什么用' },
  unit: { word: '研究单元', explain: '课题之下做一篇论文或一项成果的小组，有负责人和成员名单，每期交一次阶段稿' },
  period: { word: '期', explain: '两周为一期，自 2026-11-23 起算；阶段稿、双周表、日常任务都按期计' },
  nominal: { word: '名义币', explain: '做任务得的币，先进研究单元的池子；成果解锁后铸造成实际币到人。名义币季末作废' },
  seminar: { word: '主题研讨会', explain: '认知基础、医疗、金融、人文社会四个，每期开会讨论接收的阶段稿、提出质疑' },
  // 动作：按钮一律「动词 + 对象」
  submit: { word: '提交' },
  view: { word: '查看' },
  edit: { word: '修改' },
  withdraw: { word: '撤回' },
} satisfies Record<string, Term>;
export type TermKey = keyof typeof TERMS;
export const word = (k: TermKey) => TERMS[k].word;
// 「动词 + 对象」：act('edit', 'snapshot') → 修改阶段稿
export const act = (verb: 'submit' | 'view' | 'edit' | 'withdraw', obj: TermKey) => `${word(verb)}${word(obj)}`;
// 页面上第一次出现时的一行解释：「阶段稿：本期交的那一版稿件……」
export const explain = (k: TermKey) => { const x = TERMS[k] as Term; return x.explain ? `${x.word}：${x.explain.replace(/（原来叫[^）]*）$/, '')}` : x.word; };
// 术语表：有解释的都列上（含「原来叫……」，旧消息还看得懂）
export const GLOSSARY: [string, string][] = (Object.values(TERMS) as Term[]).filter((x) => x.explain).map((x) => [x.word, x.explain!]);
export const GLOSSARY_LINK = '#/guide/glossary';

// 这些函数里的「快照」不是阶段稿（算力集群的名单快照），不换
export const SQL_SKIP = ['report_cluster_users'];
// 数据库通知、卡片文字的换法：[旧说法, 新说法, 只在这些函数里换（不写即所有函数）]。scripts/terms-sql.mjs 按旧说法从长到短换
export const SQL_PAIRS: [string, string, string[]?][] = [
  ['我的事项', word('todo')],
  ['快照草稿打不开', `${word('snapshot')}打不开`], ['提交快照', act('submit', 'snapshot')], ['快照', word('snapshot')],
  ['待记入的质疑草稿', '待记入的质疑'], ['查看现场与草稿', '查看会议现场'],
  ['主线草稿：%s 在课题', `本人${word('draft')}：%s 在课题`], ['把第 %s 次快照提交给「%s」主题研讨会', `的第 %s 次${word('snapshot')}提交了「%s」主题研讨会的${word('pitch')}`],
  ['本人主线上的草稿', `本人的${word('draft')}`], ['本人主线草稿', `本人${word('draft')}`], ['主线草稿', word('draft')], ['写作草稿', word('draft')], ['草稿', word('draft')],
  ['提交研讨会', word('pitchSubmit')], ['还没投稿的', `还没${word('pitchSubmit')}的`], ['篇投稿', `份${word('pitch')}`], ['改回投稿待定', '改回待定'], ['投稿', word('pitch'), SEMINAR_FNS],
  ['报告材料', word('material')], ['写质疑卡', word('queryWrite')], ['质疑卡', word('queryCard')],
  ["'结算'", `'${word('close')}'`, ['session_live_state']],
];
