// 报告申请按场次算（0777）：研讨会每周一场、一期两场，报告过的研究单元下一场还能申请。只用虚构数据。核对：
//   一、升级：以前的报告申请一条不变（除 once_key），不写改动记录；以前的重复不挡升级、照常办理；0777 可以重跑
//   二、同一份阶段稿两场各交一次；同一场重复的被拒；唯一索引挡得住绕过检查的重复（真并发见 test/pg17/pitch-race.mjs）
//   三、阶段稿页提交：挂到下一场能申请的；已有还没开的、都不能申请的，写明原因；本期没有了挂下一期
//   四、未接收、已办结都不影响另一场；没挂场次就不接收的记下是哪一场
//   五、对话框按这一场判断，写明在哪一场报告过；有两个研究单元的，交了一个入口仍在
//   六、同一期报告两次：每份报告各记一次币，重跑不重发；上期的提问只结清一次；推进统计不变；前一场的记录不动
//   七、场次取消：改挂时跳过已有报告申请的那一场，不会算到同一场
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort(), sqlOf = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
const M777 = files.find((f) => f.startsWith('0777_'));
for (const f of files.filter((x) => x < M777)) await db.exec(sqlOf(f));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, today = '2026-11-25', now = '2026-11-25T10:00:00+08';
const eq = (a, b, ...m) => { assert.deepEqual(a, b, ...m); n++; };
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today, now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, fn) => { let e = null; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当报错：${re}`); assert.match(e.message, re); n++; };
const at = (d, t) => { today = d; now = `${d}T${t}+08`; };
const user = async (name) => { const id = (await one('insert into app_user(name) values($1) returning id', [name])).id; await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id; };
const O = await user('虚构组织'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙');
await q("update app_user set feishu_open_id = 'demo-c' where id = $1", [C]);   // 收得到通知
await q("insert into seminar_organizer(seminar,user_id) values ('med',$1),('cog',$1),('fin',$1)", [O]);
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key in ('schedule_live_from','agenda_from')");
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-E','虚构课题',$1,'big',true,false,'project') returning id", [O])).id;
let k = 0;
const unit = async (owner) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$1,$2,'paper',$3,true,false,'project') returning id", [`DEMO-E-${++k}`, owner, topic])).id;
const snap = async (u, owner, per, seq, title = null) => {
  const id = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by,title) values($1,$2,$3,'https://demo.feishu.cn/docx/DemoEachDoc',$4,$5) returning id", [u, per, seq, owner, title])).id;
  await q('insert into snapshot_author(snapshot_id,user_id) values($1,$2)', [id, owner]); return id;
};
const sess = async (sem, on, t = '20:00') => (await one("insert into meeting_session(kind,seminar,held_on,starts_at,cfp_until,cfp_sent_at) values('seminar',$1,$2,$3,$4,'2026-11-20T10:00:00+08') returning id", [sem, on, `${on}T${t}:00+08`, `${on}T18:00:00+08`])).id;
const submit = (u, s, sn) => val(u, 'select apply_submit($1,$2)', [s, sn]);
const page = (u, sn, ...sem) => val(u, 'select pitch_snapshot($1,$2)', [sn, sem]);
const decide = (p, ok, fmt = 'oral') => call(O, 'select decide_pitch($1,$2,null,$3)', [p, ok, fmt]);
const pit = (id) => one('select status, session_id, meeting_id, format, target_period::text as target from snapshot_pitch where id = $1', [id]);
const at_ = async (p) => (await one('select pitch_session($1) s', [p])).s;
const tick = () => call(null, 'select meeting_schedule_tick()');
const eventOf = async (s) => (await one('select event_id from meeting_session where id = $1', [s])).event_id;
const info = async (u, sem, s) => (await val(u, 'select apply_info($1,$2)', [sem, s])).snapshots;

// ---------- 一、升级 ----------
const UL = await unit(O), L1 = await snap(UL, O, '2026-11-09', 1), L2 = await snap(UL, O, '2026-11-09', 2, '虚构综述');
const SL = await sess('med', '2026-11-12');
await q("update meeting_session set status = 'done' where id = $1", [SL]);
const old = async (sn, sem, status, s = null) => (await one('insert into snapshot_pitch(snapshot_id,seminar,status,session_id) values($1,$2,$3,$4) returning id', [sn, sem, status, s])).id;
const l1 = await old(L1, 'med', 'closed', SL), l2 = await old(L2, 'med', 'accepted', SL), l3 = await old(L1, 'cog', 'declined'), l4 = await old(L1, 'fin', 'closed');
await q('update snapshot_pitch set session_id = $1 where id = $2', [SL, l2]);   // 两份稿件并到一个研究单元，都在这一场
const rows = async () => (await q('select to_jsonb(x) - $1::text as r from snapshot_pitch x order by id', ['once_key'])).map((r) => r.r);
const before = await rows(), logs = async () => (await one('select count(*)::int c from audit_log')).c, log0 = await logs();
await db.exec(sqlOf(M777));
eq(await rows(), before, '以前的报告申请不变'); eq(await logs(), log0, '回填不写改动记录');
const keys = async () => (await q('select id, once_key from snapshot_pitch order by id')).map((r) => [r.id, r.once_key]);
const k0 = await keys(); await db.exec(sqlOf(M777));
eq(await keys(), k0, '可以重跑'); eq(await rows(), before); eq(await logs(), log0);
const keyOf = Object.fromEntries(k0);
eq([keyOf[l1], keyOf[l2], keyOf[l3], keyOf[l4]], [`s:${SL}:${UL}`, null, null, null], '以前的重复只有一条占着这一场，没有场次的不占');
await call(O, 'select close_pitch($1)', [l2]);   // 以前重复的那一条照常办结
eq((await pit(l2)).status, 'closed');
for (const f of files.filter((x) => x > M777)) await db.exec(sqlOf(f));

// ---------- 二、一期两场：11-26、12-03 同属 11-23 起的一期 ----------
const S1 = await sess('med', '2026-11-26'), S2 = await sess('med', '2026-12-03');
const UA = await unit(A), A0 = await snap(UA, A, '2026-11-09', 1), A1 = await snap(UA, A, '2026-11-23', 2);
const p1 = await submit(A, S1, A1);
await raises(/这份阶段稿已经提交过这一场的报告申请/, () => submit(A, S1, A1));
await raises(/另一期阶段稿提交过/, () => submit(A, S1, A0));
await raises(/snapshot_pitch_once/, () => q("insert into snapshot_pitch(snapshot_id,seminar,session_id) values($1,'med',$2)", [A1, S1]));                              // 绕过检查也挡得住
await raises(/snapshot_pitch_once/, () => q("insert into snapshot_pitch(snapshot_id,seminar,session_id,target_period) values($1,'med',$2,'2026-11-23')", [A0, S1]));   // 另一期的阶段稿也算
// 对话框：这一场标已提交，另一场可以选
eq((await info(A, 'med', S1)).map((s) => [s.seq, s.applied, s.early]), [[2, 'pending', false], [1, null, true]]);
let i2 = (await info(A, 'med', S2)).find((s) => s.id === A1);
eq([i2.applied, i2.early, i2.others], [null, false, [{ at: '11月26日（周四）20:00', status: 'pending' }]]);

// ---------- 三、阶段稿页提交：已有一份还没开的，写明是哪一场 ----------
await raises(/已有一份还没开的报告申请（11月26日（周四）20:00 那一场，待组织者决定）/, () => page(A, A1, 'med'));
await decide(p1, true);
await raises(/11月26日（周四）20:00 那一场，已接收/, () => page(A, A1, 'med'));

// ---------- 六、第一场：办结，留下提问；上一期的提问结清 ----------
await q("update coin_task_setting set since = now() - interval '1 day'");
const oldp = await old(A0, 'med', 'closed');
const oq = (await one("insert into query(project_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by) values($1,$2,'2026-11-09','ju','虚构旧提问',$3,'open',$3) returning id", [UA, oldp, O])).id;
await q("insert into query_member(query_id,user_id,from_period) values($1,$2,'2026-11-09')", [oq, A]);
at('2026-11-26', '20:00:00'); await tick();
const E1 = await eventOf(S1);
await call(O, "select add_query($1,'li','虚构提问一',$2,null)", [p1, B]);
await call(A, "select material_save($1,'DemoFileTok01','虚构材料.pdf','pdf',1000)", [p1]);
eq(await val(O, 'select close_pitch($1)', [p1]), 1);
const awards = async () => (await q("select code, source_key, amount::float a from coin_task_award where user_id = $1 and code in ('oral','poster','respond') order by code, source_key", [A])).map((r) => [r.code, r.source_key, r.a]);
await call(null, 'select coin_task_tick()');
const first = await awards();
eq(first.filter((x) => x[0] !== 'respond'), [['oral', p1, 40]]);
at('2026-11-26', '22:00:00'); await call(O, 'select end_meeting($1)', [E1]);
const kept = async () => [await one('select to_jsonb(x) r from snapshot_pitch x where id = $1', [p1]), await q('select to_jsonb(q) r from query q where pitch_id = $1 order by id', [p1]),
  await one('select to_jsonb(m) r from pitch_material m where pitch_id = $1', [p1]), await one('select status, resolved_pitch from query where id = $1', [oq])];
const rec = await kept();
eq(rec[3], { status: 'resolved', resolved_pitch: p1 });

// ---------- 第二场：同一份阶段稿再申请 ----------
at('2026-11-30', '10:00:00');
i2 = (await info(A, 'med', S2)).find((s) => s.id === A1);
eq([i2.applied, i2.early, i2.others.map((o) => o.status)], [null, false, ['closed']], '在另一场报告过的可以选，写明哪一场');
eq((await call(A, 'select applied from api.apply_open where session_id = $1', [S2]))[0].applied, false, '入口仍在');
eq(await page(A, A1, 'med'), 1);
const p2 = (await one('select id from snapshot_pitch where snapshot_id = $1 and session_id = $2', [A1, S2])).id;
assert.notEqual(p1, p2); n++;
await raises(/同一场只能提交一次/, () => submit(A, S2, A1));
eq((await call(A, 'select id, session_on::text d from api.snapshot_pitch where snapshot_id = $1 order by session_on', [A1])).map((r) => [r.id, r.d]), [[p1, '2026-11-26'], [p2, '2026-12-03']]);
await decide(p2, true, 'poster');
at('2026-12-03', '20:00:00'); await tick();
const E2 = await eventOf(S2);
eq((await call(B, 'select pitch_id from api.meeting_pitch where event_id = $1', [E2])).map((r) => r.pitch_id), [p2], '现场只有这一场的一份');
eq((await q('select pitch_id from session_agenda($1)', [S1])).map((r) => r.pitch_id), [p1]);
eq(await val(O, 'select close_pitch($1)', [p2]), 0, '上期的提问已在前一场结清，不再结');
await call(null, 'select coin_task_tick()'); await call(null, 'select coin_task_tick()');
eq((await awards()).filter((x) => x[0] !== 'respond'), [['oral', p1, 40], ['poster', p2, 20]], '每份报告各记一次，重跑不重发');
eq((await awards()).filter((x) => x[0] === 'respond'), first.filter((x) => x[0] === 'respond'));
eq((await one('select count(*)::int c, sum(coins)::float s from nominal_entry where query_id = $1', [oq])), { c: 1, s: 16 });
eq(await kept(), rec, '前一场的报告、提问、附件不变');
eq((await q("select status from query where pitch_id = $1", [p1])).map((r) => r.status), ['open'], '前一场提的留到下一期再看有没有人再提');
at('2026-12-03', '22:00:00'); await call(O, 'select end_meeting($1)', [E2]);

// ---------- 四、未接收的可以申请下一场；没挂场次就不接收的记下是哪一场 ----------
at('2026-11-30', '10:00:00');
const C1 = await sess('cog', '2026-12-01'), C2 = await sess('cog', '2026-12-05');
const UB = await unit(B), B1 = await snap(UB, B, '2026-11-23', 1);
const b1 = (await one("insert into snapshot_pitch(snapshot_id,seminar) values($1,'cog') returning id", [B1])).id;   // 没挂场次的，按 12-01 那一场算
eq(await at_(b1), C1);
await raises(/同一场只能提交一次/, () => submit(B, C1, B1));
await raises(/snapshot_pitch_once/, () => q("insert into snapshot_pitch(snapshot_id,seminar) values($1,'cog')", [B1]));
await decide(b1, false);
eq((await pit(b1)).session_id, C1);
await raises(/同一场只能提交一次/, () => submit(B, C1, B1));
eq(await page(B, B1, 'cog'), 1);
const b2 = (await one('select id from snapshot_pitch where snapshot_id = $1 and session_id = $2', [B1, C2])).id;
eq([(await pit(b1)).status, (await pit(b2)).status], ['declined', 'pending']);
await decide(b2, false);
await raises(/现在没有可以申请的场次：12月1日（周二）20:00 那一场已经申请过；12月5日（周六）20:00 那一场已经申请过/, () => page(B, B1, 'cog'));
// 本期没有了：挂下一期那一场，算提前申请；截止了的写明
const C3 = await sess('cog', '2026-12-09');
eq(await page(B, B1, 'cog'), 1);
eq((({ session_id, target }) => [session_id, target])(await one("select session_id, target_period::text as target from snapshot_pitch where snapshot_id = $1 and status = 'pending'", [B1])), [C3, '2026-12-07']);
await sess('fin', '2026-12-02'); at('2026-12-02', '19:00:00');
await raises(/12月2日（周三）20:00 那一场报告申请已截止/, () => page(B, B1, 'fin'));

// ---------- 五、两个研究单元的人：交了一个，入口仍在；都交了才收起 ----------
at('2026-12-07', '09:00:00');
const UC1 = await unit(C), UC2 = await unit(C), D1 = await snap(UC1, C, '2026-12-07', 1);
const M1 = await sess('med', '2026-12-10'), M2 = await sess('med', '2026-12-17');
const open = async (s) => (await call(C, 'select applied, eligible from api.apply_open where session_id = $1', [s]))[0];
await submit(C, M1, D1);
eq(await open(M1), { applied: false, eligible: true });
const D2 = await snap(UC2, C, '2026-12-07', 1);
eq((await info(C, 'med', M1)).map((s) => [s.id, s.applied]).sort(), [[D1, 'pending'], [D2, null]].sort());
await submit(C, M1, D2);
eq([(await open(M1)).applied, (await open(M2)).applied], [true, false]);

// ---------- 七、场次取消 ----------
const p17 = await submit(C, M2, D1), p10 = (await one('select id from snapshot_pitch where snapshot_id = $1 and session_id = $2', [D1, M1])).id;
await call(O, 'select cancel_session($1,null)', [M1]);
eq([(await pit(p10)).session_id, await at_(p10), await at_(p17)], [null, null, M2], '下一场已有一份，不挂到同一场');
eq((await q("select 1 from feishu_outbox where user_id = $1 and payload->>'text' like '%的研讨会取消，%的报告申请等下一场排出后自动转过去%'", [C])).length, 1, '通知写明');
eq((await pit((await one('select id from snapshot_pitch where snapshot_id = $1', [D2])).id)).session_id, M2, '另一个研究单元的照常改挂');
const M3 = await sess('med', '2026-12-19');
eq(await at_(p10), M3, '排出新的一场后算在那一场');
await call(O, 'select cancel_session($1,null)', [M2]);
eq((await pit(p17)).session_id, M3); eq(await at_(p10), null);
await call(O, 'select cancel_session($1,null)', [M3]);   // 几份都没有场次可挂，取消照样办得成
eq([(await pit(p10)).session_id, (await pit(p17)).session_id], [null, null]);
const M4 = await sess('med', '2026-12-18'), M5 = await sess('med', '2026-12-20', '19:00');
eq([await at_(p10), await at_(p17)].sort(), [M4, M5].sort(), '几份都没挂的各算一场');
// 组织者把报告加入本场：本场已有这个研究单元的一份时不再加
await decide(p10, true); await decide(p17, true);
eq([(await pit(p10)).session_id, (await pit(p17)).session_id].sort(), [M4, M5].sort());
at('2026-12-18', '20:00:00'); await tick();
const other = (await pit(p10)).session_id === M4 ? p17 : p10;
await raises(/本场已有一份报告申请/, async () => call(O, 'select pitch_to_meeting($1,$2,null)', [other, await eventOf(M4)]));
console.log(`pitch-each-session: ${n} 项通过`);
