// 联动修补第二轮 o 线（0510）：系统与手册。只用虚构人员和虚构数据。核对：
// 一、审计日志：中心负责人经 api.audit_log 看得到，成员看不到；敏感字段不显示；投稿表挂了审计
// 二、退出登录：session_logout 让旧会话失效，本人的访问令牌照常能用
// 三、起始日期参数在规则参数里可看可改，不能留空，只认日期
// 四、在途事项：各线待办汇成 api.track_open，列出在等谁；中心负责人看全部，其余的人看自己在等的和经手过的
// 五、模型：用量记到 API 资源；余额不足当天提醒资源岗一次；没有模型当天提醒中心负责人一次；录音补漏按资源编号取
// 六、指南里的 {p:键} 都能在 api.guide_param 里找到
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const TODAY = '2026-12-10', NOW = '2026-12-10T10:00:00+08:00';
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', TODAY, NOW]);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
let seen = 0;
const fresh = async () => { const r = await q('select id, user_id, payload from feishu_outbox where id > $1 order by id', [seen]); if (r.length) seen = Number(r[r.length - 1].id); return r; };
const BANNED = /请假|缺席|补看/;

let seq = 0;
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await q('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_otest${String(++seq).padStart(8, '0')}`]))[0].id;
  await q("insert into person(name,user_id,status,rank,joined_on) values($1,$2,'active',$3,'2026-01-01')", [name, id, rank]);
  return id;
};
const grant = (u, code) => q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [u, code]);
const D = await user('虚构主任', 'director', 'director');
const M = await user('虚构成员甲'), M2 = await user('虚构成员乙');
const R = await user('虚构资源岗', 'member', 'assistant'); await grant(R, 'resource_admin');
await fresh();

// ---------- 一、审计日志 ----------
await call(D, "select set_rule_param('assist_hours', '36'::jsonb)");
const au = await call(D, "select actor_name, action, entity, detail from api.audit_log where entity = 'path_param'");
assert.ok(au.some((r) => r.actor_name === '虚构主任' && ['INSERT', 'UPDATE'].includes(r.action))); n++;                 // 中心负责人看得到谁改了参数
assert.equal((await call(M, 'select count(*)::int c from api.audit_log'))[0].c, 0); n++;               // 成员看不到
const red = await one(`select audit_redact('{"old":{"cipher":"x","name":"甲"},"new":{"cipher":"y","name":"乙","bank_no":"6222"},"hash":"h"}'::jsonb) r`);
assert.equal(red.r.old.cipher, '（不显示）'); assert.equal(red.r.new.bank_no, '（不显示）'); assert.equal(red.r.hash, '（不显示）'); assert.equal(red.r.new.name, '乙'); n++;
assert.ok(await one("select 1 from pg_trigger where tgname = 'audit' and tgrelid = 'submission'::regclass")); n++;   // 投稿表补了审计

// ---------- 二、退出登录 ----------
const v0 = (await one('select session_version v from app_user where id = $1', [M])).v;
const tok = await val(M, "select create_api_token('虚构智能体', 'abababababababababababababababababababababababababababababababab', 'abcd', false, 30)");
assert.equal((await call(null, 'select token_id from api_token_login($1)', ['abababababababababababababababababababababababababababababababab'])).length, 1); n++;
await call(M, 'select session_logout()');
assert.equal(await val(null, 'select session_ok($1, $2)', [M, v0]), false); n++;                      // 旧会话（包括复制出去的 cookie）失效
assert.equal(await val(null, 'select session_ok($1, $2)', [M, v0 + 1]), true); n++;                  // 重新登录签新版本号
assert.equal((await call(null, 'select token_id from api_token_login($1)', ['abababababababababababababababababababababababababababababababab']))[0].token_id, tok); n++;   // 令牌照常能用
assert.ok(await one("select 1 from audit_log where action = 'LOGOUT' and actor = $1", [M])); n++;
await call(null, 'select session_logout()');                                                             // 没登录的不报错

// ---------- 三、起始日期参数 ----------
const sp = await call(M, "select key, kind, value from api.rule_param where grp = '起始日期' order by sort");
assert.deepEqual(sp.map((r) => r.key), ['daily_from', 'signin_only_from', 'snapshot_notice_from', 'council_live_from', 'schedule_live_from', 'agenda_from', 'progress_dual_from', 'stall_from', 'pr_bounty_from', 'iter_coin_from', 'biweekly_until', 'unit_name_due']); n++;
assert.ok(sp.every((r) => r.value !== null || r.key === 'stall_from')); n++;                           // 迁移里写的数都看得到；stall_from 空值表示不限制（0664）
await call(D, "select set_rule_param('daily_from', '\"2026-12-14\"'::jsonb)");
assert.equal((await one("select value #>> '{}' v from path_param where key = 'daily_from'")).v, '2026-12-14'); n++;
await raises(/不能留空/, D, "select set_rule_param('daily_from', 'null'::jsonb)");
await raises(/不能留空/, D, "select set_rule_param('schedule_live_from', 'null'::jsonb)");
await raises(/须是日期/, D, "select set_rule_param('signin_only_from', '\"明天\"'::jsonb)");
await raises(/须是日期/, D, "select set_rule_param('council_live_from', '\"2026-12-01T00:00:00+08\"'::jsonb)");
await raises(/42501|权限|不能/, M, "select set_rule_param('daily_from', '\"2026-12-28\"'::jsonb)");
await call(D, "select set_rule_param('schedule_live_from', '\"2026-12-01T09:00:00+08:00\"'::jsonb)");
assert.ok((await one("select 1 from object_event where obj_kind = 'rule_param' and data->>'key' = 'daily_from'"))); n++;

// ---------- 四、在途事项 ----------
const OBJ = (await one('select gen_random_uuid() id')).id, OBJ2 = (await one('select gen_random_uuid() id')).id;
await q(`create view todo_src_zz_otest as
  select $$${M2}$$::uuid as user_id, 'otest_wait'::text as kind, 'otest'::text as obj_kind, $$${OBJ}$$::uuid as obj_id, '虚构事项待审'::text as title, '#/tasks'::text as link, now() - interval '9 days' as since, null::date as due
  union all select $$${D}$$::uuid, 'otest_wait', 'otest', $$${OBJ}$$::uuid, '虚构事项待审', '#/tasks', now() - interval '3 days', null::date
  union all select $$${D}$$::uuid, 'otest_wait', 'otest', $$${OBJ2}$$::uuid, '虚构另一件', '#/tasks', now(), null::date`);
await q('select rebuild_my_todo()');
await call(M, "select emit_event('otest', $1, 'submitted', null, 'pending', '{}'::jsonb)", [OBJ]);   // 甲经手了第一件
let tr = await call(D, 'select obj_id, waiting_on, waiting_n, mine from api.track_open where obj_kind = $1', ['otest']);
assert.equal(tr.length, 2); n++;                                                                         // 中心负责人看全部
const t1 = tr.find((r) => r.obj_id === OBJ);
assert.equal(t1.waiting_n, 2); assert.match(t1.waiting_on, /虚构主任/); assert.match(t1.waiting_on, /虚构成员乙/); n++;
tr = await call(M, 'select obj_id, waiting_on, mine from api.track_open where obj_kind = $1', ['otest']);
assert.deepEqual(tr.map((r) => r.obj_id), [OBJ]); assert.equal(tr[0].mine, false); n++;                 // 经手人看得到自己办的那件在等谁
tr = await call(M2, 'select obj_id, mine from api.track_open where obj_kind = $1', ['otest']);
assert.deepEqual(tr.map((r) => [r.obj_id, r.mine]), [[OBJ, true]]); n++;                               // 等着办的人看得到自己那件
tr = await call(R, 'select obj_id from api.track_open where obj_kind = $1', ['otest']);
assert.equal(tr.length, 0); n++;                                                                         // 无关的人看不到
await q("create or replace view todo_src_zz_otest as select null::uuid as user_id, null::text as kind, null::text as obj_kind, null::uuid as obj_id, null::text as title, null::text as link, null::timestamptz as since, null::date as due where false");   // 测试用的待办来源清空

// ---------- 五、模型 ----------
const RES = (await one("insert into resource(kind,name,provider,model,note) values('api','虚构模型资源','Anthropic','claude-opus-5-5','虚构') returning id")).id;
const TR = (await one("insert into resource(kind,name,provider,note) values('api','虚构 TokRouter 额度','TokRouter','虚构') returning id")).id;
await q("insert into secret(owner_kind,owner_id,cipher) values('resource',$1,'v1.demo.cipher')", [RES]);
await raises(/42501|权限|不能/, M, 'select set_transcript_llm($1)', [RES]);
await raises(/已登记密钥/, R, 'select set_transcript_llm($1)', [TR]);
await call(R, 'select set_transcript_llm($1)', [RES]);
assert.equal((await call(null, 'select id from transcript_llm()'))[0].id, RES); n++;                    // 按编号取，不看名称
assert.equal((await call(R, 'select resource_name from api.transcript_llm_setting'))[0].resource_name, '虚构模型资源'); n++;
await call(null, "select llm_usage_log($1, 'Anthropic', 'claude-opus-5-5', '录音稿提取质疑', 1200, 300)", [RES]);
await fresh();
await call(null, "select llm_usage_log(null, 'TokRouter', 'demo-model', '人事抽取邮件', 0, 0, false, '402 TokRouter 余额不足', $1)", [M]);
await call(null, "select llm_usage_log(null, 'TokRouter', 'demo-model', '人事抽取邮件', 0, 0, false, '402 TokRouter 余额不足', $1)", [M]);
let out = await fresh();
const quota = out.filter((r) => /TokRouter 余额不足/.test(r.payload.text ?? ''));
assert.equal(quota.filter((r) => r.user_id === R).length, 1); assert.equal(new Set(quota.map((r) => r.user_id)).size, quota.length); n++;   // 资源岗当天只收到一次
const use = await call(R, 'select resource_id, purpose, input_tokens, ok from api.llm_usage order by id');
assert.equal(use.length, 3); assert.equal(use[0].resource_id, RES); assert.equal(use[0].input_tokens, 1200); n++;
assert.equal(use[1].resource_id, TR); assert.equal(use[1].ok, false); n++;                              // TokRouter 按服务商对上资源
assert.equal((await call(M, 'select count(*)::int c from api.llm_usage'))[0].c, 0); n++;
await raises(/42501|当前角色/, M, "select llm_usage_log(null, 'x', 'x', 'x', 1, 1)");
assert.equal(await val(null, "select llm_missing_alert('录音稿提取质疑')"), true);
assert.equal(await val(null, "select llm_missing_alert('质疑归类')"), false); n++;                        // 一天一次
out = await fresh();
const miss = out.filter((r) => /没有可用的模型/.test(r.payload.text ?? ''));
assert.equal(miss.length, 1); assert.equal(miss[0].user_id, D); n++;

// ---------- 六、指南里的数字 ----------
await call(D, "select set_rule_param('assist_hours', '48'::jsonb)");
const gp = new Map((await call(M, 'select key, value from api.guide_param')).map((r) => [r.key, r.value]));
assert.equal(gp.get('assist_hours'), '48'); assert.equal(gp.get('assist_rate_min_pct'), '50'); n++;
assert.equal(gp.get('coin.respond'), '16'); assert.equal(gp.get('coin.feedback_adopted.cap'), '20'); n++;
const guide = readFileSync('web/src/guide.tsx', 'utf8');
const keys = [...new Set([...guide.matchAll(/\{p:([\w.]+)\}/g)].map((m) => m[1]))];
assert.ok(keys.length >= 10); n++;
for (const k of keys) assert.ok(gp.has(k) && gp.get(k) != null, `指南里的 {p:${k}} 没有对应的参数`);
n++;
await call(D, "select set_rule_param('assist_hours', '24'::jsonb)");
assert.equal((await call(M, "select value from api.guide_param where key = 'assist_hours'"))[0].value, '24'); n++;   // 改了参数，指南跟着变

// 用语
const all = await q('select payload from feishu_outbox');
assert.ok(all.every((r) => !BANNED.test(JSON.stringify(r.payload)))); n++;
console.log(`o-system: ${n} 项通过`);
