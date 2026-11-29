// 中心负责人授权（0255）：授权页地址与权限、用谁的身份、失效判断、以他的身份建日程
import { grantAuthorizeUrl, grantScopes, GRANT_SCOPES, pickAuth, grantDead, calendarEventBody, testEventBody, testStartMs, meetingNoOf, minuteTokenOf, TEST_MEETING_TITLE, hostVariants, attendeeBatches } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const u = new URL(grantAuthorizeUrl('cli_demo', 'https://example.test/auth/feishu/callback', 'st', GRANT_SCOPES));
ok(u.origin + u.pathname === 'https://accounts.feishu.cn/open-apis/authen/v1/authorize', '授权页与飞书登录同一个', u.toString());
ok(u.searchParams.get('client_id') === 'cli_demo' && u.searchParams.get('redirect_uri') === 'https://example.test/auth/feishu/callback' && u.searchParams.get('state') === 'st' && u.searchParams.get('response_type') === 'code', '参数');
const sc = (u.searchParams.get('scope') ?? '').split(' ');
ok(sc.includes('offline_access') && sc.includes('calendar:calendar.event:create') && sc.includes('vc:record:readonly') && sc.includes('minutes:minutes:readonly') && sc.includes('minutes:minutes.transcript:export'), '权限：续期、日历写、录制、妙记', sc.join(' '));
ok(grantScopes('  a:b   c:d ').join('|') === 'a:b|c:d' && grantScopes('').length === GRANT_SCOPES.length && grantScopes(undefined) === GRANT_SCOPES, '权限名可用配置覆盖');
ok(pickAuth('user', 'tenant') === 'user' && pickAuth(null, 'tenant') === 'tenant' && pickAuth(undefined, null) === null, '有授权用中心负责人的身份，没有用应用身份');
ok(grantDead({ code: 20064, msg: 'refresh token revoked' }) && grantDead({ error: 'invalid_grant' }) && !grantDead({ code: -1, msg: 'fetch failed' }) && !grantDead({ code: 99991400, msg: 'rate limit' }), '授权失效与一时的错误分开');
const t = { job_id: 1, act: 'upsert', session_id: 's', cal_event_id: null, summary: '联席会议', description: null, start_ts: 100, end_ts: 200, all_day: null, owner_union_id: 'on_demo', calendar_id: 'c', page: null, own_event: false };
const asUser = calendarEventBody(t, 'https://example.test', 'create_user') as any;
ok(asUser.need_notification === false && asUser.vchat.vc_type === 'vc' && asUser.vchat.meeting_settings.auto_record === true && !('owner_id' in asUser.vchat.meeting_settings), '以中心负责人的身份建：他就是主持人，开自动录制，不发飞书自己的日程通知', JSON.stringify(asUser));
ok((calendarEventBody(t, 'x', 'times') as any).need_notification === false && (calendarEventBody(t, 'x', 'own') as any).need_notification === false, '改日程也不发飞书自己的通知');
// 测试会（0256）
const tb = testEventBody(Date.parse('2026-11-30T02:05:00Z')) as any;
ok(tb.summary === '正则测试会（可忽略）' && tb.summary === TEST_MEETING_TITLE && tb.description === '测试自动录制和妙记读取，不需要参加' && tb.need_notification === false && !('attendees' in tb), '测试会：标题、说明、不发通知、没有参会人', JSON.stringify(tb));
ok(Number(tb.end_time.timestamp) - Number(tb.start_time.timestamp) === 1800 && tb.start_time.timezone === 'Asia/Shanghai' && tb.vchat.vc_type === 'vc' && tb.vchat.meeting_settings.auto_record === true, '30 分钟、飞书视频会议、自动录制');
const st = testStartMs(Date.parse('2026-11-30T02:00:30Z'));
ok(st === Date.parse('2026-11-30T02:06:00Z'), '五分钟后，取整到分', new Date(st).toISOString());
ok(meetingNoOf('https://vc.feishu.cn/j/123456789') === '123456789' && meetingNoOf('https://zoom.us/j/123456789') === null && meetingNoOf(null) === null, '飞书会议号');
ok(minuteTokenOf('https://demo.feishu.cn/minutes/obcnDemoTok123') === 'obcnDemoTok123' && minuteTokenOf('https://vc.feishu.cn/j/1') === null, '妙记编号');
// 共享日历上建会：中心负责人做主持人，依次试几种会议设置，都不发飞书自己的通知
const hv = hostVariants(testEventBody(Date.parse('2026-11-30T02:05:00Z')), { open_id: 'ou_demo' });
ok(hv.map(([l]) => l).join('|') === '主持人和指定主持人|指定主持人|主持人|入会范围和自动录制|不带会议设置', '依次试的会议设置', hv.map(([l]) => l).join('|'));
const ms0 = hv[0][1].vchat.meeting_settings;
ok(ms0.owner_id === 'ou_demo' && ms0.assign_hosts[0] === 'ou_demo' && ms0.join_meeting_permission === 'only_organization_employees' && ms0.auto_record === true && ms0.allow_attendees_start === true, '主持人、指定主持人、本单位都能进、自动录制', JSON.stringify(ms0));
ok(!('owner_id' in hv[1][1].vchat.meeting_settings) && !('assign_hosts' in hv[2][1].vchat.meeting_settings) && !('meeting_settings' in hv[4][1].vchat), '逐步去掉');
ok(hv.every(([, b]) => b.need_notification === false && b.summary === '正则测试会（可忽略）'), '都不发飞书自己的通知');
// 正式的会：办会的人也设为指定主持人（至多 10 人，去重，只收 open_id）；参会人分人和群两批
const hv2 = hostVariants({ summary: 'x' }, { open_id: 'ou_directordemo' }, ['ou_organizerdemo1', 'ou_organizerdemo1', 'bad', ...Array.from({ length: 12 }, (_, i) => `ou_organizerdemox${i}`)]);
const ah = hv2[0][1].vchat.meeting_settings.assign_hosts;
ok(ah[0] === 'ou_directordemo' && ah[1] === 'ou_organizerdemo1' && ah.length === 10 && !ah.includes('bad'), '指定主持人：中心负责人和办会的人', JSON.stringify(ah));
ok(hv2[0][1].vchat.meeting_settings.allow_attendees_start === true && hv2[0][1].vchat.meeting_settings.auto_record === true, '参会人都能开会，开自动录制');
const ab = attendeeBatches(['ou_organizerdemo1', 'ou_organizerdemo1', 'nope'], 'oc_seminargroupdemo');
ok(JSON.stringify(ab) === JSON.stringify([['参会人', [{ type: 'user', user_id: 'ou_organizerdemo1', is_optional: false }]], ['群', [{ type: 'chat', chat_id: 'oc_seminargroupdemo', is_optional: false }]]]), '参会人：人和群', JSON.stringify(ab));
ok(attendeeBatches([], null).length === 0 && attendeeBatches([], 'bad').length === 0, '没有人也没有群的不加');
console.log(bad ? `${bad} failed` : `grant: all passed (${n})`); process.exit(bad ? 1 : 0);
