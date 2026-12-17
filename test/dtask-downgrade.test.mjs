// 主线任务逾期下调身份一级（0645）：开关默认关、不追溯；下调记身份变化、私信本人和布置人；Intern 改为离开登记送审批、批准后离开；
// 每条至多一次；长期不在岗标记：不下达、不下调、不排面谈。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
let clock = { today: '2026-12-14', now: '2026-12-14T10:00:00+08:00' };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', clock.today, clock.now]);
const as = async (uid, fn) => { await ctx(uid); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); await ctx(null); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = async (sql, p = []) => { await ctx(null); return q(sql, p); };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, kind, rank = 'intern', role = 'member') => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,kind,rank) values($1,$2,'active',$3,$4)", [name, id, kind, rank]);
  return id;
};
const pid = async (u) => (await one('select id from person where user_id = $1', [u])).id;
const rank = async (u) => (await one('select rank from person where user_id = $1', [u])).rank;
const texts = async (u) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1 order by id", [u])).map((r) => r.t ?? '');

const D = await user('虚构中心负责人', 'teacher', 'director', 'director');
const HR = await user('虚构人事', 'teacher', 'researcher');
const hrRole = (await one("select r.code from rbac_role r join rbac_role_perm rp on rp.role_id = r.id where rp.perm = 'people.manage' and r.code <> 'director' limit 1")).code;
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [HR, hrRole]);
const OLD = await user('虚构博士旧', 'phd', 'researcher');   // 开关打开前已逾期
const RS = await user('虚构博士甲', 'phd', 'researcher');
const RI = await user('虚构硕士乙', 'master', 'intern');
const AW = await user('虚构博士丙', 'phd', 'assistant');      // 长期不在岗标记
const LATE = await user('虚构博士丁', 'phd', 'assistant');    // 标记前已下达
const UP = await user('虚构博士戊', 'phd', 'assistant');      // 一度是 Intern

await q("update director_task set assigner_id = $1", [D]);
await q("update path_param set value = 'true' where key = 'director_task_on'");
const A = (await one("select id from director_task where code = 'thesis_unit'")).id;
const due1 = '2026-12-15T10:00:00+08:00';
await q('update director_task set due_at = $2 where id = $1', [A, due1]);

// ---------- 〇、默认关；标记只有中心负责人能设；标着的人不下达 ----------
assert.equal((await one("select value from path_param where key = 'dtask_down_on'")).value, false, '开关默认关'); n++;
assert.equal((await one("select kind from rule_param_def where key = 'dtask_down_on'")).kind, 'bool'); n++;
const pAW = await pid(AW);
await raises(/中心负责人/, () => call(HR, 'select set_person_away($1,true)', [pAW]));
await call(D, 'select set_person_away($1,true)', [await pid(AW)]);
assert.ok((await call(D, 'select away_since from api.person where id = $1', [await pid(AW)]))[0].away_since, '人员档案页读得到标记'); n++;
await sys('select director_task_tick()');
const items = async (u) => (await one('select count(*)::int c from director_task_item where user_id = $1', [u])).c;
assert.equal(await items(AW), 0, '标着的不下达'); n++;
assert.equal(await items(RS), 1); n++;
assert.equal(await items(RI), 0, 'Intern 不下「建立毕业论文研究单元」'); n++;
// 在办条目的本人成了 Intern：撤销（不算逾期）；再成为 Assistant、仍在截止之前：另下一条，撤销的那条不动
await q("update person set rank = 'intern' where user_id = $1", [UP]);
await sys('select director_task_tick()');
assert.equal((await one('select status from director_task_item where user_id = $1', [UP])).status, 'cancelled'); n++;
await sys('select director_task_tick()');
assert.equal(await items(UP), 1, 'Intern 期间不再下'); n++;
await q("update person set rank = 'assistant' where user_id = $1", [UP]);
await sys('select director_task_tick()');
assert.deepEqual((await q('select key, status from director_task_item where user_id = $1 order by issued_at, key', [UP])).map((r) => r.status).sort(), ['cancelled', 'open']); n++;
assert.equal((await one("select key from director_task_item where user_id = $1 and status = 'open'", [UP])).key, UP + ':2'); n++;
await q("update person set away_since = current_date where user_id = $1", [UP]);   // 后面不再关心此人

// ---------- 一、开关关着时逾期：不下调，打开后也不追溯 ----------
// OLD 的条目先单独逾期：别人的截止往后挪
await q('update director_task_item set due_at = $2 where task_id = $1 and user_id <> $3', [A, '2026-12-20T10:00:00+08:00', OLD]);
clock = { today: '2026-12-15', now: '2026-12-15T11:00:00+08:00' };
await sys('select director_task_tick()');
assert.equal((await one('select status from director_task_item where user_id = $1', [OLD])).status, 'overdue'); n++;
assert.equal(await rank(OLD), 'researcher', '开关关着不下调'); n++;
await q("update path_param set value = 'true' where key = 'dtask_down_on'");
await sys('select director_task_tick()');
assert.equal(await rank(OLD), 'researcher', '打开前已逾期的不追溯'); n++;
assert.equal((await one('select count(*)::int c from dtask_down')).c, 0); n++;

// 下达后才标记的人：逾期时不下调、不排面谈
await call(D, 'select set_person_away($1,true)', [await pid(LATE)]);
await q("update path_param set value = 'true' where key = 'dmeet_on'");
await call(D, `select dmeet_set_slots('[{"dow":1,"start":540,"end":1020},{"dow":2,"start":540,"end":1020},{"dow":3,"start":540,"end":1020},{"dow":4,"start":540,"end":1020},{"dow":5,"start":540,"end":1020}]'::jsonb)`);

// ---------- 二、打开后逾期：下调一级 ----------
const coins0 = await one('select count(*)::int c from coin_ledger where user_id = $1', [RS]);
clock = { today: '2026-12-20', now: '2026-12-20T11:00:00+08:00' };
await sys('select director_task_tick()');
assert.equal(await rank(RS), 'assistant', 'Researcher 下调为 Assistant'); n++;
const rc = await one('select from_rank, to_rank, basis, decided_by from rank_change where person_id = $1 order by decided_at desc limit 1', [await pid(RS)]);
assert.deepEqual([rc.from_rank, rc.to_rank, rc.decided_by], ['researcher', 'assistant', null]); n++;
assert.match(rc.basis, /主线任务「.+」逾期，按培养路径第二十四条下调一级/); n++;
const dd = await one('select action, from_rank, to_rank, rank_change_id from dtask_down d join director_task_item i on i.id = d.item_id where i.user_id = $1', [RS]);
assert.equal(dd.action, 'down'); assert.ok(dd.rank_change_id, '记下由哪一条引起'); n++;
assert.ok((await one("select count(*)::int c from object_event where obj_kind = 'person' and event = 'rank_changed' and obj_id = $1", [await pid(RS)])).c >= 1, '写 rank_changed 事件'); n++;
const tRS = (await texts(RS)).filter((s) => /身份调整通知/.test(s));
assert.equal(tRS.length, 1); assert.match(tRS[0], /北京时间/); assert.match(tRS[0], /Researcher 下调一级为 Assistant（RA）/); n++;
assert.ok((await texts(D)).some((s) => /虚构博士甲 的主线任务.+其身份已由 Researcher 下调一级/.test(s)), '私信布置人'); n++;
assert.equal((await one('select count(*)::int c from coin_ledger where user_id = $1', [RS])).c, coins0.c, '不动名义币'); n++;
// 面谈照旧另排
assert.equal((await one('select count(*)::int c from dmeet where guest_id = $1', [RS])).c, 1, '0615 面谈照排'); n++;
// 页面
const vi = (await call(RS, 'select down_action, down_from, down_to from api.director_task_item where user_id = $1', [RS]))[0];
assert.deepEqual(vi, { down_action: 'down', down_from: 'researcher', down_to: 'assistant' }); n++;
assert.equal((await call(RS, 'select down_on from api.director_task limit 1'))[0].down_on, true); n++;

// ---------- 三、Intern：不下调，离开登记送审批 ----------
// 毕业论文两项不下给 Intern；这里直接造一条已逾期的条目，验证 Intern 的办理
const itRI = (await one("insert into director_task_item (task_id, key, user_id, due_at, status, overdue_at) values ($1, 'demo-ri', $2, $3, 'overdue', now()) returning id", [A, RI, due1])).id;
assert.equal((await sys('select dtask_downgrade($1) r', [itRI]))[0].r, 'leave'); n++;
assert.equal(await rank(RI), 'intern'); n++;
const x = await one("select id, state, via, approver_id, owner_id, public_note from hr_exit where person_id = $1", [await pid(RI)]);
assert.equal(x.state, 'pending'); assert.equal(x.via, 'record'); assert.equal(x.approver_id, D); assert.equal(x.owner_id, HR); n++;
assert.match(x.public_note, /按培养路径第二十四条办理离开/); n++;
assert.equal((await one("select count(*)::int c from hr_approval where object_kind = 'exit' and object_id = $1 and state = 'pending'", [x.id])).c, 1); n++;
assert.equal((await one("select action from dtask_down d join director_task_item i on i.id = d.item_id where i.user_id = $1", [RI])).action, 'leave'); n++;
assert.ok((await texts(RI)).some((s) => /离开办理通知/.test(s) && /北京时间/.test(s)), '私信本人'); n++;
assert.ok((await texts(D)).some((s) => /离开登记已送您审批/.test(s)), '私信布置人（审批人）'); n++;
assert.equal((await one("select status from person where user_id = $1", [RI])).status, 'active', '审批前档案不动'); n++;

// ---------- 四、长期不在岗：不下调、不排面谈 ----------
assert.equal((await one('select status from director_task_item where user_id = $1', [LATE])).status, 'overdue'); n++;
assert.equal(await rank(LATE), 'assistant', '标着的不下调'); n++;
assert.equal((await one('select count(*)::int c from dmeet where guest_id = $1', [LATE])).c, 0, '标着的不排面谈'); n++;
assert.equal((await one('select count(*)::int c from dtask_down d join director_task_item i on i.id = d.item_id where i.user_id = $1', [LATE])).c, 0); n++;

// ---------- 五、幂等：再跑、事件重放都不再办 ----------
await sys('select director_task_tick()');
const itRS = (await one('select id from director_task_item where user_id = $1', [RS])).id;
assert.equal(await sys('select dtask_downgrade($1) r', [itRS]).then((r) => r[0].r), null); n++;
assert.equal(await rank(RS), 'assistant', '一条只下调一次'); n++;
assert.equal((await one('select count(*)::int c from rank_change where person_id = $1', [await pid(RS)])).c, 1); n++;

// ---------- 六、审批人批准：照 0591 办理离开 ----------
await call(D, 'select set_person_away($1,false)', [await pid(LATE)]);
assert.equal((await one('select away_since from person where user_id = $1', [LATE])).away_since, null, '撤标记'); n++;
const ap = await one("select id, revision from hr_approval where object_kind = 'exit' and object_id = $1 and state = 'pending'", [x.id]);
await q("update hr_exit set state = 'approved' where id = $1", [x.id]);
await q("update hr_approval set state = 'approved', decided_at = now() where id = $1", [ap.id]);
assert.equal((await one("select status from person where user_id = $1", [RI])).status, 'left', '批准后离开'); n++;

// 用语
for (const s of [...await texts(RS), ...await texts(RI), ...await texts(D), readFileSync('supabase/migrations/0645_dtask_overdue_downgrade.sql', 'utf8')]) assert.doesNotMatch(s, /请假|缺席|补看/);
n++;
console.log(`dtask-downgrade: ${n} 项通过`);
