// 报告与场次绑定（0291）：按 12-03 医疗研讨会的经过复现。本期 11-23 起；11-26、12-03 两场同属这一期。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await q("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key in ('schedule_live_from','agenda_from')");   // 上线保护时段已过
let n = 0, today = '2026-11-25', now = '2026-11-25T10:00:00+08';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', today, now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const at = (d, t) => { today = d; now = `${d}T${t}+08`; };
const userAccount = async (name) => (await q('insert into app_user(name) values($1) returning id', [name]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const O = await user('虚构组织'), X = await user('虚构旁人'), M = await user('虚构与会者');
const [A, B, C, H, Q, R, P, Y, Z] = await Promise.all(['虚构甲', '虚构乙', '虚构丙', '虚构汇报人', '虚构丁', '虚构戊', '虚构己', '虚构庚', '虚构辛'].map(user));
await q("insert into seminar_organizer(seminar,user_id) values ('med',$1),('cog',$1)", [O]);
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [A]))[0].id;
let k = 0;
const unit = async (owner) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$1,$2,'paper',$3,true,false,'project') returning id", [`DEMO-T-${++k}`, owner, topic]))[0].id;
const snap = async (u, owner, per = '2026-11-23', seq = 1) => (await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,$3,'https://demo.feishu.cn/docx/DemoSessionDoc',$4) returning id", [u, per, seq, owner]))[0].id;
const pitch = async (owner, sem = 'med') => (await q("insert into snapshot_pitch(snapshot_id,seminar) values($1,$2) returning id", [await snap(await unit(owner), owner), sem]))[0].id;
const sess = async (sem, held, start, cfp, mins = 120) => (await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar',$1,$2,$3,$4,$5,'2026-11-20T10:00:00+08') returning id", [sem, held, start, mins, cfp]))[0].id;
const applyTo = async (owner, s) => val(owner, 'select apply_submit($1,$2)', [s, await snap(await unit(owner), owner)]);
const onMeeting = async (e) => (await call(M, 'select pitch_id from api.meeting_pitch where event_id = $1', [e])).map((r) => r.pitch_id).sort();
const pit = async (id) => (await q('select status, session_id, meeting_id, format from snapshot_pitch where id = $1', [id]))[0];
const eventOf = async (s) => (await q('select event_id, status from meeting_session where id = $1', [s]))[0];
const tick = () => call(null, 'select meeting_schedule_tick()');
const sorted = (...a) => [...a].sort();

const S1126 = await sess('med', '2026-11-26', '2026-11-26T20:00:00+08', '2026-11-26T18:00:00+08');
const S1203 = await sess('med', '2026-12-03', '2026-12-03T21:30:00+08', '2026-12-03T19:30:00+08');
const SX = await sess('med', '2026-12-05', '2026-12-05T20:00:00+08', '2026-12-05T18:00:00+08');

// ---------- 一、接收即挂到一场：11-26 那场的两份 ----------
const P1 = await pitch(A), P2 = await pitch(B);
await call(O, "select decide_pitch($1, true, null, 'oral')", [P1]);
await call(O, "select decide_pitch($1, true, null, 'poster')", [P2]);
assert.deepEqual([(await pit(P1)).session_id, (await pit(P2)).session_id], [S1126, S1126]); n++;               // 这一期最早一场还没开的
at('2026-11-26', '20:00:00'); await tick();
const E1126 = (await eventOf(S1126)).event_id;
assert.deepEqual(await onMeeting(E1126), sorted(P1, P2)); n++;
at('2026-11-26', '21:40:00'); await call(O, 'select end_meeting($1)', [E1126]);
// 散会：两份没办结，状态不变，记在这场会上（会后补录的材料跟着报告，按这一场显示）
assert.deepEqual([await pit(P1), await pit(P2)].map((x) => [x.status, x.meeting_id]), [['accepted', E1126], ['accepted', E1126]]); n++;
assert.equal((await eventOf(S1126)).status, 'done'); n++;

// ---------- 12-02：对 12-03 那一场提交报告申请，挂那一场 ----------
at('2026-12-02', '10:00:00');
const PH = await applyTo(H, S1203), PQ = await applyTo(Q, S1203);
assert.deepEqual([(await pit(PH)).session_id, (await pit(PQ)).session_id], [S1203, S1203]); n++;

// ---------- 12-03 早上 9:10 有人开了一场：不挂排期，上一场的、本场的报告都不出现 ----------
at('2026-12-03', '09:10:00');
const EAM = await val(O, "select open_meeting('seminar','med',null)");
assert.equal((await eventOf(S1203)).status, 'scheduled'); n++;
assert.deepEqual(await onMeeting(EAM), []); n++;                                                               // 原来按两周一期，会列出 11-26 的两份
// 五、已有开着的一场，再点开会进入同一场
assert.equal(await val(O, "select open_meeting('seminar','med',null)"), EAM); n++;

// ---------- 16:20 接收本场的报告，办结 11-26 留下的两份：都不记到早上那一场 ----------
at('2026-12-03', '16:20:00');
await call(O, "select decide_pitch($1, true, null, 'oral')", [PH]);
await call(O, "select decide_pitch($1, true, null, 'oral')", [PQ]);
await call(O, 'select close_pitch($1)', [P1]); await call(O, 'select close_pitch($1)', [P2]);
assert.deepEqual([(await pit(P1)).meeting_id, (await pit(P2)).meeting_id], [E1126, E1126]); n++;
assert.deepEqual([(await pit(PH)).session_id, (await pit(PH)).meeting_id], [S1203, null]); n++;
assert.deepEqual(await onMeeting(EAM), []); n++;

// ---------- 三、19:30 截止：本场已有接收的报告，不取消 ----------
at('2026-12-03', '19:31:00');
assert.equal(await val(null, 'select session_auto_cancel_empty()'), 0); n++;
assert.equal((await eventOf(S1203)).status, 'scheduled'); n++;

// ---------- 二、21:28 在别处办结本场的一份：不记到早上那一场；21:30 早上那场散会，本场的报告不受影响 ----------
at('2026-12-03', '21:28:00');
await call(O, 'select close_pitch($1)', [PQ]);
assert.deepEqual([(await pit(PQ)).meeting_id, (await pit(PQ)).session_id], [null, S1203]); n++;
at('2026-12-03', '21:30:00');
await call(O, 'select end_meeting($1)', [EAM]);
assert.deepEqual([(await pit(PH)).status, (await pit(PH)).meeting_id], ['accepted', null]); n++;

// ---------- 21:31 本场开会：只列本场的报告 ----------
at('2026-12-03', '21:31:00'); await tick();
const EPM = (await eventOf(S1203)).event_id;
assert.ok(EPM && EPM !== EAM); n++;
assert.deepEqual(await onMeeting(EPM), sorted(PH, PQ)); n++;
assert.deepEqual((await q('select pitch_id from session_agenda($1)', [S1203])).map((r) => r.pitch_id).sort(), sorted(PH, PQ)); n++;
assert.deepEqual((await q('select x.id from meeting_pitches($1) x', [EPM])).map((r) => r.id).sort(), sorted(PH, PQ)); n++;   // 录音补漏也只认本场
assert.deepEqual(await onMeeting(E1126), sorted(P1, P2)); n++;                                                   // 11-26 的照旧按那一场

// ---------- 四、组织者把报告加入本场 ----------
await raises(/组织者/, () => call(X, 'select pitch_to_meeting($1,$2,null)', [PQ, EPM]));
await call(O, 'select pitch_to_meeting($1,$2,null)', [PQ, EPM]);                                              // 被误办结的恢复为已接收
const pq = (await q('select status, meeting_id, closed_at from snapshot_pitch where id = $1', [PQ]))[0];
assert.deepEqual([pq.status, pq.meeting_id, pq.closed_at], ['accepted', EPM, null]); n++;
assert.ok(await val(M, "select submit_query_card($1,'li','虚构质疑',2)", [PQ])); n++;                            // 恢复后能提质疑
assert.equal(await val(Q, "select material_save($1,'DemoFileTok01','虚构材料.pdf','pdf',1000)", [PQ]), null); n++;   // 附件照常
assert.ok(await val(M, "select submit_query_card($1,null,'虚构质疑二',null)", [PH])); n++;
await raises(/已在本场/, () => call(O, 'select pitch_to_meeting($1,$2,null)', [PH, EPM]));
// 现场把待决定的阶段稿临时加入本场：接收为海报
const PP = await pitch(P);
await call(O, "select pitch_to_meeting($1,$2,'poster')", [PP, EPM]);
assert.deepEqual([(await pit(PP)).status, (await pit(PP)).format, (await pit(PP)).meeting_id], ['accepted', 'poster', EPM]); n++;
assert.deepEqual(await onMeeting(EPM), sorted(PH, PQ, PP)); n++;
// 未接收的、别的研讨会的不能加入
const PD = await pitch(Y);
await call(O, 'select decide_pitch($1, false)', [PD]);
await raises(/未接收/, () => call(O, 'select pitch_to_meeting($1,$2,null)', [PD, EPM]));
const PCOG = await pitch(Z, 'cog');
await raises(/不是这个研讨会/, () => call(O, 'select pitch_to_meeting($1,$2,null)', [PCOG, EPM]));
await call(O, 'select decide_pitch($1, false)', [PCOG]);
// 办结时已结算了上期质疑的，不能恢复
const PR0 = await unit(R), old = await snap(PR0, R, '2026-11-09');
const oldp = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,'med','closed') returning id", [old]))[0].id;
const oq = (await q("insert into query(project_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by) values($1,$2,'2026-11-09','ju','虚构旧质疑',$3,'open',$3) returning id", [PR0, oldp, O]))[0].id;
await q("insert into query_member(query_id,user_id,from_period) values($1,$2,'2026-11-09')", [oq, R]);
const PR = (await q("insert into snapshot_pitch(snapshot_id,seminar) values($1,'med') returning id", [await snap(PR0, R, '2026-11-23', 2)]))[0].id;
await call(O, 'select pitch_to_meeting($1,$2,null)', [PR, EPM]);
await call(O, 'select close_pitch($1)', [PR]);
assert.equal((await pit(PR)).meeting_id, EPM); n++;
await raises(/已结算/, () => call(O, 'select pitch_to_meeting($1,$2,null)', [PR, EPM]));

// ---------- 二、五：同一研讨会当天两场，前一场散会只动前一场；开着一场时不另开第二个现场 ----------
at('2026-12-04', '09:00:00');
const C1 = await sess('cog', '2026-12-04', '2026-12-04T14:00:00+08', '2026-12-04T12:00:00+08', 180);
const C2 = await sess('cog', '2026-12-04', '2026-12-04T17:00:00+08', '2026-12-04T15:00:00+08', 60);
const PC1 = await applyTo(A, C1), PC2 = await applyTo(B, C2);
await call(O, "select decide_pitch($1, true, null, 'oral')", [PC1]);
await call(O, "select decide_pitch($1, true, null, 'oral')", [PC2]);
at('2026-12-04', '14:00:00'); await tick();
const EC1 = (await eventOf(C1)).event_id;
assert.deepEqual(await onMeeting(EC1), [PC1]); n++;
at('2026-12-04', '17:00:00'); await tick();
assert.equal((await eventOf(C2)).status, 'scheduled'); n++;                                                  // 前一场还开着：不另开
assert.equal((await q("select count(*)::int c from attend_event where kind = 'seminar' and seminar = 'cog' and ended_at is null"))[0].c, 1); n++;
assert.equal(await val(O, "select open_meeting('seminar','cog',null)"), EC1); n++;
await call(O, 'select close_pitch($1)', [PC1]);
at('2026-12-04', '17:10:00'); await call(O, 'select end_meeting($1)', [EC1]);
assert.deepEqual([(await pit(PC1)).meeting_id, (await pit(PC2)).status, (await pit(PC2)).meeting_id], [EC1, 'accepted', null]); n++;
at('2026-12-04', '17:15:00'); await tick();
const EC2 = (await eventOf(C2)).event_id;
assert.ok(EC2 && EC2 !== EC1); n++;
assert.deepEqual([await onMeeting(EC1), await onMeeting(EC2)], [[PC1], [PC2]]); n++;

// ---------- 排期取消的：挂在上面的报告申请改挂这一期的下一场 ----------
await call(O, 'select end_meeting($1)', [EC2]);
const C3 = await sess('cog', '2026-12-05', '2026-12-05T20:00:00+08', '2026-12-05T18:00:00+08');
const C4 = await sess('cog', '2026-12-05', '2026-12-05T22:30:00+08', '2026-12-05T21:00:00+08');
const PZ = await applyTo(C, C3);
await call(O, 'select cancel_session($1,null)', [C3]);
// 0551 起取消时当即改挂（session_id 直接记下一场），不再留空等下次推算
assert.deepEqual([(await pit(PZ)).session_id, await val(null, 'select pitch_session($1)', [PZ])], [C4, C4]); n++;

// ---------- 三、截止时只看挂在本场的：12-05 医疗那一场没有报告申请，取消（同一期别的场次的报告不算） ----------
at('2026-12-05', '18:01:00');
assert.equal(await val(null, 'select session_auto_cancel_empty()'), 1); n++;
assert.deepEqual([(await eventOf(SX)).status, (await eventOf(C4)).status], ['cancelled', 'scheduled']); n++;

// ---------- issue #300：两周一期、每周一场时，同一期里的两场按具体的场次判定 ----------
// 12-07 起的一期里，12-10、12-12 各有一场；上周用上一期（11-23）的阶段稿提前申请了 12-10 那一场
at('2026-12-07', '09:00:00');
const W1 = await sess('med', '2026-12-10', '2026-12-10T20:00:00+08', '2026-12-10T18:00:00+08');
const W2 = await sess('med', '2026-12-12', '2026-12-12T20:00:00+08', '2026-12-12T18:00:00+08');

// ---------- 一、征稿卡片/迭代页申请：先用上一期的阶段稿申请 12-10，再用本期（12-07 起）的阶段稿申请 12-12 ----------
const RU300B = await unit(Y), prevB = await snap(RU300B, Y, '2026-11-23', 1), curB = await snap(RU300B, Y, '2026-12-07', 2);
const PW1 = (await call(Y, 'select apply_submit($1,$2) id', [W1, prevB]))[0].id;
assert.equal(await val(null, 'select pitch_session($1)', [PW1]), W1); n++;
// 场次卡片上的「本人已提交」按场次：12-10 已提交，12-12 还没有（原来按同一期算，两场都显示已提交）
assert.deepEqual([await val(Y, 'select apply_done($1,$2)', [Y, W1]), await val(Y, 'select apply_done($1,$2)', [Y, W2])], [true, false]); n++;
// 申请对话框的「提前申请过」也按场次：12-12 这一场本期阶段稿没有另一期阶段稿交过，可以选（原来按同一期算，选不到）
const infoW2 = (await call(Y, "select apply_info('med',$1) i", [W2]))[0].i;
const pickW2 = Object.fromEntries(infoW2.snapshots.map((s) => [s.id, [s.applied, s.early]]));
assert.deepEqual([pickW2[prevB], pickW2[curB]], [['pending', false], [null, false]]); n++;
assert.equal((await call(Y, "select apply_info('med',$1) i", [W1]))[0].i.snapshots.find((s) => s.id === curB).early, true); n++;   // 12-10 这一场已交过这份稿件的另一期阶段稿
// 同一场次、同一份稿件的另一期阶段稿仍拦：12-10 已经用上一期的阶段稿申请过，本期阶段稿不再申请这一场
await raises(/另一期阶段稿提交过/, () => call(Y, 'select apply_submit($1,$2)', [W1, curB]));
// 用本期阶段稿申请 12-12：原来按「同一期」误判成这一场已经交过，现在按场次放行
const PW2 = (await call(Y, 'select apply_submit($1,$2) id', [W2, curB]))[0].id;
assert.deepEqual([await val(null, 'select pitch_session($1)', [PW2]), await val(Y, 'select apply_done($1,$2)', [Y, W2])], [W2, true]); n++;
// 同一份阶段稿对同一个研讨会只交一次
await raises(/已经提交过/, () => call(Y, 'select apply_submit($1,$2)', [W2, curB]));

// ---------- 二、阶段稿页面直接提交：那一条提前申请挂的场次还没开，本期阶段稿不重复 ----------
const RU300 = await unit(A), prevP = await snap(RU300, A, '2026-11-23', 1), curP = await snap(RU300, A, '2026-12-07', 2);
await call(A, 'select apply_submit($1,$2)', [W1, prevP]);
await raises(/提前申请过/, () => call(A, "select pitch_snapshot($1, array['med'])", [curP]));   // 那一场还没开：本期阶段稿不重复
assert.equal((await q('select count(*)::int c from snapshot_pitch where snapshot_id = $1', [curP]))[0].c, 0); n++;
// 12-10 开过了：本期（12-07）的阶段稿可以申请
await q("update meeting_session set status = 'done' where id = $1", [W1]);
assert.equal(await val(A, "select pitch_snapshot($1, array['med'])", [curP]), 1); n++;
assert.deepEqual((await q('select seminar, session_id from snapshot_pitch where snapshot_id = $1', [curP])).map((r) => [r.seminar, r.session_id]), [['med', null]]); n++;

// ---------- 三、提前申请的那一场取消了，也不再拦（取消时报告申请没有可改挂的下一场） ----------
const W3 = await sess('cog', '2026-12-09', '2026-12-09T20:00:00+08', '2026-12-09T18:00:00+08');
const RU300C = await unit(B), prevC = await snap(RU300C, B, '2026-11-23', 1), curC = await snap(RU300C, B, '2026-12-07', 2);
const P300C = (await call(B, 'select apply_submit($1,$2) id', [W3, prevC]))[0].id;
await raises(/提前申请过/, () => call(B, "select pitch_snapshot($1, array['cog'])", [curC]));   // 还没开
await call(O, 'select cancel_session($1,null)', [W3]);
assert.equal(await val(null, 'select pitch_session($1)', [P300C]), null); n++;                  // 算不出可挂的场次（pitch_session 为 NULL）
assert.equal(await val(B, "select pitch_snapshot($1, array['cog'])", [curC]), 1); n++;          // 没有可挂的场次：本期阶段稿可以申请

// ---------- 四、旧申请已改挂到别的期次的场次（仍是 scheduled）时，不拦本期 ----------
// 正常流程只在同一期内改挂，这里人工造一条，固定「只按本期的场次算」
const W4 = await sess('cog', '2026-12-22', '2026-12-22T20:00:00+08', '2026-12-22T18:00:00+08');
const RU300D = await unit(Z), prevD = await snap(RU300D, Z, '2026-11-23', 1), curD = await snap(RU300D, Z, '2026-12-07', 2);
await q("insert into snapshot_pitch(snapshot_id,seminar,target_period,session_id) values($1,'cog','2026-12-07',$2)", [prevD, W4]);
assert.equal(await val(Z, "select pitch_snapshot($1, array['cog'])", [curD]), 1); n++;

// ---------- 五、提前申请的那一场还开着（open）：按「还没开完」拦，新的中间状态不会静默放行 ----------
const W5 = await sess('cog', '2026-12-14', '2026-12-14T20:00:00+08', '2026-12-14T18:00:00+08');
const RU300E = await unit(X), prevE = await snap(RU300E, X, '2026-11-23', 1), curE = await snap(RU300E, X, '2026-12-07', 2);
await q("insert into snapshot_pitch(snapshot_id,seminar,target_period,session_id) values($1,'cog','2026-12-07',$2)", [prevE, W5]);
await q("update meeting_session set status = 'open' where id = $1", [W5]);
await raises(/提前申请过/, () => call(X, "select pitch_snapshot($1, array['cog'])", [curE]));

// ---------- 六、同一双周期内每周一场（议题 #300 的申请入口）：按场次判重复，交过一场不挡下一场 ----------
{
  at('2026-12-21', '09:00:00');
  const A1 = await sess('med', '2026-12-24', '2026-12-24T20:00:00+08', '2026-12-24T18:00:00+08');
  const A2 = await sess('med', '2026-12-26', '2026-12-26T20:00:00+08', '2026-12-26T18:00:00+08');
  const U1 = await unit(A), prev = await snap(U1, A, '2026-12-07', 1), cur = await snap(U1, A, '2026-12-21', 2);
  await call(A, 'select apply_submit($1,$2)', [A1, prev]);
  await raises(/另一期阶段稿/, () => call(A, 'select apply_submit($1,$2)', [A1, cur]));
  const p2 = await val(A, 'select apply_submit($1,$2)', [A2, cur]);
  assert.equal((await pit(p2)).session_id, A2); n++;
  await raises(/这份阶段稿已经提交过/, () => call(A, 'select apply_submit($1,$2)', [A2, cur]));
  const applied = async (s) => (await val(A, "select apply_info('med',$1)", [s])).snapshots.find((x) => x.id === cur).applied;
  // 一份阶段稿在同一个研讨会只提交一次，所以两场的清单里都标「已提交」
  assert.deepEqual([await applied(A1), await applied(A2)], ['pending', 'pending']); n++;
  const U2 = await unit(B), sb = await snap(U2, B, '2026-12-21', 1);
  await call(B, 'select apply_submit($1,$2)', [A1, sb]);
  assert.deepEqual([await val(B, 'select apply_done($1,$2)', [B, A1]), await val(B, 'select apply_done($1,$2)', [B, A2])], [true, false]); n++;
}
console.log(`pitch-session: ${n} assertions passed`);
