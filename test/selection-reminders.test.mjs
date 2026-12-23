// 一键提醒双选已取消（0714）：两个函数一律拒绝，不写发件队列；旧的提醒记录保留。人员均为虚构
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (s, p = []) => (await db.query(s, p)).rows;
let n = 0;
for (const role of ['director', 'member']) {
  const id = (await q('insert into app_user(name,role) values($1,$2) returning id', ['虚构' + role, role]))[0].id;
  await q("select set_config('app.uid',$1,false)", [id]); await db.exec('set role app_api');
  for (const fn of ['preview_selection_reminders', 'send_selection_reminders']) { await assert.rejects(() => q(`select ${fn}()`), /双选已取消/); n++; }
  await db.exec('reset role');
}
assert.equal((await q("select count(*)::int c from feishu_outbox where payload ? 'selection_reminder'"))[0].c, 0); n++;
assert.equal((await q("select count(*)::int c from rbac_perm where code='selection.remind'"))[0].c, 0); n++;
assert.ok((await q("select to_regclass('selection_reminder_log') t"))[0].t, '旧记录保留'); n++;
console.log(`selection-reminders: ${n} passed`); process.exit(0);
