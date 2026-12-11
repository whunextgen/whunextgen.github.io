// 面试日程（0363）：写进飞书日历的日程正文——私密、带提醒、时间按北京时间、站内链接换成完整地址；新建才带视频会议
import { interviewEventBody, interviewMeetingUrl } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const O = 'https://example.test';
const t = { job_id: 1, act: 'upsert', application_id: '00000000-0000-0000-0000-000000000001', round: 'first', event_id: null, summary: '面试 · 虚构候选人（初面）',
  description: '由正则排期。\n#/hr/recruit?case=00000000-0000-0000-0000-000000000001', start_ts: 1800000000, end_ts: 1800001800, attendees: ['ou_testuser89abcdef'], calendar_id: null, remind_minutes: 15 };
const c = interviewEventBody(t, O, 'create');
ok(c.visibility === 'private', '日程私密');
ok(c.reminders?.[0]?.minutes === 15, '提醒 15 分钟', JSON.stringify(c.reminders));
ok(c.start_time.timestamp === '1800000000' && c.start_time.timezone === 'Asia/Shanghai', '开始时间');
ok(c.vchat?.vc_type === 'vc', '新建带视频会议');
ok(c.description.endsWith(`${O}/#/hr/recruit?case=00000000-0000-0000-0000-000000000001`), '站内链接换成完整地址', c.description);
const u = interviewEventBody({ ...t, remind_minutes: 99999 }, O, 'update');
ok(!u.vchat && u.reminders[0].minutes === 1440, '改时间不动会议设置；提醒最多一天');
// 0470：日程写好后取视频会议链接回写，由正则经招聘邮箱发给候选人
ok(interviewMeetingUrl({ code: 0, data: { event: { vchat: { meeting_url: 'https://vc.example.test/j/123456789' } } } }) === 'https://vc.example.test/j/123456789', '取到会议链接');
ok(interviewMeetingUrl({ code: 0, data: { event: { vchat: { meeting_url: 'javascript:alert(1)' } } } }) === null, '不是 https 的不要');
ok(interviewMeetingUrl({ code: 190002, data: { event: { vchat: { meeting_url: 'https://vc.example.test/j/1' } } } }) === null, '失败的返回不取');
ok(interviewMeetingUrl({ code: 0, data: { event: {} } }) === null, '没有会议');
console.log(bad ? `${bad} failed` : `interview calendar: all passed (${n})`); process.exit(bad ? 1 : 0);
