// 投稿的状态就是研究单元的状态（0801、0802）：每一步是哪个词、等谁，谁看得到，几轮同时在办，截稿以后，已投出，录用和没录用，结束研究单元，总览的数和目录的行，智能体的接口。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { MCP_TOOLS, RPC } from '../worker/src/index.ts';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), sql = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
for (const f of files) await db.exec(sql(f));
for (const f of files.filter((x) => x >= '0801')) await db.exec(sql(f));   // 重跑一遍
const q = async (s, p = []) => (await db.query(s, p)).rows, one = async (s, p = []) => (await q(s, p))[0];
const as = async (uid, s, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(s, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)"); } };
const args = (fn, b) => RPC[fn].map(([k, type]) => { const v = b[k]; if (v === undefined || v === null || v === '') return null; return type === 'jsonb' ? JSON.stringify(v) : type.endsWith('[]') ? `{${v.join(',')}}` : String(v); });
const call = async (uid, fn, b) => (await as(uid, `select public.${fn}(${RPC[fn].map(([, type], i) => `$${i + 1}::text::${type}`).join(', ')}) r`, args(fn, b)))[0].r;
const no = async (what, re, uid, fn, b) => { let m = null; try { await call(uid, fn, b); } catch (e) { m = e.message; } assert.ok(m, `${what}：应当报错`); assert.match(m, re, what); n++; };
const clock = (day, time = '10:00') => q("select set_config('app.today',$1,false), set_config('app.now',$2,false)", [day, `${day} ${time}+08`]);
await clock('2026-12-30');
let k = 0;
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_demostage${String(++k).padStart(4, '0')}`])).id;
const D = await user('虚构主任', 'director'), O = await user('虚构负责人'), M = await user('虚构成员'), X = await user('虚构无关人'), S = await user('虚构担保人');
await db.exec('set session_replication_role = replica');
const pid = async (name, uid) => (await one("insert into person(name,user_id,status) values($1,$2,'active') returning id", [name, uid])).id;
const pO = await pid('虚构负责人', O); await pid('虚构成员', M); await pid('虚构担保人', S);
await db.exec('set session_replication_role = origin');
const T = (await one("insert into project(code,name,layer,active,proposed) values('XT','虚构课题','big',true,false) returning id")).id;
const unit = async (owner = O, proposed = false) => (await one("insert into project(code,name,layer,active,proposed,owner_id,parent_id) values($1,$2,'paper',$5,$6,$3,$4) returning id", [`XU-${++k}`, `虚构单元${k}`, owner, T, true, proposed])).id;
const st = async (u, uid = O) => (await as(uid, 'select stage, stage_name, stage_who, stage_venue, stage_note, stage_due, rounds, unit_status from api.research_unit where id=$1', [u]))[0];
const is = async (u, want, what, uid = O) => { const x = await st(u, uid); eq([x.stage, x.stage_name, x.stage_who, x.stage_venue], want, what); return x; };
const row = async (id, uid = O) => (await as(uid, 'select * from api.arr_registration where id=$1', [id]))[0];

// ---------- 一、ICML 一轮：每一步一个词 ----------
const IC = await call(D, 'save_arr_pool', { from: 'ICML', rules: {} }), c = await one('select title, venue, deadline, abstract_at, month from arr_cycle where name=$1', [IC]), V = c.title;
const reg = (u, o = {}) => call(O, 'register_arr', { project: u, title: `虚构稿 ${++k}`, track: '虚构类型', authors: [{ person_id: pO, name: '虚构负责人', eligible: true }], tracked: false, resub: false, pool: IC, ...o });
const dec = (id, verdict, o = {}) => call(D, 'decide_arr', { id, verdict, ...o });
const U = await unit(); await is(U, ['writing', '写稿', null, null], '没申请的是写稿');
const a = await reg(U); let x = await is(U, ['decide', '等中心决定', 'centre', V], '交了等中心决定');
eq([x.rounds.length, x.rounds[0].reg, x.rounds[0].sub, x.unit_status], [1, a, null, 'active'], '一轮，unit_status 不动');
await dec(a, 'return', { note: '虚构理由' }); await is(U, ['fill', '要补齐', 'applicant', V], '退回来是要补齐');
eq((await row(a)).stage, 'fill', '申请上写的是同一个词');
await reg(U, { id: a }); await is(U, ['decide', '等中心决定', 'centre', V], '改好再交');
await dec(a, 'approve'); await is(U, ['reviewer', '填互审人', 'applicant', V], '通过以后填互审人');
eq(new Date((await st(U)).stage_due).toISOString(), new Date(c.abstract_at).toISOString(), '期限取摘要截止和截稿早的');
await call(O, 'set_arr_reviewer', { id: a, person: pO }); await is(U, ['number', '填编号', 'applicant', V], '填编号');
await no('没办完不能登记投出', /还没办完/, O, 'record_arr_sent', { id: a });
await call(O, 'record_arr_number', { id: a, number: 321, link: 'https://openreview.net/forum?id=demoABC123' }); await is(U, ['check', '投前检查', 'applicant', V], '投前检查');
const items = (await as(O, 'select rules from api.arr_cycle where name=$1', [IC]))[0].rules.items.map((i) => i.code);
await call(O, 'submit_arr_check', { id: a, items }); await is(U, ['checking', '等中心检查', 'centre', V], '交了检查，等中心');
await call(D, 'decide_arr_check', { id: a, pass: false, note: '虚构问题' }); await is(U, ['check', '投前检查', 'applicant', V], '检查退回，还是投前检查');
await call(O, 'submit_arr_check', { id: a, items }); await call(D, 'decide_arr_check', { id: a, pass: true });
await is(U, ['unsent', '待投出', 'applicant', V], '检查通过不等于已经投出'); eq([(await row(a)).can_send, (await row(a, D)).can_send], [true, true]);
// 别人看不到申请，只看到写稿
await is(U, ['writing', '写稿', null, null], '看不到申请的人看到写稿', X);
await no('别人不能登记', /不存在，或你没有权限/, X, 'record_arr_sent', { id: a });
const s = await call(O, 'record_arr_sent', { id: a }); x = await is(U, ['review', '在审', 'venue', V], '登记以后是在审');
const sub = await one("select venue, to_char(cycle,'YYYY-MM') c, number, forum, title, status, relation, source from submission where id=$1", [s]);
eq([sub.venue, sub.number, sub.forum, sub.status, sub.relation, sub.source, sub.title], [c.venue, 321, 'demoABC123', 'review', 'self', 'manual', (await row(a)).title], '照申请登了一轮投稿');
eq([x.rounds.length, x.rounds[0].sub, (await one("select count(*)::int c from milestone where submission_id=$1 and kind='submit'", [s])).c], [1, s, 1], '一轮只算一次，时间线上有投稿点');
await no('不能登记两次', /已经登记投出/, O, 'record_arr_sent', { id: a });
eq((await st(U, X)).stage, 'review', '登记以后别人也看得到在审');
// 结果
await as(O, "select submission_save($1,null,'self',$2,$3,321,$4,'rejected','demoABC123',5,null,null,null)", [s, sub.venue, sub.c, sub.title]);
x = await is(U, ['writing', '写稿', null, null], '没录用回到写稿'); eq([x.stage_note, x.rounds, (await row(a)).stage], [`${V} 未录用`, [], null], '写明是哪个会，这一轮归经过');
await as(O, "select submission_save($1,null,'self',$2,$3,321,$4,'accepted','demoABC123',5,null,null,null)", [s, sub.venue, sub.c, sub.title]);
eq([(await st(U)).stage, (await st(U)).stage_name], ['accepted', '录用'], '录用');

// ---------- 二、ARR：担保人；两轮同时在办 ----------
await as(D, 'select save_arr_sponsor($1,true,2)', [S]);
const AR = await call(D, 'save_arr_pool', { from: 'ARR', rules: { title: '虚构 ARR 一轮', deadline: '2027-01-05 23:59', closes_on: '2027-01-04' } }), VA = (await one('select title from arr_cycle where name=$1', [AR])).title;
const U2 = await unit(), r1 = await reg(U2, { pool: AR, authors: [{ person_id: pO, name: '虚构负责人' }] }); await dec(r1, 'approve');
await is(U2, ['sponsor', '等担保人', 'centre', VA], 'ARR 等中心分配担保人');
const r2 = await reg(U2); await dec(r2, 'return', { note: '虚构理由' });
x = await is(U2, ['fill', '要补齐', 'applicant', V], '两轮：页头是要申请人办的那一轮，不管谁先截稿'); eq(x.rounds.map((y) => [y.reg, y.name, y.who]), [[r2, '要补齐', 'applicant'], [r1, '等担保人', 'centre']], '两轮都列出来');
await call(D, 'assign_arr', { registration: r1, sponsor: S }); x = await is(U2, ['number', '填编号', 'applicant', VA], '两轮都要办的，先截止的在前');
await call(O, 'withdraw_arr_registration', { id: r2 }); eq((await st(U2)).rounds.map((y) => y.reg), [r1], '撤回的不算在办');
// 从别的会转来、还缺几项的，是要补齐
const U3 = await unit(), m1 = await reg(U3, { pool: AR, authors: [{ person_id: pO, name: '虚构负责人' }] }); await dec(m1, 'move', { venue: IC, note: '虚构理由' });
x = await is(U3, ['fill', '要补齐', 'applicant', V], '转过来还缺几项'); eq(x.rounds.length, 1, '原来那份不算');

// ---------- 三、截稿以后 ----------
await clock('2027-01-06', '21:00'); await is(U2, ['number', '填编号', 'applicant', VA], '截稿后 48 小时内还能填编号');
await clock('2027-01-09'); x = await is(U2, ['unsent', '待投出', 'applicant', VA], '过了 48 小时，只剩登记投没投出，不当成在审');
const s1 = await call(O, 'record_arr_sent', { id: r1 }); await is(U2, ['review', '在审', 'venue', VA], '登记以后在审'); eq((await one('select venue from submission where id=$1', [s1])).venue, 'ACL ARR', 'ARR 的会名和以前登的一样');
// 没有申请、自己登的投稿也是在审；又投了下一轮的，旧的不再算
const U4 = await unit(), sv = (u, venue, cycle, status = 'review') => as(O, "select submission_save(null,$1,'self',$2,$3,null,'虚构旧稿',$4,null,5,null,null,null) id", [u, venue, cycle, status]).then((r) => r[0].id);
await sv(U4, 'ACL ARR', '2026-08'); await is(U4, ['review', '在审', 'venue', 'ACL ARR 2026-08'], '自己登的投稿'); await sv(U4, 'ACL ARR', '2026-10'); eq((await st(U4)).rounds.map((y) => y.venue), ['ACL ARR 2026-10'], '同一篇只算最近一轮');
// 先自己登了投稿的，点「已投出」只是挂上
await clock('2027-01-10');

// ---------- 四、结束研究单元 ----------
const left = async (u) => (await q('select status from arr_registration where project_id=$1 order by created_at, id', [u])).map((r) => r.status);
const U5 = await unit(), p5 = await reg(U5); await as(O, 'select end_unit($1)', [U5]); eq([await left(U5), (await one("select status from center_decision where ref_id=$1", [p5])).status], [['withdrawn'], 'withdrawn'], '没决定的自动撤回，「决定」里也关掉');
eq([(await st(U5)).stage, (await st(U5)).stage_name, (await st(U5)).rounds], ['ended', '已结束', []], '已结束');
const U6 = await unit(), p6 = await reg(U6); await dec(p6, 'approve'); await call(O, 'end_unit', { unit: U6 }); x = await st(U6); eq([await left(U6), x.stage, x.rounds.map((y) => y.stage)], [['approved'], 'ended', ['reviewer']], '已通过的不选就留着，还能接着办');
await call(O, 'set_arr_reviewer', { id: p6, person: pO }); eq((await st(U6)).rounds[0].stage, 'number', '结束以后照常办');
const U7 = await unit(), p7 = await reg(U7); await dec(p7, 'approve'); await call(O, 'set_arr_reviewer', { id: p7, person: pO }); await call(O, 'end_unit', { unit: U7, keep: false });
eq([await left(U7), (await q('select status from arr_claim where reg_id=$1', [p7])).map((r) => r.status)], [['withdrawn'], ['withdrawn']], '选了撤回的，互审人的名额也退出来');
await call(O, 'end_unit', { unit: U }); eq([(await st(U)).stage, (await st(U)).unit_status], ['accepted', 'ended'], '录用过的结束以后还写录用');
eq((await st(await unit(O, true))).stage, 'applying', '申请中');
// 留着的，结束以后照常登记投出
await clock('2027-03-30'); eq((await st(U6)).rounds[0].stage, 'unsent'); ok(await call(O, 'record_arr_sent', { id: p6 }), '已结束的研究单元也能登记投出');

// ---------- 五、智能体 ----------
const tool = MCP_TOOLS.find((y) => y.name === 'research_units').inputSchema.properties.stage;
const names = (await q('select code, arr_round_name(code) nm from unnest($1::text[]) code', [tool.enum])); for (const y of names) ok(y.nm && tool.description.includes(`${y.code} ${y.nm}`), `说明里的 ${y.code} 和库里是同一个词`);
eq([RPC.end_unit.at(-1), RPC.record_arr_sent], [['keep', 'boolean'], [['id', 'uuid']]], '接口');

// ---------- 六、网页不自己算 ----------
const src = (f) => readFileSync(`web/src/native/${f}`, 'utf8');
for (const f of ['unit/UnitPage.tsx', 'research/ResearchPage.tsx', 'research/MyResearch.tsx', 'topic/panes.tsx']) ok(src(f).includes('stageText'), `${f} 用同一句状态`);
for (const f of ['research/MyResearch.tsx', 'outcome/Rounds.tsx', 'unit/UnitPage.tsx', 'unit/OutcomePane.tsx', 'home/submitted.ts']) ok(!/t\('[^']*投稿池/.test(src(f)), `${f}：成员的页上不写「投稿池」`);
console.log(`unit-stage: ${n} 项通过`);
process.exit(0);
