// 会议简化（0779）。只用虚构数据。核对：
//   一、升级：以前开过、一直没办结的报告补记为已讨论，记在开会那一期，不发币，不动旧质疑；没开成的不动；0779 可以重跑
//   二、签到平均分到各份，不分到自己的报告；分好的不因别人签到而变；报告撤下、新加只动受影响的人；会过了不再改分
//   三、没有报告申请也照常开
//   四、签到到当天 24 点；次日收口，报告记为已讨论，币只发一次，不发散会通知；录音同步照旧；同一天第二场不被挡住
//   五、meeting_list、meeting_page：各看各的，一场一行；签到码只给主持；名单每人看得到（真并发见 test/pg17/speaker-race.mjs）
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort(), sqlOf = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
const M = files.find((f) => f.startsWith('0779_'));
for (const f of files.filter((x) => x < M)) await db.exec(sqlOf(f));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, today = '2026-12-22', now = '2026-12-22T10:00:00+08';
const eq = (a, b, ...m) => { assert.deepEqual(a, b, ...m); n++; };
const ok = (a, m) => { assert.ok(a, m); n++; };
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today, now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, fn) => { let e = null; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当报错：${re}`); assert.match(e.message, re); n++; };
const at = (d, t) => { today = d; now = `${d}T${t}+08`; };
const user = async (name, role) => { const id = (await one(role ? 'insert into app_user(name,role) values($1,$2) returning id' : 'insert into app_user(name) values($1) returning id', role ? [name, role] : [name])).id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const O = await user('虚构组织'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙'), D = await user('虚构主任', 'director');
const P = []; for (let i = 1; i <= 8; i++) P.push(await user('虚构听众' + i));
for (const s of ['med', 'cog', 'fin']) await q('insert into seminar_organizer(seminar,user_id) values ($1,$2)', [s, O]);
await q("update seminar set chat_id = 'demo-chat' where code = 'med'").catch(() => {});
await q("update path_param set value = to_jsonb('2026-12-01T00:00:00+08'::timestamptz) where key in ('schedule_live_from','agenda_from')");
await q("update coin_task_setting set since = '2026-12-01'");
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-M','虚构课题',$1,'big',true,false,'project') returning id", [O])).id;
let k = 0;
const unit = async (owner) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$1,$2,'paper',$3,true,false,'project') returning id", [`DEMO-M-${++k}`, owner, topic])).id;
const snap = async (u, owner, per, seq = 1) => { const id = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by,submitted_at) values($1,$2,$3,'https://demo.feishu.cn/docx/DemoMeetDoc',$4,'2026-11-01') returning id", [u, per, seq, owner])).id; await q('insert into snapshot_author(snapshot_id,user_id) values($1,$2)', [id, owner]); return id; };
const sess = async (sem, on, t = '20:00', more = {}) => (await one("insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,cfp_sent_at,status) values('seminar',$1,$2,$3,$4,'2026-12-01',$5) returning id", [sem, on, `${on}T${t}:00+08`, `${on}T06:00:00+08`, more.status ?? 'scheduled'])).id;
const pitch = async (sn, sem, s, fmt = 'oral', status = 'accepted') => (await one('insert into snapshot_pitch(snapshot_id,seminar,status,session_id,format,decided_at) values($1,$2,$3,$4,$5,clock_timestamp()) returning id', [sn, sem, status, s, fmt])).id;
const tick = () => call(null, 'select meeting_schedule_tick()');
const coins = async (p) => (await one("select count(*)::int c, coalesce(sum(amount),0)::int s from coin_task_award where source_key = $1 and code in ('oral','poster')", [p]));
const st = async (p) => one("select status, backfilled, closed_by, to_char(closed_at at time zone 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS') as at from snapshot_pitch where id = $1", [p]);
const evOf = async (s) => (await one('select event_id from meeting_session where id = $1', [s])).event_id;
const page = async (u, s) => (await call(u, 'select * from api.meeting_page where id = $1', [s]))[0];
const list = (u) => call(u, 'select * from api.meeting_list');
const sign = async (u, ev) => call(u, 'select check_in($1)', [(await one('select code from attend_event where id = $1', [ev])).code]);
const spk = async (s) => Object.fromEntries((await q('select user_id, pitch_id from meeting_speaker where session_id = $1', [s])).map((r) => [r.user_id, r.pitch_id]));
const cnt = (m, ids) => ids.map((p) => Object.values(m).filter((x) => x === p).length);

// ---------- 一、升级 ----------
const UH = await unit(A), H0 = await snap(UH, A, '2026-11-23'), H1 = await snap(UH, A, '2026-12-07', 2), HS = await sess('med', '2026-12-18'), HX = await sess('med', '2026-12-11', '20:00', { status: 'missed' });
const HE = (await one("insert into attend_event(kind,seminar,held_on,recorded_by,started_at,ended_at) values('seminar','med','2026-12-18',$1,'2026-12-18T20:00+08','2026-12-18T22:00+08') returning id", [O])).id;
const h1 = await pitch(H1, 'med', HS);
await q("update meeting_session set event_id = $1, status = 'done' where id = $2", [HE, HS]);
const UM = await unit(B), hx = await pitch(await snap(UM, B, '2026-12-07'), 'cog', null);   // 没开成过，也没排期
const hq = (await one("insert into query(project_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by,recorded_at) values($1,$2,'2026-11-23','ju','虚构旧提问',$3,'open',$3,'2026-11-01') returning id", [UH, h1, O])).id;
await q("insert into query_member(query_id,user_id,from_period) values($1,$2,'2026-11-23')", [hq, A]);
for (const f of files.filter((x) => x >= M)) await db.exec(sqlOf(f));
eq(await st(h1), { status: 'closed', backfilled: true, closed_by: null, at: '2026-12-18 23:59:59' }, '旧报告补记在开会当天');
eq((await st(hx)).status, 'accepted', '没开过的不动');
eq((await one('select status from query where id = $1', [hq])).status, 'open', '旧质疑不动');
await call(null, 'select coin_task_tick()');
eq(await coins(h1), { c: 0, s: 0 }, '补记的不发币');
ok((await one("select discussed from unit_period_parts($1,'2026-12-07')", [UH])).discussed, '算在开会那一期的推进里');
await db.exec(sqlOf(M));
eq((await st(h1)).at, '2026-12-18 23:59:59', '可以重跑');

// ---------- 三、没有报告申请也照常开 ----------
at('2027-01-07', '10:00:00');
const E0 = await sess('fin', '2027-01-07');
await tick();
eq((await one('select status from meeting_session where id = $1', [E0])).status, 'scheduled', '过了截止没有申请，不取消');
await raises(/照常开/, () => call(D, 'select set_auto_cancel_empty_seminar(true)'));
await call(D, 'select set_auto_cancel_empty_seminar(false)');

// ---------- 二、平均分 ----------
const S = await sess('med', '2027-01-07'), per = '2027-01-04';
const UA = await unit(A), UB = await unit(B), UC = await unit(C), sa = await snap(UA, A, per), sb = await snap(UB, B, per), sc = await snap(UC, C, per);
const pa = await pitch(sa, 'med', S), pb = await pitch(sb, 'med', S), pc = await pitch(sc, 'med', S, 'poster', 'pending');
{ const x = (await list(A)).find((r) => r.id === S), g0 = await page(O, S);
  eq([x.state, x.reports, x.href], ['next', 2, `#/meeting/${S}`]); eq(g0.agenda.map((r) => [r.pitch_id, r.status, r.speakers, r.discuss]), [[pa, 'accepted', [], 0], [pb, 'accepted', [], 0], [pc, 'pending', [], 0]], '待定的列在最后'); }
at('2027-01-07', '20:00:00'); await tick();
const ev = await evOf(S); ok(ev, '到点自动开会'); ok(await evOf(E0), '没有报告的也开');
eq((await one("select to_char(code_until at time zone 'Asia/Shanghai','MM-DD HH24:MI') t from attend_event where id = $1", [ev])).t, '01-08 00:00', '签到码到 24 点');
await sign(A, ev); await sign(B, ev);
let m = await spk(S); eq([m[A], m[B]], [pb, pa], '不分到自己的报告');
for (const u of P.slice(0, 5)) { const was = await spk(S); await sign(u, ev); const nowm = await spk(S); for (const w in was) assert.equal(nowm[w], was[w]); const c = cnt(nowm, [pa, pb]); assert.ok(Math.abs(c[0] - c[1]) <= 1, c.join()); n++; }
await sign(P[0], ev); eq(Object.keys(await spk(S)).length, 7, '重复签到不重复分');
// 会上新接收一份：只从多的挪
m = await spk(S); await call(O, "select decide_pitch($1,true,null,'poster')", [pc]);
let m2 = await spk(S), c2 = cnt(m2, [pa, pb, pc]);
eq(c2.sort(), [2, 2, 3]); eq(Object.keys(m2).filter((u) => m2[u] !== m[u]).every((u) => m2[u] === pc), true, '挪动的人都去了新的一份');
await sign(C, ev); m2 = await spk(S); ok(m2[C] !== pc);
// 撤下一份：只重分原来在那一份的
await q("update snapshot_pitch set status = 'declined' where id = $1", [pb]);
let m3 = await spk(S);
eq(Object.keys(m2).filter((u) => m2[u] !== pb).every((u) => m3[u] === m2[u]), true, '没受影响的不动');
eq(cnt(m3, [pb]), [0]); eq(Object.keys(m3).length, 8, '都重新分到');
await q("update snapshot_pitch set status = 'accepted', session_id = $2 where id = $1", [pb, S]);
let c4 = cnt(await spk(S), [pa, pb, pc]); eq(Math.max(...c4) - Math.min(...c4) <= 1, true, c4.join());
ok(!(await spk(S))[O], '没签到的不分');

// ---------- 调整先后 ----------
{ const ord = async () => (await page(O, S)).agenda.filter((x) => x.status !== 'pending').map((x) => x.pitch_id), put = (u, ids) => call(u, 'select order_session_pitches($1,$2::uuid[])', [S, ids]);
  const was = await ord(), who = await spk(S), to = [...was].reverse();
  for (const u of [A, P[0], C]) await raises(/由主持人或中心负责人/, () => put(u, to)); await raises(/由主持人或中心负责人/, () => put(null, to));
  await raises(/有变动/, () => put(O, to.slice(1))); await raises(/有变动/, () => put(O, [...to, to[0]])); await raises(/有变动/, () => put(O, [to[0], to[0], to[1]])); await raises(/有变动/, () => put(O, null));
  await put(O, to); eq(await ord(), to, '会中能调'); eq(await spk(S), who, '调先后不动发言');
  eq((await q('select pitch_id from session_agenda($1) order by ord', [S])).map((x) => x.pitch_id), to, '群里的议程同一个先后');
  await q("update snapshot_pitch set status = 'accepted' where id = $1", [to[0]]); eq(await ord(), to);
  const mid = [to[1], to[0], to[2]]; await put(D, mid); eq(await ord(), mid, '中心负责人能调');
  const ux = await unit(A), late = await pitch(await snap(ux, A, per), 'med', S); eq(await ord(), [...mid, late], '新接收的排在最后'); await q('delete from snapshot_pitch where id = $1', [late]); eq(await ord(), mid);
  await raises(/permission denied/, () => call(O, 'select * from meeting_order'));
  await q('update app_user set feishu_avatar_url = $2 where id = $1', [P[0], 'https://example.test/a.png']); const xs = (await page(A, S)).agenda.flatMap((x) => x.speakers); eq([xs.find((x) => x.id === P[0]).avatar, xs.find((x) => x.id === P[1]).avatar], ['https://example.test/a.png', null], '头像');
}

// ---------- 五、页面 ----------
await q("insert into query_draft(pitch_id,axis,body,source,speaker,event_id) values($1,'ju','虚构录音意见','transcript','虚构发言人',$2), ($1,'ju','虚构删掉的','transcript','虚构发言人',$2)", [pa, ev]);
await q("update query_draft set status = 'dropped' where body = '虚构删掉的'");
const g = await page(P[0], S), go = await page(O, S), mm = await spk(S);
eq([g.state, g.kind, g.reports, g.signed, g.minutes, g.my_signed, g.my_speak, g.can_run, g.event_id], ['live', 'seminar', 3, 8, null, true, mm[P[0]], false, ev]);
eq([g.code, /^\d{4}$/.test(go.code), go.can_run, go.my_signed, go.my_speak], [null, true, true, false, null], '签到码只给主持');
eq(g.agenda.map((x) => x.pitch_id).sort(), [pa, pb, pc].sort());
for (const x of g.agenda) { eq(x.discuss, x.speakers.length * 2); eq(x.speakers.map((y) => y.id).sort(), Object.keys(mm).filter((u) => mm[u] === x.pitch_id).sort(), '人人看得到名单'); }
const ga = g.agenda.find((x) => x.pitch_id === pa); eq([ga.reporter, ga.talk, ga.status, ga.snapshot_id, ga.unit_code], ['虚构甲', 10, 'accepted', sa, (await one('select code from project where id = $1', [UA])).code]);
eq(g.notes, [{ pitch_id: pa, body: '虚构录音意见', speaker: '虚构发言人' }]);
eq(g.roll.length, 8); ok(g.roll.includes('虚构甲'));
await q("update path_param set value = '3' where key = 'seminar_speaker_minutes'"); eq((await page(A, S)).agenda[0].discuss % 3, 0); await q("update path_param set value = '2' where key = 'seminar_speaker_minutes'");
// 重复的场次只列一行
const dup = await sess('cog', '2027-01-14', '20:00', { status: 'cancelled' }), live = await sess('cog', '2027-01-14', '19:00'), gone = await sess('cog', '2027-01-21', '20:00', { status: 'cancelled' });
const la = await list(A), ids = la.map((x) => x.id);
eq([ids.includes(dup), ids.includes(live), la.find((x) => x.id === gone)?.state, new Set(ids).size === ids.length], [false, true, 'cancelled', true]);
eq(la.filter((x) => x.id === HX).length, 1);
// 面谈、财务会各看各的
const dm = (await one("insert into dmeet(host_id,guest_id,starts_at,minutes,status,office,topic,held_on) values($1,$2,'2027-01-08T10:00+08',30,'booked',true,'虚构话题','2027-01-08') returning id", [D, A]).catch((e) => { throw e; })).id;
const fm = (await one("insert into meeting_session(kind,held_on,starts_at,minutes,status) values('finance','2027-01-09','2027-01-09T10:00+08',60,'scheduled') returning id")).id;
const see = async (u) => { const l = await list(u); return [l.some((x) => x.id === dm), l.some((x) => x.id === fm)]; };
eq([await see(A), await see(B), await see(D)], [[true, false], [false, false], [true, true]]);
eq((await list(A)).find((x) => x.id === dm).title, 'Office Hour：虚构主任 · 虚构话题');
eq((await call(null, 'select * from api.meeting_list')).length, 0, '没登录看不到'); eq((await call(null, 'select * from api.meeting_page')).length, 0);
await raises(/permission denied/, () => call(A, 'select * from meeting_speaker')); await raises(/permission denied/, () => call(A, 'select meeting_assign($1)', [S]));

// ---------- 四、不设结束 ----------
const out = async () => (await one("select count(*)::int c from feishu_outbox where payload::text like '%散会%'")).c, o0 = await out();
await q("insert into query_draft(pitch_id,axis,body,source,author_id) values($1,'ti','虚构会上写的','card',$2)", [pa, B]);
at('2027-01-07', '23:50:00'); await tick();
eq((await one('select ended_at from attend_event where id = $1', [ev])).ended_at, null, '超过时长不散会');
await sign(P[6], ev); ok((await spk(S))[P[6]], '晚到照样签到、照样分');
eq((await st(pa)).status, 'accepted');
at('2027-01-08', '00:01:00'); await tick();
eq((await one("select (ended_at is not null) e, (select status from meeting_session where id = $2) s from attend_event where id = $1", [ev, S])), { e: true, s: 'done' });
eq(await st(pa), { status: 'closed', backfilled: false, closed_by: null, at: '2027-01-07 23:59:59' });
eq((await one("select status from query where body = '虚构会上写的'")).status, 'open', '会上写的照旧记入');
await call(null, 'select meeting_live_tick()'); eq(await out(), o0, '不发散会通知');
await call(null, 'select coin_task_tick()'); eq(await coins(pa), { c: 1, s: 40 }); eq(await coins(pc), { c: 1, s: 20 });
await tick(); await call(null, 'select coin_task_tick()'); eq(await coins(pa), { c: 1, s: 40 }, '不重复发');
eq((await page(A, S)).state, 'past'); await raises(/已经开完/, () => call(O, 'select order_session_pitches($1,$2::uuid[])', [S, [pa, pb, pc]])); const before = await spk(S);
await raises(/签到码不对|散会/, () => sign(P[7], ev));
await q("update app_user set feishu_union_id = 'demo-late' where id = $1", [P[7]]);
await call(null, "select meeting_sync_save($1, array['demo-late'], null, null)", [ev]);
eq([(await page(A, S)).signed, await spk(S)], [10, before], '会后同步补上名单，不再改分');
await q("update attend_event set zoom_id = '123456789', ended_at = now() - interval '2 hours' where id = $1", [ev]);
ok((await call(null, 'select event_id from transcript_todo()')).some((x) => x.event_id === ev), '录音照旧取');
// 旧接口手动办结、手动散会还能用，次日不重复
const S2 = await sess('med', '2027-01-14'), sa2 = await snap(UA, A, '2027-01-04', 2).catch(() => sa), p2 = await pitch(sa2, 'med', S2), p3 = await pitch(sb, 'med', S2);
at('2027-01-14', '20:00:00'); await tick(); const e2 = await evOf(S2);
await call(O, 'select close_pitch($1)', [p2]); eq((await st(p2)).closed_by, O);
await call(O, 'select end_meeting($1)', [e2]); await call(null, 'select coin_task_tick()'); await tick();
eq((await st(p3)).status, 'accepted', '当天散会的，报告也等到次日');
at('2027-01-15', '00:01:00'); await tick(); await call(null, 'select coin_task_tick()');
eq([(await st(p3)).status, await coins(p2), await coins(p3)], ['closed', { c: 1, s: 40 }, { c: 1, s: 40 }]);
// 同一天两场：前一场过了时长，后一场照常开
const T1 = await sess('cog', '2027-01-20', '09:00'), T2 = await sess('cog', '2027-01-20', '19:00');
at('2027-01-20', '09:00:00'); await tick(); const t1 = await evOf(T1); ok(t1);
at('2027-01-20', '19:00:00'); await tick(); const t2 = await evOf(T2);
ok(t2 && t2 !== t1); eq((await one('select status from meeting_session where id = $1', [T1])).status, 'done');
// 时间没定的讲座也给一个开始时间，列表好排
const L0 = (await one("insert into meeting_session(kind,held_on,minutes) values('lecture','2027-02-07',120) returning id")).id;
ok((await list(A)).every((x) => x.starts_at)); eq((await page(A, L0)).title, '周日讲座');
// 讲座也不自动结束
const L = (await one("insert into meeting_session(kind,held_on,starts_at,minutes,theme,speaker_name) values('lecture','2027-01-24','2027-01-24T10:00+08',120,'虚构讲座','虚构讲者') returning id")).id;
at('2027-01-24', '10:00:00'); await tick(); at('2027-01-24', '22:00:00'); await tick();
const lp = await page(A, L); eq([lp.state, lp.title, lp.host, lp.minutes, lp.reports, lp.agenda], ['live', '虚构讲座', '虚构讲者', 120, null, []]);
at('2027-01-25', '00:01:00'); await tick(); eq((await page(A, L)).state, 'past');
// ---------- 晚到的人都轮得到 ----------
{ at('2027-01-15', '20:00:00'); const L = await sess('cog', '2027-01-15'), own = [], ps = [], X = []; for (let i = 0; i < 4; i++) { own.push(await user('虚构报告人' + i)); ps.push(await pitch(await snap(await unit(own[i]), own[i], per), 'cog', L)); }
  for (let i = 0; i < 14; i++) X.push(await user('虚构晚到' + i)); await tick(); const e = await evOf(L), set = (pos) => call(O, 'select deck_set($1,$2)', [e, JSON.stringify(pos)]), order = async () => (await page(O, L)).agenda.map((x) => x.pitch_id);
  const queue = async (p) => (await page(O, L)).agenda.find((x) => x.pitch_id === p).speakers.map((x) => x.id), put = (ids) => call(O, 'select order_session_pitches($1,$2::uuid[])', [L, ids]);
  for (const x of X.slice(0, 8)) await sign(x, e); eq(cnt(await spk(L), ps), [2, 2, 2, 2]); eq(await order(), ps);
  // 中途：讨论到第二份，第一份不再进人；新来的排在当前这份最后，正在说的不变
  const q2 = await queue(ps[1]); await set({ key: 'queries:' + ps[1], speaker: { id: q2[1], name: '虚构', n: 1 } });
  const was = await spk(L); for (const x of X.slice(8, 11)) await sign(x, e); let nw = await spk(L); eq(cnt(nw, ps), [2, 3, 3, 3], '只分给没讨论完的'); for (const u in was) assert.equal(nw[u], was[u]);
  eq((await queue(ps[1])).slice(0, 2), q2, '排在说过的人后面'); eq((await page(O, L)).agenda[1].speakers.map((x) => x.spoke), [false, true, false], '翻到谁记谁发言了');
  // 停在签到页：仍按翻过的那一份算；往回翻不改分配
  await set({ key: 'signin', timer: { pitch: ps[2], at: 1 } }); eq(await spk(L), nw, '往回翻不动名单'); await sign(X[11], e); nw = await spk(L); eq(nw[X[11]], ps[2]);
  // 会中调序：没讨论的不能移到当前这份前面，当前这份也不能往后移；后面的可以互换
  await set({ key: 'pages:' + ps[1], page: 1 }); eq(await spk(L), nw);
  await raises(/不能移到正在进行/, () => put([ps[0], ps[2], ps[1], ps[3]])); await raises(/不能移到正在进行/, () => put([ps[3], ps[0], ps[1], ps[2]])); await put([ps[0], ps[1], ps[3], ps[2]]); eq(await order(), [ps[0], ps[1], ps[3], ps[2]]); eq(await spk(L), nw, '调序不动名单');
  await set({ key: 'pages:' + ps[3], page: 1 }); await sign(X[12], e); eq((await spk(L))[X[12]], ps[3], '按调过的先后算：剩下第三、第四份里人少的');
  // 会中新接收的 10 分钟报告排最后，不插到前面；说过的人不挪过去
  await q('update meeting_speaker set spoke_at = now() where session_id = $1 and pitch_id = any($2)', [L, [ps[0], ps[1]]]); const b4 = await spk(L), extra = await user('虚构加报'), late = await pitch(await snap(await unit(extra), extra, per), 'cog', L);
  eq(await order(), [ps[0], ps[1], ps[3], ps[2], late]); const af = await spk(L), mv = Object.keys(af).filter((u) => af[u] !== b4[u]); ok(mv.length > 0 && mv.every((u) => af[u] === late && [ps[2], ps[3]].includes(b4[u])), '只挪还没发言的'); await q("update snapshot_pitch set status = 'declined' where id = $1", [late]);
  // 最后一份：都进最后一份；最后一份是自己的，分到前面最近的一份，不漏记，看得到没发言
  await set({ key: 'queries:' + ps[2], speaker: { id: (await queue(ps[2]))[0], name: '虚构', n: 0 } }); await sign(X[13], e); eq((await spk(L))[X[13]], ps[2]); eq((await queue(ps[2])).at(-1), X[13]);
  await sign(own[2], e); eq((await spk(L))[own[2]], ps[3], '只剩自己的报告'); eq((await page(O, L)).agenda.find((x) => x.pitch_id === ps[3]).speakers.at(-1), { id: own[2], name: '虚构报告人2', spoke: false, avatar: null });
  await q("update snapshot_pitch set status = 'closed' where id = any($1)", [ps]); await sign(own[1], e); eq((await spk(L))[own[1]], ps[2], '全部讨论完也记到最后一份');
  eq(Object.keys(await spk(L)).length, 16, '签到的一个不漏');
}
console.log(`meeting-simple: ${n} 项通过`);
