// 本期双周表漏登且上一期也没推进的，即刻停滞（0642）；只漏本期的到本期结束才停；登记日当天不算；研究目录带 stall。
// 只用虚构人员。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2026-11-23'::date) where key = 'daily_from'");
await db.exec("update path_param set value = to_jsonb('2026-12-07'::date) where key = 'progress_dual_from'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0, today = '2026-12-17';
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today, `${today}T10:00:00+08:00`]);
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
await ctx(null);
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo-smb-${++seq}`])).id;
const D = await user('虚构中心负责人', 'director'), P = await user('虚构负责人');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-SMB','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = async (code) => (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at) values($1,$1,$2,'paper',$3,true,false,'project','2026-11-01','2026-11-01') returning id", [code, P, topic])).id;
const bw = (u, per) => q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,$2,'idea','问','做','变','分','下',$3)", [u, per, P]);
const st = async (u) => (await one('select unit_stall($1) s', [u])).s;

const A = await unit('DEMO-A');                       // 两期都没登
const B = await unit('DEMO-B'); await bw(B, '2026-11-23'); // 上一期登了，本期漏登
const C = await unit('DEMO-C'); await bw(C, '2026-11-23'); await bw(C, '2026-12-07');

eq(await st(A), 'stalled', '上一期没推进、本期登记日已过没登：即刻停滞');
eq(await st(B), 'active', '只漏本期：本期结束前不停');
eq(await st(C), 'active', '本期登了：不停');
today = '2026-12-07'; await ctx(null);
eq(await st(A), 'active', '登记日当天还能登，不算');
today = '2026-12-22'; await ctx(null);
eq(await st(B), 'stalled', '只漏本期的，本期结束后停滞');
today = '2026-12-17'; await ctx(D); await db.exec('set role app_api');
const rows = await q("select code, stall from api.research_unit where code like 'DEMO-%' order by code");
await db.exec('reset role');
eq(rows.map((r) => [r.code, r.stall]), [['DEMO-A', 'stalled'], ['DEMO-B', 'active'], ['DEMO-C', 'active']], '研究目录 stall 与 unit_stall 一致');
console.log(`stall-missed-biweekly: ${n} 项通过`);
