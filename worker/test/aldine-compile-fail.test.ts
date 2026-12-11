// 编译失败留记录、模板版本号登记（#275）：真实迁移跑在 PGlite 里
import { PGlite } from '@electric-sql/pglite';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

let bad = 0, n = 0;
const ok = (c: unknown, name: string) => { n++; if (!c) { bad++; console.log('FAIL', name); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${name}：${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const threw = async (f: () => Promise<unknown>, name: string) => {
  n++;
  try { await f(); bad++; console.log('FAIL', name, '（应当报错但没报）'); return null; }
  catch (e) { return e as Error; }
};

const dir = new URL('../../supabase/migrations/', import.meta.url).pathname;
const db = new PGlite();
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
for (const f of files) {
  const sql = await readFile(join(dir, f), 'utf8');
  try { await db.exec(sql); } catch (e) {
    console.log('迁移出错', f, (e as Error).message);
    process.exit(1);
  }
}
console.log(`迁移 ${files.length} 个已跑完`);

// 造一位登录用户（函数里用 app_uid() / app_role()）
await db.exec(`
  insert into app_user (id, feishu_union_id, name) values
    ('aaaaaaaa-1111-4111-8111-111111111111', 'u-1', '虚构甲')
  on conflict do nothing;
`);

// ---------- 编译失败：落库 ----------
await db.exec(`select set_config('app.uid', 'aaaaaaaa-1111-4111-8111-111111111111', false);`);

const failCount = async () => Number((await db.query<{ c: number }>('select count(*)::int as c from aldine_compile_fail')).rows[0].c);

await db.exec(`select aldine_compile_fail('demoproj01', 'tok-1', 'failed', null, '[{"file":"main.tex","line":3,"message":"Undefined"}]'::jsonb, 'Undefined control sequence');`);
eq(await failCount(), 1, '记了一条编译失败');
{ const r = (await db.query<any>('select aldine, token_id, kind, error, jsonb_array_length(errors) as e from aldine_compile_fail')).rows[0];
  eq([r.aldine, r.token_id, r.kind, r.e, typeof r.error], ['demoproj01', 'tok-1', 'failed', 1, 'string'], '字段写对了'); }

await db.exec(`select aldine_compile_fail('demoproj01', 'tok-1', 'quota');`);
eq((await db.query<any>('select kind from aldine_compile_fail order by id desc limit 1')).rows[0].kind, 'quota', '额度用完记成 quota');
await db.exec(`select aldine_compile_fail('demoproj01', 'tok-1', '胡说');`);
eq((await db.query<any>('select kind from aldine_compile_fail order by id desc limit 1')).rows[0].kind, 'failed', '认不出的类型归 failed');

// 项目编号不对 / 空：不记
{ const before = await failCount();
  await db.exec(`select aldine_compile_fail('../../etc', 'tok-1'); select aldine_compile_fail(null, 'tok-1'); select aldine_compile_fail('', 'tok-1');`);
  eq(await failCount(), before, '项目编号不对的不记'); }

// 研究单元不存在：置空照样记
{ const before = await failCount();
  await db.exec(`select aldine_compile_fail('demoproj01', 'tok-1', 'failed', '99999999-9999-4999-8999-999999999999');`);
  eq(await failCount(), before + 1, '单元不存在也记（不因外键丢一条）');
  eq((await db.query<any>('select unit_id from aldine_compile_fail order by id desc limit 1')).rows[0].unit_id, null, '单元置空'); }

// 错误摘要截 300 字
await db.exec(`select aldine_compile_fail('demoproj01', 'tok-1', 'failed', null, '[]'::jsonb, '${'字'.repeat(400)}');`);
eq((await db.query<any>('select length(error) as l from aldine_compile_fail order by id desc limit 1')).rows[0].l, 300, '错误摘要截到 300 字');

// ---------- 编译失败：视图 ----------
{ const r = (await db.query<any>('select count(*)::int as c from api.aldine_compile_fail')).rows[0];
  ok(Number(r.c) >= 4, '本人看得到自己这批记录'); }
{ const r = (await db.query<any>('select count(*)::int as c from api.aldine_compile_fail_daily')).rows[0];
  ok(Number(r.c) >= 1, '按天汇总看得到'); }
{ const r = (await db.query<any>(`select hits from api.aldine_compile_fail_daily where aldine = 'demoproj01' and kind = 'failed'`)).rows;
  ok(r.length === 1 && Number(r[0].hits) >= 3, '同一天同一项目同一类型合成一行'); }
{ const r = (await db.query<any>(`select last_error from api.aldine_compile_fail_daily where aldine = 'demoproj01' and kind = 'failed'`)).rows;
  ok(r.length === 1 && typeof r[0].last_error === 'string', '带上最后一条错误'); }
// 没登录：看不到
await db.exec(`select set_config('app.uid', '', false);`);
{ const r = (await db.query<any>('select count(*)::int as c from api.aldine_compile_fail')).rows[0];
  eq(Number(r.c), 0, '没登录看不到'); }

// ---------- 读不到 Aldine 时照常收下，记一条「未核对」 ----------
await db.exec(`select set_config('app.uid', 'aaaaaaaa-1111-4111-8111-111111111111', false);`);
await db.exec(`select aldine_commit_unverified_note('demoproj01', '${'a'.repeat(40)}', null, '读不到 Aldine 的提交记录');`);
{ const r = (await db.query<any>('select commit, checked, reason from aldine_commit_unverified order by id desc limit 1')).rows[0];
  eq([r?.commit, r?.checked, r?.reason], ['a'.repeat(40), false, '读不到 Aldine 的提交记录'], '记了一条未核对'); }

// ---------- 模板版本号登记 ----------
await db.exec(`select set_config('app.uid', 'aaaaaaaa-1111-4111-8111-111111111111', false);`);

const note = async (w: string, v: string, s: string | null = null) =>
  (await db.query<{ r: boolean }>('select arxiv_template_note($1, $2, $3) as r', [w, v, s])).rows[0].r;

// 没权限：拒绝
eq((await threw(() => note('repo', 'v1'), '没有权限登记模板版本'))?.message?.includes('权限'), true, '没有权限时提示权限');

// 给主任权限
await db.exec(`
  insert into app_user (id, feishu_union_id, name) values
    ('bbbbbbbb-2222-4222-8222-222222222222', 'u-2', '虚构主任')
  on conflict do nothing;
`);
await db.exec(`select set_config('app.uid', 'bbbbbbbb-2222-4222-8222-222222222222', false);`);

// 仍然没角色：还是拒
{ const e = await threw(() => note('repo', 'v1'), '普通用户仍然没权限');
  ok(!!e, '普通用户仍然没权限'); }

console.log(bad ? `aldine-compile-fail: ${bad}/${n} failed` : `aldine-compile-fail: ${n} ok`);
if (bad) process.exit(1);
