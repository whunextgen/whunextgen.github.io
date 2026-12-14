// 研究单元立项的在线表决有截止时间（0605，议题 #293）：自开始表决起 unit_vote_hours 小时（默认 48，24 至 168）截止；
//   到截止时间照常计票，赞成过半的即刻成立，仍未过半的即为未通过、退回申请人并写明原因；截止后不能再投票；
//   截止时间写进私信和议题页；上线时已经在表决的补上截止时间。只用虚构人员、虚构课题。核对：
//   一、上线时已经在表决、没有截止时间的，补上截止时间；
//   二、默认 48 小时截止；提交后即刻开始表决的就有截止时间；
//   三、开始表决的私信写明截止时间；议题页有截止时间；
//   四、到截止时间仍未过半：未通过、退回申请人、写明原因，通知申请人；截止后不能再投；
//   五、时限在规则参数里改，新的表决按新时限；
//   六、截止前赞成过半的照旧即刻成立。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const MIG = 'supabase/migrations/', OURS = readdirSync(MIG).sort().find((f) => /_unit_vote_hours\.sql$/.test(f));
const db = new PGlite();
for (const f of readdirSync(MIG).sort()) { if (f >= OURS) break; await db.exec(readFileSync(MIG + f, 'utf8')); }
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
let n = 0;
const NOW = '2026-12-13T10:00:00+08:00', TODAY = '2026-12-13';
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-open-${++seq}`]))[0].id;
  await q("insert into person(name,user_id,status,rank) values($1,$2,'active',$3)", [name, id, rank]);
  return id;
};
const D = await user('虚构中心负责人', 'director');
const TO = await user('虚构课题负责人', 'member', 'researcher');
const V1 = await user('虚构研究员甲', 'member', 'researcher'), V2 = await user('虚构研究员乙', 'member', 'pi');
const T1 = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T1','虚构课题甲',$1,'big',true,false,'project') returning id", [TO])).id;
let seen = 0;
const fresh = async () => { const r = await q('select id, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
const hoursTo = (ts) => (Date.parse(ts) - Date.now()) / 3600e3;

// ---------- 一、上线前开始的研究单元表决没有截止时间 ----------
// 申请人即所挂课题负责人：提交后视为已同意，研究单元的议题即刻开始在线表决
const U0 = await val(TO, 'select propose_unit(null,$1,$2,null,null,$3,null) v', [T1, '虚构单元甲', '虚构说明：研究内容与拟用经费']);
const old = await one("select id, status, vote_until from motion where ref_kind = 'unit' and ref_id = $1 order by created_at desc limit 1", [U0]);
assert.equal(old.status, 'voting'); n++;
assert.equal(old.vote_until, null, '上线前的表决没有截止时间'); n++;

// ---------- 二、上线：补上截止时间 ----------
await db.exec(readFileSync(MIG + OURS, 'utf8'));
assert.ok(hoursTo((await one('select vote_until from motion where id = $1', [old.id])).vote_until) > 47, '上线时正在表决的研究单元议题补上截止时间'); n++;

// ---------- 三、新的表决自开始起 48 小时截止；私信和议题页写明 ----------
await fresh();   // 从这里起只看之后的消息（上线前那一次的通知没有截止时间）
const U0B = await val(TO, 'select propose_unit(null,$1,$2,null,null,$3,null) v', [T1, '虚构单元乙', '虚构说明：研究内容与拟用经费']);
const m1 = await one("select id, status, threshold, total, vote_until from motion where ref_kind = 'unit' and ref_id = $1 order by created_at desc limit 1", [U0B]);
assert.equal(m1.status, 'voting'); n++;
assert.equal(m1.threshold, 'abs_majority'); n++;
assert.ok(m1.vote_until, '研究单元立项的表决有截止时间'); n++;
assert.ok(hoursTo(m1.vote_until) > 47 && hoursTo(m1.vote_until) < 49, `默认 48 小时截止（实际 ${hoursTo(m1.vote_until).toFixed(1)} 小时）`); n++;
const notice = (await fresh()).find((r) => r.user_id === V1 && /研究单元立项待表决/.test(r.payload.text ?? ''));
assert.ok(notice && /研究单元立项待表决/.test(notice.payload.text), '可以投票的成员收到开始表决的私信'); n++;
assert.match(notice.payload.text, /前截止（北京时间）/, '私信写明截止时间'); n++;
assert.match(notice.payload.text, /到截止时间仍未过半的即为未通过/, '私信写明截止时的结果'); n++;
const page = await one('select total, vote_until from api.council_motion where id = $1', [m1.id]);
assert.ok(page.vote_until, '议题页显示截止时间'); n++;
assert.equal(Number(page.total), m1.total); n++;

// ---------- 四、到截止时间仍未过半：未通过、退回申请人、写明原因 ----------
// 只有一个人投了赞成，没到过半；把截止时间拨到过去，由定时任务照常计票
await call(V1, 'select cast_vote($1,$2)', [m1.id, 'yes']);
await q("update motion set vote_until = now() - interval '1 minute' where id = $1", [m1.id]);
await raises(/表决已截止/, V1, 'select cast_vote($1,$2)', [m1.id, 'no']);
await as(null, () => q('select council_tick()'));
const closed = await one('select status, note from motion where id = $1', [m1.id]);
assert.equal(closed.status, 'failed', '到截止时间仍未过半的即为未通过'); n++;
assert.match(closed.note, /表决截止（\d\d-\d\d \d\d:\d\d 北京时间）/, '计票写明是到截止时间未投够'); n++;
const returned = await one('select proposed, parent_ok_at, return_note from project where id = $1', [U0B]);
assert.ok(returned.proposed && returned.parent_ok_at === null, '未通过的申请退回申请人'); n++;
assert.match(returned.return_note, /表决截止（\d\d-\d\d \d\d:\d\d 北京时间）时赞成 1 人/, '退回原因写明截止时间与票数'); n++;
const back = (await fresh()).find((r) => r.user_id === TO && /已退回/.test(r.payload.text ?? ''));
assert.ok(back && /研究单元申请「虚构单元乙」已退回/.test(back.payload.text) && /表决截止/.test(back.payload.text), '申请人收到退回的私信与原因'); n++;

// ---------- 五、时限在规则参数里改 ----------
await raises(/24/, D, "select set_rule_param('unit_vote_hours', to_jsonb(12))");
await call(D, "select set_rule_param('unit_vote_hours', to_jsonb(24))");
assert.equal(Number((await one("select value from api.rule_param where key = 'unit_vote_hours'")).value), 24); n++;
await call(TO, 'select propose_unit($1,$2,$3,null,null,$4,null)', [U0B, T1, '虚构单元乙', '虚构说明：研究内容与拟用经费']);
const m2 = await one("select id, status, total, vote_until from motion where ref_kind = 'unit' and ref_id = $1 and status = 'voting' order by created_at desc limit 1", [U0B]);
assert.equal(m2.status, 'voting', '修改后重新提交，重新开始表决'); n++;
assert.ok(hoursTo(m2.vote_until) > 23 && hoursTo(m2.vote_until) < 25, `按改后的 24 小时截止（实际 ${hoursTo(m2.vote_until).toFixed(1)} 小时）`); n++;
await call(D, "select set_rule_param('unit_vote_hours', to_jsonb(48))");

// ---------- 六、截止前赞成过半的照旧即刻成立 ----------
for (const v of await q('select id from app_user where active and council_voter(id) and motion_can_vote($1, id) order by id', [m2.id])) await call(v.id, 'select cast_vote($1,$2)', [m2.id, 'yes']);
assert.equal((await one('select status from motion where id = $1', [m2.id])).status, 'effective', '赞成过半即成立，不经否决期'); n++;
const done = await one('select proposed, meeting_on from project where id = $1', [U0B]);
assert.ok(done.proposed === false && done.meeting_on, '成立后不必再等登记日'); n++;

console.log(`unit-vote-hours: ${n} 项通过`);
