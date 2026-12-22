// 会议幻灯（#280、#283、#285）。只用虚构数据。核对：
//   一、api.finmeet_chart（0680）：只有参会人看得到；各项的数与议程文字同一口径（支出申请四类、经费卡余额、区间内到账与支出、备用金、人员按类别）；
//   二、翻页位置：与会者不能写，开会的人能写（自由浏览只在本机，不写位置）；
//   三、页面源码：自由浏览时不写位置、不办结报告；「还没提质疑的人」在幻灯上方单独一条，不压在质疑上；财务人事会议走幻灯，且现场页原有的议程、名单、纪要还在。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-17',false), set_config('app.now','2026-12-17T18:10:00+08:00',false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '']);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const user = async (name, role = 'member', kind = 'ra') => {
  const id = (await one('insert into app_user(name,role) values($1,$2) returning id', [name, role])).id;
  await q("insert into person(name,user_id,status,kind) values($1,$2,'active',$3)", [name, id, kind]);
  return id;
};
const D = await user('虚构中心负责人', 'director', 'teacher'), F = await user('虚构财务', 'finance', 'ra'), M = await user('虚构成员', 'member', 'master');
const ev = (await one("insert into attend_event(kind,held_on,started_at,code,recorded_by) values('finance','2026-12-17','2026-12-17T18:00:00+08:00','1234',$1) returning id", [D])).id;
const s = (await one("insert into meeting_session(kind,held_on,starts_at,status,event_id) values('finance','2026-12-17','2026-12-17T18:00:00+08:00','open',$1) returning id", [ev])).id;

// ---------- 一、配图的数 ----------
const cat = (await one("insert into budget_category(code,name) values('DEMO-C','虚构科目') returning id")).id;
const pj = (await one("insert into project(code,name,owner_id) values('DEMO-A','虚构课题',$1) returning id", [D])).id;
await q("insert into budget_year(year,due_date,stage,issued_at) values(2026,'2025-11-15','issued','2026-01-08T10:00:00+08:00') on conflict do nothing");
const pb = (await one("insert into project_budget(year,project_id,status,submitted_by,submitted_at) values(2026,$1,'submitted',$2,'2026-11-01T09:00:00+08:00') returning id", [pj, D])).id;
const ln = (await one("insert into project_budget_line(budget_id,category_id,purpose,q1,fixed) values($1,$2,'虚构用途',1000,1000) returning id", [pb, cat])).id;
await q("insert into petty_cash(requested_by,project_id,budget_line_id,purpose,amount,status) values($1,$2,$3,'虚构备用金',800,'approved')", [M, pj, ln]);
for (const u of [D, F]) assert.equal((await call(u, 'select count(*)::int c from api.finmeet_chart where event_id=$1', [ev]))[0].c, 1, '参会人看得到'); n++;
assert.equal((await call(M, 'select count(*)::int c from api.finmeet_chart'))[0].c, 0, '普通成员看不到'); n++;
assert.equal((await call(M, 'select finmeet_chart_data($1) d', [s]))[0].d, null, '普通成员直接调函数也取不到'); n++;
const c = (await call(F, 'select data from api.finmeet_chart where session_id=$1', [s]))[0].data;
const p = (await call(F, 'select agenda_parts p from api.finmeet where id=$1', [s]))[0].p;
assert.deepEqual(c.requests.map((r) => r.key), ['pending', 'committed', 'at_school', 'returned'], '支出申请四类，次序固定'); n++;
assert.deepEqual([c.petty.n, Number(c.petty.amount)], [1, 800], '未结清备用金'); n++;
assert.match(p.finance.find((x) => x.key === 'petty').line, /未结清 1 笔 800 元/, '与议程文字一致'); n++;
assert.deepEqual(Object.fromEntries(c.people.map((x) => [x.kind, x.n])), { teacher: 1, ra: 1, master: 1 }, '在册人员按类别'); n++;
assert.equal(c.budget_wait.length, 6); assert.equal(c.hr_open.length, 9); n++;
for (const k of ['flow', 'cards', 'budget', 'compute', 'assist']) assert.ok(c[k] != null, `有 ${k}`); n++;

// ---------- 二、翻页位置 ----------
await call(D, "select deck_set($1,'{\"key\":\"finance:flow\"}'::jsonb)", [ev]);
assert.equal((await call(F, 'select pos from api.meeting_deck where event_id=$1', [ev]))[0].pos.key, 'finance:flow', '与会者读得到开会的人翻到哪一页'); n++;
await assert.rejects(call(M, "select deck_set($1,'{\"key\":\"end\"}'::jsonb)", [ev]), /开会的人/); n++;

// ---------- 三、页面 ----------
const src = (f) => readFileSync('web/src/' + f, 'utf8');
const sync = src('deckSync.tsx'), deck = src('deck.tsx'), fin = src('finmeet.tsx'), live = src('live.tsx'), css = src('styles.css');
assert.ok(/const leading = organizer && open && !free/.test(sync) && /if \(!leading\) \{ setFreeState\(true\); return; \}/.test(sync), '自由浏览时翻页只改本机，不写位置'); n++;
assert.ok(sync.includes("t('自由浏览')") && sync.includes("t('同步翻页')"), '有两种模式的切换'); n++;
assert.ok(/const settles = leading \|\| \(organizer && !m\.open\)/.test(deck) && /d === 1 && kind === 'settle' && pitch && settles && !\(await settle\(pitch\)\)/.test(deck), '自由浏览翻过「办结」页不办结报告'); n++;
assert.ok(deck.indexOf('className="dk-side"') > 0 && deck.indexOf('className="dk-side"') < deck.indexOf('className="dk-stage"'), '名单在幻灯上方单独一条'); n++;
assert.ok(!/\.dk-side\{[^}]*position:absolute/.test(css) && !/\.dk-call\{[^}]*position:absolute/.test(css), '名单和「请某人说说」都不浮在质疑上面'); n++;
assert.ok(live.includes('<FinMeetDeck') && live.includes('<FinMeetLive') && live.includes('<MinutesBody'), '财务人事会议有幻灯，下面仍有议程、名单和纪要'); n++;
assert.ok(fin.includes("['finmeet_chart', { event_id: id }]") && !/元\/g/.test(fin), '图取视图的数，不从文字里抠金额'); n++;
assert.ok(readFileSync('worker/src/index.ts', 'utf8').includes("'finmeet_chart'"), '视图进了白名单'); n++;
console.log(`finmeet-deck: ${n} 项通过`);
