// ARR 四步（0771）：允许投稿、定担保人、OpenReview 取号、投前检查。只用虚构数据。核对：
// 一、先后不能倒，走到第几步按数据算；二、编号同一轮不重，截稿后 48 小时内可以改，链接只收 openreview.net；挂上的投稿记录里有编号就直接用；
// 三、清单逐项勾完才能提交，通过、退回、改好再送，通过后改编号、题目、作者要重新检查；四、担保人退出回到第 2 步，申请改了回到第 1 步，编号都留着；
// 五、谁看得到什么：每个角色把全部接口视图读一遍，再把三个接口直接调一遍；六、不产生待办和通知；七、迁移可以重跑。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const err = async (uid, sql, p = []) => { try { await as(uid, sql, p); return null; } catch (e) { return e.message; } };
const no = async (what, re, uid, sql, p = []) => { const m = await err(uid, sql, p); assert.ok(m, `${what}：应当报错`); assert.match(m, re, `${what}：${m}`); n++; };
const clock = async (day, at) => q("select set_config('app.today',$1,false), set_config('app.now',$2,false)", [day, at]);
await clock('2026-12-28', '2026-12-28 10:00+08');

const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'test_' + name])).id;
const D = await user('虚构中心负责人', 'director'), HR = await user('虚构人事'), SEC = await user('虚构秘书'), O = await user('虚构负责人'), O2 = await user('虚构负责人二'), X = await user('虚构无关人'), AUD = await user('虚构审计'), M = await user('虚构成员'), PROF = await user('虚构老师'), S1 = await user('虚构担保人'), S2 = await user('虚构担保人二');
await db.exec('set session_replication_role = replica');
const person = async (name, uid) => (await one("insert into person(name,user_id,status) values($1,$2,'active') returning id", [name, uid])).id;
const pPROF = await person('虚构老师', PROF), pO = await person('虚构负责人', O), pM = await person('虚构成员', M);
await q("with r as (insert into rbac_role(code,name) values('arr_step_audit','虚构审计') returning id) insert into rbac_role_perm(role_id,perm) select id, p from r, unnest(array['audit.read','read.admin']) p");
for (const [u, code] of [[SEC, 'assistant'], [HR, 'hr'], [AUD, 'arr_step_audit']]) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code=$2", [u, code]);
await db.exec('set session_replication_role = origin');
const T = (await one("insert into project(code,name,layer,active,proposed) values('XT','虚构课题','big',true,false) returning id")).id;
let k = 0;
const unit = async (owner) => (await one("insert into project(code,name,layer,active,proposed,owner_id,parent_id) values($1,$2,'paper',true,false,$3,$4) returning id", [`XU-${++k}`, `虚构单元${k}`, owner, T])).id;
const U1 = await unit(O), U2 = await unit(O2), U3 = await unit(O);
await as(D, "select open_arr_cycle('2027 年 1 月','2027-01-04','2027-01-02')");
await as(D, 'select save_arr_tracked($1,20)', [pPROF]);
for (const s of [S1, S2]) await as(D, 'select save_arr_sponsor($1,true,2)', [s]);

const reg = async (uid, o) => (await as(uid, 'select register_arr($1,$2,$3,$4,$5,$6::jsonb,true,$7,$8,$9,false,null,$10,$10) id',
  [o.id ?? null, o.unit ?? null, o.contact ?? null, o.title ?? '虚构题目', o.track ?? 'NLP Applications', JSON.stringify(o.authors ?? [{ person_id: pO }, { person_id: pPROF }]), o.resub ?? false, o.prev ?? null, o.score ?? null, o.resub ? true : null]))[0].id;
const steps = async (id, uid = D) => (await as(uid, 'select steps from api.arr_registration where id=$1', [id]))[0]?.steps;
const at = async (id, uid) => { const s = await steps(id, uid); return [s.step, s.state]; };
const NUM = 'select record_arr_number($1,$2,$3)', CHK = 'select submit_arr_check($1,$2)', JUDGE = 'select decide_arr_check($1,$2,$3)';
const items = await as(O, 'select * from api.arr_check_item order by ord'), all = items.map((x) => x.code), base = items.filter((x) => !x.resub_only).map((x) => x.code);
const assign = async (id, s = S1) => (await as(D, 'select assign_arr($1,$2) id', [id, s]))[0].id;
const box = async () => (await one('select (select count(*) from feishu_outbox)::int a, (select count(*) from todo_kind)::int b, (select count(*) from center_decision)::int c'));

// ---------- 清单 ----------
eq([all.length, base.length], [10, 9], '清单十项，重投说明只有重投的要勾');
ok(items.every((x) => /^https:\/\/(aclrollingreview\.org|acl-org\.github\.io)\//.test(x.source) && x.explain.length < 90), '每项有一句解释和官方出处');

// ---------- 一、先后 ----------
const a = await reg(O, { unit: U1 });
eq(await at(a), [1, 'decide'], '等决定');
await no('通过以前不能填编号', /申请通过以后/, O, NUM, [a, 101, null]);
await no('通过以前不能送检', /申请通过以后/, O, CHK, [a, base]);
await no('中心负责人也不能跳', /申请通过以后/, D, NUM, [a, 101, null]);
await as(D, "select decide_arr($1,'return',null,'补方向')", [a]); eq(await at(a), [1, 'fix'], '退回，还在第 1 步');
await reg(O, { id: a, unit: U1, track: 'Generation' });
await as(D, "select decide_arr($1,'approve')", [a]); eq(await at(a), [2, 'sponsor'], '通过，等担保人');
await no('没有担保人不能填编号', /定了担保人以后/, O, NUM, [a, 101, null]);
await no('没有担保人不能送检', /定了担保人以后/, D, CHK, [a, base]);
let c = await assign(a);
eq([await at(a), (await steps(a, O)).can_number, (await steps(a, O)).can_check, (await steps(a, M))], [[3, 'number'], true, false, undefined], '等编号，负责人能填');
await no('没有编号不能送检', /先填 OpenReview 投稿编号/, O, CHK, [a, base]);
await no('没有送检不能判', /没有要看的检查/, D, JUDGE, [a, true, null]);

// ---------- 二、编号 ----------
for (const v of [0, -3, null]) await no('编号要大于 0', /大于 0 的整数/, O, NUM, [a, v, null]);
for (const l of ['https://example.org/forum?id=abcdef123', 'https://openreview.net.example.org/forum?id=abcdef123', 'https://openreview.net@example.org/forum?id=abcdef123', 'javascript:alert(1)//openreview.net/forum?id=abcdef123', 'https://openreview.net/', 'https://openreview.net/forum?noteId=abcdef123'])
  await no(`不收 ${l}`, /openreview\.net 上的地址/, O, NUM, [a, 101, l]);
await as(O, NUM, [a, 101, ' https://openreview.net/forum?id=AbC_def-12&noteId=zzz ']);
let s = await steps(a, O);
eq([s.step, s.state, s.number, s.link, s.can_check], [4, 'todo', 101, 'https://openreview.net/forum?id=AbC_def-12', true], '填好编号，到第 4 步');
await as(O, NUM, [a, 102, null]); s = await steps(a, O); eq([s.number, s.link], [102, null], '可以改，链接可以不填');
const b = await reg(O2, { unit: U2, resub: true, prev: '2026-10', score: 3 });
await as(D, "select decide_arr($1,'approve')", [b]); await assign(b, S2);
await no('同一轮不能重号', /编号 102 这一轮已经有人填过/, O2, NUM, [b, 102, null]);
ok(!(await err(O2, NUM, [b, 102, null])).includes('虚构题目'), '重号的报错不说是哪一篇');
let dup = null; try { await q('update arr_registration set or_number=102 where id=$1', [b]); } catch (e) { dup = e.message; } ok(/arr_reg_number/.test(dup ?? ''), '唯一约束');
await as(O2, NUM, [b, 103, null]);

// ---------- 三、投前检查 ----------
await no('漏一项不行', /还有没勾的：匿名/, O, CHK, [a, base.filter((x) => x !== 'anonymous')]);
await no('一项没勾不行', /还有没勾的/, O, CHK, [a, null]);
await no('重投的要勾重投说明', /还有没勾的：重投的说明/, O2, CHK, [b, base]);
await as(O2, CHK, [b, all]); eq((await steps(b)).check.items, all, '重投的十项');
await as(O, CHK, [a, base]);
s = await steps(a); eq([s.state, s.can_judge, s.check.submitted_by, (await steps(a, O)).can_judge], ['checking', true, '虚构负责人', false], '等中心负责人看');
await no('不能连着提交', /已经提交/, O, CHK, [a, base]);
await no('退回要写原因', /写明退回的原因/, D, JUDGE, [a, false, ' ']);
await as(D, JUDGE, [a, false, '第 9 页还有正文']);
s = await steps(a, O); eq([s.step, s.state, s.check.note, s.can_check], [4, 'check_fix', '第 9 页还有正文', true], '退回，申请人看得到原因');
await no('退回了的不能直接通过', /没有要看的检查/, D, JUDGE, [a, true, null]);
await as(O, CHK, [a, base]); await as(D, JUDGE, [a, true, null]);
eq([await at(a), (await steps(a)).can_check], [[4, 'done'], false], '通过，四步办完');
await no('通过了不用再送', /不用再提交/, O, CHK, [a, base]);
await no('不能通过两次', /没有要看的检查/, D, JUDGE, [a, true, null]);
// 改编号、题目、作者：要重新检查
const again = async (what) => { eq(await at(a), [4, 'changed'], what); await no('改过的不能直接判', /要等申请人重新提交/, D, JUDGE, [a, true, null]); await as(O, CHK, [a, base]); await as(D, JUDGE, [a, true, null]); eq(await at(a), [4, 'done'], `${what}，重新检查通过`); };
await as(O, NUM, [a, 102, 'https://openreview.net/forum?id=AbC_def-12']); eq(await at(a), [4, 'done'], '只补链接，不用重查');
await as(O, NUM, [a, 104, null]); await again('改了编号');
await reg(O, { id: a, unit: U1, track: 'Generation', title: '改过的题目' }); await again('改了题目');
await as(O, NUM, [a, 105, null]); await as(O, CHK, [a, base]); await as(O, NUM, [a, 106, null]); await again('送检以后又改编号');
await as(D, JUDGE, [a, false, '链接不是匿名的']); eq(await at(a), [4, 'check_fix'], '通过以后发现问题也可以退回');
await as(O, CHK, [a, base]); await as(D, JUDGE, [a, true, null]);

// ---------- 四、往回走，编号留着 ----------
await as(S1, "select decline_arr($1,'排满了')", [c]);
s = await steps(a); eq([s.step, s.state, s.number, s.can_number], [2, 'sponsor', 106, false], '担保人退出，回到第 2 步，编号留着');
await no('这时不能改编号', /定了担保人以后/, O, NUM, [a, 107, null]);
await no('这时不能判检查', /没有要看的检查/, D, JUDGE, [a, false, 'x']);
c = await assign(a, S2); eq([await at(a), (await steps(a)).number], [[4, 'done'], 106], '另派以后接着走，稿件没变就不用重查');
await as(D, 'select withdraw_arr($1)', [c]); eq(await at(a), [2, 'sponsor'], '中心负责人撤回分配也一样'); c = await assign(a);
const three = [{ person_id: pO }, { person_id: pM }, { person_id: pPROF }];
await reg(O, { id: a, unit: U1, track: 'Generation', title: '改过的题目', authors: three });
s = await steps(a); eq([s.step, s.state, s.number], [1, 'decide', 106], '改了作者，回到第 1 步，编号留着');
await as(D, "select decide_arr($1,'approve')", [a]); eq(await at(a), [2, 'sponsor'], '重新通过'); c = await assign(a); await again('改了作者');

// ---------- 五、挂上的投稿记录里有编号，直接用 ----------
await db.exec('set session_replication_role = replica');
const sub = async (u, num, forum) => (await one("insert into submission(project_id,venue,cycle,title,status,source,number,forum) values($1,'ACL ARR','2027-01-01','投稿记录','review','manual',$2,$3) returning id", [u, num, forum])).id;
const sb = await sub(U3, 301, 'forum_301'), sb2 = await sub(U3, 106, 'forum_106');
await db.exec('set session_replication_role = origin');
const d = await reg(O, { unit: U3, title: '第三篇' }); await as(D, "select decide_arr($1,'approve')", [d]);
await as(O, 'select link_arr_registration($1,$2)', [d, sb]); eq([await at(d), (await steps(d)).number], [[2, 'sponsor'], 301], '有编号也不能跳过第 2 步');
await assign(d, S2); s = await steps(d);
eq([s.step, s.state, s.number, s.link], [4, 'todo', 301, 'https://openreview.net/forum?id=forum_301'], '投稿记录里的编号直接用');
eq((await one('select or_number from arr_registration where id=$1', [d])).or_number, null, '不另存一份');
await no('和投稿记录里的编号也不能重', /编号 301/, O2, NUM, [b, 301, null]);
await as(O, 'select link_arr_registration($1,null)', [d]); eq(await at(d), [3, 'number'], '解开就没有编号了');
await as(O, NUM, [d, 302, null]); await as(O, 'select link_arr_registration($1,$2)', [d, sb]); s = await steps(d); eq([s.number, s.link], [302, null], '申请里填了的，以申请里的为准，不配别的编号的链接');

// ---------- 六、中心以外的投稿 ----------
const x = await reg(SEC, { contact: '外校联系人', title: '外校稿件', authors: [{ name: '外校甲' }, { person_id: pPROF }] });
await as(D, "select decide_arr($1,'approve')", [x]); await as(D, "select assign_arr($1,null,'外校担保人')", [x]);
await as(SEC, NUM, [x, 201, null]); await as(PROF, CHK, [x, base]); await as(D, JUDGE, [x, true, null]);
eq(await at(x, SEC), [4, 'done'], '秘书填编号、署名的老师送检');

// ---------- 七、谁看得到什么 ----------
await as(O, NUM, [a, 987106, 'https://openreview.net/forum?id=SecretForum1']); await as(O, CHK, [a, base]); await as(D, JUDGE, [a, false, '机密检查意见']);
const WHO = { 中心负责人: D, 要盯的作者: PROF, 秘书: SEC, 人事: HR, 审计: AUD, 本单元负责人: O, 别的负责人: O2, 共同作者: M, 担保人: S1, 别的担保人: S2, 无关人: X };
const SEE = ['中心负责人', '要盯的作者', '本单元负责人', '共同作者'], EDIT = ['中心负责人', '本单元负责人'];
const views = (await q("select viewname v from pg_views where schemaname='api' order by 1")).map((r) => r.v), none = '00000000-0000-4000-8000-000000000000';
let read = 0;
for (const [name, uid] of Object.entries(WHO)) {
  const see = SEE.includes(name), st = await steps(a, uid);
  eq(st?.check?.note, see ? '机密检查意见' : undefined, `${name}看检查`);
  if (see) eq([st.can_number, st.can_check, st.can_judge], [EDIT.includes(name), EDIT.includes(name), false], `${name}能办什么`);
  for (const v of views) {
    let txt; try { txt = JSON.stringify(await as(uid, `select * from api."${v}"`)); } catch { continue; }
    read++;
    if (see) continue;
    assert.ok(!txt.includes('机密检查意见') && !txt.includes('SecretForum1'), `${name}在 api.${v} 里看到了检查或链接`);
    if (!(name === '担保人' && v === 'arr_claim')) assert.ok(!txt.includes('987106'), `${name}在 api.${v} 里看到了编号`);
  }
  eq((await as(uid, 'select arr_steps($1) s', [a]))[0].s === null, !see, `${name}直接算进度`);
  if (!see) for (const [sql, rest] of [[NUM, [5, null]], [CHK, [base]]]) eq(await err(uid, sql, [a, ...rest]), await err(uid, sql, [none, ...rest]), `${name}直接调 ${sql.slice(7, 24)}，和不存在的一样`);
  if (see && !EDIT.includes(name)) for (const [sql, rest] of [[NUM, [5, null]], [CHK, [base]]]) await no(`${name}只能看`, /由申请的负责人或中心负责人办/, uid, sql, [a, ...rest]);
  if (name !== '中心负责人') for (const id of [a, none]) eq(await err(uid, JUDGE, [id, true, null]), '投前检查由中心负责人定', `${name}不能判`);
  for (const f of ['select * from arr_step_lock($1)', 'select arr_snapshot(r) from api.arr_registration r where id=$1']) ok(await err(uid, f, [a]), `${name}调不到内部函数`);
}
ok(read > 1000, `视图读了 ${read} 次`);
const job = async (uid) => (await as(uid, "select * from api.arr_claim where reg_id=$1 and status='agreed'", [a]))[0], jb = await job(S1);
eq([jb.number, jb.title, jb.unit_code, jb.project_id, jb.note, 'steps' in jb], [987106, '改过的题目', null, null, null, false], '担保人多看到一个编号，别的没有');
await as(S1, "select decline_arr($1,'x')", [jb.id]);
eq((await as(S1, 'select number from api.arr_claim where id=$1', [jb.id]))[0].number, null, '退了担保就看不到编号'); await assign(a);
let denied = ''; await db.exec('set role app_api'); try { await q('select * from arr_check'); } catch (e) { denied = e.message; } await db.exec('reset role'); ok(/permission denied/.test(denied), '检查记录不直接对接口开放');
ok((await one("select count(*)::int n from audit_log where entity='arr_check'")).n > 5, '检查都有审计');

// ---------- 八、不加待办、不发通知 ----------
const was = await box(); await as(O, CHK, [a, base]); await as(D, JUDGE, [a, true, null]); await as(O, NUM, [a, 109, null]); eq(await box(), was, '取号和检查不产生待办、通知，也不进「决定」');

// ---------- 九、截稿、撤回、换轮 ----------
await clock('2027-01-05', '2027-01-05 19:58+08'); await as(O, NUM, [a, 110, null]); ok(true, 'AoE 截稿前一分钟还能改');
await clock('2027-01-05', '2027-01-05 20:00+08');
await as(O, NUM, [a, 112, null]); s = await steps(a, O); eq([s.can_number, s.can_check], [true, false], '截稿后 48 小时内还能填编号，不能送检');
await no('截稿以后不能送检', /已经截稿/, O, CHK, [a, base]);
await clock('2027-01-07', '2027-01-07 20:00+08'); await no('过了 48 小时不能改编号', /已经截稿/, O, NUM, [a, 111, null]);
s = await steps(a, O); eq([s.can_number, s.can_check, s.state], [false, false, 'changed'], '页面上也没有入口');
await as(D, NUM, [a, 111, null]); await as(D, CHK, [a, base]); await as(D, JUDGE, [a, true, null]); eq(await at(a), [4, 'done'], '中心负责人可以补');
await as(D, 'select withdraw_arr_registration($1)', [d]); s = await steps(d); eq([s.step, s.state, s.number], [null, 'closed', 302], '撤回以后不显示第几步');
await as(D, NUM, [b, 302, null]); eq((await steps(b)).number, 302, '撤回的稿子不占编号');
await clock('2027-02-01', '2027-02-01 10:00+08'); await as(D, "select open_arr_cycle('2027 年 3 月','2027-03-15','2027-03-10')");
eq([await at(a), (await steps(a)).can_number, (await steps(a)).can_judge], [[4, 'done'], false, false], '往轮的留着，不能再改');
await no('往轮不能改编号', /已经结束/, D, NUM, [a, 5, null]); await no('往轮不能判', /已经结束/, D, JUDGE, [a, false, 'x']);

// ---------- 十、重跑 ----------
const sum = async () => q('select r.id, r.or_number, r.or_forum, r.status, (select jsonb_agg(k order by k.submitted_at, k.id) from arr_check k where k.reg_id=r.id) c from arr_registration r order by 1');
const cols = async () => q("select table_name, column_name from information_schema.columns where table_schema='api' and table_name in ('arr_registration','arr_claim','audit_log') order by 1, ordinal_position");
const r0 = await sum(), c0 = await cols(), m = readFileSync('supabase/migrations/0771_arr_steps.sql', 'utf8');
for (let i = 0; i < 2; i++) await db.exec(m);
eq([await sum(), await cols()], [r0, c0], '迁移可以重跑，记录和列不变');
eq([await steps(a, X), (await as(AUD, "select 1 from api.audit_log where entity='arr_check'")).length, (await as(D, "select 1 from api.audit_log where entity='arr_check'")).length > 0], [undefined, 0, true], '重跑以后权限不变');
ok(!/^\s*(begin|commit|rollback|end|start transaction)\s*;|^\s*\\|concurrently/im.test(m), '迁移里没有事务语句');
console.log(`ARR 四步：${n} 项通过`);
