// 私信提醒（0797）：谁能提醒、每种问题怎么写、一天一次、通知暂停、没有账号、一位合格作者都没有的不能通过、申请人看到什么、智能体的接口、卡片上另补的一句。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { RPC, VIEWS, plainCard } from '../worker/src/index.ts';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), FILE = '0797_arr_remind.sql', sql = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
for (const f of files.filter((x) => x < FILE)) await db.exec(sql(f));
const q = async (s, p = []) => (await db.query(s, p)).rows, one = async (s, p = []) => (await q(s, p))[0];
const as = async (uid, s, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(s, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const args = (fn, b) => RPC[fn].map(([k, type]) => { const v = b[k]; if (v === undefined || v === null || v === '') return null; return type === 'jsonb' ? JSON.stringify(v) : String(v); });
const text = (fn) => `select public.${fn}(${RPC[fn].map(([, type], i) => `$${i + 1}::text::${type}`).join(', ')}) r`;
const call = async (uid, fn, b) => (await as(uid, text(fn), args(fn, b)))[0].r;
const no = async (what, re, uid, fn, b) => { let m = null; try { await call(uid, fn, b); } catch (e) { m = e.message; } assert.ok(m, `${what}：应当报错`); assert.match(m, re, what); n++; };
const clock = (day, time = '10:00') => q("select set_config('app.today',$1,false), set_config('app.now',$2,false)", [day, `${day} ${time}+08`]);
await clock('2026-12-30');
await q("update path_param set value = 'false'::jsonb where key = 'notice_paused'");
let k = 0;
const user = async (name, role = 'member', oid = `ou_demoremind${String(++k).padStart(4, '0')}`) => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, oid])).id;
const D = await user('虚构主任', 'director'), SEC = await user('虚构秘书'), O = await user('虚构负责人'), O2 = await user('虚构负责人二'), X = await user('虚构无关人'), N = await user('虚构没飞书', 'member', null), PA = await user('虚构老师甲');
await db.exec('set session_replication_role = replica');
const pid = async (name, uid) => (await one("insert into person(name,user_id,status) values($1,$2,'active') returning id", [name, uid])).id;
await pid('虚构负责人', O); const pA = await pid('虚构老师甲', PA);
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='assistant'", [SEC]);
await db.exec('set session_replication_role = origin');
const T = (await one("insert into project(code,name,layer,active,proposed) values('XT','虚构课题','big',true,false) returning id")).id;
const unit = async (owner) => (await one("insert into project(code,name,layer,active,proposed,owner_id,parent_id) values($1,$2,'paper',true,false,$3,$4) returning id", [`XU-${++k}`, `虚构单元${k}`, owner, T])).id;
const e = (name, eligible) => ({ name, eligible });

// ---------- 上线：以前通过了的不动 ----------
const IC = await call(D, 'save_arr_pool', { from: 'ICML', rules: { caps: [{ person_id: pA, cap: 1 }] } });
const reg = async (uid, project, authors, o = {}) => call(uid, 'register_arr', { project, contact: project ? null : '外校联系人', title: `虚构稿 ${++k}`, track: '虚构类型', authors, tracked: authors.some((a) => a.person_id === pA), resub: false, pool: IC, ...o });
const was = await reg(SEC, null, [e('外校旧甲', false)]); await call(D, 'decide_arr', { id: was, verdict: 'approve' });
const STATE = 'select status, decided_at, updated_at from arr_registration where id=$1', before = await one(STATE, [was]);
await db.exec(sql(FILE)); eq((await one('select need_eligible v from arr_cycle where name=$1', [IC])).v, true, '开着的 ICML 打开这一条');
await call(D, 'save_arr_pool', { name: IC, rules: { need_eligible: false } });
for (const f of files.filter((x) => x >= '0790')) await db.exec(sql(f));   // 从 0790 起重跑一遍
eq([(await one('select need_eligible v from arr_cycle where name=$1', [IC])).v, (await one("select rules->'need_eligible' v from arr_preset where code='ICML'")).v, (await one("select rules ? 'need_eligible' v from arr_preset where code='ARR'")).v], [false, true, false], '重跑不改后来的设置');
await call(D, 'save_arr_pool', { name: IC, rules: { need_eligible: true } });
const row = async (id, uid = D) => (await as(uid, 'select * from api.arr_registration where id=$1', [id]))[0], rem = async (id, uid = D) => (await as(uid, 'select * from api.arr_remind where reg_id=$1', [id]))[0];
eq(await one(STATE, [was]), before); eq([(await row(was)).issues.filter((x) => x.block), (await row(was)).steps.flow, await rem(was)], [[], [1, 3, 4], undefined], '已经通过的不动');
await no('规则写错', /need_eligible 写 true 或 false/, D, 'save_arr_pool', { name: IC, rules: { need_eligible: '也许' } });

// ---------- 一位合格作者都没有 ----------
const U1 = await unit(O), a = await reg(O, U1, [e('外校甲', false), e('外校乙', false)]);
const WHY = 'ICML 的投稿要有至少一位合格作者，由这位作者担任互审人';
await no('不能通过', new RegExp(`不能通过：${WHY}`), D, 'decide_arr', { id: a, verdict: 'approve' });
eq((await row(a, O)).issues.map((x) => [x.code, x.block, x.venue]), [['none_elig', true, 'ICML']], '申请人看到同一条');
const SAY = `你的「ICML 2027」投稿申请现在不能通过：${WHY}。请在 1 月 12 日前改好。`;
eq(await rem(a), { reg_id: a, text: SAY, no: null, to_name: '虚构负责人', at: null, by_name: null }, '页面上看到的原话');
for (const u of [O, X, SEC, PA]) { await no('只有中心负责人', /由中心负责人提醒/, u, 'remind_arr', { id: a }); eq(await rem(a, u), undefined, '别人读不到'); }

// ---------- 发：一条要办的，按钮打开申请页；不退回、不添待办 ----------
const last = async (u = O) => one("select id, status, level, payload p, to_char(next_at at time zone 'Asia/Shanghai','MM-DD HH24:MI') due from feishu_outbox where user_id=$1 order by id desc limit 1", [u]);
const todos = async () => (await as(O, 'select count(*)::int c from api.my_todo'))[0].c, t0 = await todos();
await no('补充的话太长', /不超过 100 个字/, D, 'remind_arr', { id: a, note: '长'.repeat(101) });
let r = await call(D, 'remind_arr', { id: a, note: '  可以请 虚构丙\n一起署名。 ' });
eq([r.sent, r.to], [true, '虚构负责人']);
const m = await last(); eq([m.status, m.level, m.p.say, m.p.more, m.p.text, m.p.url, m.p.btn], ['queued', 'action', SAY, '可以请 虚构丙 一起署名。', `${SAY}\n可以请 虚构丙 一起署名。`, `#/unit/${U1}/outcome/a-${a}`, '修改申请']); ok(m.p.say.length <= 120);
eq([(await row(a)).status, await todos()], ['pending', t0], '申请不退回，不添待办');
eq([(await rem(a)).by_name, new Date((await rem(a)).at).toISOString()], ['虚构主任', '2026-12-30T02:00:00.000Z'], '记下什么时候、谁提醒的');
const card = JSON.stringify(plainCard({ ...m.p, level: 'action' }, 'https://example.test')); ok(card.includes('"可以请 虚构丙 一起署名。"') && card.includes(SAY) && card.includes('修改申请') && card.includes('primary_filled'), '补的一句单独一行');

// ---------- 一天一次；隔天同样的话照发；夜里的第二天 9:00 发 ----------
r = await call(D, 'remind_arr', { id: a }); eq([r.sent, r.why, r.message, (await last()).id], [false, 'today', '今天 10:00 已经提醒过，明天才能再发', m.id]);
await clock('2026-12-31', '22:40'); r = await call(D, 'remind_arr', { id: a });
eq([r.sent, r.message, (await last()).status, (await last()).due], [true, '已排上，01-01 09:00 发出', 'queued', '01-01 09:00'], '同样的话隔天照发，不当成重复');
ok((await last()).id !== m.id); eq((await one('select count(*)::int c from arr_remind where reg_id=$1', [a])).c, 2);
// 还没发出去就决定了的，撤下
await call(D, 'decide_arr', { id: a, verdict: 'return', note: '虚构' }); eq((await one("select status from feishu_outbox where payload->>'key'=$1 and payload->>'btn'='修改申请' order by id desc limit 1", ['arr:' + a])).status, 'log');
await no('已经决定', /已经决定过，不用提醒/, D, 'remind_arr', { id: a });
eq((await rem(a)).text, null); ok((await rem(a)).at, '提醒过的记录还在');

// ---------- 通知暂停：不发、不记 ----------
await clock('2027-01-02'); const U2 = await unit(O2), b = await reg(O2, U2, [e('外校丙', false)]);
await q("update path_param set value = 'true'::jsonb where key = 'notice_paused'");
const c0 = (await one('select count(*)::int c from feishu_outbox')).c;
eq(await call(D, 'remind_arr', { id: b }), { sent: false, why: 'paused', message: '通知暂停中，这条没有发出' });
eq([(await one('select count(*)::int c from feishu_outbox')).c, (await rem(b)).at], [c0, null], '没有排上，也不记成提醒过');
await q("update path_param set value = 'false'::jsonb where key = 'notice_paused'"); eq((await call(D, 'remind_arr', { id: b })).sent, true, '恢复以后能发');

// ---------- 没有能收私信的账号 ----------
const U3 = await unit(N), c = await reg(N, U3, [e('外校丁', false)]); eq((await rem(c)).no, '虚构没飞书 没有能收私信的账号，请当面告诉他');
await no('没有飞书', /没有能收私信的账号/, D, 'remind_arr', { id: c });
await q('update app_user set active=false where id=$1', [O2]); await clock('2027-01-03'); await no('停用了', /虚构负责人二 没有能收私信的账号/, D, 'remind_arr', { id: b }); await q('update app_user set active=true where id=$1', [O2]);
// 中心负责人代交的，发给研究单元负责人；中心以外的没有别人可发
const U4 = await unit(O), d = await reg(D, U4, [e('外校戊', false)]); eq((await rem(d)).to_name, '虚构负责人'); eq((await call(D, 'remind_arr', { id: d })).to, '虚构负责人');
const d2 = await reg(D, null, [e('外校己', false)]); await no('找不到提交的人', /找不到提交的人/, D, 'remind_arr', { id: d2 });

// ---------- 每种问题怎么写 ----------
const okd = await reg(SEC, null, [e('外校庚', true), { person_id: pA, eligible: true }]); await call(D, 'decide_arr', { id: okd, verdict: 'approve' });
const f = await reg(O2, await unit(O2), [e('外校庚', false), e('外校辛', true)]);
eq((await rem(f)).text, '你的「ICML 2027」投稿申请现在不能通过：外校庚 的审稿资格，和已通过的另一份申请里填的相反，请向本人核对。请在 1 月 12 日前改好。', '说是谁，不说是哪一篇、谁交的');
eq((await row(f, O2)).issues.filter((x) => x.block).map((x) => [x.code, x.who]), [['clash', '外校庚']], '申请人也看得到');
const g = await reg(O2, await unit(O2), [e('外校壬', true), { person_id: pA, eligible: true }]);
eq([(await rem(g)).text, (await row(g, O2)).issues], ['你的「ICML 2027」投稿申请现在不能通过：虚构老师甲 这一轮的篇数已到上限。请在 1 月 12 日前改好。', []], '名额不写数字；没提醒以前不告诉申请人');
await call(D, 'remind_arr', { id: g }); eq((await row(g, O2)).issues, [{ code: 'cap', block: true, who: '虚构老师甲' }], '提醒以后写给申请人，仍然没有数字'); eq((await row(g)).issues.find((x) => x.code === 'cap').n, 1, '中心负责人看得到数字');
const say = async (x) => (await one('select arr_issue_text($1::jsonb) t', [JSON.stringify(x)])).t;
eq(await say({ code: 'missing', what: ['track'], venue: 'ICML' }), '还没填完：投稿类型', 'ICML 叫投稿类型，和申请表一致');
eq([await say({ code: 'missing', what: ['track', 'eligible'] }), await say({ code: 'score1' }), await say({ code: 'score15', prev: '2026-10' }), await say({ code: 'first', who: '甲' }), await say({ code: 'inelig', who: '甲' }), await say({ code: 'none', who: '甲' })],
  ['还没填完：方向、作者有没有审稿资格', '以前的版本主审分是 1 分，按 ARR 规定不能再投', '上一版（2026-10）主审分是 1.5 分，按 ARR 规定下一轮不能重投，要再隔一轮', '甲 这一轮作为第一作者或共同一作的篇数已到上限', '甲 没有审稿资格，这一轮的篇数已到上限', '甲 作者都没有审稿资格的稿子已到上限']);
// 几处一起：放得下的写全，放不下的写还有几处，不超过 120 字
await call(D, 'save_arr_pool', { name: IC, rules: { inelig_cap: 1 } });
const many = ['甲甲', '乙乙', '丙丙', '丁丁'].map((x) => `外校很长的名字${x}`);
for (const x of many) await call(D, 'decide_arr', { id: await reg(SEC, null, [e(x, false), e(`${x}同事`, true)]), verdict: 'approve' });
const h = await reg(O2, await unit(O2), many.map((x) => e(x, false))), ht = (await rem(h)).text;
ok(ht.length <= 120 && ht.includes(WHY) && /；另有 \d 处。请在 1 月 12 日前改好。$/.test(ht), ht);
// 能通过的不用提醒；关掉这一条照旧能通过
const good = await reg(O2, await unit(O2), [e('外校癸', true)]); await no('没有不能通过的地方', /没有不能通过的地方/, D, 'remind_arr', { id: good }); eq(await rem(good), undefined);
await call(D, 'save_arr_pool', { name: IC, rules: { need_eligible: false } }); await call(D, 'decide_arr', { id: b, verdict: 'approve' }); eq((await row(b)).status, 'approved', '关掉以后没有合格作者的照旧能通过');
await call(D, 'save_arr_pool', { from: 'ICML', rules: { title: 'ICML 2028', abstract: '2028-01-14 23:59', deadline: '2028-01-22 23:59', closes_on: '2028-01-12' } });
await no('上一轮的', /已经(决定过|结束)/, D, 'remind_arr', { id: d });

// ---------- 接口、审计 ----------
eq(RPC.remind_arr, [['id', 'uuid'], ['note', 'text']]); ok([...VIEWS].includes('arr_remind')); ok(readFileSync('worker/src/index.ts', 'utf8').includes('中心负责人用 remind_arr 私信提醒'), '智能体的说明里写了');
for (const [u, some] of [[D, true], [SEC, false], [O, false]]) { let c = 0; try { c = (await as(u, "select count(*)::int c from api.audit_log where entity='arr_remind'"))[0].c; } catch (x) { if (u === D) throw x; } eq(c > 0, some, '提醒的审计只给中心负责人'); }
console.log(`arr-remind: ${n} 项通过`); process.exit(0);
