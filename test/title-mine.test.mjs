// 称号的进度（0625）：api.title_mine 末尾的 earned_at、progress、need，口径与 title_earned、challenge_progress 一致。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const clock = { today: '2026-12-16', now: '2026-12-16T10:00:00+08:00' };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, kind, role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind) values($1,$2,'active',$3)", [name, id, kind]);
  return id;
};
const D = await user('虚构中心负责人', 'teacher', 'director');
const A = await user('虚构博士甲', 'phd');
const B = await user('虚构博士乙', 'phd');
const M = await user('虚构导师丙', 'teacher');
const ymd = (v) => v == null ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10);
const mine = async (uid) => Object.fromEntries((await call(uid, 'select code, earned, earned_at, progress, need from api.title_mine order by seq')).map((r) => [r.code, { ...r, earned_at: ymd(r.earned_at) }]));

const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-01','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [A, topic])).id;

// ---------- 一、什么都没做：全部未得，已做 0 ----------
let t = await mine(A);
assert.deepEqual(Object.keys(t), ['draft', 'answer', 'four', 'ten', 'steady', 'guide'], '六个称号，按顺序'); n++;
assert.deepEqual(Object.values(t).map((x) => [x.earned, x.earned_at, x.progress, x.need]),
  [[false, null, 0, 1], [false, null, 0, 1], [false, null, 0, 4], [false, null, 0, 10], [false, null, 0, 6], [false, null, 0, 1]]); n++;
assert.equal((await call(null, 'select count(*)::int c from api.title_mine'))[0].c, 0, '未登录没有行'); n++;

// ---------- 二、甲：入稿、应疑已得；四问本学期三问；解惑七条 ----------
const snap = (await one("insert into snapshot(project_id,period_start,seq,link,submitted_by,submitted_at) values($1,'2026-03-02',1,'https://example.org/demo-s1',$2,'2026-03-12T10:00:00+08:00') returning id", [unit, A])).id;
await q('insert into snapshot_author(snapshot_id,user_id) values($1,$2)', [snap, A]);
// 回应质疑的结算记录：质疑本身与这里无关，外键检查暂停后直接写
await db.exec('set session_replication_role = replica');
const entry = (uid, per, axis, at) => q("insert into nominal_entry(project_id,user_id,query_id,period_start,axis,coins,created_at) values ($1,$2,gen_random_uuid(),$3,$4,4,$5)", [unit, uid, per, axis, at]);
// 本学期（2026-08-01 起）三问；上学期一问
await entry(A, '2026-05-04', 'yong', '2026-05-05T23:30:00+08:00');   // 北京时间 5 月 5 日（UTC 还是 5 日）
for (const [i, ax] of [['ju'], ['li'], ['ti'], ['li'], ['li'], ['ju']].map((x, k) => [k, x[0]])) await entry(A, '2026-11-23', ax, `2026-12-0${i + 1}T09:00:00+08:00`);
// 乙：春学期凑齐四问，第四问 2026-04-02（北京时间凌晨，UTC 还是前一天）；累计十条
for (const [ax, at] of [['li', '2026-03-02T10:00:00+08:00'], ['ju', '2026-03-10T10:00:00+08:00'], ['ti', '2026-03-20T10:00:00+08:00'], ['yong', '2026-04-02T01:00:00+08:00']]) await entry(B, '2026-03-02', ax, at);
for (let i = 1; i <= 6; i++) await entry(B, '2026-11-23', 'li', `2026-12-${String(i).padStart(2, '0')}T08:00:00+08:00`);
// 丙带的人通过考核（北京时间 2026-06-30 23:30）
const pa = (await one("select id from person where user_id = $1", [A])).id;
await q("insert into assessment(person_id,kind,period_start,status,mentor_id,decided_at) values($1,'ra','2026-06-22','passed',$2,'2026-06-30T23:30:00+08:00')", [pa, M]);
await db.exec('set session_replication_role = origin');

t = await mine(A);
assert.deepEqual([t.draft.earned, t.draft.earned_at, t.draft.progress], [true, '2026-03-12', 1], '入稿：第一份署名快照的提交日'); n++;
assert.deepEqual([t.answer.earned, t.answer.earned_at, t.answer.progress], [true, '2026-05-05', 1], '应疑：第一条结算日，按北京时间'); n++;
assert.deepEqual([t.four.earned, t.four.earned_at, t.four.progress, t.four.need], [false, null, 3, 4], '四问：本学期三问'); n++;
const ch = (await call(A, "select progress from api.challenge_mine where code = 'four'"))[0];
assert.equal(t.four.progress, ch.progress, '未得的四问与学期挑战同一口径'); n++;
assert.deepEqual([t.ten.earned, t.ten.progress, t.ten.need], [false, 7, 10], '解惑：累计七条'); n++;
assert.deepEqual([t.guide.earned, t.guide.progress], [false, 0]); n++;

const b = await mine(B);
assert.deepEqual([b.four.earned, b.four.earned_at, b.four.progress], [true, '2026-04-02', 4], '四问：最早凑齐的学期里第四问的结算日（北京时间）'); n++;
assert.deepEqual([b.ten.earned, b.ten.earned_at, b.ten.progress], [true, '2026-12-06', 10], '解惑：第十条的结算日'); n++;
assert.deepEqual([b.draft.earned, b.draft.earned_at, b.draft.progress], [false, null, 0], '没有署名快照'); n++;

const m = await mine(M);
assert.deepEqual([m.guide.earned, m.guide.earned_at, m.guide.progress], [true, '2026-06-30', 1], '引路：第一次通过的决定日（北京时间）'); n++;

// ---------- 三、与 title_earned 一致：得没得一样；已得的已做 = 需要；未得的已做 < 需要 ----------
for (const uid of [A, B, M, D]) {
  const rows = await call(uid, 'select code, earned, earned_at, progress, need from api.title_mine');
  for (const r of rows) {
    const e = (await one('select title_earned($1, $2) e', [uid, r.code])).e;
    assert.equal(r.earned, e, `${r.code} 得没得与 title_earned 相同`); n++;
    if (r.earned) { assert.equal(r.progress, r.need); n++; } else { assert.ok(r.progress < r.need && r.earned_at === null, `${r.code} 未得：已做不到需要，没有取得日`); n++; }
  }
}
// 守恒：已做 = 最长连续期数（与 title_earned 同一口径）
const st = (await one('select coalesce(max(streak), 0)::int s from daily_streak($1)', [A])).s;
assert.equal((await mine(A)).steady.progress, Math.min(st, 6)); n++;

// 别人的进度看不到：视图只给本人的
assert.equal((await call(A, 'select count(*)::int c from api.title_mine'))[0].c, 6); n++;

// 用语
const s = readFileSync('supabase/migrations/0625_title_progress.sql', 'utf8');
assert.ok(/^-- 指南：/m.test(s), '迁移里写了指南一行'); n++;
assert.ok(!/请假|缺席|补看/.test(s)); n++;
console.log(`title-mine: ${n} 项通过`);
