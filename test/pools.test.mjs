// 投稿池（0789）：几个会的池子同时开着。只用虚构数据。核对：
// 一、上线：以前的 ARR 申请、担保、检查、编号一行不改，只有显示的名字变；二、两个池子各算各的名额，开别的会不影响 ARR 本轮；
// 三、ICML 的篇数和审稿资格规则、互审人；四、换会连着申请一起转，没有开着的照旧只写建议，以前建议过的可以再转；五、步骤可以关；
// 六、谁看得到、谁能办；七、接口和智能体的旧写法照旧是 ARR 本轮；八、开池子和改池子的核对；九、迁移重跑。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { RPC, VIEWS } from '../worker/src/index.ts';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), FILE = '0789_pools.sql', sql0789 = readFileSync('supabase/migrations/' + FILE, 'utf8');
for (const f of files.filter((x) => x < FILE)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const err = async (uid, sql, p = []) => { try { await as(uid, sql, p); return null; } catch (e) { return e.message; } };
// 和接口层一样：按登记的参数名和类型拼，没给的是空
const args = (fn, body) => RPC[fn].map(([k, type]) => { const v = body[k]; if (v === undefined || v === null || v === '') return null; if (type === 'jsonb') return JSON.stringify(v); return type.endsWith('[]') ? `{${v.map((x) => `"${x}"`).join(',')}}` : String(v); });
const text = (fn) => `select public.${fn}(${RPC[fn].map(([, type], i) => `$${i + 1}::text::${type}`).join(', ')}) r`;
const call = async (uid, fn, body) => (await as(uid, text(fn), args(fn, body)))[0].r;
const no = async (what, re, uid, fn, body) => { const m = await err(uid, text(fn), args(fn, body)); assert.ok(m, `${what}：应当报错`); assert.match(m, re, `${what}：${m}`); n++; };
const clock = async (day, at) => q("select set_config('app.today',$1,false), set_config('app.now',$2,false)", [day, at ?? `${day} 10:00+08`]);
await clock('2026-12-30');

const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'test_' + name])).id;
const D = await user('虚构中心负责人', 'director'), HR = await user('虚构人事'), SEC = await user('虚构秘书'), O = await user('虚构负责人'), O2 = await user('虚构负责人二'), M = await user('虚构成员'), X = await user('虚构无关人'), PA = await user('虚构老师甲'), PB = await user('虚构老师乙'), S = await user('虚构担保人'), AUD = await user('虚构审计');
await db.exec('set session_replication_role = replica');
const person = async (name, uid) => (await one("insert into person(name,user_id,status) values($1,$2,'active') returning id", [name, uid ?? null])).id;
const pA = await person('虚构老师甲', PA), pB = await person('虚构老师乙', PB), pO = await person('虚构负责人', O), pO2 = await person('虚构负责人二', O2);
await person('虚构成员', M); await person('虚构担保人', S);
await q("with r as (insert into rbac_role(code,name) values('pool_audit','虚构审计') returning id) insert into rbac_role_perm(role_id,perm) select id, p from r, unnest(array['audit.read','read.admin']) p");
for (const [u, code] of [[SEC, 'assistant'], [HR, 'hr'], [AUD, 'pool_audit'], [PA, 'pool_audit']]) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [u, code]);
await db.exec('set session_replication_role = origin');
const T = (await one("insert into project(code,name,layer,active,proposed) values('XT','虚构课题','big',true,false) returning id")).id;
let k = 0;
const unit = async (owner) => (await one("insert into project(code,name,layer,active,proposed,owner_id,parent_id) values($1,$2,'paper',true,false,$3,$4) returning id", [`XU-${++k}`, `虚构单元${k}`, owner, T])).id;
const row = async (id, uid = D) => (await as(uid, 'select * from api.arr_registration where id=$1', [id]))[0];
const codes = async (id, uid) => (await row(id, uid)).issues.map((x) => [x.code, x.block]);
const cap = async (cycle, uid = D) => (await as(uid, 'select name, cap, approved, pending, remaining from api.arr_pool_cap where cycle=$1 order by name', [cycle]));

const jia = async (c) => (await cap(c)).find((x) => x.name === '虚构老师甲');

// ---------- 一、上线：以前的一行不改 ----------
const A1 = '2027 年 1 月', U1 = await unit(O), U2 = await unit(O2), U3 = await unit(O), U4 = await unit(O2);
await as(D, "select open_arr_cycle($1,'2027-01-04','2027-01-02')", [A1]);
await as(D, 'select save_arr_tracked($1,20)', [pA]); await as(D, 'select save_arr_sponsor($1,true,2)', [S]);
const old = async (uid, u, title, extra = '') => (await as(uid, `select register_arr(null,$1,null,$2,'Generation',$3::jsonb,true,false${extra}) id`, [u, title, JSON.stringify([{ person_id: pO }, { person_id: pA }])]))[0].id;
const a1 = await old(O, U1, '旧稿一'), a2 = await old(O2, U2, '旧稿二'), a3 = await old(O, U3, '旧稿三');
await as(D, "select decide_arr($1,'approve')", [a1]); await as(D, 'select assign_arr($1,$2)', [a1, S]);
await as(O, 'select record_arr_number($1,101,null)', [a1]);
const BASE = (await q('select code from arr_check_item where not resub_only order by ord')).map((x) => x.code);
await as(O, 'select submit_arr_check($1,$2)', [a1, BASE]); await as(D, 'select decide_arr_check($1,true,null)', [a1]);
await as(D, "select decide_arr($1,'move','ICML','更合适')", [a2]);
const COL = 'id, cycle, project_id, contact, title, track, resub, prev_id, prev_cycle, prev_score, prev_none, status, suggest_venue, decide_note, decided_by, decided_at, submission_id, created_by, created_at, updated_at, or_number, or_forum';
const tables = async () => [await q(`select ${COL} from arr_registration order by id`), await q('select * from arr_claim order by id'), await q('select * from arr_check order by id'), await q('select reg_id, ord, person_id, tracked_id, name, joint from arr_reg_author order by 1, 2'), await q('select * from arr_tracked order by id'), await q('select * from center_decision order by seq'), await q('select count(*)::int c from feishu_outbox')];
const oldCols = async (v) => (await q("select column_name c from information_schema.columns where table_schema='api' and table_name=$1 order by ordinal_position", [v])).map((x) => x.c);
const seen = async (uid, v, cols) => as(uid, `select ${cols.map((c) => `"${c}"`).join(',')} from api.${v} order by 1`);
// 作者里多一个 eligible、进度里多一个 flow，是新加的；其余一字不差
const strip = (rows) => rows.map((r) => { const x = { ...r }; if (x.authors) x.authors = x.authors.map(({ eligible, ...a }) => a); if (x.steps) { const { flow, ...s } = x.steps; x.steps = s; } return x; });
const VS = ['arr_cycle', 'arr_registration', 'arr_claim', 'arr_cap', 'arr_sponsor', 'arr_prev', 'arr_check_item', 'center_decision'], C0 = {}, V0 = {}, P7 = [D, HR, SEC, O, O2, PA, S, X];
for (const v of VS) { C0[v] = await oldCols(v); for (const u of P7) V0[v + u] = strip(await seen(u, v, C0[v])); }
const t0 = await tables();
for (let i = 0; i < 2; i++) await db.exec(sql0789);   // 跑两遍
eq(await tables(), t0, '迁移跑两遍，以前的申请、担保、检查、作者、决定都没变');
for (const v of VS) { eq((await oldCols(v)).slice(0, C0[v].length), C0[v], `${v} 的旧列都在`); for (const u of P7) eq(strip(await seen(u, v, C0[v])), V0[v + u], `${v} 的旧列，读到的和上线前一样`); }
eq((await as(O, 'select name, title, venue, current, live from api.arr_cycle')), [{ name: A1, title: 'ARR 2027 年 1 月', venue: 'ARR', current: true, live: true }], '只有显示的名字变了');
eq(await cap(A1), [{ name: '虚构老师甲', cap: 20, approved: 1, pending: 1, remaining: 19 }], '名额照设置里的带过来');
eq([(await row(a1)).steps.state, (await row(a1)).steps.flow, (await as(O, "select jsonb_array_length(rules->'tracks') t, jsonb_array_length(rules->'items') i from api.arr_cycle"))[0]], ['done', [1, 2, 3, 4], { t: 30, i: 10 }], '四步、方向和十项检查照旧');
for (const f of files.filter((x) => x > FILE && x < '0790')) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
// 0790–0792 上线：以前开的 ICML 池子，检查项「互审人」写着「中心定的这位」的改过来，别的字不动；自己改过的不动；以前定好的互审人留着
// 0802 给 api.arr_registration 加了列，在它以后重跑 0792 的旧视图会报错（上线时每个迁移只跑一次），所以重跑前先去掉视图，由 0792 建回来
const LATE = files.filter((x) => x >= '0790'), late = async () => { await db.exec('drop view if exists api.arr_registration'); for (const f of LATE) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8')); };
await db.exec('begin');
{ const z1 = await call(D, 'save_arr_pool', { from: 'ICML' }), z2 = await call(D, 'save_arr_pool', { from: 'ICML', rules: { venue: '虚构会', title: '虚构会 2028' } });
  const OLD = '投稿表里填的就是中心定的这位，本人知道要在 2 月 24 日到 3 月 16 日审稿。', it = async (c) => q('select id, code, label, explain, ord from arr_pool_item where cycle=$1 order by id', [c]);
  await q("update arr_pool_item set explain='请核对：投稿表里填的就是中心定的这位，虚构补充' where cycle=$1 and label='互审人'", [z2]);
  const was1 = await it(z1), was2 = await it(z2); eq(was1.filter((x) => x.explain === OLD).length, 1);
  const zr = await call(SEC, 'register_arr', { contact: '外校联系人', title: '虚构以前的稿', track: 'x', authors: [{ person_id: pO, eligible: true }, { name: '外校旧人', eligible: true }], tracked: false, resub: false, pool: z1 });
  await call(D, 'decide_arr', { id: zr, verdict: 'approve' }); const zc = await call(D, 'assign_arr', { registration: zr, sponsor_name: '外校旧人' });
  await late(); await late();
  const now1 = was1.map((x) => (x.explain === OLD ? { ...x, explain: OLD.replace('就是中心定的这位', '和正则里填的是同一位') } : x)); eq(await it(z1), now1, '只换那半句'); eq(await it(z2), was2, '改过的不动');
  ok((await one("select rules::text t from arr_preset where code='ICML'")).t.includes('投稿表里填的和正则里填的是同一位，本人知道要在 2 月 24 日到 3 月 16 日审稿。') && !(await one("select 1 from arr_preset where rules::text like '%中心定的这位%'")), '预设也改了');
  eq([(await row(zr)).reviewer, (await one('select id, status from arr_claim where reg_id=$1', [zr]))], [{ name: '外校旧人', n: 1, cap: 6 }, { id: zc, status: 'agreed' }], '以前定好的留着，算进篇数'); }
await db.exec('rollback'); await late();

// ---------- 二、开 ICML：两个池子同时开着 ----------
for (const u of [HR, SEC, O, PA]) await no('只有中心负责人能开', /由中心负责人开启/, u, 'save_arr_pool', { from: 'ICML' });
eq([(await as(O, 'select 1 from api.arr_preset')).length, (await as(D, 'select code from api.arr_preset order by ord')).map((x) => x.code)], [0, ['ARR', 'ICML']], '预设只给中心负责人');
ok(!(await one("select 1 from arr_cycle where venue='ICML'")), '迁移不替人开 ICML');
eq((await row(a2)).transfer_pool, null, '池子没开，转不了');
const IC = await call(D, 'save_arr_pool', { from: 'ICML', rules: { caps: [{ person_id: pA, cap: 2 }, { person_id: pB, cap: 1 }] } });
const ic = (await as(O, 'select * from api.arr_cycle where name=$1', [IC]))[0];
eq([ic.title, new Date(ic.abstract_at).toISOString(), new Date(ic.deadline).toISOString(), ic.live, ic.current, ic.over, ic.form_due, ic.ask_eligible, ic.rules.inelig_cap, ic.rules.none_cap, ic.rules.reviewer_cap, ic.rules.resub], ['ICML 2027', '2027-01-15T11:59:00.000Z', '2027-01-23T11:59:00.000Z', true, false, false, null, true, 2, 1, 6, 'none'], 'ICML 的规则和北京时间');
eq((await as(O, 'select name from api.arr_cycle where current')).map((x) => x.name), [A1], 'ARR 本轮不变');
eq((await one("select count(*)::int c from arr_registration where status='expired'")).c, 0, '开别的会不结束 ARR 的申请');
const e = (name, eligible) => ({ name, eligible }), P = (id, eligible) => ({ person_id: id, eligible });
let t = 0;
const icml = async (uid, unitId, authors, o = {}) => call(uid, 'register_arr', { project: unitId, contact: unitId ? null : '外校联系人', title: `虚构稿 ${++t}`, track: 'Deep Learning', authors, tracked: authors.some((a) => [pA, pB].includes(a.person_id)), pool: 'ICML 2027', ...o });
const pass = (id) => call(D, 'decide_arr', { id, verdict: 'approve' });
await no('每位作者都要写资格', /请注明 虚构负责人 有没有审稿资格/, O, 'register_arr', { project: U1, title: 'x', track: 'y', authors: [{ person_id: pO }], tracked: false, pool: IC });
await no('没有这个池子', /没有名为「KDD」/, O, 'register_arr', { project: U1, title: 'x', track: 'y', authors: [], pool: 'KDD' });
const i1 = await icml(O, U1, [P(pO, true), P(pA, true)]);
eq([(await row(i1)).pool_title, (await row(i1)).resub, (await row(i1)).current, (await row(a1)).status], ['ICML 2027', false, false, 'approved'], '同一个研究单元，两个池子各一份');
eq([(await jia(A1)).pending, (await cap(IC)).map((x) => [x.cap, x.pending])], [1, [[1, 0], [2, 1]]], '名额各算各的');
await pass(i1);
eq([(await jia(A1)).approved, (await jia(IC)).approved], [1, 1], '通过也只算自己池子的');
await pass(await icml(SEC, null, [P(pA, true)]));
const i3 = await icml(SEC, null, [P(pA, true)]);
await no('ICML 满了不能再通过', /虚构老师甲 这一轮已通过 2 篇，达到上限 2 篇/, D, 'decide_arr', { id: i3, verdict: 'approve' });
await pass(a3); eq((await cap(A1))[0].approved, 2, 'ARR 的照样能通过');
eq((await as(D, 'select title, kind_label, ref_link from api.center_decision where ref_id=$1', [i1]))[0], { title: 'ICML 投稿：虚构稿 1', kind_label: 'ICML 投稿申请', ref_link: `/outcome/arr/${i1}` }, '「决定」里写明是哪个会');
await call(D, 'withdraw_arr_registration', { id: i3 });

// ---------- 三、ICML 的规则 ----------
// 互审人（0792）：申请人自己从有资格的作者里填，中心不分配；一人 6 篇，不占 ARR 担保名额
const msgs = async (u) => (await q("select level, payload->>'text' t, payload->>'url' u, status from feishu_outbox where user_id=$1 and src='submission' order by id", [u]));
const dayOf = async (id) => (await one("select to_char(created_at at time zone 'Asia/Shanghai', 'FMMM\" 月 \"FMDD\" 日\"') d from arr_registration where id=$1", [id])).d;   // 交的那天按真实时间记，不写死
const about = async (u, re) => (await msgs(u)).filter((x) => re.test(x.t));
const rev = async (id, uid = D) => (await row(id, uid)).reviewer?.name ?? null, set = (uid, id, who) => call(uid, 'set_arr_reviewer', { id, ...who });
eq([(await row(i1)).steps.state, (await row(i1)).can_reviewer, (await row(i1, O)).can_reviewer, (await row(i1)).can_assign], ['sponsor', true, true, false], '没填也能通过，停在第 2 步，中心没有要分配的');
eq((await about(O, /虚构稿 1|ICML/)).at(-1), { level: 'action', t: `你 ${await dayOf(i1)}交的「ICML 2027」投稿申请通过了，请从有审稿资格的作者里填一位互审人。`, u: `#/unit/${U1}/outcome/a-${i1}`, status: 'queued' }, '通过了还没填的，是要申请人办的');
eq([(await row(i1)).reviewers, (await row(i1, O)).reviewers], [[{ person_id: pO, user_id: O, name: '虚构负责人', left: 6 }, { person_id: pA, user_id: PA, name: '虚构老师甲', left: 6 }], [{ person_id: pO, user_id: O, name: '虚构负责人' }, { person_id: pA, user_id: PA, name: '虚构老师甲' }]], '能填的人；各人还剩几篇不给申请人看');
await no('没填不能登记编号', /先填互审人/, O, 'record_arr_number', { id: i1, number: 11 });
await no('中心不能分配', /互审人由申请人在申请里自己填，不用中心分配/, D, 'assign_arr', { registration: i1, sponsor: O });
await no('不是作者不行', /互审人要从这篇稿子的作者里选/, O, 'set_arr_reviewer', { id: i1, name: '虚构担保人' });
for (const u of [O2, X, HR]) await no('别人不能填', /不存在，或你没有权限|由申请的负责人填/, u, 'set_arr_reviewer', { id: i1, person: pO });
await set(O, i1, { person: pO });
eq([await rev(i1), await rev(i1, O), (await row(i1)).reviewer.n, (await row(i1, O)).reviewer.n, (await row(i1)).status, (await row(i1)).steps.state, (await as(D, 'select remaining from api.arr_sponsor'))[0].remaining], ['虚构负责人', '虚构负责人', 1, undefined, 'approved', 'number', 1], '填了就生效，不用重新决定；中心看得到篇数');
eq([(await about(O, /填一位互审人/)).at(-1).status, (await about(O, /你被填为/)).length], ['log', 0], '填好了，「还没填」不再发；填自己的不通知自己');
// 换人：换过谁有记录，被填的人收到一次知会，换下来还没发的不发
await set(O, i1, { person: pA });
eq((await about(PA, /互审人/)), [{ level: 'info', t: '你被填为《虚构稿 1》的 ICML 互审人，2 月 24 日到 3 月 16 日审稿。', u: '#/outcome/arr/' + i1, status: 'held' }], '告诉被填的人');
await set(O, i1, { person: pA }); eq((await about(PA, /互审人/)).length, 1, '再存一次不重发');
await set(O, i1, { person: pO }); eq([(await about(PA, /互审人/)).map((x) => x.status), (await q("select note from arr_claim where reg_id=$1 and status='withdrawn' order by asked_at", [i1])).length], [['log'], 2], '换下来的不发，记录都在');
await set(O, i1, { person: pA }); await q("update feishu_outbox set status='sent' where payload->>'text' like '你被填为%' and status='held'"); await set(O, i1, { person: pO }); eq((await about(PA, /你不再是/)).map((x) => [x.level, x.t]), [['info', '你不再是《虚构稿 1》的互审人。']], '通知过的再说一声');
// 在申请表里填：authors 里那一位写 reviewer；没写这个键的旧写法，原来填的不动；只改互审人，通过仍然有效
const edit1 = (authors, o = {}) => call(O, 'register_arr', { id: i1, project: U1, title: '虚构稿 1', track: 'Deep Learning', authors, tracked: true, ...o });
await edit1([P(pO, true), P(pA, true)]); eq([await rev(i1), (await row(i1)).status], ['虚构负责人', 'approved'], '旧写法，不动');
await edit1([{ ...P(pO, true), reviewer: false }, { ...P(pA, true), reviewer: true }]); eq([await rev(i1), (await row(i1)).status], ['虚构老师甲', 'approved'], '只换互审人');
await no('只填一位', /互审人只填一位/, O, 'register_arr', { id: i1, project: U1, title: '虚构稿 1', track: 'Deep Learning', authors: [{ ...P(pO, true), reviewer: true }, { ...P(pA, true), reviewer: true }], tracked: true });
await no('没有资格的不行', /虚构负责人 没有标「有审稿资格」，不能填为互审人/, O, 'register_arr', { id: i1, project: U1, title: '虚构稿 1', track: 'Deep Learning', authors: [{ ...P(pO, false), reviewer: true }, P(pA, true)], tracked: true });
await edit1([{ ...P(pO, true), reviewer: false }, { ...P(pA, true), reviewer: false }]); eq([await rev(i1), (await row(i1)).steps.state], [null, 'sponsor'], '去掉');
await no('空的不行', /请选择互审人/, O, 'set_arr_reviewer', { id: i1 });
// 改作者要重新决定，互审人还是作者就留着，不是了就退出来
await set(O, i1, { person: pO }); await edit1([P(pA, true), P(pO, true)]); eq([(await row(i1)).status, await rev(i1)], ['pending', '虚构负责人'], '调了作者先后');
ok(/互审人：虚构负责人（在这个投稿池里共 1 篇，一个人最多 6 篇）/.test((await as(D, 'select body from api.center_decision where ref_id=$1 and status=\'open\'', [i1]))[0].body), '决定时看得到是谁、几篇');
await edit1([P(pO, false), P(pA, true)]); eq(await rev(i1), null, '没有资格了，退出来'); ok(/互审人：还没填/.test((await as(D, 'select body from api.center_decision where ref_id=$1 and status=\'open\'', [i1]))[0].body));
await edit1([P(pO, true), P(pA, true)]); await set(O, i1, { person: pO }); eq((await as(D, "select 1 from api.center_decision where ref_id=$1 and status='open'", [i1])).length, 1, '不另送一份');
await call(D, 'decide_arr', { id: i1, verdict: 'return', note: '虚构：补一句' }); eq(await rev(i1), '虚构负责人', '退回的留着'); await edit1([P(pO, true), P(pA, true)]); await pass(i1); eq([await rev(i1), (await row(i1)).steps.state], ['虚构负责人', 'number']);
eq((await about(O, /通过了/)).at(-1).level, 'info', '填好了再通过的，是知会');
// 一个人最多 6 篇：待决定、已通过、已退回的都算，按人数；系统外的按名字，写法里的空格不算
const reg6 = [];
for (let i = 0; i < 6; i++) { reg6.push(await icml(SEC, null, [{ ...e('外校常客', true), reviewer: true }, e(`外校甲${i}`, true)])); if (i < 4) await pass(reg6[i]); }
await call(D, 'decide_arr', { id: reg6[5], verdict: 'return', note: 'x' });
const s7 = await icml(SEC, null, [e('外校 常客', true), e('外校乙', true)]);
await no('第 7 篇不行', /外校 常客 在「ICML 2027」已经是 6 篇的互审人，一个人最多 6 篇，请换一位/, SEC, 'set_arr_reviewer', { id: s7, name: '外校常客' });
await no('申请表里也不行', /已经是 6 篇的互审人/, SEC, 'register_arr', { contact: 'x', title: 'x', track: 'y', authors: [{ ...e('外校常客', true), reviewer: true }], tracked: false, pool: IC });
await pass(reg6[4]); eq((await row(s7)).issues.filter((x) => x.code === 'serve').map((x) => [x.who, x.n, x.block]), [['外校 常客', 6, false]], '3 篇以上要担任审稿人：提醒');
await call(SEC, 'withdraw_arr_registration', { id: reg6[5] }); await set(SEC, s7, { name: '外校常客' }); eq([await rev(s7), (await row(s7)).reviewer.n], ['外校 常客', 6], '撤回一篇，腾出来一篇');
await set(SEC, s7, { name: '外校乙' }); await pass(s7);
eq((await one("select prosrc ~ 'from arr_cycle where name = r.cycle for no key update' v from pg_proc where proname='arr_set_reviewer'")).v, true, '数之前先锁投稿池那一行');
// 没有资格的作者最多 2 篇
const ine = []; for (let i = 0; i < 3; i++) ine.push(await icml(SEC, null, [e('外校新人', false), e(`外校丙${i}`, true)]));
eq((await row(ine[0])).issues.map((x) => [x.code, x.n]), [['inelig_tight', 3]], '待定的加起来超了先提醒'); eq((await row(ine[0], SEC)).issues, [], '不告诉别人');
await pass(ine[0]); await pass(ine[1]);
await no('第 3 篇不行', /外校新人 没有审稿资格，已通过 2 篇，达到上限 2 篇/, D, 'decide_arr', { id: ine[2], verdict: 'approve' });
// 同一个人两篇填的资格不一样
const cl = await icml(SEC, null, [e('外校新人', true)]);
await no('资格前后不一', /外校新人 的审稿资格，和已通过的另一份申请里填的相反/, D, 'decide_arr', { id: cl, verdict: 'approve' });
// 作者都没有资格：ICML 默认要有一位合格作者（0797），没有的不能通过；关掉这一条，按每人 1 篇算，不用定互审人
{ const nx = await icml(SEC, null, [e('外校丁', false), e('外校戊', false)]);
  eq([(await codes(nx, SEC)), (await row(nx)).steps.flow], [[['none_elig', true]], [1, 2, 3, 4]], '不能通过，照样是四步');
  await no('一位合格作者都没有', /不能通过：ICML 的投稿要有至少一位合格作者，由这位作者担任互审人/, D, 'decide_arr', { id: nx, verdict: 'approve' }); await call(D, 'withdraw_arr_registration', { id: nx }); }
await call(D, 'save_arr_pool', { name: IC, rules: { need_eligible: false } });
const no1 = await icml(SEC, null, [e('外校丁', false), e('外校戊', false)]), no2 = await icml(SEC, null, [e('外校己', false), e('外校丁', false)]);
eq((await row(no1, SEC)).issues.map((x) => x.code), ['none_elig'], '申请人看得到这一条说明');
await pass(no1);
eq([(await row(no1)).can_assign, (await row(no1)).steps.flow, (await row(no1)).steps.state], [false, [1, 3, 4], 'number'], '跳过互审人');
await no('不用填', /没有标「有审稿资格」/, SEC, 'set_arr_reviewer', { id: no1, name: '外校丁' }); eq([(await row(no1, SEC)).can_reviewer, (await row(no1, SEC)).reviewers], [false, null], '都没有资格的，没有可填的'); await call(SEC, 'record_arr_number', { id: no1, number: 77 }); ok(true, '不填也能登记编号');
await no('每人只能有 1 篇', /外校丁 已有 1 篇作者都没有审稿资格的稿子，达到上限 1 篇/, D, 'decide_arr', { id: no2, verdict: 'approve' });
await call(SEC, 'register_arr', { id: no2, contact: '外校联系人', title: 'x', track: 'y', authors: [e('外校己', false), e('外校庚', false)], tracked: false }); await pass(no2); ok(true, '换成别的作者就可以');
// 每人最多几篇：没有盯的人也按会里的上限
eq((await one("select rules->>'author_cap' c from arr_preset where code='ICML'")).c, '20', '预设是 20 篇');
await call(D, 'save_arr_pool', { name: IC, rules: { author_cap: 6 } });
const s8 = await icml(SEC, null, [e('外校常客', true)]);
await no('每人最多几篇按池子定', /外校常客 这一轮已通过 6 篇，达到上限 6 篇/, D, 'decide_arr', { id: s8, verdict: 'approve' });
await call(D, 'save_arr_pool', { name: IC, rules: { author_cap: 20 } });
for (let i = 6; i < 20; i++) await pass(await icml(SEC, null, [e('外校常客', true)]));
await no('第 21 篇不行', /外校常客 这一轮已通过 20 篇，达到上限 20 篇/, D, 'decide_arr', { id: s8, verdict: 'approve' });
// 取号、检查
const items = ic.rules.items.map((x) => x.code), anon = ic.rules.items.find((x) => x.label === '匿名').code;
eq([items.length, ic.rules.items.every((x) => x.source === 'https://icml.cc/Conferences/2027/CallForPapers')], [9, true], '检查各项带出处');
await call(O, 'record_arr_number', { id: i1, number: 101 }); ok(true, '编号只在自己池子里不重');
await no('少勾一项', /还有没勾的：匿名/, O, 'submit_arr_check', { id: i1, items: items.filter((x) => x !== anon) });
await call(O, 'submit_arr_check', { id: i1, items }); await call(D, 'decide_arr_check', { id: i1, pass: true });
eq((await row(i1)).steps.state, 'done', '四步办完');
await call(D, 'save_arr_pool', { name: IC, rules: { items: [...ic.rules.items.map(({ label, explain }) => ({ label, explain })), { label: '新加一项', explain: '' }] } });
eq((await as(O, 'select rules from api.arr_cycle where name=$1', [IC]))[0].rules.items.slice(0, 9).map((x) => x.code), items, '加一项，原来各项的编号不变');
// 投出以后自动对上；不影响 ARR
await one("insert into submission(project_id,venue,cycle,title,source) values($1,'ICML 2027','2027-01-01','投出的稿','manual') returning id", [U1]);
eq([(await row(i1)).submission_title, (await row(a1)).submission_id, (await one('select submission_id is not null s from arr_claim where status=\'agreed\' and reg_id=$1', [i1])).s], ['投出的稿', null, true], '按会和年月对上');
// 担保得币只算 ARR
await db.exec("update coin_task_setting set since = now() - interval '1 day'");
await q("update arr_cycle set deadline = now() - interval '1 day'"); await q("update arr_claim set decided_at = now() where status = 'agreed'");
await q("select set_config('app.uid','',false)"); await q('select coin_task_tick()');
const coins = async (c) => (await one("select count(*)::int c from coin_task_award where code='arr' and source_key in (select id::text from arr_claim where cycle=$1)", [c])).c;
eq([await coins(A1), await coins(IC)], [1, 0], 'ARR 担保照旧得币，互审不算');
await q("update arr_cycle set deadline = case venue when 'ARR' then '2027-01-05 11:59+00'::timestamptz else '2027-01-23 11:59+00' end");

// ---------- 四、换会 ----------
eq((await row(a2)).transfer_pool, IC, '以前建议换会的，池子开了以后可以转');
for (const u of [O2, SEC, PA]) await no('别人不能转', /由中心负责人决定/, u, 'transfer_arr', { id: a2, pool: IC });
await no('没有这个池子', /没有名为/, D, 'transfer_arr', { id: a2, pool: 'KDD' });
const m2 = await call(D, 'transfer_arr', { id: a2, pool: IC });
let r = await row(m2, O2);
eq([r.title, r.project_id, r.status, r.track, r.from_id, r.from_title, r.authors.map((a) => [a.name, a.eligible]), r.issues, r.can_edit], ['旧稿二', U2, 'pending', null, a2, 'ARR 2027 年 1 月', [['虚构负责人', null], ['虚构老师甲', null]], [{ code: 'missing', block: true, what: ['track', 'eligible'], venue: 'ICML' }], true], '带过去，写明缺什么');
r = await row(a2, O2); eq([r.status, r.suggest_venue, r.decide_note, r.moved_to, r.moved_title, r.transfer_pool], ['moved', 'ICML', '更合适', m2, 'ICML 2027', null], '原来的留着，连到新的');
await no('不能转两次', /已经转过/, D, 'transfer_arr', { id: a2, pool: IC });
await no('没补齐不能通过', /还没填完：投稿类型、作者有没有审稿资格/, D, 'decide_arr', { id: m2, verdict: 'approve' });
await clock('2027-01-13'); await call(O2, 'register_arr', { id: m2, title: '旧稿二', track: 'Theory', authors: [P(pO, true), P(pB, true)], tracked: true });
eq(await codes(m2), [], '申请截止以后，带过来的还能补齐'); await pass(m2);
await no('截止以后不能新申请', /申请已于 2027-01-12 截止/, O2, 'register_arr', { project: U4, title: 'x', track: 'y', authors: [P(pO2, true)], tracked: false, pool: IC });
// 摘要截止以后：只能调先后
await clock('2027-01-16'); await call(D, 'withdraw_arr_registration', { id: i3 }).catch(() => null);
await no('不能换作者', /摘要已经截止，作者不能增减/, O2, 'register_arr', { id: m2, title: '旧稿二', track: 'Theory', authors: [P(pO2, true), P(pB, true)], tracked: true });
await call(O2, 'register_arr', { id: m2, title: '旧稿二', track: 'Theory', authors: [P(pB, true), P(pO, true)], tracked: true }); eq((await row(m2)).status, 'pending', '可以调先后，要重新决定');
await clock('2026-12-30');
// 决定时直接换：写池子，或者写的会正好有开着的
const U5 = await unit(O), U6 = await unit(O2), U7 = await unit(O), U8 = await unit(O2);
const w1 = await old(O, U5, '换会一'), w2 = await old(O2, U6, '换会二'), w3 = await old(O, U7, '换会三'), w4 = await old(O2, U8, '换会四');
await no('照样要写理由', /写明理由/, D, 'decide_arr', { id: w1, verdict: 'move', pool: IC });
await call(D, 'decide_arr', { id: w1, verdict: 'move', note: '理由', pool: IC }); r = await row(w1);
eq([r.status, r.suggest_venue, (await row(r.moved_to)).status], ['moved', 'ICML 2027', 'pending'], '写池子');
await call(D, 'decide_arr', { id: w2, verdict: 'move', venue: 'icml', note: '理由' }); ok((await row(w2)).moved_to, '只写会名，正好开着，也转过去');
await call(D, 'decide_arr', { id: w3, verdict: 'move', venue: 'KDD 2027', note: '理由' }); r = await row(w3);
eq([r.status, r.suggest_venue, r.moved_to, r.transfer_pool], ['moved', 'KDD 2027', null, null], '没有开着的，照旧只写建议');
await icml(D, U8, [P(pO2, true)]);
await no('那边已有申请的', /在「ICML 2027」里已有申请/, D, 'decide_arr', { id: w4, verdict: 'move', note: '理由', pool: IC }); eq((await row(w4)).status, 'pending', '转不成就整个不动');
// ICML 换到 ARR：重投要补
const back = await icml(O, await unit(O), [P(pO, true)]); await call(D, 'decide_arr', { id: back, verdict: 'move', venue: 'ARR', note: '理由' });
const back2 = (await row(back)).moved_to; eq([(await row(back2)).cycle, (await row(back2)).issues.find((x) => x.code === 'missing').what], [A1, ['track', 'resub']], '转到 ARR，方向和是否重投要补');

// ---------- 五、步骤可以关 ----------
const KD = await call(D, 'save_arr_pool', { rules: { venue: 'KDD', title: 'KDD 2027', deadline: '2027-02-08 23:59', closes_on: '2027-02-01', check: false } });
eq([await one("select to_char(arr_next('2027-01-01'), 'YYYY-MM') is distinct from '2027-02' v"), await one("select to_char(arr_before('2027-03-01'), 'YYYY-MM') is distinct from '2027-02' v")], [{ v: true }, { v: true }], '别的会的年月不算进 ARR 的轮次，1.5 分的规则不受影响');
const kd = await call(O, 'register_arr', { project: U1, title: 'KDD 稿', track: '自己写的方向', authors: [{ person_id: pO }], pool: 'KDD' }); await pass(kd);
eq([(await row(kd)).steps.flow, (await row(kd)).steps.state, (await row(kd)).can_assign], [[1, 3], 'number', false], '不用审稿的人，不用检查');
await no('不用检查', /不用投前检查/, O, 'submit_arr_check', { id: kd, items: [] });
await call(O, 'record_arr_number', { id: kd, number: 7 }); eq([(await row(kd)).steps.state, (await row(kd)).steps.can_number], ['done', true], '填了编号就办完，还能改');
eq((await as(O, 'select count(*)::int c from api.arr_cycle where live'))[0].c, 3, '三个池子同时开着');
eq((await row(w3)).transfer_pool, KD, 'KDD 开了，建议过的可以转');

// ---------- 六、谁看得到、谁能办 ----------
await call(D, 'save_arr_pool', { name: KD, rules: { caps: [{ person_id: pB, cap: 3 }] } });
const ids = async (uid, c) => (await as(uid, 'select id from api.arr_registration where cycle=$1', [c])).length, all = async (c) => (await one('select count(*)::int c from arr_registration where cycle=$1', [c])).c;
eq([await ids(D, IC), await ids(PA, IC), await ids(PB, IC)], [await all(IC), await all(IC), await all(IC)], '中心负责人和这个池子盯的作者看全部');
eq([await ids(PA, A1), await ids(PA, KD), await ids(PB, KD), (await cap(KD, PA)).length, (await cap(KD, PB)).length], [await all(A1), 0, 1, 0, 1], '甲只盯 ARR 和 ICML，看不到 KDD 的');
ok(await ids(PB, A1) < await all(A1), '乙不是 ARR 盯的，看不到 ARR 全部'); eq((await as(PB, 'select 1 from api.arr_cap')).length, 0, '也看不到 ARR 的名额');
eq((await as(D, 'select name from api.arr_cap')).map((x) => x.name), ['虚构老师甲'], 'ARR 的名单里没有只为别的会加的人');
eq([await row(i1, O2), await row(i1, X), (await as(O2, 'select 1 from api.center_decision where ref_id=$1', [i1])).length], [undefined, undefined, 0], '别的研究单元看不到');
eq([(await row(i1, O)).issues.length, (await row(i1, O)).claim_id, (await cap(IC, O)).length], [0, null, 0], '自己的看得到，看不到名额和分配');
const none = '00000000-0000-4000-8000-000000000000';
for (const u of [O, O2, SEC, HR, PA, X]) for (const [fn, body] of [['decide_arr', { id: i1, verdict: 'approve' }], ['transfer_arr', { id: i1, pool: IC }], ['assign_arr', { registration: i1, sponsor: O }], ['decide_arr_check', { id: i1, pass: true }], ['save_arr_pool', { name: IC, rules: {} }]]) await no(`${fn} 只有中心负责人`, /中心负责人/, u, fn, body);
for (const [fn, body] of [['record_arr_number', { number: 5 }], ['submit_arr_check', { items: [] }], ['withdraw_arr_registration', {}], ['register_arr', { title: 'x' }]]) { const m = await err(O2, text(fn), args(fn, { ...body, id: i1 })); ok(m && m === await err(O2, text(fn), args(fn, { ...body, id: none })), `${fn}：看不到的和不存在的报错一样`); }
eq((await as(PA, "select 1 from api.audit_log where entity in ('arr_registration','arr_reg_author','arr_claim','arr_check','arr_pool_cap')")).length, 0, '有池子看不全的，审计里也不给'); ok((await as(D, "select 1 from api.audit_log where entity='arr_pool_cap'")).length > 0, '名额的改动有审计');
const secret = await icml(O, U3, [P(pO, true)], { title: '机密题目' }); let read = 0;
for (const u of [O2, HR, SEC, X, AUD, S]) for (const v of VIEWS) { let s; try { s = JSON.stringify(await as(u, `select * from api."${v}"`)); } catch { continue; } read++; assert.ok(!s.includes('机密题目') && !s.includes(secret), `api.${v} 透露了别人的申请`); }
ok(read > 500, `视图读了 ${read} 次`);
for (const f of ["arr_transfer($1::uuid, 'x')", 'arr_send($1::uuid, null)', 'arr_reg_issues($1::uuid)', "arr_set_reviewer($1::uuid, null, 'x')", "arr_sync_reviewer($1::uuid, true, null, 'x')"]) ok(/permission denied/.test(await err(O, `select ${f}`, [i1])), `${f} 不对外`);
eq((await one("select count(*)::int c from feishu_outbox where src='submission' and (user_id is null or target in ('group','assist'))")).c, 0, '投稿的消息都是私信'); eq((await one("select count(*)::int c from todo_kind where kind like 'arr%'")).c, 1, '没有新的待办');
// 登记编号以后换不了；本人做不了的，编号登记以前请申请人另填
{ const num = (await row(i1)).steps.number, cid = async () => (await one("select id from arr_claim where reg_id=$1 and status='agreed'", [i1])).id;
  if (num == null) await call(O, 'record_arr_number', { id: i1, number: 4321 });
  await no('登记以后不能换', /投稿编号已经登记，互审人不能再换/, D, 'set_arr_reviewer', { id: i1, person: pA }); eq((await row(i1, O)).can_reviewer, false);
  await no('也不能去掉', /投稿编号已经登记，互审人 虚构负责人 要留在作者里/, D, 'register_arr', { id: i1, project: U1, title: 'x', track: 'y', authors: [P(pO, false), P(pA, true)], tracked: true });
  await no('本人也退不了', /投稿编号已经登记/, O, 'decline_arr', { id: await cid(), note: '排满了' });
  await q('update arr_registration set or_number=null, or_forum=null where id=$1', [i1]); await set(D, i1, { person: pA });
  await no('撤回也不走担保那条', /互审人由申请人自己换/, D, 'withdraw_arr', { id: await cid() });
  await call(PA, 'decline_arr', { id: await cid(), note: '排满了' });
  eq([(await row(i1)).steps.state, (await row(i1, O)).declined], ['sponsor', [{ name: '虚构老师甲', note: '排满了' }]], '做不了，回到第 2 步，申请人看得到原因');
  eq((await about(O, /做不了/)).at(-1), { level: 'action', t: '虚构老师甲 做不了《虚构稿 1》的互审人，请另填一位，原因点开看。', u: `#/unit/${U1}/outcome/a-${i1}`, status: (await about(O, /做不了/)).at(-1).status }, '请申请人另填'); }

// ---------- 七、旧写法 ----------
eq(RPC.register_arr.slice(0, 14).map((x) => x[0]), ['id', 'project', 'contact', 'title', 'track', 'authors', 'tracked', 'resub', 'prev_cycle', 'prev_score', 'prev_none', 'prev_mean', 'keep_reviewers', 'keep_ac'], '原来的参数和次序没动');
eq(RPC.decide_arr.slice(0, 4).map((x) => x[0]), ['id', 'verdict', 'venue', 'note'], '决定的参数没动');
const o1 = await old(O2, await unit(O2), '旧写法', ',null,null,false,null,null,null'); eq((await row(o1)).cycle, A1, '还没更新的接口（14 个参数）照旧进 ARR 本轮');
await as(D, "select decide_arr($1::text::uuid,'return'::text,null::text,'x'::text)", [o1]); eq((await row(o1)).status, 'returned', '四个参数的决定照旧');
const again = await call(O2, 'register_arr', { id: o1, title: '旧写法', track: 'Generation', authors: [{ person_id: pO2 }], tracked: false, resub: false }); eq([again, (await row(o1)).cycle], [o1, A1], '不写 pool 就是 ARR 本轮');
await no('ARR 照旧必答重投', /请注明是不是重投/, O2, 'register_arr', { id: o1, title: '旧写法', track: 'Generation', authors: [{ person_id: pO2 }], tracked: false });
await as(D, 'select save_arr_tracked($1,3)', [pA]); eq([(await jia(A1)).cap, (await jia(IC)).cap], [3, 2], '设置里改的是 ARR 本轮，别的池子不动');

// ---------- 八、开和改的核对 ----------
const P0 = { venue: 'SIGIR', title: 'SIGIR 2027', deadline: '2027-02-10 23:59', closes_on: '2027-02-01', check: false }, bad = (what, re, rules) => no(what, re, D, 'save_arr_pool', { rules: { ...P0, ...rules } });
await bad('重名', /已有名为/, { title: 'icml 2027' }); await bad('没有名称', /请填写名称/, { title: '' }); await bad('没有截止', /请填写全文截止/, { deadline: '' }); await bad('写法不对', /2027-01-22 23:59 这样/, { deadline: '2 月 10 日' }); await bad('没有这一天', /没有这一天/, { deadline: '2027-02-30 10:00' });
await bad('摘要晚于全文', /不能晚于全文截止/, { abstract: '2027-02-12 23:59' }); await bad('申请截止太晚', /不能晚于摘要截止/, { abstract: '2027-01-20 23:59' }); await bad('认不得的规则', /没有这几项规则：foo/, { foo: 1 });
await bad('担保人名单只给 ARR', /只用于 ARR/, { reviewer: 'registry' }); await bad('链接', /https:\/\//, { links: [{ label: 'x', url: 'javascript:alert(1)' }] }); await bad('要检查就要有清单', /请写检查哪几项/, { check: true }); await bad('数字', /1 到 100/, { author_cap: 0 }); await bad('时区', /时区/, { tz: 'UTC' });
await bad('名额里系统内的人', /请从人员里选/, { caps: [{ name: '虚构成员', cap: 3 }] });
await no('有申请的不能换会', /请另开一个投稿池/, D, 'save_arr_pool', { name: IC, rules: { venue: 'NeurIPS' } });
const SG = await call(D, 'save_arr_pool', { from: 'ICML 2027', rules: { ...P0, check: true, caps: [{ name: '外校老师', cap: 4 }] } });
const sg = (await as(D, 'select * from api.arr_cycle where name=$1', [SG]))[0];
eq([sg.abstract_at, sg.rules.dates, sg.rules.items.length, sg.rules.items[0].code, sg.rules.reviewer, sg.watch], [null, [], 10, items[0], 'author', '外校老师'], '从以前的池子带：规则都带，日期不带');
await as(D, "select open_arr_cycle('2027 年 3 月','2027-03-15','2027-03-10')");
eq((await as(D, 'select title, live, current from api.arr_cycle where venue=$1 order by name', ['ARR'])), [{ title: 'ARR 2027 年 1 月', live: false, current: false }, { title: 'ARR 2027 年 3 月', live: true, current: true }], '设置里开 ARR 新一轮');
eq([(await row(back2)).status, (await row(i1)).live, (await row(i1)).status, (await cap('2027 年 3 月')).map((x) => [x.name, x.cap])], ['expired', true, 'approved', [['虚构老师甲', 3]]], '只结束 ARR 上一轮没决定的，ICML 不受影响，名额照设置里的');
await no('往轮不能改', /已经结束/, D, 'save_arr_pool', { name: A1, rules: {} });
const N5 = await call(D, 'save_arr_pool', { from: 'ARR', rules: { title: 'ARR 2027 年 5 月', deadline: '2027-05-20 23:59', closes_on: '2027-05-15', caps: [{ person_id: pB, cap: 5 }] } });
eq([(await one('select arr_current() c')).c, (await as(D, 'select name, cap, active from api.arr_cap order by active')), (await as(PB, 'select can_pool from api.arr_cycle where current'))[0].can_pool], [N5, [{ name: '虚构老师甲', cap: 3, active: false }, { name: '虚构老师乙', cap: 5, active: true }], true], '在投稿池里开 ARR 新一轮，和设置里是同一份名额');

// ---------- 九、有数据以后再重跑 ----------
const whole = async () => [await tables(), await q('select * from arr_cycle order by name'), await q('select cycle, tracked_id, cap from arr_pool_cap order by 1, 2'), await q('select * from arr_pool_item order by id')], w0 = await whole();
for (let i = 0; i < 2; i++) await late(); eq(await whole(), w0, '0790 以后的再跑两遍，什么都没变');
ok(!/^\s*(begin|commit|rollback|end|start transaction)\s*;|^\s*\\|concurrently/im.test(sql0789), '迁移里没有事务语句');
console.log(`投稿池：${n} 项通过`);
process.exit(0);
