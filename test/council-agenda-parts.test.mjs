// 联席会议议程分三部分（0317）。只用虚构人员、虚构课题和虚构群编号。核对：
// 一、议程三部分齐全、顺序固定：决议执行汇报（秘书岗）、在线表决情况、其他议程；空的部分写占位；
// 二、在线表决情况：表决中的已投人数与通过条件（不公开各选项票数）、等待开始的、上次会议以来有结果的；
// 三、秘书岗（中心助理）和中心负责人填写执行进度；其他人不能填；只有已生效的决议能填；
// 四、汇报为已完成的，在下一次会议上报告一次，此后不再列入；没汇报过的注明「未汇报」；
// 五、72 小时通知发出时私信秘书岗，列出上次会议以来没有汇报的决议；
// 六、72 小时通知、排期页、会议现场、现场卡片、散会小结都按三部分；研讨会议程不变。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
// 缺交通报（0318）另在 council-register-miss 里核对；这里关掉，免得结果随测试当天的日期变
await db.exec("update path_param set value = to_jsonb('2099-01-05'::date) where key in ('daily_from','snapshot_notice_from')");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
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
const S = await user('虚构秘书', 'member', 'assistant');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='assistant'", [S]);
const V1 = await user('虚构研究员甲', 'member', 'researcher'), V2 = await user('虚构研究员乙', 'member', 'researcher'), V3 = await user('虚构研究员丙', 'member', 'pi');
const M = await user('虚构实习生', 'member', 'intern');
const T1 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题甲',$1,'big',true,false,'project') returning id", [V3])).id;
const U1 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind,parent_id) values('DEMO-T1-01','虚构单元甲',$1,'paper',true,true,'project',$2) returning id", [V1, T1])).id;
await call(null, 'select feishu_chat_save($1::text::jsonb)', [JSON.stringify([{ chat_id: 'oc_democouncilgrp', name: '虚构联席会议群' }])]);
at('2026-12-10T10:00:00+08:00');
await call(D, 'select set_council_chat($1)', ['oc_democouncilgrp']);

// 议题直接写入（各类状态的来历由别的测试核对）
const motion = async (title, cols) => {
  const c = { mtype: 'main', category: 'other', body: '虚构提案', proposer_id: V1, threshold: 'majority', ballot: 'open', ...cols, title };
  const k = Object.keys(c);
  return one(`insert into motion (${k.join(',')}) values (${k.map((_, i) => '$' + (i + 1)).join(',')}) returning id, seq`, k.map((x) => c[x]));
};
const R1 = await motion('虚构决议甲', { status: 'effective', yes: 3, no: 0, abstain: 0, decided_at: '2026-11-20T16:00+08', effective_at: '2026-11-25T00:00+08' });
const R2 = await motion('虚构决议乙', { status: 'effective', yes: 2, no: 1, abstain: 0, decided_at: '2026-11-20T16:00+08', effective_at: '2026-11-25T00:00+08' });
const P1 = await motion('虚构否决期议题', { status: 'passed', yes: 2, no: 0, abstain: 0, decided_at: '2026-12-08T16:00+08', veto_until: '2026-12-12T00:00+08' });   // 会上通过、否决期内：不是决议
const O1 = await motion('虚构在线表决', { status: 'voting', online: true, threshold: 'abs_majority', total: 3, vote_open_at: '2026-12-09T10:00+08' });
await q("insert into motion_vote (motion_id, round, user_id, choice) values ($1,1,$2,'yes'),($1,1,$3,'no')", [O1.id, V1, V2]);
const O2 = await motion('虚构单元申请', { status: 'seconded', online: true, category: 'unit', ref_kind: 'unit', ref_id: U1, auto: true });
const U2 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind,parent_id) values('DEMO-T1-02','虚构单元乙',$1,'paper',true,false,'project',$2) returning id", [V2, T1])).id;
const O3 = await motion('虚构在线已生效', { status: 'effective', online: true, category: 'unit', ref_kind: 'unit', ref_id: U2, auto: true, threshold: 'abs_majority', total: 3, yes: 2, no: 0, abstain: 0, decided_at: '2026-12-05T10:00+08', effective_at: '2026-12-05T10:00+08' });
const O4 = await motion('虚构在线早先未通过', { status: 'failed', online: true, yes: 0, no: 2, abstain: 0, decided_at: '2026-12-01T10:00+08' });
const I1 = await motion('虚构会上议题', { status: 'seconded', seconder_id: V2, seconded_at: '2026-12-01T10:00+08', created_at: '2026-12-01T10:00+08' });
// 上一次联席会议：12-03 在正则开过
await q("insert into attend_event(kind,held_on,recorded_by,started_at,ended_at) values('council','2026-12-03',$1,'2026-12-03T15:00:00+08','2026-12-03T16:00:00+08')", [D]);

// ---------- 一、二：三部分齐全、顺序固定 ----------
const C1 = (await call(D, "select schedule_session('council',null,'2026-12-17','15:00',60,null,null,null,null) id"))[0].id;
const parts = async (s) => (await one('select council_agenda_parts($1) p', [s])).p;
const agendaText = async (s) => (await one('select session_agenda_text($1) t', [s])).t;
let p = await parts(C1);
assert.deepEqual(Object.keys(p).sort(), ['items', 'notice', 'notice_title', 'online', 'report']); n++;
assert.deepEqual(p.notice, []); n++;
assert.deepEqual(p.report.map((x) => x.motion_id), [R1.id, R2.id]); n++;                       // 否决期内的不算决议；研究单元在线表决通过即成立，不需汇报
assert.ok(p.report.every((x) => x.state === 'none' && /：未汇报$/.test(x.line))); n++;
assert.deepEqual(p.online.map((x) => [x.motion_id, x.phase]), [[O1.id, 'voting'], [O2.id, 'waiting'], [O3.id, 'decided']]); n++;   // 12-01 有结果的早于上次会议，不列
assert.match(p.online[0].line, /「虚构在线表决」表决中：已投 2 人；可以投票的 3 人，赞成超过 1 人即通过$/); n++;
assert.ok(!/同意|反对|弃权/.test(p.online[0].line) && p.online[0].yes == null && p.online[0].no == null && p.online[0].abstain == null); n++;   // 表决中不公开各选项票数
assert.match(p.online[1].line, /等待开始表决：等课题负责人同意/); n++;
assert.match(p.online[2].line, /「虚构在线已生效」已生效（同意 2、反对 0、弃权 0）/); n++;
assert.deepEqual(p.items.map((x) => x.motion_id), [I1.id]); n++;
let txt = await agendaText(C1);
const heads = txt.split('\n').filter((l) => /^[一二三]、/.test(l));
assert.deepEqual(heads, ['一、决议执行汇报（秘书岗）', '二、在线表决情况', '三、其他议程']); n++;
assert.ok(txt.indexOf('虚构决议甲') < txt.indexOf('虚构在线表决') && txt.indexOf('虚构在线表决') < txt.indexOf('虚构会上议题')); n++;
assert.ok(!txt.includes('虚构在线早先未通过') && !txt.includes('虚构否决期议题')); n++;
// 会上表决照旧按 council_agenda
assert.deepEqual((await q('select motion_id from council_agenda($1)', [C1])).map((x) => x.motion_id), [I1.id]); n++;
// 排期页
const ms = await call(V1, 'select agenda, agenda_parts from api.meeting_session where id = $1', [C1]);
assert.equal(ms[0].agenda.length, 1); n++;
assert.deepEqual(ms[0].agenda_parts.report.map((x) => x.seq), [R1.seq, R2.seq]); n++;

// ---------- 三、谁能填执行进度 ----------
const rep = "select report_motion_progress($1,$2,$3,$4) v";
await raises(/秘书岗/, V1, rep, [R1.id, 'in_progress', '虚构进展', '虚构计划']);       // 有表决权的成员不能填
await raises(/秘书岗/, M, rep, [R1.id, 'in_progress', '虚构进展', '虚构计划']);
await raises(/只有已生效的决议/, S, rep, [P1.id, 'in_progress', '虚构进展', '虚构计划']);
await raises(/只有已生效的决议/, S, rep, [I1.id, 'in_progress', '虚构进展', '虚构计划']);
await raises(/执行状态只有/, S, rep, [R1.id, 'halfway', '虚构进展', '虚构计划']);
await raises(/下一步计划/, S, rep, [R1.id, 'in_progress', '虚构进展', null]);
at('2026-12-12T10:00:00+08:00');
await call(S, rep, [R1.id, 'not_started', '虚构进展：已排期', '虚构计划：下周启动']);
at('2026-12-12T11:00:00+08:00');
await call(S, rep, [R1.id, 'in_progress', '虚构进展：已完成一半\n第二行', '虚构计划：月底完成']);
p = await parts(C1);
assert.equal(p.report[0].state, 'in_progress'); n++;
assert.equal(p.report[0].line, `第 ${R1.seq} 号决议「虚构决议甲」：进行中（12-12 汇报）。进展：虚构进展：已完成一半 第二行；下一步：虚构计划：月底完成`); n++;
// 记录：联席会议成员、秘书岗、中心负责人可以看；其他人看不到
assert.equal((await call(V1, 'select count(*)::int c from api.motion_progress where motion_id = $1', [R1.id]))[0].c, 2); n++;
assert.equal((await call(M, 'select count(*)::int c from api.motion_progress', []))[0].c, 0); n++;
assert.deepEqual((await call(S, 'select state from api.motion_progress where motion_id = $1 and latest', [R1.id])).map((x) => x.state), ['in_progress']); n++;

// ---------- 五、72 小时通知：联席会议群收到三部分的议程；秘书岗收到私信 ----------
await fresh();
at('2026-12-14T15:01:00+08:00'); await tick();
let rows = await fresh();
const cfp = rows.filter((r) => /^联席会议通知：/.test(r.payload.text ?? ''));
assert.deepEqual(cfp.map((r) => r.target), ['oc_democouncilgrp']); n++;
assert.deepEqual(cfp[0].payload.card.sections.map((x) => x.title), ['一、决议执行汇报（秘书岗）', '二、在线表决情况', '三、其他议程']); n++;
assert.ok(cfp[0].payload.text.includes('议程：\n一、决议执行汇报（秘书岗）\n1. 第')); n++;
const dm = rows.filter((r) => /^联席会议决议执行汇报待填写：/.test(r.payload.text ?? ''));
assert.deepEqual(dm.map((r) => r.user_id).sort(), [D, S].sort()); n++;                          // 有 budget.evaluate 的：中心助理和中心负责人
assert.ok(dm[0].payload.text.includes(`第 ${R2.seq} 号「虚构决议乙」`) && !dm[0].payload.text.includes('虚构决议甲')); n++;   // 甲已汇报
assert.equal(dm[0].payload.url, `#/motion/${R2.id}`); n++;
assert.ok(!dm.some((r) => [V1, V2, V3, M].includes(r.user_id))); n++;

// ---------- 四、汇报为已完成：下一次会议报告一次 ----------
at('2026-12-15T10:00:00+08:00');
await call(D, rep, [R1.id, 'done', '虚构进展：已全部完成', null]);   // 中心负责人也可以填；已完成的不要求下一步
p = await parts(C1);
assert.match(p.report[0].line, /：已完成（12-15 汇报）。进展：虚构进展：已全部完成$/); n++;

// 到点开会：现场卡片、散会小结都按三部分
at('2026-12-17T15:00:30+08:00'); await tick();
const E1 = (await one('select event_id from meeting_session where id = $1', [C1])).event_id;
assert.ok(E1); n++;
await liveTick();
rows = await fresh();
const sign = rows.find((r) => /^签到通知：/.test(r.payload.text ?? ''));
assert.ok(sign && sign.payload.text.includes('一、决议执行汇报（秘书岗）') && sign.payload.text.includes('三、其他议程')); n++;
const live = rows.find((r) => r.payload.live);
assert.ok(live); n++;
assert.equal(live.payload.live.report.length, 2); n++;
assert.equal(live.payload.live.online.length, 3); n++;
assert.deepEqual(live.payload.live.items.map((x) => x.label), [`第 ${I1.seq} 号「虚构会上议题」`]); n++;
// 会议现场页（按会议编号）
const cm = await call(V1, 'select agenda_parts from api.council_meeting where id = $1', [E1]);
assert.deepEqual(cm[0].agenda_parts.report.map((x) => x.motion_id), [R1.id, R2.id]); n++;
at('2026-12-17T15:50:00+08:00');
await call(D, 'select end_meeting($1)', [E1]);
await tick(); await liveTick();
rows = await fresh();
const bye = rows.find((r) => /^联席会议散会：/.test(r.payload.text ?? ''));
assert.ok(bye, JSON.stringify(rows.map((r) => r.payload.text))); n++;
assert.match(bye.payload.text, /决议执行汇报 2 项，在线表决通报 3 项；其他议程 1 项，已表决或办结 0 项。\n一、决议执行汇报（秘书岗）\n/); n++;
const sample = await agendaText(C1);

// 下一次会议：已完成的甲不再列入；乙仍未汇报；上次会议以前有结果的在线表决不再列入
const C2 = (await call(D, "select schedule_session('council',null,'2026-12-31','15:00',60,null,null,null,null) id"))[0].id;
p = await parts(C2);
assert.deepEqual(p.report.map((x) => x.motion_id), [R2.id]); n++;
assert.match(p.report[0].line, /虚构决议乙」：未汇报$/); n++;
assert.deepEqual(p.online.map((x) => x.motion_id), [O1.id, O2.id]); n++;
// 甲不再列入，也不再提醒；在线表决此后有了结果的，列入下一次
await q("update motion set status = 'failed', yes = 1, no = 2, abstain = 0, decided_at = '2026-12-20T10:00+08' where id = $1", [O1.id]);
p = await parts(C2);
assert.deepEqual(p.online.map((x) => [x.motion_id, x.phase]), [[O2.id, 'waiting'], [O1.id, 'decided']]); n++;
assert.match(p.online[1].line, /「虚构在线表决」未通过（同意 1、反对 2、弃权 0）/); n++;
// 不记名的表决结束后：与 api.council_motion 一致，公开票数
await q("update motion set ballot = 'secret' where id = $1", [O1.id]);
assert.match((await parts(C2)).online[1].line, /未通过（同意 1、反对 2、弃权 0）/); n++;
assert.equal((await call(V1, 'select yes from api.council_motion where id = $1', [O1.id]))[0].yes, 1); n++;
// 甲在 C1 以前已汇报完成：再报一次「进行中」的，重新列入（以最新一条为准）
at('2026-12-21T10:00:00+08:00');
await call(S, rep, [R1.id, 'in_progress', '虚构进展：发现遗漏，补办中', '虚构计划：一周内补齐']);
p = await parts(C2);
assert.deepEqual(p.report.map((x) => x.motion_id), [R1.id, R2.id]); n++;

// ---------- 一（续）：空的部分写占位，结构仍在 ----------
await q("update motion set status = 'withdrawn' where id = any($1::uuid[])", [[R1.id, R2.id, O1.id, O2.id, O3.id, I1.id]]);
txt = await agendaText(C2);
assert.equal(txt, '一、决议执行汇报（秘书岗）\n暂无已生效的决议\n二、在线表决情况\n暂无在线表决\n三、其他议程\n暂无待会上表决的议题，开会前附议的列入'); n++;
const sec = (await one("select session_card_json($1,'cfp') c", [C2])).c.sections;
assert.deepEqual(sec.map((x) => [x.items, x.muted]), [[['暂无已生效的决议'], true], [['暂无在线表决'], true], [['暂无待会上表决的议题，开会前附议的列入'], true]]); n++;
assert.match((await one("select session_card_text($1,'cfp') t", [C2])).t, /\n议程：\n一、决议执行汇报（秘书岗）\n暂无已生效的决议\n/); n++;
// 临时开的联席会议（没有排期）在会议现场页同样有三部分
at('2027-01-05T10:00:00+08:00');
const E3 = (await call(D, "select open_meeting('council') v"))[0].v;
const cm3 = (await call(V1, 'select agenda_parts from api.council_meeting where id = $1', [E3]))[0].agenda_parts;
assert.deepEqual(Object.keys(cm3).sort(), ['items', 'notice', 'notice_title', 'online', 'report']); n++;

// ---------- 六、研讨会议程不变 ----------
const SS = (await call(D, "select schedule_session('seminar','cog','2027-01-08','20:00',60,'2027-01-08','18:00',null,null) id"))[0].id;
assert.equal(await agendaText(SS), ''); n++;
assert.equal((await one('select council_agenda_parts($1) p', [SS])).p, null); n++;
assert.match((await one("select session_card_text($1,'agenda') t", [SS])).t, /\n议程：本场还没有接收的报告。$/); n++;
assert.equal((await one("select session_card_json($1,'cfp') c", [SS])).c.sections, undefined); n++;
assert.equal((await call(V1, 'select agenda_parts from api.meeting_session where id = $1', [SS]))[0].agenda_parts, null); n++;

// 不出现的字眼
for (const s of [sample, bye.payload.text, dm[0].payload.text]) assert.ok(!/请假|缺席|补看/.test(s)); n++;

console.log('--- 样例议程（12-17 那一场）---\n' + sample);
console.log(`council-agenda-parts: ${n} assertions passed`);
