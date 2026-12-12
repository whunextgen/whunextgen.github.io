// 联动底座约定（0328）：emit_event 写事件；event_rule 登记的处理函数按对象和事件被调用（含 '*'）；
// 处理函数出错整笔回滚；rebuild_my_todo 把 todo_src_* 视图合成 my_todo_all。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;

await db.exec(`
  create table t_seen (h text, ev text, obj uuid);
  create function t_h1(e object_event) returns void language sql as $$ insert into t_seen values ('h1', e.event, e.obj_id) $$;
  create function t_h2(e object_event) returns void language sql as $$ insert into t_seen values ('h2', e.event, e.obj_id) $$;
  create function t_bad(e object_event) returns void language plpgsql as $$ begin raise exception 'boom'; end $$;
  insert into event_rule (obj_kind, event, handler) values ('thing','opened','t_h1'), ('thing','*','t_h2');
`);
const id = '00000000-0000-0000-0000-000000000001';
const eid = (await one(`select emit_event('thing', $1, 'opened', 'new', 'open', '{"x":1}') e`, [id])).e;
assert.ok(eid > 0); n++;
const ev = await one('select * from object_event where id = $1', [eid]);
assert.equal(ev.from_state, 'new'); assert.equal(ev.to_state, 'open'); assert.deepEqual(ev.data, { x: 1 }); n++;
assert.deepEqual((await q('select h from t_seen order by h')).map((r) => r.h), ['h1', 'h2']); n++;
await q(`select emit_event('thing', $1, 'closed')`, [id]);
assert.deepEqual((await q("select h from t_seen where ev = 'closed'")).map((r) => r.h), ['h2']); n++;
await q(`select emit_event('other', $1, 'opened')`, [id]);
assert.equal((await one("select count(*)::int c from t_seen")).c, 3); n++;

await q("insert into event_rule (obj_kind, event, handler) values ('thing','fail','t_bad')");
await assert.rejects(q(`select emit_event('thing', $1, 'fail')`, [id]), /boom/); n++;
assert.equal((await one("select count(*)::int c from object_event where event = 'fail'")).c, 0); n++;

assert.equal((await one('select count(*)::int c from my_todo_all')).c, 0); n++;
await db.exec(`
  create view todo_src_a as select '00000000-0000-0000-0000-0000000000aa'::uuid user_id, 'k1'::text kind, 'thing'::text obj_kind, '${id}'::uuid obj_id, '标题一'::text title, '#/x'::text link, now() since, null::date due;
  create view todo_src_b as select '00000000-0000-0000-0000-0000000000bb'::uuid user_id, 'k2'::text kind, 'thing'::text obj_kind, '${id}'::uuid obj_id, '标题二'::text title, '#/y'::text link, now() since, '2026-12-31'::date due;
  select rebuild_my_todo();
`);
assert.deepEqual((await q('select kind from my_todo_all order by kind')).map((r) => r.kind), ['k1', 'k2']); n++;
console.log(`${n} passed, 0 failed`);
