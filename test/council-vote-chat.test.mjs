// 在线表决在联席会议群里通报（0326）：开始表决、每天 9 点的进度（表决中不公布票数、每天一条）、表决结果；
// 研究单元立项通过的只发成立公告，不另发结果；上线时正在表决的补发一次开始表决。只用虚构人员、虚构课题和虚构群编号。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const MIG = 'supabase/migrations/', OURS = readdirSync(MIG).sort().find((f) => /_council_vote_chat\.sql$/.test(f));
const db = new PGlite();
for (const f of readdirSync(MIG).sort()) { if (f >= OURS) break; await db.exec(readFileSync(MIG + f, 'utf8')); }
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, NOW = '', TODAY = '';
const at = (iso) => { NOW = iso; TODAY = new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10); };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
// 每天的进度不开放给接口角色，由定时任务（council_tick）跑；这里按定时任务的身份直接跑
const daily = async () => { await q("select set_config('app.uid','',false), set_config('app.today',$1,false), set_config('app.now',$2,false)", [TODAY, NOW]); return (await q('select council_vote_daily() k'))[0].k; };
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
let seen = 0;
const fresh = async () => { const r = await q('select id, target, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
const texts = (rows, re) => rows.filter((r) => re.test(r.payload.text ?? ''));

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const D = await user('虚构主任', 'director'), TO = await user('虚构课题负责人', 'member', 'researcher');
const V1 = await user('虚构研究员甲', 'member', 'researcher'), V2 = await user('虚构研究员乙', 'member', 'pi');
const V3 = await user('虚构研究员丙', 'member', 'rising_star'), V4 = await user('虚构研究员丁', 'member', 'researcher');
const A = await user('虚构助理员', 'member', 'assistant');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='assistant'", [A]);
const T1 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO])).id;
const COUNCIL = 'oc_democouncilgrp';
at('2026-12-10T10:00:00+08:00');
await call(null, 'select feishu_chat_save($1::text::jsonb)', [JSON.stringify([{ chat_id: COUNCIL, name: '虚构联席会议群' }])]);
await call(D, 'select set_council_chat($1)', [COUNCIL]);
const SUBMIT = "select submit_motion($1, 'other', '虚构提案正文', null, '{}', true) v";
const urgent = async (title, by = V1, sec = V2) => { const id = await val(by, SUBMIT, [title]); await call(sec, 'select second_motion($1)', [id]); return id; };
const pu = 'select propose_unit($1,$2,$3,$4,$5,$6,null) v';
const unit = async (name) => {
  const u = (await call(A, pu, [null, T1, name, null, null, '虚构说明']))[0].v;
  await q('update project set parent_ok_at = now(), parent_ok_by = $2 where id = $1', [u, TO]);
  return [u, (await one("select id from motion where ref_kind = 'unit' and ref_id = $1 order by created_at desc limit 1", [u])).id];
};
const seqOf = async (id) => (await one('select seq from motion where id = $1', [id])).seq;

// ---------- 上线前已经开始的两项在线表决 ----------
const M0 = await urgent('虚构上线前的紧急议题');
await call(A, 'select open_online_vote($1, 48)', [M0]);
const [U0, UM0] = await unit('虚构上线前的单元');
assert.equal((await one('select status from motion where id = $1', [UM0])).status, 'voting'); n++;
await fresh();

// ---------- 上线：补发开始表决，当天不再发进度 ----------
await db.exec(readFileSync(MIG + OURS, 'utf8'));
let rows = await fresh();
let open = texts(rows, /^联席会议在线表决：/);
assert.equal(open.length, 2); n++;
assert.ok(open.every((r) => r.target === COUNCIL)); n++;
assert.deepEqual(open.map((r) => r.payload.ref.motion).sort(), [M0, UM0].sort()); n++;
const unitTotal = (await one('select total from motion where id = $1', [UM0])).total;
const um0 = await one('select seq, title, ballot from motion where id = $1', [UM0]);
assert.equal(open.find((r) => r.payload.ref.motion === UM0).payload.text,
  `联席会议在线表决：第 ${um0.seq} 号「${um0.title}」开始在线表决。${um0.ballot === 'secret' ? '不记名' : '记名'}表决，可以投票的 ${unitTotal} 人，赞成超过 ${Math.floor(unitTotal / 2)} 人即通过。`); n++;
assert.match(open.find((r) => r.payload.ref.motion === M0).payload.text,
  /^联席会议在线表决：第 \d+ 号「虚构上线前的紧急议题」开始在线表决。记名表决，过半数同意通过，投票人数须超过有表决权成员 5 人的半数；\d\d-\d\d \d\d:\d\d 截止（北京时间）。$/); n++;
assert.equal(open.find((r) => r.payload.ref.motion === M0).payload.url, `#/motion/${M0}`); n++;
assert.equal(open[0].payload.btn, '前往投票'); n++;
assert.equal((await q('select day from council_vote_daily_sent')).length, 1); n++;   // 补发当天不再发进度
// council_tick 照旧且接上了进度
assert.match((await one("select pg_get_functiondef('public.council_tick()'::regprocedure) d")).d, /k := k \+ council_vote_daily\(\);/); n++;

// ---------- 新开始的在线表决：发一条，私信照旧 ----------
const M1 = await urgent('虚构紧急议题一');
await call(A, 'select open_online_vote($1, 24)', [M1]);
rows = await fresh();
open = texts(rows, /^联席会议在线表决：/);
assert.equal(open.length, 1); n++;
assert.equal(open[0].target, COUNCIL); n++;
const until1 = (await one("select to_char(vote_until at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') t from motion where id = $1", [M1])).t;
assert.equal(open[0].payload.text, `联席会议在线表决：第 ${await seqOf(M1)} 号「虚构紧急议题一」开始在线表决。记名表决，过半数同意通过，投票人数须超过有表决权成员 5 人的半数；${until1} 截止（北京时间）。`); n++;
assert.equal(texts(rows, /^联席会议会外表决：/).length, 5); n++;                              // 私信照旧：可以投票的 5 人

// ---------- 每天 9 点的进度：表决中不公布票数，每天一条 ----------
await call(V1, "select cast_vote($1, 'yes')", [M1]);
await call(V2, "select cast_vote($1, 'no')", [M1]);
at('2026-12-11T08:30:00+08:00');
assert.equal(await daily(), 0); n++;                     // 9 点以前不发
at('2026-12-11T09:05:00+08:00');
await fresh();
assert.equal(await daily(), 1); n++;
rows = await fresh();
let prog = texts(rows, /^联席会议在线表决进度：/);
assert.equal(prog.length, 1); n++;
assert.equal(prog[0].target, COUNCIL); n++;
const lines = prog[0].payload.text.split('\n');
assert.equal(lines[0], '联席会议在线表决进度：截至 12-11 09:05（北京时间），正在在线表决的 3 项，表决结束前不公布票数。'); n++;
assert.ok(lines.includes(`第 ${await seqOf(M1)} 号「虚构紧急议题一」：已投 2 人 / 可投 5 人，${until1} 截止（北京时间）`)); n++;
assert.ok(lines.includes(`第 ${await seqOf(UM0)} 号「${um0.title}」：已投 0 人 / 可投 ${unitTotal} 人`)); n++;
assert.doesNotMatch(prog[0].payload.text, /同意|反对|弃权|赞成/); n++;                       // 不公布票数
assert.equal(prog[0].payload.url, '#/council'); n++;
// 与议题页一致：表决中各选项票数不给
assert.equal((await call(V3, 'select yes, no from api.council_motion where id = $1', [M1]))[0].yes, null); n++;
// 同一天再跑（council_tick 每 5 分钟）不再发
at('2026-12-11T09:10:00+08:00');
await call(null, 'select council_tick()');
assert.equal(await daily(), 0); n++;
assert.equal(texts(await fresh(), /^联席会议在线表决进度：/).length, 0); n++;

// ---------- 表决结果：通过（否决期）、生效、未通过 ----------
await call(V3, "select cast_vote($1, 'yes')", [M1]);
await q("update motion set vote_until = now() - interval '1 minute' where id = $1", [M1]);
await call(null, 'select council_tick()');
rows = await fresh();
let res = texts(rows, /^联席会议表决结果：/);
assert.equal(res.length, 1); n++;
assert.equal(res[0].target, COUNCIL); n++;
const line1 = (await one('select line from council_online(null) where motion_id = $1', [M1])).line;
assert.equal(res[0].payload.text, '联席会议表决结果：' + line1); n++;                          // 与议程「在线表决情况」那一行相同
assert.match(line1, /^第 \d+ 号「虚构紧急议题一」已通过，否决期内，\d\d-\d\d \d\d:\d\d 前未否决即生效（北京时间）（同意 2、反对 1、弃权 0）$/); n++;
await q("update motion set veto_until = now() - interval '1 minute' where id = $1", [M1]);
await call(null, 'select council_tick()');
res = texts(await fresh(), /^联席会议表决结果：/);
assert.equal(res.length, 1); n++;
assert.equal(res[0].payload.text, `联席会议表决结果：第 ${await seqOf(M1)} 号「虚构紧急议题一」已生效（同意 2、反对 1、弃权 0）`); n++;
// 投票人数不足：未通过（表决无效）
await q("update motion set vote_until = now() - interval '1 minute' where id = $1", [M0]);
await call(null, 'select council_tick()');
res = texts(await fresh(), /^联席会议表决结果：/);
assert.equal(res.length, 1); n++;
assert.equal(res[0].payload.text, `联席会议表决结果：第 ${await seqOf(M0)} 号「虚构上线前的紧急议题」未通过（同意 0、反对 0、弃权 0）。投票 0 人，不足有表决权成员（5 人）的半数，表决无效`); n++;
// 被否决
const M2 = await urgent('虚构紧急议题二', V2, V1);
await call(A, 'select open_online_vote($1, 24)', [M2]);
for (const v of [V1, V2, V3]) await call(v, "select cast_vote($1, 'yes')", [M2]);
await q("update motion set vote_until = now() - interval '1 minute' where id = $1", [M2]);
await call(null, 'select council_tick()');
await fresh();
await call(D, "select veto_motion($1, '虚构理由')", [M2]);
res = texts(await fresh(), /^联席会议表决结果：/);
assert.equal(res.length, 1); n++;
assert.match(res[0].payload.text, /「虚构紧急议题二」被否决（同意 3、反对 0、弃权 0）$/); n++;

// ---------- 研究单元：通过的只发成立公告，不另发结果；未通过的发结果 ----------
const voters = (await q('select id from app_user where active and motion_can_vote($1, id) order by id', [UM0])).map((x) => x.id);
for (const v of voters.slice(0, Math.floor(unitTotal / 2) + 1)) await call(v, "select cast_vote($1, 'yes')", [UM0]);
assert.equal((await one('select status from motion where id = $1', [UM0])).status, 'effective'); n++;
rows = await fresh();
assert.equal(texts(rows, /^联席会议表决结果：/).length, 0); n++;
const ann = texts(rows, /^研究单元成立：研究单元「虚构上线前的单元」经联席会议在线表决通过（赞成 \d+ 人，共 \d+ 人）/);
assert.equal(ann.length, 1); n++;
assert.equal(ann[0].target, COUNCIL); n++;
const [, UM1] = await unit('虚构未通过的单元');
rows = await fresh();
assert.equal(texts(rows, /^联席会议在线表决：.*开始在线表决/).length, 1); n++;              // 研究单元立项开始表决也发
const t1 = (await one('select total from motion where id = $1', [UM1])).total;
const v1 = (await q('select id from app_user where active and motion_can_vote($1, id) order by id', [UM1])).map((x) => x.id);
for (const v of v1.slice(0, t1 - Math.floor(t1 / 2))) await call(v, "select cast_vote($1, 'no')", [UM1]);
assert.equal((await one('select status from motion where id = $1', [UM1])).status, 'failed'); n++;
rows = await fresh();
res = texts(rows, /^联席会议表决结果：/);
assert.equal(res.length, 1); n++;
assert.equal(res[0].payload.text, '联席会议表决结果：' + (await one('select line from council_online(null) where motion_id = $1', [UM1])).line); n++;
assert.match(res[0].payload.text, /」未通过（同意 0、反对 \d+、弃权 0）/); n++;
assert.equal(texts(rows, /^研究单元成立：/).length, 0); n++;

// ---------- 没有在表决的：当天不发进度 ----------
assert.equal((await one("select count(*)::int c from motion where status = 'voting' and online")).c, 0); n++;
at('2026-12-12T09:30:00+08:00');
assert.equal(await daily(), 0); n++;
assert.equal(texts(await fresh(), /^联席会议在线表决进度：/).length, 0); n++;
assert.equal((await one("select outbox_id from council_vote_daily_sent where day = '2026-12-12'")).outbox_id, null); n++;

// 群消息里不出现这几个词
const all = (await q("select payload->>'text' t from feishu_outbox where payload->>'text' like '联席会议%表决%'")).map((r) => r.t).join('\n');
assert.doesNotMatch(all, /请假|缺席|补看/); n++;

console.log(`council-vote-chat: ${n} assertions passed`);
