// 日历上原有的会开自动录制（0265）：改的内容只在原有会议设置上加自动录制；不是飞书视频会议的跳过；会议链接变了的看得出
import { recordPatchBody, meetingUnchanged } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), name, JSON.stringify(a));
const vc = { vchat: { vc_type: 'vc', meeting_url: 'https://vc.feishu.cn/j/641238205', meeting_settings: { join_meeting_permission: 'only_organization_employees', allow_attendees_start: true, open_lobby: false, auto_record: false } } };
eq(recordPatchBody(vc), { body: { need_notification: false, vchat: { vc_type: 'vc', meeting_settings: { join_meeting_permission: 'only_organization_employees', allow_attendees_start: true, open_lobby: false, auto_record: true } } } }, '保留原有设置，加自动录制，不发通知');
const b = recordPatchBody({ vchat: { vc_type: 'vc', meeting_url: 'https://vc.feishu.cn/j/1' } }) as any;
ok(b.body && !('meeting_url' in b.body.vchat) && !('summary' in b.body) && b.body.vchat.meeting_settings.auto_record === true, '没有会议设置的只加自动录制，不带链接、标题', JSON.stringify(b));
eq(recordPatchBody({ vchat: { ...vc.vchat, meeting_settings: { auto_record: true } } }), { already: true }, '已是自动录制的不改');
ok('skip' in (recordPatchBody({ vchat: { vc_type: 'third_party', meeting_url: 'https://zoom.us/j/89971825322' } }) as any), 'Zoom 等第三方会议跳过');
ok('skip' in (recordPatchBody({ vchat: { vc_type: 'no_meeting' } }) as any) && 'skip' in (recordPatchBody({}) as any), '没有会议的跳过');
ok(meetingUnchanged(vc, { vchat: { ...vc.vchat, meeting_settings: { auto_record: true } } }) && !meetingUnchanged(vc, { vchat: { vc_type: 'vc', meeting_url: 'https://vc.feishu.cn/j/999999999' } }), '会议链接变没变');
console.log(bad ? `${bad} failed` : `record: all passed (${n})`); process.exit(bad ? 1 : 0);
