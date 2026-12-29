// Office Hour 与飞书日历（0775）的取值：忙闲怎么读、日程怎么写。办理的全程在 test/office-hour.test.mjs
import { OFFICE_FN, officeAround, officeBusy, officeEventBody, officeRead } from '../src/office.ts';
import { GRANT_SCOPES } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const b = (start: string, end: string, rsvp?: string) => ({ start_time: start, end_time: end, rsvp_status: rsvp, summary: '虚构标题' });
const got = officeBusy({ code: 0, data: { freebusy_list: [b('2027-03-02T10:00:00+08:00', '2027-03-02T11:00:00+08:00', 'accept'), b('2027-03-02T12:00:00+08:00', '2027-03-02T13:00:00+08:00', 'decline'), b('2027-03-03T10:00:00Z', '2027-03-03T11:00:00Z', 'needs_action')] } });
ok(JSON.stringify(got) === '[{"s":"2027-03-02T02:00:00.000Z","e":"2027-03-02T03:00:00.000Z"},{"s":"2027-03-03T10:00:00.000Z","e":"2027-03-03T11:00:00.000Z"}]', '只留起止时刻，拒绝了的不算', JSON.stringify(got));
ok(officeBusy({ code: 0, data: {} })?.length === 0, '没有忙的'); ok(officeBusy({ code: 99991663, msg: 'x' }) === null, '出错不当成空闲');
ok(officeBusy({ code: 0, data: { freebusy_list: [{ start_time: 'x', end_time: 'y' }] } }) === null, '看不懂的不当成空闲');
const t = { meet_id: 'm', ver: 1, act: 'upsert' as const, event_id: null, guest_name: '虚构成员', guest_open_id: null, unit: 'ZZ-01 虚构单元', topic: '虚构内容', draft_url: null, start_ts: '1800000000', end_ts: '1800003600' };
const c: any = officeEventBody(t, 'https://example.test', true), u: any = officeEventBody(t, 'https://example.test', false);
ok(c.summary === 'Office Hour · 虚构成员' && +c.end_time.timestamp - +c.start_time.timestamp === 3600, '一小时');
ok(c.vchat.vc_type === 'vc' && c.vchat.meeting_settings.auto_record === false && c.visibility === 'private' && c.need_notification === false, '视频会议、不录制、私密、不发通知'); ok(!u.vchat, '改时间不动会议');
ok(c.description === '研究单元：ZZ-01 虚构单元\n讨论：虚构内容\nhttps://example.test/#/tasks/meet', '说明', c.description);
ok(GRANT_SCOPES.includes('calendar:calendar') && GRANT_SCOPES.includes('calendar:calendar:readonly'), '现有授权够读忙闲、写日程');
// 先看有没有资格，没资格的不去碰飞书
let asked = 0; const deps = { run: async (uid: string | null, q: string) => { if (uid && q.includes('office_refresh')) throw new Error('没有资格'); return []; }, auth: async () => { asked++; return null; }, feishu: async () => { asked++; return {}; }, origin: '' };
await officeAround(deps, 'u', 'office_book', async () => 1).then(() => ok(false, '应当拒绝'), (e) => ok(e.message === '没有资格' && asked === 0, '没资格的不碰飞书'));
// 请求只问中心负责人本人的忙闲，时间窗照库里给的
const calls: any[] = [], saved: any[] = [];
await officeRead({ run: async (_u, q, p) => { if (q.includes('target')) return [{ host_id: 'h', age_s: 999, from_at: '2027-03-01T00:00:00Z', to_at: '2027-03-15T00:00:00Z' }]; saved.push(p); return []; }, auth: async () => ({ authorization: 'Bearer test' }),
  feishu: async (path, init) => { calls.push([path, init.body && JSON.parse(String(init.body))]); return path.includes('user_info') ? { code: 0, data: { open_id: 'ou_x' } } : { code: 0, data: { freebusy_list: [] } }; }, origin: '' });
ok(calls[1][0] === '/calendar/v4/freebusy/list?user_id_type=open_id' && calls[1][1].user_id === 'ou_x' && calls[1][1].time_min === '2027-03-01T00:00:00Z' && calls[1][1].time_max === '2027-03-15T00:00:00Z', '忙闲的请求', JSON.stringify(calls[1])); ok(saved[0][1] === '[]' && saved[0][2] === null, '存下来');
ok(OFFICE_FN.size === 5, '碰日历的操作');
console.log(bad ? `${bad} failed` : `office: all passed (${n})`); process.exit(bad ? 1 : 0);
