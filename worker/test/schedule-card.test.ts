// 会议排期的通知卡片（0252）：payload.card 渲染为带按钮的卡片；没有 card 的照旧；现场卡片
import { sessionCard, noticeCard, liveCard, calendarEventBody, inFeishu } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const O = 'https://example.test', APP = 'cli_demo';
const flat = (x: any): any[] => (x && typeof x === 'object' ? [x, ...Object.values(x).flatMap(flat)] : []);

// 征稿卡片：顶栏标题、两列分项、已接收的报告、只有「提交快照」一个按钮（飞书里直达站内页面）
const cfp = sessionCard({ title: '医疗主题研讨会 · 征稿', tone: 'post', tag: '征稿',
  fields: [['时间（北京时间）', '12月3日（周四）21:30'], ['时长', '60 分钟'], ['报告截止（北京时间）', '12月3日（周四）19:30'], ['主题', ''], ['投稿办法', '「快照与质疑」页提交本期快照，再点「提交研讨会」，勾选「医疗」']],
  list: { title: '已接收的报告', items: ['1. 虚构研究单元（口头报告 10 分钟）'] }, buttons: [{ text: '提交快照', url: '#/iterate', primary: true }] }, { text: '研讨会征稿：…', at: '11-30 21:30', by: '正则' }, O, APP);
const all = flat(cfp.body);
const texts = all.filter((x) => x.tag === 'plain_text').map((x) => x.content);
ok(texts.includes('医疗主题研讨会 · 征稿') && texts.includes('11-30 21:30 北京时间') && texts.includes('征稿'), '顶栏：标题、时间（北京时间）、右上角的标签，与其他通知同样', JSON.stringify(texts.slice(0, 3)));
ok(texts.includes('12月3日（周四）21:30') && texts.includes('报告截止（北京时间）') && !texts.includes('主题'), '分项；空的不放', JSON.stringify(texts));
ok(texts.includes('1. 虚构研究单元（口头报告 10 分钟）'), '已接收的报告');
const btns = all.filter((x) => x.tag === 'button');
ok(btns.length === 1 && btns[0].text.content === '提交快照' && btns[0].type === 'default' && btns[0].width === 'fill', '征稿只有一个按钮，样式与其他通知的按钮相同', JSON.stringify(btns));
ok(btns[0].behaviors[0].default_url === inFeishu(`${O}/#/iterate`, O, APP), '按钮在飞书里直达站内页面', btns[0].behaviors[0].default_url);
ok(cfp.config.update_multi === true && /医疗主题研讨会 · 征稿；时间（北京时间） 12月3日（周四）21:30/.test(cfp.config.summary.content), '摘要', cfp.config.summary.content);
// 与其他通知同一个画法：带 card 的通知直接交给 noticeCard，结果一样；顶栏、落款、颜色表都相同
const viaNotice = noticeCard({ text: '研讨会征稿：…', at: '11-30 21:30', by: '正则', card: { title: '医疗主题研讨会 · 征稿', tone: 'post', tag: '征稿', fields: [['时长', '60 分钟']], buttons: [{ text: '提交快照', url: '#/iterate' }] } }, O, APP).card;
ok(JSON.stringify(viaNotice) === JSON.stringify(sessionCard({ title: '医疗主题研讨会 · 征稿', tone: 'post', tag: '征稿', fields: [['时长', '60 分钟']], buttons: [{ text: '提交快照', url: '#/iterate' }] }, { text: '研讨会征稿：…', at: '11-30 21:30', by: '正则' }, O, APP)), 'sessionCard 就是 noticeCard');
const plainNotice = noticeCard({ text: '研讨会组织者：你已被指定为组织者', at: '11-30 21:30', by: '虚构经办' }, O, APP).card;
// 私信卡片最后一行是「本卡片不接收回复」的小字（0284），落款在它上面
const foot = (c: any) => flat(c.body).filter((x) => x.tag === 'plain_text').map((x) => x.content).filter((x: string) => !x.startsWith('本卡片不接收回复')).at(-1);
const groupPost = noticeCard({ text: '通报：虚构', group: true }, O, APP).card;
ok(foot(cfp) === '正则 · 经办：正则' && foot(plainNotice) === '正则 · 经办：虚构经办', '落款与其他通知同一规则', `${foot(cfp)} | ${foot(plainNotice)}`);
ok((cfp.body.elements[0] as any).background_style === (groupPost.body.elements[0] as any).background_style && JSON.stringify(cfp.config.style) === JSON.stringify(groupPost.config.style), '顶栏底色、颜色表与群里的通报相同');
// 签到卡片：「去签到」+「加入会议」（会议链接原样打开）；不合规的链接不放
const sign = flat(sessionCard({ title: '联席会议 · 已开会，请签到', tone: 'todo', buttons: [{ text: '去签到', url: '#/live/00000000-0000-0000-0000-000000000001', primary: true },
  { text: '加入会议', url: 'https://vc.feishu.cn/j/123456789' }, { text: '坏的', url: 'javascript:alert(1)' }] }, {}, O, APP).body).filter((x) => x.tag === 'button');
ok(sign.map((b) => b.text.content).join('|') === '去签到|加入会议' && sign[0].type === 'default' && sign[1].type === 'text' && sign[1].behaviors[0].default_url === 'https://vc.feishu.cn/j/123456789', '签到卡片：主按钮在前，「加入会议」不带边框，并排（与「同意 / 退回」同样排法）', JSON.stringify(sign.map((b) => [b.type, b.behaviors[0].default_url])));
// 不放空行（0254）：空白的分项、空的列表都不放；占位行用淡色
const blank = flat(sessionCard({ title: '联席会议 · 通知', fields: [['时长', '60 分钟'], ['说明', '   '], ['主题', '']], list: { title: '议程', items: [] } }, {}, O).body);
const bt = blank.filter((x) => x.tag === 'plain_text').map((x) => x.content);
ok(!bt.includes('说明') && !bt.includes('主题') && !bt.includes('议程') && bt.includes('60 分钟'), '空白分项和空列表不放', JSON.stringify(bt));
const muted = flat(sessionCard({ title: '联席会议 · 通知', list: { title: '议程', items: ['暂无已附议的议题'], muted: true } }, {}, O).body).find((x) => x.tag === 'div' && x.text?.content === '暂无已附议的议题');
ok(muted?.text.text_color === 'zz-mute', '占位行淡色', JSON.stringify(muted));
// 没有 card 的通知照旧
const old = noticeCard({ text: '研讨会组织者：你已被指定为组织者', group: false }, O).card;
ok(old.schema === '2.0' && flat(old.body).some((x) => x.tag === 'button'), '原来的通知卡片不变');
// 现场卡片
const live = flat(liveCard({ name: '「医疗」主题研讨会', started: '12月3日（周四）21:30', present: 5, done: 1, total: 2, url: '#/live/x',
  cur: { label: '虚构研究单元', phase: '质疑', presenter: '虚构汇报人', queries: 2 }, queue: ['甲', '乙'], items: [{ label: '甲单元', fmt: '口头报告', done: true, cur: false }, { label: '虚构研究单元', fmt: '海报', done: false, cur: true }] }, O, APP, Date.parse('2026-12-03T14:00:00Z')).body)
  .filter((x) => x.tag === 'plain_text').map((x) => x.content);
ok(live.includes('质疑 · 汇报人 虚构汇报人 · 已收到质疑 2 条') && live.includes('1. 甲　2. 乙') && live.includes('✓ 甲单元（口头报告）\n▶ 虚构研究单元（海报）') && live.some((t) => t.includes('22:00 更新')), '现场卡片', JSON.stringify(live));
// 联席会议的现场卡片（0317）：议程三部分依次排，空的写淡色占位；进度按项计
const cl = flat(liveCard({ name: '联席会议', started: '12月17日（周四）15:00', present: 4, done: 0, total: 1, url: '#/live/y', kind: 'council',
  report: ['第 1 号决议「虚构决议甲」：进行中（12-12 汇报）。进展：虚构进展'], online: [], items: [{ label: '第 8 号「虚构会上议题」', fmt: '过半数 · 记名', done: false, cur: true }] } as any, O, APP, Date.parse('2026-12-17T07:10:00Z')).body)
  .filter((x) => x.tag === 'div');
const ct = cl.map((x) => x.text.content);
ok(ct.indexOf('一、决议执行汇报（秘书岗）') >= 0 && ct.indexOf('一、决议执行汇报（秘书岗）') < ct.indexOf('二、在线表决情况') && ct.indexOf('二、在线表决情况') < ct.indexOf('三、其他议程'), '联席会议现场卡片：三部分依次排', JSON.stringify(ct));
ok(ct.includes('1. 第 1 号决议「虚构决议甲」：进行中（12-12 汇报）。进展：虚构进展') && ct.includes('▶ 第 8 号「虚构会上议题」（过半数 · 记名）'), '联席会议现场卡片：各部分的条目', JSON.stringify(ct));
ok(cl.find((x) => x.text.content === '暂无在线表决')?.text.text_color === 'zz-mute' && ct.some((x) => x.includes('已表决或办结 0 / 1 项')), '联席会议现场卡片：空的部分淡色占位', JSON.stringify(ct));
const cend = flat(liveCard({ name: '联席会议', present: 4, done: 1, total: 1, url: '#/live/y', kind: 'council', ended: true, report: [], online: [], items: [] } as any, O, APP).body)
  .filter((x) => x.tag === 'plain_text').map((x) => x.content);
ok(cend.includes('暂无已生效的决议') && cend.includes('暂无待会上表决的议题') && !cend.some((x) => x.includes('质疑')), '联席会议现场卡片散会：没有质疑那一行', JSON.stringify(cend));
// 缺交通报（0318）：第三部分最前面，议题接在后面
const cn = flat(liveCard({ name: '联席会议', present: 4, done: 0, total: 1, url: '#/live/y', kind: 'council', report: [], online: [],
  notice_title: '双周表与阶段稿缺交通报（不表决）', notice: ['DEMO-T1-01 虚构单元甲（甲，乙）：12-07 一期未交阶段稿'],
  items: [{ label: '第 8 号「虚构会上议题」', fmt: '过半数 · 记名', done: false, cur: false }] } as any, O, APP).body).filter((x) => x.tag === 'plain_text').map((x) => x.content);
ok(cn.includes('双周表与阶段稿缺交通报（不表决）\n   · DEMO-T1-01 虚构单元甲（甲，乙）：12-07 一期未交阶段稿\n· 第 8 号「虚构会上议题」（过半数 · 记名）') && cn.indexOf('三、其他议程') >= 0, '联席会议现场卡片：缺交通报在第三部分最前面', JSON.stringify(cn));
// 日历日程：时间未定的写成全天；日历上原有的那一次只改时间
const t = { job_id: 1, act: 'upsert', session_id: 's', cal_event_id: null, summary: '周日讲座', description: 'x', start_ts: null, end_ts: null, all_day: '2026-12-06', owner_union_id: 'on_demo', calendar_id: 'c', page: null, own_event: false };
const allDay = calendarEventBody(t, O, 'create') as any;
ok(allDay.start_time.date === '2026-12-06' && allDay.end_time.date === '2026-12-07' && allDay.vchat.meeting_settings.auto_record === true && allDay.vchat.meeting_settings.owner_id === 'on_demo', '全天日程和自动录制', JSON.stringify(allDay));
const times = calendarEventBody({ ...t, start_ts: 100, end_ts: 200 }, O, 'times') as any;
ok(!('summary' in times) && times.start_time.timestamp === '100' && times.start_time.timezone === 'Asia/Shanghai', '只改时间', JSON.stringify(times));
// 每日卡片（0262）：几块列表依次排，空的不放；单个按钮
const daily = sessionCard({ title: '今日 · 12月5日（周六）', tone: 'fyi', tag: '每日', fields: [['昨天得名义币', '6'], ['本回合还剩', '2 天']],
  sections: [{ title: '当日三项', items: ['修订草稿：还没登记（日常登记，记 2 名义币）'] }, { title: '空的', items: [] }, { title: '待我办理', items: ['派给本人的任务 1 项'] }],
  buttons: [{ text: '打开我的事项', url: '#/' }] } as any, { at: '12-05 09:05' }, O, APP);
const dt = flat(daily.body).filter((x: any) => x.tag === 'plain_text').map((x: any) => x.content);
ok(dt.includes('当日三项') && dt.includes('待我办理') && !dt.includes('空的') && dt.indexOf('当日三项') < dt.indexOf('待我办理'), '每日卡片：几块列表依次排，空的不放', JSON.stringify(dt));
ok(flat(daily.body).filter((x: any) => x.tag === 'button').length === 1, '每日卡片：只有「打开我的事项」');
console.log(bad ? `${bad} failed` : `schedule card: all passed (${n})`); process.exit(bad ? 1 : 0);
