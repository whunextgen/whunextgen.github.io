// 在一台真的 Postgres 17 上跑全部数据库测试（与 npm test 同一张清单，只是 PGlite 换成真库）：
//   TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node test/pg17/run.mjs [并行数，默认 1] [只跑名字含此串的]
// 每个测试文件各建各的库，跑完删掉。用一台专门的、新初始化的服务器：有的测试自己建 anon 等角色（角色是整台服务器共用的）。用来确认迁移和业务函数在 NAS 上的普通 Postgres 17 上行为与 PGlite 一致。
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const files = [...pkg.scripts.test.matchAll(/node (test\/[\w.-]+\.test\.mjs)/g)].map((m) => m[1]);
const [par = '1', only = ''] = process.argv.slice(2);
// 自己建角色的测试（如 lock-anon 建 anon、app_api）要在别的测试的迁移建出 app_api 之前、单独先跑
const makesRoles = (f) => /create role app_api nologin;/.test(readFileSync(path.join(root, f), 'utf8'));
const list = files.filter((f) => f.includes(only));
const first = list.filter(makesRoles), rest = list.filter((f) => !makesRoles(f));
if (!process.env.TEST_PG_URL) { console.error('请设置 TEST_PG_URL'); process.exit(2); }

const run = (f) => new Promise((ok) => {
  const t0 = Date.now();
  const p = spawn(process.execPath, ['--import', './test/pg17/register.mjs', f], { cwd: root, env: process.env });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => p.kill('SIGKILL'), 15 * 60_000);
  p.on('close', (code) => { clearTimeout(timer); ok({ f, code, out, ms: Date.now() - t0 }); });
});

const results = [];
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const report = (r) => {
  results.push(r);
  console.log(`${r.code === 0 ? 'PASS' : 'FAIL'} ${r.f} (${(r.ms / 1000).toFixed(1)}s)`);
  if (r.code !== 0) {
    const tail = r.out.split('\n').filter(Boolean).slice(-15).join('\n');
    console.log(tail.split('\n').map((l) => '   | ' + l).join('\n'));
    console.log(`::error file=${r.f},title=pg17 failure::${esc(`FAIL ${r.f}\n${tail}`)}`);
  }
};
for (const f of first) report(await run(f));
let next = 0;
await Promise.all(Array.from({ length: Math.max(1, Number(par)) }, async () => {
  while (next < rest.length) report(await run(rest[next++]));
}));
// 收拾没 close 的测试库
const admin = postgres(process.env.TEST_PG_URL, { max: 1, onnotice: () => {} });
for (const { datname } of await admin`select datname from pg_database where datname like 'zz_t_%'`) await admin.unsafe(`drop database if exists "${datname}" with (force)`).catch(() => null);
await admin.end();
const failed = results.filter((r) => r.code !== 0);
console.log(`\n真 Postgres 测试：${results.length} 个文件，通过 ${results.length - failed.length}，失败 ${failed.length}`);
if (failed.length) console.log('失败：' + failed.map((r) => r.f).join(' '));
process.exit(failed.length ? 1 : 0);
