// 日程里写的 Zoom（0259）、原地改时在群里找原来那条卡片、Zoom 会的卡片
import { zoomInfo, pickOwnCard, sessionCard } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), name, JSON.stringify(a));
// 线上「AI+人文会议」说明的写法
eq(zoomInfo('AI+人文会议', 'zoom ID: 89971825322\npasscode: 123456'), { id: '89971825322', url: 'https://zoom.us/j/89971825322', passcode: '123456' }, '说明：zoom ID 和 passcode');
eq(zoomInfo('Zoom 会议号 123 4567 8901\n密码：abc123'), { id: '12345678901', url: 'https://zoom.us/j/12345678901', passcode: 'abc123' }, '中文写法，带空格');
eq(zoomInfo('Zoom Meeting ID: 899-7182-5322'), { id: '89971825322', url: 'https://zoom.us/j/89971825322', passcode: null }, '带短横，没有密码');
eq(zoomInfo('请点 https://us02web.zoom.us/j/89971825322?pwd=SECRET 入会', 'Passcode: 778899'), { id: '89971825322', url: 'https://us02web.zoom.us/j/89971825322', passcode: '778899' }, '链接：去掉参数，密码不进链接');
eq(zoomInfo('http://zoom.com.cn/j/123456789'), { id: '123456789', url: 'https://zoom.com.cn/j/123456789', passcode: null }, 'zoom.com.cn');
eq(zoomInfo(null, undefined, '会议室 A'), null, '没有 Zoom');
eq(zoomInfo('AI+医疗多模态', '飞书会议 https://vc.feishu.cn/j/641238205 电话 13800138000'), null, '只有飞书会议和电话号码的不算');
eq(zoomInfo('zoom ID: 12345'), null, '位数不对的不算');
// 群里找原来那条：正则自己发的、标题对得上、时间最近
const items = [
  { message_id: 'om_text', msg_type: 'text', sender: { id: 'cli_demo', sender_type: 'app' }, body: { content: '人文社会主题研讨会 · 征稿' }, create_time: '1000' },
  { message_id: 'om_user', msg_type: 'interactive', sender: { id: 'ou_x', sender_type: 'user' }, body: { content: '人文社会主题研讨会 · 征稿' }, create_time: '1000' },
  { message_id: 'om_other', msg_type: 'interactive', sender: { id: 'cli_other', sender_type: 'app' }, body: { content: '人文社会主题研讨会 · 征稿' }, create_time: '1000' },
  { message_id: 'om_far', msg_type: 'interactive', sender: { id: 'cli_demo', sender_type: 'app' }, body: { content: '{"人文社会主题研讨会 · 征稿"}' }, create_time: '900000' },
  { message_id: 'om_hit', msg_type: 'interactive', sender: { id: 'cli_demo', sender_type: 'app' }, body: { content: '{"人文社会主题研讨会 · 征稿"}' }, create_time: '2000' },
  { message_id: 'om_med', msg_type: 'interactive', sender: { id: 'cli_demo', sender_type: 'app' }, body: { content: '{"医疗主题研讨会 · 征稿"}' }, create_time: '1000' },
];
ok(pickOwnCard(items, ['cli_demo'], '人文社会主题研讨会 · 征稿', 1500) === 'om_hit', '正则自己发的、标题对得上、时间最近');
ok(pickOwnCard(items, ['cli_demo'], '金融主题研讨会 · 征稿', 1500) === null, '对不上的不改');
// Zoom 会的卡片：列出会议号和密码，加入会议指向 Zoom
const c = JSON.stringify(sessionCard({ title: '人文社会主题研讨会 · 已开会，请签到', tone: 'todo', fields: [['Zoom 会议号 / 密码', '89971825322 / 123456']],
  buttons: [{ text: '去签到', url: '#/live/x' }, { text: '加入会议', url: 'https://zoom.us/j/89971825322' }] }, {}, 'https://example.test'));
ok(c.includes('Zoom 会议号 / 密码') && c.includes('89971825322 / 123456') && c.includes('"default_url":"https://zoom.us/j/89971825322"') && !c.includes('vc.feishu.cn'), 'Zoom 会的卡片');
console.log(bad ? `${bad} failed` : `zoom: all passed (${n})`); process.exit(bad ? 1 : 0);
