// 发布前的联动检查（计划 1-7）：在内存 Postgres（PGlite）里应用全部迁移，读出最终的函数定义，列出三类问题。
//   一、改了状态列（status / stage / state / unit_status）却没调用 emit_event 的函数——现在只列出（警告），以后改成拦住发布
//   二、worker 登记的 RPC 里：用 need_role(...) 按角色判断、却没在 rbac_fn 里对上权限点的；以及看不出任何权限检查的
//   三、写死的名义币 / 实际币数额和天数（不在 path_param 里）
// 用法：node scripts/check-linkage.mjs [--strict] [--json]
//   --strict：第一类有问题时退出码为 1（发布流程以后改用这个）
//   --json：输出机器可读的结果
// 只读本仓库的迁移和 worker 源码，不连任何线上数据库。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

const strict = process.argv.includes('--strict');
const asJson = process.argv.includes('--json');
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) {
  try { await db.exec(readFileSync('supabase/migrations/' + f, 'utf8')); }
  catch (e) { console.error(`迁移 ${f} 执行失败：${e.message}`); process.exit(2); }
}
const fns = (await db.query(`
  select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, p.prosrc as src
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f' and p.prolang in (select oid from pg_language where lanname in ('plpgsql', 'sql'))`)).rows;
const rbac = new Set((await db.query('select fn from rbac_fn')).rows.map((r) => r.fn));
const params = new Set((await db.query('select key from path_param')).rows.map((r) => r.key));

// 去掉注释和字符串里的文字（中文提示里常有数字），只看代码
const code = (s) => s.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");

// ---------- 一、改状态没写事件 ----------
const STATUS = /\bupdate\s+([a-z_][a-z0-9_]*)\s+(?:as\s+)?(?:[a-z_][a-z0-9_]*\s+)?set\s+([\s\S]{0,400}?)(?:\bwhere\b|;|\breturning\b)/gi;
const noEvent = [];
for (const f of fns) {
  const c = code(f.src);
  if (/\bemit_event\s*\(/.test(c)) continue;
  const tables = new Set();
  for (const m of c.matchAll(STATUS)) if (/(?:^|[\s,])(status|stage|state|unit_status)\s*=/.test(m[2])) tables.add(m[1]);
  // 去掉只改队列、日志一类表的（它们本身就是记录，不是业务对象）
  for (const t of [...tables]) if (/^(feishu_outbox|event_queue|calendar_job|.*_job|.*_log|.*_sent|notice_.*|outbox.*)$/.test(t)) tables.delete(t);
  if (tables.size) noEvent.push({ fn: `${f.name}(${f.args})`, tables: [...tables].sort() });
}
noEvent.sort((a, b) => a.fn.localeCompare(b.fn));

// ---------- 二、RPC 的权限登记 ----------
const ts = readFileSync('worker/src/index.ts', 'utf8');
const block = ts.slice(ts.indexOf('export const RPC'), ts.indexOf('\n};', ts.indexOf('export const RPC')));
const rpcs = [...new Set([...block.matchAll(/^\s{2}([a-z_][a-z0-9_]*):\s*\[/gm)].map((m) => m[1]))].sort();
const byName = new Map();
for (const f of fns) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
const roleOnly = [], noCheck = [], missing = [];
for (const r of rpcs) {
  const defs = byName.get(r);
  if (!defs) { missing.push(r); continue; }
  const c = defs.map((d) => code(d.src)).join('\n');
  if (/\bneed_role\s*\(/.test(c) && !rbac.has(r)) roleOnly.push(r);
  else if (!/\b(need_perm|has_perm|has_scoped|need_role|user_perm|app_uid|app_role|can_[a-z_]+|is_on_project|promotion_can_notice)\s*\(/.test(c)) noCheck.push(r);
}

// ---------- 三、写死的币数和天数 ----------
const hard = [];
for (const f of fns) {
  const c = code(f.src);
  if (/^(pp_int|pp_text|todo_money|card_risk_bad)$/.test(f.name)) continue;
  const hits = [];
  for (const m of c.matchAll(/interval\s*''|make_interval\s*\(\s*days\s*=>\s*(\d+)/gi)) if (m[1] && Number(m[1]) > 1) hits.push(`${m[1]} 天`);
  // 字符串已被清空：interval '14 days' 这类在清空前取
  for (const m of f.src.replace(/--[^\n]*/g, '').matchAll(/interval\s+'(\d+)\s+days?'/gi)) if (Number(m[1]) > 1) hits.push(`${m[1]} 天`);
  for (const m of c.matchAll(/[+-]\s*(\d{1,3})\b(?!\s*\*)(?=[^\n]{0,20}(?:\)|;|,|\bthen\b|\band\b))/g)) {
    const ctx = c.slice(Math.max(0, m.index - 40), m.index);
    if (Number(m[1]) >= 2 && /(date|_on|_day|today|period|app_today\(\)|due)\s*$/i.test(ctx.trim())) hits.push(`${m[1]} 天（日期加减）`);
  }
  // 发币函数的调用里直接写的数额，如 coin_task_give(人, 'daily', 键, 2)
  for (const m of c.matchAll(/\b(coin_[a-z_]*give|coin_[a-z_]*award|give_coins?|mint_[a-z_]*|award_[a-z_]*)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/gi)) {
    const nums = [...m[2].matchAll(/(?:^|,)\s*(\d+(?:\.\d+)?)\s*(?=,|$)/g)].map((x) => Number(x[1])).filter((v) => v > 1);
    for (const v of nums) hits.push(`${v} 币（${m[1]}）`);
  }
  if (/coin|award|mint|token_/.test(f.name) || /\bcoin_[a-z_]+\b/.test(c)) {
    for (const m of c.matchAll(/\b(amount|coins?|award|reward)\b\s*(?::=|=|,)\s*(\d+(?:\.\d+)?)\b/gi)) if (Number(m[2]) > 1) hits.push(`${m[2]} 币（${m[1]}）`);
    for (const m of c.matchAll(/values\s*\(([^)]*)\)/gi)) for (const x of m[1].matchAll(/(?:^|,)\s*(\d+(?:\.\d+)?)\s*(?=,|$)/g)) if (Number(x[1]) > 1 && /coin|award/.test(c.slice(Math.max(0, m.index - 80), m.index))) hits.push(`${x[1]} 币（写入）`);
  }
  if (hits.length) hard.push({ fn: `${f.name}(${f.args})`, hits: [...new Set(hits)] });
}
hard.sort((a, b) => a.fn.localeCompare(b.fn));

const out = { no_event: noEvent, rpc_role_only: roleOnly, rpc_no_check: noCheck, rpc_missing_fn: missing, hard_coded: hard, path_param_keys: params.size };
if (asJson) console.log(JSON.stringify(out, null, 1));
else {
  console.log(`一、改了状态却没写事件的函数：${noEvent.length} 个（警告；以后发布时拦住）`);
  for (const x of noEvent) console.log(`  ${x.fn}  → ${x.tables.join('、')}`);
  console.log(`\n二、RPC 权限登记（worker 登记 ${rpcs.length} 个）`);
  console.log(`  按角色判断、rbac_fn 里没有对应权限点的：${roleOnly.length} 个`);
  for (const r of roleOnly) console.log(`    ${r}`);
  console.log(`  看不出权限检查的：${noCheck.length} 个`);
  for (const r of noCheck) console.log(`    ${r}`);
  if (missing.length) { console.log(`  worker 登记了、库里没有这个函数的：${missing.length} 个`); for (const r of missing) console.log(`    ${r}`); }
  console.log(`\n三、写死的币数和天数（不在 path_param 里；path_param 现有 ${params.size} 项）：${hard.length} 个函数`);
  for (const x of hard) console.log(`  ${x.fn}：${x.hits.join('；')}`);
}
process.exit(strict && (noEvent.length || missing.length) ? 1 : 0);
