// 每一期独立判断停滞（0666）：停滞不带到下一期；期末三项没做齐的那一期过问一次；连续停滞照旧累计到终止。只用虚构人员。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2099-01-05'::text) where key = 'biweekly_until'");   // 本文件测的是还登双周表的各期（2027-01-04 起取消，见 biweekly-end.test.mjs）
for (const [k, v] of [['daily_from', '2026-11-23'], ['progress_dual_from', '2026-12-07'], ['stall_from', '2026-12-21']])
  await db.query('update path_param set value = to_jsonb($2::text) where key = $1', [k, v]);
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0;
const day = (d) => q("select set_config('app.uid','',false), set_config('app.today',$1,false), set_config('app.now',$2,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [d, `${d}T10:00:00+08:00`]);
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
await day('2026-12-22');
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-sep-${++seq}`])).id;
const D = await user('虚构中心负责人', 'director'), P = await user('虚构负责人');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-SEP','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = async (code) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,aldine_project_id) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01',$4) returning id", [code, P, topic, code.toLowerCase().replace(/[^a-z0-9]/g, '')])).id;
const bw = (u, per) => q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,$2,'idea','问','做','变','分','下',$3)", [u, per, P]);
const commit = (u, at) => q("insert into aldine_commit_seen(unit_id,hash,aldine,committed_at,author) select $1,$2,aldine_project_id,$3,'虚构' from project where id = $1", [u, (++seq).toString(16).padStart(40, 'e'), at]);
const st = async (u) => (await one('select unit_stall($1) s', [u])).s;
const tick = () => q('select unit_stall_tick()');
const inq = async (u) => (await q("select status from motion where ref_kind = 'unit_stall' and ref_id = $1 order by seq", [u])).map((r) => r.status);
const term = async (u) => (await q("select status from motion where ref_kind = 'project_end' and ref_id = $1", [u])).length;

// M：一直不登；E：12-21 登了但没有提交；K：三项做齐
const M = await unit('DEMO-SEP-M'), E = await unit('DEMO-SEP-E'), K = await unit('DEMO-SEP-K');
await bw(E, '2026-12-21'); await bw(K, '2026-12-21'); await commit(K, '2026-12-22T09:00:00+08:00');
// 旧规矩误记过的一条（只有记录，没有过问），不挡期末补记
await q("insert into stall_notice(project_id,period_start,status) values($1,'2026-12-21','stalled')", [E]);
await tick();
eq([await st(M), await st(E), await st(K)], ['stalled', 'active', 'active'], '12-21：只有没登双周表的停滞；12-07 不计');
eq([await inq(M), await inq(E), await inq(K)], [['seconded'], [], []]);

await day('2027-01-04'); await tick();
eq([await st(M), await st(E), await st(K)], ['active', 'active', 'active'], '新一期从正常开始');
eq([await inq(M), await inq(E), await inq(K)], [['seconded'], ['seconded'], []], '期末没做齐的那一期过问一次；漏登的已经过问过');
const msgs = async () => (await one("select count(*)::int c from feishu_outbox where user_id = $1", [P])).c;
const c0 = await msgs(); await tick(); eq(await msgs(), c0, '同一天再跑不重复通知');
await bw(E, '2027-01-04'); await commit(E, '2027-01-05T09:00:00+08:00');
eq(await inq(E), ['seconded'], '新一期登了双周表，上一期的过问不撤');
await day('2027-01-06'); await tick();
eq([await st(M), await st(E)], ['stalled', 'active'], '01-04 又漏登：这一期停滞');
eq((await one('select unit_stall_run($1, $2) k', [M, '2027-01-04'])).k, 2, '连续两期');
eq(await term(M), 0);

await day('2027-01-18'); eq(await st(M), 'active', '登记日当天只连续两期');
await day('2027-01-19'); await tick();
eq([await st(M), await term(M)], ['terminate', 1], '连续三期停滞：列终止议题');
eq((await one("select count(*)::int c from stall_notice where project_id = $1 and period_start = '2027-01-04' and ended_at is not null", [E])).c, 0, 'E 在 01-04 一期做齐，不记');
console.log(`stall-each-period: ${n} 项通过`);
