// 日程里写的 Zoom（0259）、原地改时在群里找原来那条卡片、Zoom 会的卡片
import { zoomInfo, pickOwnCard, sessionCard, renameTargets, normTitle, rootEventId, feishuErrText, zoomCredentialText, zoomInstanceUuid } from '../src/index.ts';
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
// 原消息没记编号的：只认正则自己发的、发出时间前后 10 秒内的卡片，且正好一条（飞书列表里的卡片只给占位，看不到内容）
const ph = '{"title":null,"elements":[[{"tag":"img"},{"tag":"text","text":"请升级至最新版本客户端，以查看内容"}]]}';
const mk = (id: string, t: number, type = 'interactive', sender = { id: 'cli_demo', sender_type: 'app' }) => ({ message_id: id, msg_type: type, sender, body: { content: ph }, create_time: String(t) });
ok(pickOwnCard([mk('om_hit', 1_000_004_000), mk('om_far', 1_000_030_000), mk('om_text', 1_000_001_000, 'text'), mk('om_user', 1_000_002_000, 'interactive', { id: 'ou_x', sender_type: 'user' }), mk('om_other', 1_000_003_000, 'interactive', { id: 'cli_other', sender_type: 'app' })],
  ['cli_demo'], 1_000_000_000) === 'om_hit', '正则自己发的、前后 10 秒内只有一条：就是它');
ok(pickOwnCard([mk('om_a', 1_000_002_000), mk('om_b', 1_000_008_000)], ['cli_demo'], 1_000_000_000) === null, '10 秒内有两条：对不上唯一一条，不改');
ok(pickOwnCard([mk('om_a', 1_000_011_000)], ['cli_demo'], 1_000_000_000) === null, '超过 10 秒的不算');
// 中心日历改名：重复日程改日程本身（编号「…_0」），单独改过的那一次、单独的日程各改各的；标题去掉空白、统一全半角和大小写后比较
const rt = renameTargets([
  { id: 'c00ee537-e82a-46d3-b2d6-2fab28fa5978_1764590400', summary: 'AI+人文会议' }, { id: 'c00ee537-e82a-46d3-b2d6-2fab28fa5978_1765195200', summary: 'AI+人文会议 ' },
  { id: 'c00ee537-e82a-46d3-b2d6-2fab28fa5978_1765800000', summary: 'AI＋人文会议', is_exception: true }, { id: 'aaaa0000-0000-0000-0000-000000000001_0', summary: 'ai + 人文会议' },
  { id: 'bbbb0000-0000-0000-0000-000000000002_1764590400', summary: 'AI+人文会议（加开）' }, { id: 'cccc0000-0000-0000-0000-000000000003_1764590400', summary: 'AI+医疗多模态' }], 'AI+人文会议');
eq(rt.map((x) => [x.event_id, x.kind]), [['c00ee537-e82a-46d3-b2d6-2fab28fa5978_0', '重复日程'], ['c00ee537-e82a-46d3-b2d6-2fab28fa5978_1765800000', '重复日程里单独改过的那一次'], ['aaaa0000-0000-0000-0000-000000000001_0', '日程']], '改名的对象');
ok(rootEventId('c00ee537-e82a-46d3-b2d6-2fab28fa5978_1764590400') === 'c00ee537-e82a-46d3-b2d6-2fab28fa5978_0' && rootEventId('x_0') === 'x_0', '日程本身的编号');
ok(normTitle(' AI +金融项目会\u3000') === normTitle('AI+金融项目会') && normTitle('ＡＩ＋医疗多模态') === normTitle('AI+医疗多模态') && normTitle('AI+医疗多模态') !== normTitle('AI+人文会议'), '标题比较');
ok(feishuErrText({ code: 190014, msg: 'invalid request parameters', error: { field_violations: [{ field: 'event_id', description: 'invalid' }] } }).includes('"field":"event_id"'), '飞书报错带详情');
// Zoom 会的卡片：列出会议号和密码，加入会议指向 Zoom
const c = JSON.stringify(sessionCard({ title: '人文社会主题研讨会 · 已开会，请签到', tone: 'todo', fields: [['Zoom 会议号 / 密码', '89971825322 / 123456']],
  buttons: [{ text: '去签到', url: '#/live/x' }, { text: '加入会议', url: 'https://zoom.us/j/89971825322' }] }, {}, 'https://example.test'));
ok(c.includes('Zoom 会议号 / 密码') && c.includes('89971825322 / 123456') && c.includes('"default_url":"https://zoom.us/j/89971825322"') && !c.includes('vc.feishu.cn'), 'Zoom 会的卡片');
ok(zoomCredentialText('missing').includes('未配置'), 'Zoom 凭证未配的提示');
ok(zoomCredentialText('expired').includes('过期'), 'Zoom 凭证过期的提示');
ok(zoomCredentialText('forbidden').includes('权限'), 'Zoom 凭证权限不足的提示');
eq(zoomInstanceUuid({ uuid: 'uuid-instance-1', id: 'meeting-id-1' }), 'uuid-instance-1', '会议实例编号优先取 uuid');
eq(zoomInstanceUuid({ uuid: '5wT5Z0B2+A==/abc', id: 'meeting-id-1' }), '5wT5Z0B2+A==/abc', '会议实例编号保留 base64 样式字符');
ok(zoomInstanceUuid(null) === null, '没有会议实例编号时不写实例表');
console.log(bad ? `${bad} failed` : `zoom: all passed (${n})`); process.exit(bad ? 1 : 0);
