// Office Hour（0775）：谁能约、约多久、时间窗、一人一次、忙闲、改时间与取消、写飞书日历与对回来、页面和接口读得到什么。飞书是假的，只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { officeRead, officeWrite, officeWatch, officeAround } from '../worker/src/office.ts';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ok = (a, m) => { assert.ok(a, m); n++; };
// 后台任务与成员一样以 app_api 身份进库，只是没有 app.uid：run(null, …) 也要切角色，漏授权才查得出来
// 钟跟着真实时间走（日历读成的时刻按真实时间算），日期取下一个周一 10:00 起
const DAY = 864e5, bj = (d) => new Date(+d + 8 * 36e5).toISOString().slice(0, 10);
let mon = new Date(`${bj(new Date())}T10:00:00+08:00`); while (new Date(+mon + 8 * 36e5).getUTCDay() !== 1) mon = new Date(+mon + DAY);
const at = (day, hm) => new Date(`${bj(new Date(+mon + day * DAY))}T${hm}:00+08:00`).toISOString();
let clock = { today: bj(mon), now: mon.toISOString() };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const run = async (uid, text, p = []) => { await ctx(uid); await db.exec('set role app_api'); try { return await q(text, p); } finally { await db.exec('reset role'); await ctx(null); } };
const raises = async (re, fn) => { let e = null; try { await fn(); } catch (x) { e = x; } assert.ok(e, '应当拒绝：' + re); assert.match(e.message, re); n++; };
const user = async (name, rank, role = 'member') => {
  const id = (await one("insert into app_user(name,role,kind,feishu_open_id,feishu_union_id) values($1,$2,'phd',$3,$4) returning id", [name, role, 'ou_' + Buffer.from(name).toString('hex').slice(-24), 'on_' + Buffer.from(name).toString('hex').slice(-24)])).id;
  await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active','phd',$3)", [name, id, rank ?? 'pi']);
  return id;
};
const D = await user('虚构负责人', null, 'director'), D2 = await user('虚构负责人二', null, 'director');
const A = await user('虚构助理甲', 'assistant'), B = await user('虚构助理乙', 'assistant'), I = await user('虚构实习丙', 'intern'), R = await user('虚构研究员丁', 'researcher'), S = await user('虚构新星戊', 'rising_star'), P1 = await user('虚构导师己', 'pi');
const topic = (await one("insert into project(code,name,layer,kind,active,proposed) values('ZZ','虚构课题','big','project',true,false) returning id")).id;
const unit = async (code, owner) => (await one("insert into project(code,name,layer,kind,active,proposed,owner_id,parent_id) values($1,$2,'paper','project',true,false,$3,$4) returning id", [code, '虚构单元' + code, owner, topic])).id;
const U = await unit('ZZ-01', A), U2 = await unit('ZZ-02', R);
const slots = [1, 2, 3, 4, 5].map((dow) => ({ dow, start: 600, end: 720 }));   // 工作日 10:00–12:00

// ---------- 假的飞书日历 ----------
const cal = { events: new Map(), keys: new Map(), seq: 0, down: false, calls: [], failNext: null };
const feishu = async (path, init) => {
  const m = init.method, b = init.body ? JSON.parse(init.body) : null; cal.calls.push([m, path, b]);
  if (cal.down) throw new Error('网络不通');
  if (cal.failNext && cal.failNext(m, path)) { cal.failNext = null; return { code: 190005, msg: 'internal' }; }
  if (path.startsWith('/authen/v1/user_info')) return { code: 0, data: { open_id: 'ou_host' } };
  if (path.startsWith('/calendar/v4/freebusy/list')) return { code: 0, data: { freebusy_list: [...cal.events.values()].map((e) => ({ start_time: new Date(e.s * 1e3).toISOString(), end_time: new Date(e.e * 1e3).toISOString(), rsvp_status: e.rsvp ?? 'accept' })) } };
  if (path.startsWith('/calendar/v4/calendars/primary')) return { code: 0, data: { calendars: [{ calendar: { calendar_id: 'c1' } }] } };
  const [, id, rest] = path.match(/\/events(?:\/([^/?]+))?(\/attendees)?/) ?? [];
  if (m === 'POST' && !id) {
    const key = path.match(/idempotency_key=([^&]+)/)[1];
    if (!cal.keys.has(key)) { const ev = 'ev' + ++cal.seq; cal.keys.set(key, ev); cal.events.set(ev, { s: +b.start_time.timestamp, e: +b.end_time.timestamp, body: b, who: [] }); }
    const ev = cal.keys.get(key), x = cal.events.get(ev);
    return { code: 0, data: { event: { event_id: ev, start_time: { timestamp: String(x.s) }, vchat: { meeting_url: 'https://vc.example.test/j/1' } } } };
  }
  const x = cal.events.get(id); if (!x) return { code: 193003, msg: 'event is deleted' };
  // 登录用的应用和日历用的不是同一个：登录那边的 open_id 在这里不认（0811）
  if (rest && b.attendees.some((z) => !z.user_id.startsWith('on_') || !path.includes('user_id_type=union_id'))) return { code: 99992361, msg: 'open_id cross app' };
  if (rest) { x.who.push(...b.attendees.map((a) => a.user_id)); return { code: 0, data: {} }; }
  if (m === 'PATCH') { x.s = +b.start_time.timestamp; x.e = +b.end_time.timestamp; return { code: 0, data: { event: { event_id: id } } }; }
  if (m === 'DELETE') { cal.events.delete(id); return { code: 0 }; }
  return { code: 0, data: { event: { event_id: id, status: 'confirmed', start_time: { timestamp: String(x.s) }, end_time: { timestamp: String(x.e) } } } };
};
let granted = true;
const deps = { run, auth: async () => (granted ? { authorization: 'Bearer test' } : null), feishu, origin: 'https://example.test' };
const book = (uid, start, u, topic = '讨论引言的写法', draft = null) => officeAround(deps, uid, 'office_book', async () => (await run(uid, 'select office_book($1,$2,$3,$4) r', [start, u, topic, draft]))[0].r);
const move = (uid, id, start) => officeAround(deps, uid, 'office_move', () => run(uid, 'select office_move($1,$2)', [id, start]));
const cancel = (uid, id) => officeAround(deps, uid, 'office_cancel', () => run(uid, 'select office_cancel($1)', [id]));
const refresh = (uid) => officeAround(deps, uid, 'office_refresh', () => run(uid, 'select office_refresh()'));
const free = async (uid) => (await run(uid, 'select starts_at from api.office_free order by 1')).map((x) => new Date(x.starts_at).toISOString());
const row = (id) => one('select * from dmeet where id = $1', [id]);
const due = () => q("update dmeet set cal_next_at = now() - interval '1 second' where cal_state = 'queued'");
const stale = () => q("update dmeet_cal set ok_at = ok_at - interval '2 minutes'");

// ---------- 一、没授权、没设时段、没读过日历：都不给时段 ----------
eq((await run(A, 'select * from api.office_state'))[0].ready, false, '没有授权');
await raises(/读不到/, () => book(A, at(2, '10:00'), U));
await q("insert into feishu_user_grant(purpose,user_id,feishu_name,scopes,refresh_cipher,access_cipher,access_expires_at,status,version,granted_at) values('director',$1,'x','x','v1.x','v1.x',now(),'active',1,now())", [D]);
await run(D, 'select dmeet_set_slots($1::text::jsonb)', [JSON.stringify(slots)]);
eq(await free(A), [], '日历还没读过，不给时段');
eq((await one("select value from path_param where key = 'dmeet_on'"))?.value ?? false, false, '逾期面谈的开关关着，不影响 Office Hour');

// ---------- 二、谁能约 ----------
await refresh(A);
let fs = await free(A);
eq(fs[0], at(1, '10:00'), '至少提前 24 小时'); ok(fs.every((x) => +new Date(x) <= +mon + 15 * DAY), '最远 14 天');
eq(fs.filter((x) => x.slice(0, 10) === at(1, '10:00').slice(0, 10)).length, 4, '半小时一段');
for (const u of [I, P1]) { eq(await free(u), [], '别的级别读不到时段'); await raises(/只给在岗的 RA、Researcher 和 Rising Star/, () => book(u, at(2, '10:00'), null)); }
await raises(/只给在岗的 RA、Researcher 和 Rising Star/, () => refresh(I));
await q("update app_user set active = false where id = $1", [B]); await raises(/只给在岗的 RA、Researcher 和 Rising Star/, () => book(B, at(2, '10:00'), null)); await q("update app_user set active = true where id = $1", [B]);

// ---------- 三、填写的内容 ----------
await raises(/请选研究单元/, () => book(A, at(2, '10:00'), null));
await raises(/本人负责或参与/, () => book(A, at(2, '10:00'), U2));
await raises(/写明要讨论什么/, () => book(A, at(2, '10:00'), U, ' '));
await raises(/https/, () => book(A, at(2, '10:00'), U, '讨论稿子', 'http://example.test/x'));
await raises(/选一个时间/, () => book(A, '', U));
await raises(/选一个时间/, () => book(A, '不是时间', U));
await raises(/至少提前 24 小时/, () => book(A, at(0, '11:00'), U));
await raises(/已经不空了/, () => book(A, at(2, '10:10'), U));
await raises(/已经不空了/, () => book(A, at(2, '13:00'), U));
await raises(/已经不空了/, () => book(A, at(21, '10:00'), U));

// ---------- 四、飞书上忙的不给，拒绝了的邀请不算；成员读不到忙闲 ----------
const sec = (iso) => +new Date(iso) / 1e3;
cal.events.set('own1', { s: sec(at(1, '10:15')), e: sec(at(1, '10:45')) });
cal.events.set('own2', { s: sec(at(1, '11:00')), e: sec(at(1, '11:30')), rsvp: 'decline' });
await refresh(A); eq((await free(A))[0], at(1, '10:00'), '一分钟内不重复读');
await stale(); await refresh(A);
eq((await free(A)).filter((x) => x < at(1, '12:00')), [at(1, '11:00'), at(1, '11:30')], '与忙碌时段重叠的都去掉');
await raises(/permission denied/, () => run(A, 'select * from dmeet_cal_busy'));
const cols = (await q("select column_name c from information_schema.columns where table_name = 'dmeet_cal_busy'")).map((x) => x.c).sort();
eq(cols, ['ends_at', 'host_id', 'starts_at'], '只存起止时刻');
// 刚加的忙碌：页面上还空着，约的时候现读，挡得住
cal.events.set('own3', { s: sec(at(2, '10:00')), e: sec(at(2, '10:30')) });
ok((await free(A)).includes(at(2, '10:00'))); await raises(/已经不空了/, () => book(A, at(2, '10:00'), U));

// ---------- 五、约上：写进日历 ----------
const m1 = await book(A, at(2, '10:30'), U, '讨论引言的写法', 'https://example.test/draft');
let r = await row(m1);
eq([r.office, r.host_id, r.guest_id, r.minutes, r.item_id, r.cal_state, r.meeting_url], [true, D, A, 30, null, 'ok', 'https://vc.example.test/j/1']);
let ev = cal.events.get(r.cal_event_id);
eq([ev.s, ev.e], [sec(at(2, '10:30')), sec(at(2, '11:00'))]); eq(ev.who.length, 1, '成员是参会人');
ok(/ZZ-01[\s\S]*讨论引言的写法[\s\S]*https:\/\/example\.test\/draft[\s\S]*https:\/\/example\.test\/#\/tasks\/meet/.test(ev.body.description)); eq(ev.body.vchat.meeting_settings.auto_record, false);
await raises(/已经约了一次/, () => book(A, at(3, '10:00'), U));
await raises(/已经不空了/, () => book(B, at(2, '10:30'), null));
// 正则自己的日程不算忙：本人改时间时原来那一段仍在
await stale(); await refresh(A);
ok((await free(A)).includes(at(2, '10:30')), '本人的原时段可选'); ok(!(await free(B)).includes(at(2, '10:30')), '别人不行');
eq((await one("select count(*)::int c from dmeet_cal_busy where starts_at = $1", [at(2, '10:30')])).c, 0);
// 中心负责人自己在同一时刻另有一件事的，仍算忙
cal.events.set('own4', { s: ev.s, e: ev.e }); await stale(); await refresh(A);
eq((await one("select count(*)::int c from dmeet_cal_busy where starts_at = $1", [at(2, '10:30')])).c, 1); cal.events.delete('own4');

// ---------- 六、读得到什么 ----------
let v = (await run(A, 'select * from api.dmeet'))[0];
eq([v.unit_code, v.topic, v.can_move, v.can_rebook, v.title], ['ZZ-01', '讨论引言的写法', true, false, null]);
eq((await run(B, 'select * from api.dmeet')).length, 0, '别人的预约读不到');
v = (await run(D, 'select * from api.dmeet'))[0]; eq([v.guest_name, v.can_move, v.draft_url], ['虚构助理甲', false, 'https://example.test/draft']);
let td = await run(A, "select title from api.my_todo where kind = 'w_dmeet'"); eq(td.length, 1); assert.match(td[0].title, /^Office Hour：.*与虚构负责人，讨论引言的写法$/); n++;
eq((await run(A, 'select cal_ok_at, cal_error from api.office_state'))[0], { cal_ok_at: null, cal_error: null }, '成员读不到日历状态');
ok((await run(D, 'select * from api.office_state'))[0].cal_ok_at);

// ---------- 七、改时间、取消 ----------
await raises(/本人的预约/, () => move(B, m1, at(3, '10:00')));
await raises(/本人的预约/, () => cancel(B, m1));
await raises(/改时间/, () => run(A, 'select dmeet_rebook($1,$2)', [m1, at(3, '10:00')]));
const evId = (await row(m1)).cal_event_id;
await move(A, m1, at(3, '10:00')); r = await row(m1);
eq([new Date(r.starts_at).toISOString(), r.cal_state, r.cal_event_id], [at(3, '10:00'), 'ok', evId], '改的是同一条日程'); eq(cal.events.get(evId).s, sec(at(3, '10:00')));
await move(A, m1, at(3, '10:30')); eq(cal.events.get(evId).s, sec(at(3, '10:30')), '能改不止一次');
await cancel(A, m1); r = await row(m1); eq([r.status, r.cal_event_id, r.meeting_url, cal.events.has(evId)], ['cancelled', null, null, false]);
await raises(/办结或取消/, () => cancel(A, m1));
ok(cal.events.has('own1') && cal.events.has('own3'), '不是正则建的日程不碰');

// ---------- 八、飞书出错：预约照留，写明原因，再试 ----------
const m2id = await (async () => { cal.failNext = (m, p) => m === 'POST' && /events\?/.test(p); return book(A, at(3, '10:00'), U); })();
r = await row(m2id); eq([r.status, r.cal_state], ['booked', 'queued']); assert.match(r.cal_error, /190005/); n++;
eq((await run(A, 'select cal_state, cal_error from api.dmeet where id = $1', [m2id]))[0], { cal_state: 'queued', cal_error: null }, '原因只给中心负责人');
await officeWrite(deps); eq((await row(m2id)).cal_state, 'queued', '没到再试的时间');
ok((await one("select 1 x from due_job where kind = 'officeSync' and done_at is null")), '排了定时再试');
await due(); await officeWrite(deps); eq((await row(m2id)).cal_state, 'ok');
// 日历读不到：不给时段、不收预约，写给中心负责人看
cal.down = true; await stale(); await refresh(B); eq(await free(B), []); await raises(/读不到/, () => book(B, at(4, '10:00'), null));
assert.match((await run(D, 'select cal_error from api.office_state'))[0].cal_error, /网络不通/); n++;
// 日历不通时取消：预约先取消，日程以后删
await cancel(A, m2id); r = await row(m2id); eq([r.status, r.cal_state], ['cancelled', 'queued']); ok(r.cal_event_id);
cal.down = false; await due(); await officeWrite(deps); eq(cal.events.has(r.cal_event_id), false); await refresh(B); ok((await free(B)).length > 0, '恢复');
granted = false; await stale(); await refresh(B); eq(await free(B), [], '授权没了'); granted = true; await refresh(B);
// 过了 15 分钟没再读成的也不给
await q("update dmeet_cal set ok_at = now() - interval '16 minutes'"); eq(await free(B), []); await refresh(B);
// 写到一半改了时间：回来时版本对不上，再写一次
const m3 = await book(B, at(4, '10:00'), null); await q("update dmeet set cal_state='queued', cal_next_at=now() where id=$1", [m3]);
const [job] = await run(null, 'select * from office_cal_todo()'); eq((await run(null, 'select * from office_cal_todo()')).length, 0, '拿走的两分钟内不再给');
await run(B, 'select office_move($1,$2)', [m3, at(4, '10:30')]); await run(B, 'select office_move($1,$2)', [m3, at(4, '10:00')]);
await run(null, 'select office_cal_done($1,$2,$3,true,null,$4,null,$5,$6)', [m3, job.ver, 'upsert', job.event_id, sec(at(4, '10:30')), sec(at(4, '11:00'))]);
eq((await row(m3)).cal_state, 'queued'); await officeWrite(deps); r = await row(m3); eq([r.cal_state, cal.events.get(r.cal_event_id).s], ['ok', sec(at(4, '10:00'))]);

// ---------- 九、在飞书上改、删：对回来 ----------
const e3 = cal.events.get(r.cal_event_id); e3.s = sec(at(4, '16:00')); e3.e = sec(at(4, '16:45'));
await officeWatch(deps); r = await row(m3); eq([new Date(r.starts_at).toISOString(), r.minutes, r.cal_state, r.status], [at(4, '16:00'), 45, 'ok', 'booked']);
cal.down = true; await officeWatch(deps); eq((await row(m3)).status, 'booked', '读不到不当成取消'); cal.down = false;
cal.events.delete(r.cal_event_id); await officeWatch(deps); r = await row(m3); eq([r.status, r.close_note], ['cancelled', '在飞书日历上取消']);
ok(await book(B, at(4, '10:00'), null), '取消后能再约');

// 绕过函数直接插同一时刻的，唯一索引挡住（两个连接同时约的在 test/pg17/office-race.mjs）
await raises(/dmeet_host_start/, () => q("insert into dmeet(office,host_id,guest_id,starts_at,minutes,topic) select true,host_id,$1,starts_at,30,'虚构' from dmeet where guest_id = $2 and status = 'booked'", [A, B]));

// ---------- 十、中心负责人取消、办结；不算退组前的 1v1 ----------
const m4 = (await one("select id from dmeet where guest_id = $1 and status = 'booked'", [B])).id;
await raises(/写明原因/, () => run(D, "select dmeet_close($1,'cancelled',null)", [m4]));
await officeAround(deps, D, 'dmeet_close', () => run(D, "select dmeet_close($1,'cancelled','临时有会')", [m4])); r = await row(m4); eq([r.status, r.cal_event_id], ['cancelled', null], '日程一起删');
const m5 = await book(B, at(4, '10:00'), null);
clock = { today: bj(new Date(+mon + 4 * DAY)), now: at(4, '10:40') };
await raises(/已经开始/, () => run(B, 'select office_move($1,$2)', [m5, at(7, '10:00')])); await raises(/已经开始/, () => run(B, 'select office_cancel($1)', [m5]));
await run(D, "select dmeet_close($1,'done',null)", [m5]); ok(cal.events.has((await row(m5)).cal_event_id), '办结的日程留着');
const src = (await one("select pg_get_functiondef('center_talk_on(center_decision)'::regprocedure) d")).d; ok(/not m\.office/.test(src), 'Office Hour 不算退组前的 1v1');

// ---------- 十一、约多久：RA 30 分钟，Researcher、Rising Star 60 分钟 ----------
clock = { today: bj(mon), now: mon.toISOString() }; cal.events.clear();
await q("delete from dmeet where office"); await stale(); await refresh(A);
const day = (fs, d) => fs.filter((x) => bj(new Date(x)) === bj(new Date(at(d, '12:00')))).map((x) => new Date(+new Date(x) + 8 * 36e5).toISOString().slice(11, 16));
const mins = async (u) => (await run(u, 'select minutes from api.office_state'))[0].minutes;
eq([await mins(A), await mins(R), await mins(S), await mins(I), await mins(P1)], [30, 60, 60, null, null]);
eq([day(await free(A), 2), day(await free(R), 2), day(await free(S), 2)], [['10:00', '10:30', '11:00', '11:30'], ['10:00', '10:30', '11:00'], ['10:00', '10:30', '11:00']], '都是半小时一格，整场在时段里');
// 挨着的两段算一段；不挨着的不算；不足一小时的只给 RA
await run(D, 'select dmeet_set_slots($1::text::jsonb)', [JSON.stringify([{ dow: 3, start: 600, end: 660 }, { dow: 3, start: 660, end: 720 }, { dow: 4, start: 600, end: 630 }, { dow: 4, start: 660, end: 690 }])]);
eq([day(await free(R), 2), day(await free(R), 3), day(await free(A), 3)], [['10:00', '10:30', '11:00'], [], ['10:00', '11:00']]);
await raises(/已经不空了/, () => book(R, at(3, '10:00'), U2));
const h1 = await book(R, at(2, '10:30'), U2); r = await row(h1);
eq([r.minutes, cal.events.get(r.cal_event_id).e - cal.events.get(r.cal_event_id).s], [60, 3600], '跨两段的一小时；日历上也是一小时');
eq((await run(R, 'select minutes from api.dmeet where id = $1', [h1]))[0].minutes, 60);
// 半小时与一小时互相挡
eq(day(await free(A), 2), ['10:00', '11:30']); for (const t of ['10:30', '11:00']) await raises(/已经不空了/, () => book(A, at(2, t), U));
const h2 = await book(A, at(2, '10:00'), U); eq((await row(h2)).minutes, 30);
eq([await free(S)].flat().filter((x) => bj(new Date(x)) === bj(new Date(at(2, '12:00')))), [], '只剩半小时的空，一小时的约不进');
await raises(/已经不空了/, () => book(S, at(2, '11:30'), null)); await raises(/已经不空了/, () => book(S, at(2, '10:00'), null));
await raises(/已经不空了/, () => move(R, h1, at(2, '10:00')));
await cancel(A, h2); await move(R, h1, at(2, '10:00')); eq([(await row(h1)).minutes, cal.events.get((await row(h1)).cal_event_id).e], [60, sec(at(2, '11:00'))], '改时间不改长短');
// 级别升了：已约的长短不变，改时间照原来的；下一次按新级别
const h3 = await book(B, at(2, '11:00'), null); await q("update person set rank = 'researcher' where user_id = $1", [B]);
ok((await free(B)).includes(at(2, '11:30')), '按已约的半小时给时段'); await move(B, h3, at(2, '11:30')); eq((await row(h3)).minutes, 30); await q("update person set rank = 'assistant' where user_id = $1", [B]);
// 长短只由库里定：没有哪个能调的函数收这个参数；改参数只影响以后的
eq((await q("select pg_get_function_identity_arguments(oid) a from pg_proc where proname in ('office_book','office_move') order by proname")).map((x) => x.a), ['p_start text, p_unit uuid, p_topic text, p_draft text', 'p_meet uuid, p_start text']);
const src2 = readFileSync('worker/src/index.ts', 'utf8'); ok(/office_book: \[\['start', 'text'\], \['unit', 'uuid'\], \['topic', 'text'\], \['draft', 'text'\]\],/.test(src2));
await q("update path_param set value = '45' where key = 'office_minutes_ra'"); eq([await mins(A), (await row(h3)).minutes], [45, 30]); await q("update path_param set value = '30' where key = 'office_minutes_ra'");
const dep = await one("select prosecdef from pg_proc where proname = 'office_cal_todo'"); ok(dep.prosecdef);
for (const f of ["office_cal_todo()", "office_cal_target()", "office_cal_watch()"]) await raises(/当前角色不能执行此操作/, () => run(A, `select * from ${f}`));
await db.exec(readFileSync('supabase/migrations/0775_office_hour.sql', 'utf8')); n++; await db.exec(readFileSync('supabase/migrations/0784_office_cal_grant.sql', 'utf8')); n++;   // 可重跑
console.log(`office-hour: ${n} 项通过`);
