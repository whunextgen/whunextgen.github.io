// 出勤只记签到（0253）：不设请假、不记缺席；入口拒绝；散会不记请假和未到；此后签到才算，没签到的不扣；此前的各期照旧。只用虚构人员
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, TODAY = '2026-11-30';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false)", [uid || '', TODAY]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
await q("update path_param set value = to_jsonb('2026-11-23'::date) where key = 'signin_only_from'");

const D = await user('虚构主任', 'director'), A = await user('虚构甲'), B = await user('虚构乙');
for (const u of [A, B]) await q("insert into person(name,user_id,status) select name,id,'active' from app_user where id=$1", [u]);

// 入口一律拒绝（讲座、研讨会、联席会议、训练课程都一样）
for (const k of ['lecture', 'seminar', 'council', 'training']) await raises(/中心不设请假/, () => call(A, 'select ask_leave($1,$2,null,null)', [k, '2026-12-06']));
await raises(/中心不设请假/, () => call(A, 'select report_makeup(gen_random_uuid())'));
await raises(/中心不设请假/, () => call(D, 'select mark_made_up(gen_random_uuid(), $1)', [A]));
await raises(/中心不设请假/, () => call(D, "select record_attendance('lecture',null,'2026-11-29','讲座',$1,$2)", [[A], [B]]));
await raises(/不记未到/, () => call(D, "select record_attendance('lecture',null,'2026-11-29','讲座',$1,null,$2)", [[A], [B]]));
await raises(/中心不设请假/, () => call(D, "select record_training('T101','2026-11-29',$1,$2)", [[A], [B]]));
// 库里也写不进去
await raises(/中心不设请假/, () => q("insert into leave_request(user_id,kind,held_on) values($1,'lecture','2026-12-06')", [A]));

// 散会：只作废签到码，不记请假、不记未到（周日讲座也不再把没签到的在岗人员记为未到）
const ev = (await call(D, "select open_meeting('lecture',null,'虚构讲座') id"))[0].id;
const code = (await call(D, 'select code from api.meeting where id=$1', [ev]))[0].code;
await call(A, 'select check_in($1)', [code]);
const sum = (await call(D, 'select end_meeting($1) r', [ev]))[0].r;
assert.deepEqual([sum.present, sum.leave, sum.absent], [1, 0, 0]); n++;
assert.deepEqual((await q('select status from attend where event_id=$1', [ev])).map((x) => x.status), ['present']); n++;
await raises(/不记未到/, () => q("insert into attend(event_id,user_id,status) values($1,$2,'absent')", [ev, B]));
// 签到照旧得到场的名义币
await q("update coin_task_setting set since = '2026-01-01'");
await call(null, 'select coin_task_tick()');
assert.equal((await q("select count(*)::int c from coin_task_award where user_id=$1 and code='attend' and source_key=$2", [A, ev]))[0].c, 1); n++;
assert.equal((await q("select count(*)::int c from coin_task_award where user_id=$1 and code='attend'", [B]))[0].c, 0); n++;

// 此前的各期照旧（请假并补看计为出勤，缺席不算）；本期起只看签到，没签到的不适用
await db.exec('alter table attend disable trigger no_leave');
const old = (await q("insert into attend_event(kind,held_on,title,recorded_by) values('lecture','2026-11-15','旧讲座',$1) returning id", [D]))[0].id;
await q("insert into attend(event_id,user_id,status,made_up) values($1,$2,'leave',true),($1,$3,'absent',false)", [old, B, A]);
await db.exec('alter table attend enable trigger no_leave');
assert.equal((await call(B, "select lecture_ok from daily_check($1,'2026-11-09')", [B]))[0].lecture_ok, true); n++;
assert.equal((await call(A, "select lecture_ok from daily_check($1,'2026-11-09')", [A]))[0].lecture_ok, false); n++;
const cur = await call(B, "select lecture_ok, done from daily_check($1,'2026-11-23')", [B]);
assert.equal(cur[0].lecture_ok, null); n++;                                                                    // 没签到：不适用，不算没完成
assert.equal((await call(A, "select lecture_ok from daily_check($1,'2026-11-23')", [A]))[0].lecture_ok, true); n++;   // 签了到：完成
TODAY = '2026-12-06';
const prB = await call(B, 'select period_start::text p, lecture from api.period_record order by period_start desc');
assert.equal(prB.find((x) => x.p === '2026-11-23').lecture, null); n++;
assert.equal(prB.find((x) => x.p === '2026-11-09').lecture, 1); n++;
assert.equal((await call(A, 'select period_start::text p, lecture from api.period_record')).find((x) => x.p === '2026-11-23').lecture, 2); n++;
assert.equal((await call(B, 'select count(*)::int c from api.leave_mine'))[0].c, 0); n++;
// 「周日讲座连续三次缺席」不再列出
assert.equal((await call(D, "select count(*)::int c from api.path_alert where what like '%讲座%'"))[0].c, 0); n++;
console.log(`no-leave: ${n} assertions passed`);
