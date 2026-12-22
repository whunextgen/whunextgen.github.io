// 联席会议缺交通报（0318）。只用虚构人员、虚构课题和虚构群编号。核对：
// 一、双周表看登记日已过的最近一期（登记日当天 24:00 截止，之后即定）：本期登记日过了看本期，登记日当天看上一期；
//     注明停滞时点：上一期也没登的「MM-DD 起转为停滞」（已成定局），否则「下个登记日仍未登记的，再下一期起转为停滞」，当天写「今天」；
//     已停滞的、已登记的、申请中的不列；
// 二、阶段稿看最近结束的一期（只通报）；两样期次不同的各写各的，同一期的合写；snapshot_notice_from 以前的那一期不算；交了的不列；研讨会上报没报告不看；
// 三、列在「三、其他议程」最前面，议题接着编号；没有要通报的不出现，第三部分什么都没有时才写占位；
// 四、72 小时通知卡片、签到通知、现场卡片、散会小结、排期页、会议现场都带上；会上表决的议程（council_agenda）不变。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
await db.exec("update path_param set value = to_jsonb('2026-11-23'::date) where key = 'daily_from'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const tick = () => call(null, 'select meeting_schedule_tick() k');
const liveTick = () => call(null, 'select meeting_live_tick() k');
let seen = 0;
const fresh = async () => { const r = await q('select id, target, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const D = await user('虚构主任', 'director');
const TO = await user('虚构课题负责人', 'member', 'pi'), V1 = await user('虚构研究员甲', 'member', 'researcher'), V2 = await user('虚构研究员乙', 'member', 'researcher');
const T1 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO])).id;
// 停滞从成立算起（0371）：这些研究单元都在 11-16 一期以前成立
const unit = async (code, name, owner, proposed = false) =>
  (await one("insert into project(code,name,owner_id,layer,active,proposed,kind,parent_id,created_at) values($1,$2,$3,'paper',true,$4,'project',$5,'2026-11-01') returning id", [code, name, owner, proposed, T1])).id;
const report = (u, period) => q(`insert into biweekly_report (project_id, period_start, stage, question, done, changed_judgment, division, next_plan, submitted_by)
  values ($1, $2, 'idea', '虚构问题', '虚构进展', '虚构判断', '虚构分工', '虚构计划', $3)`, [u, period, V1]);
let snapSeq = 0;
const snap = async (u, period) => (await one("insert into snapshot (project_id, period_start, seq, link, submitted_by) values ($1,$2,$3,'https://example.org/demo',$4) returning id", [u, period, ++snapSeq, V1])).id;

const UA = await unit('DEMO-T1-01', '虚构只缺阶段稿', V1);       // 双周表期期都登，12-07 没交阶段稿
const UB = await unit('DEMO-T1-02', '虚构漏登一期', V2);         // 11-23 登了，12-07、12-21 都没登，阶段稿没交
const UC = await unit('DEMO-T1-03', '虚构两期未登', V1);         // 11-23、12-07 都没登
const UE = await unit('DEMO-T1-05', '虚构都交了', V1);           // 都交了，阶段稿没在研讨会上报告
const UF = await unit('DEMO-T1-06', '虚构交了未获接收', V2);     // 都交了，投稿未获研讨会接收
const UH = await unit('DEMO-T1-08', '虚构下期补上', V2);         // 11-23 登了，12-07 没登，12-21 登了；阶段稿交了
const UP = await unit('DEMO-T1-07', '虚构申请中', V1, true);     // 申请中，什么都没交
for (const u of [UA, UB, UE, UF, UH]) await report(u, '2026-11-23');
for (const u of [UA, UE, UF]) await report(u, '2026-12-07');
for (const u of [UE, UF, UH]) await snap(u, '2026-12-07');
await q("insert into snapshot_pitch (snapshot_id, seminar, status) values ($1, 'cog', 'declined')", [(await one("select id from snapshot where project_id = $1", [UF])).id]);
// 一份会上表决的议题
const I1 = await one(`insert into motion (mtype, category, title, body, proposer_id, threshold, ballot, status, seconder_id, seconded_at, created_at)
  values ('main','other','虚构会上议题','虚构提案',$1,'majority','open','seconded',$2,'2026-12-01T10:00+08','2026-12-01T10:00+08') returning id, seq`, [V1, V2]);
await call(null, 'select feishu_chat_save($1::text::jsonb)', [JSON.stringify([{ chat_id: 'oc_democouncilgrp', name: '虚构联席会议群' }])]);
at('2026-12-10T10:00:00+08:00');
await call(D, 'select set_council_chat($1)', ['oc_democouncilgrp']);

const miss = async () => { await q("select set_config('app.uid','',false), set_config('app.today',$1,false), set_config('app.now',$2,false)", [TODAY, NOW]);
  return (await q('select project_id, line from council_register_miss()')).map((r) => [r.project_id, r.line]); };
const L = (code, name, owner, rest) => `${code} ${name}（${owner}，虚构课题负责人）：${rest}`;

// ---------- 登记日当天：双周表看上一期（本期的登记日还没过完） ----------
at('2026-12-07T10:00:00+08:00');
assert.deepEqual(await miss(), [[UC, L('DEMO-T1-03', '虚构两期未登', '虚构研究员甲', '11-23 一期未登双周表；今天（12-07）登记日仍未登记的，12-21 起转为停滞并列入过问')]]); n++;

// ---------- (a)(b) 本期登记日已过（12-10，下次会 12-17）：双周表看本期 12-07；阶段稿看 11-23，早于 snapshot_notice_from 不算 ----------
at('2026-12-10T10:00:00+08:00');
let m = await miss();
assert.deepEqual(m.map((x) => x[0]), [UB, UC, UH]); n++;               // UA/UE/UF 登了 12-07；UP 申请中
assert.equal(m[0][1], L('DEMO-T1-02', '虚构漏登一期', '虚构研究员乙', '12-07 一期未登双周表；12-21 登记日仍未登记的，12-22 起转为停滞并列入过问')); n++;
assert.equal(m[1][1], L('DEMO-T1-03', '虚构两期未登', '虚构研究员甲', '12-07 一期未登双周表；12-21 起转为停滞并列入过问')); n++;   // 11-23 也没登：停滞已成定局
assert.equal((await one('select unit_stall($1) s', [UC])).s, 'active'); n++;                                                       // 此时 unit_stall 还是 active
assert.ok(m.every((x) => !x[1].includes('阶段稿'))); n++;                                                                           // 11-23 一期的阶段稿不算
const C17 = (await call(D, "select schedule_session('council',null,'2026-12-17','15:00',60,null,null,null,null) id"))[0].id;
let txt = (await one('select session_agenda_text($1) t', [C17])).t;
assert.equal(txt.slice(txt.indexOf('三、其他议程')), ['三、其他议程', '1. 双周表与阶段稿缺交通报（不表决）', ...m.map((x) => `   · ${x[1]}`), `2. 第 ${I1.seq} 号议题「虚构会上议题」（过半数 · 记名）`].join('\n')); n++;
const sample = txt;

// ---------- 12-21 登记日当天：双周表看 12-07，阶段稿看 12-07 ----------
for (const u of [UA, UE, UF, UH]) await report(u, '2026-12-21');
at('2026-12-21T10:00:00+08:00');
m = await miss();
assert.deepEqual(m.map((x) => x[0]), [UA, UB, UC, UH]); n++;           // 登记日当天本期重新判断（0665），UC 还没停滞
assert.equal((await one('select unit_stall($1) s', [UC])).s, 'active'); n++;
assert.equal(m[0][1], L('DEMO-T1-01', '虚构只缺阶段稿', '虚构研究员甲', '12-07 一期未交阶段稿')); n++;                    // 只缺阶段稿：不提停滞
assert.equal(m[1][1], L('DEMO-T1-02', '虚构漏登一期', '虚构研究员乙', '12-07 一期未登双周表、未交阶段稿；今天（12-21）登记日仍未登记的，12-22 起转为停滞并列入过问')); n++;
assert.equal(m[3][1], L('DEMO-T1-08', '虚构下期补上', '虚构研究员乙', '12-07 一期未登双周表')); n++;                      // 本期已登：不会停滞，不写

// ---------- 12-22：双周表看 12-21，阶段稿看 12-07；两样期次不同，各写各的 ----------
at('2026-12-22T10:00:00+08:00');
m = await miss();
assert.deepEqual(m.map((x) => x[0]), [UA]); n++;                       // UB 12-21 登记日没登，已停滞（0643），由过问办理；UE/UF 都交了（研讨会上报没报告不看）；UH 12-21 登了、阶段稿交了
assert.equal((await one('select unit_stall($1) s', [UB])).s, 'stalled'); n++;

// ---------- 各处都带上 ----------
const C1 = (await call(D, "select schedule_session('council',null,'2026-12-28','15:00',60,null,null,null,null) id"))[0].id;
const p = (await one('select council_agenda_parts($1) p', [C1])).p;
assert.equal(p.notice_title, '双周表与阶段稿缺交通报（不表决）'); n++;
assert.deepEqual(p.notice.map((x) => [x.project_id, x.report_period, x.snapshot_period]), [[UA, null, '2026-12-07']]); n++;
assert.deepEqual((await q('select motion_id from council_agenda($1)', [C1])).map((x) => x.motion_id), [I1.id]); n++;   // 会上表决的议程不变
await fresh();
at('2026-12-25T15:01:00+08:00'); await tick();
let rows = await fresh();
const cfp = rows.find((r) => /^联席会议通知：/.test(r.payload.text ?? ''));
const s3 = cfp.payload.card.sections[2];
assert.deepEqual([s3.title, s3.items[0], s3.items[2], s3.muted], ['三、其他议程', '1. 双周表与阶段稿缺交通报（不表决）', `2. 第 ${I1.seq} 号议题「虚构会上议题」（过半数 · 记名）`, false]); n++;
assert.ok(s3.items.some((x) => /^\d+\. 第 \d+ 号议题「过问：研究单元「虚构两期未登」停滞」（过问，不表决）$/.test(x)), s3.items.join('|')); n++;   // 停滞的研究单元每一场会都进议程（0601）
assert.ok(s3.items.some((x) => /过问：研究单元「虚构漏登一期」停滞/.test(x)), '本期漏登即停滞的也进过问（0643）'); n++;
assert.ok(cfp.payload.text.includes('三、其他议程\n1. 双周表与阶段稿缺交通报（不表决）\n   · DEMO-T1-01')); n++;
assert.ok(!rows.some((r) => r.user_id && /缺交|未登双周表|未交阶段稿/.test(r.payload.text ?? ''))); n++;   // 不发私信
assert.equal((await call(V1, 'select agenda_parts from api.meeting_session where id = $1', [C1]))[0].agenda_parts.notice.length, 1); n++;
at('2026-12-28T15:00:30+08:00'); await tick(); await liveTick();
rows = await fresh();
const E1 = (await one('select event_id from meeting_session where id = $1', [C1])).event_id;
assert.ok(rows.find((r) => /^签到通知：/.test(r.payload.text ?? '')).payload.text.includes('1. 双周表与阶段稿缺交通报（不表决）')); n++;
const live = rows.find((r) => r.payload.live).payload.live;
assert.deepEqual([live.notice_title, live.notice.length, live.items.length], ['双周表与阶段稿缺交通报（不表决）', 1, 3]); n++;
assert.ok(live.items.some((x) => /过问：研究单元「虚构两期未登」停滞/.test(x.label) && x.fmt === '过问，不表决'), '停滞研究单元的过问挂在这场会上'); n++;
const quitInq = (await one("select id from motion where ref_kind = 'unit_stall' and ref_id = $1", [UC])).id;
await call(D, "select close_inquiry($1, '虚构结果：已恢复登记计划')", [quitInq]); n++;   // 主持人记下过问结果
assert.equal((await call(V1, 'select agenda_parts from api.council_meeting where id = $1', [E1]))[0].agenda_parts.notice.length, 1); n++;
at('2026-12-28T15:40:00+08:00');
await call(D, 'select end_meeting($1)', [E1]);
await tick(); await liveTick();
const bye = (await fresh()).find((r) => /^联席会议散会：/.test(r.payload.text ?? ''));
assert.match(bye.payload.text, /其他议程 3 项，另通报缺交 1 个研究单元，已表决或办结 1 项。/); n++;

// ---------- 没有要通报的，这一项不出现 ----------
await report(UB, '2026-12-21'); await snap(UB, '2026-12-07'); await snap(UA, '2026-12-07');
at('2026-12-29T10:00:00+08:00');
assert.deepEqual(await miss(), []); n++;
const C2 = (await call(D, "select schedule_session('council',null,'2027-01-02','15:00',60,null,null,null,null) id"))[0].id;
txt = (await one('select session_agenda_text($1) t', [C2])).t;
assert.ok(!txt.includes('缺交通报') && txt.endsWith(`三、其他议程\n1. 第 ${I1.seq} 号议题「虚构会上议题」（过半数 · 记名）`), txt); n++;   // 不写占位
await q("update motion set status = 'withdrawn' where id = $1", [I1.id]);
txt = (await one('select session_agenda_text($1) t', [C2])).t;
assert.ok(txt.endsWith('三、其他议程\n暂无待会上表决的议题，开会前附议的列入')); n++;
const s3b = (await one("select session_card_json($1,'cfp') c", [C2])).c.sections[2];
assert.deepEqual([s3b.items, s3b.muted], [['暂无待会上表决的议题，开会前附议的列入'], true]); n++;
// 只有缺交通报、没有议题的：不写占位
await q("delete from snapshot where project_id = $1", [UA]);
txt = (await one('select session_agenda_text($1) t', [C2])).t;
assert.ok(txt.endsWith('三、其他议程\n1. 双周表与阶段稿缺交通报（不表决）\n   · DEMO-T1-01 虚构只缺阶段稿（虚构研究员甲，虚构课题负责人）：12-07 一期未交阶段稿'), txt); n++;

for (const s of [sample, bye.payload.text]) assert.ok(!/请假|缺席|补看/.test(s)); n++;
console.log('--- 样例议程（12-17 那一场，12-10 的数据）---\n' + sample);
console.log(`council-register-miss: ${n} assertions passed`);
