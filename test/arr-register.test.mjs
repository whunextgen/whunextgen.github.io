// ARR 投稿申请和投稿池（0770）。只用虚构数据。核对：
// 一、轮次带截稿时间（AoE）和申请截止日；二、名额只按申请数，中心以外的也算，通过时超了数据库不让，撤回、换会、退回即退出来；第一作者 5 篇；
// 三、重投和上一轮主审分必填，系统里有的自动带出；1.5 分下一轮不能投，1 分不能再投；四、只有中心负责人能决定，走「决定」；
// 五、担保只由中心负责人分配，通过以后才能分配，分配即生效，一人一轮最多 2 篇，本人做不了的写原因退回；中心以外的可以写系统外的人；
// 六、投出后自动对上申请；七、谁看得到什么：每个角色把全部接口视图读一遍，再把每个接口直接调一遍，报错也不透露。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort();
for (const f of files.filter((x) => x < '0770')) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const no = async (what, re, uid, sql, p = []) => { let e = null; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `${what}：应当报错`); assert.match(e.message, re, `${what}：${e.message}`); n++; };
await q("select set_config('app.today', '2026-12-28', false)");
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'ou_' + name])).id;
const D = await user('虚构中心负责人', 'director'), HR = await user('虚构人事', 'hr').catch(() => user('虚构人事')), SEC = await user('虚构秘书'), O = await user('虚构负责人'), O2 = await user('虚构负责人二'), X = await user('虚构无关人'), S2 = await user('虚构担保人二'), AUD = await user('虚构审计'), M = await user('虚构成员'), PROF = await user('虚构老师'), S1 = await user('虚构担保人');
await db.exec('set session_replication_role = replica');
const person = async (name, uid, en) => (await one("insert into person(name,user_id,name_en,status,rank,kind) values($1,$2,$3,'active','ra','student') returning id", [name, uid ?? null, en ?? null]).catch(async () => one("insert into person(name,user_id,name_en,status) values($1,$2,$3,'active') returning id", [name, uid ?? null, en ?? null]))).id;
const pPROF = await person('虚构老师', PROF, 'Prof Demo'), pO = await person('虚构负责人', O), pM = await person('虚构成员', M);
await q("with r as (insert into rbac_role(code,name) values('arr_test_audit','虚构审计') returning id) insert into rbac_role_perm(role_id,perm) select id, p from r, unnest(array['audit.read','read.admin']) p");
for (const [u, code] of [[SEC, 'assistant'], [HR, 'hr'], [AUD, 'arr_test_audit']]) await q('insert into rbac_grant(user_id,role_id,from_date) select $1,id,$2 from rbac_role where code=$3', [u, '2026-01-01', code]);
await db.exec('set session_replication_role = origin');
const T = (await one("insert into project(code,name,layer,active,proposed) values('XT','虚构课题','big',true,false) returning id")).id;
let k = 0;
const unit = async (owner) => (await one("insert into project(code,name,layer,active,proposed,owner_id,parent_id) values($1,$2,'paper',true,false,$3,$4) returning id", [`XU-${++k}`, `虚构单元${k}`, owner, T])).id;
const U1 = await unit(O), U2 = await unit(O2), U3 = await unit(O2);
// 上线前留下的轮次和担保：原样保留
await q("insert into arr_cycle(name,opened_at) values('旧轮','2026-10-01')");
await q('insert into arr_sponsor(user_id,qualified,quota,updated_by) values($1,true,5,$2)', [S1, D]);
const oldAsk = (await one("insert into arr_claim(cycle,project_id,sponsor_id,asked_by,status) values('旧轮',$1,$2,$3,'pending') returning id", [U2, S1, O2])).id;
const oldClaim = (await one("insert into arr_claim(cycle,project_id,sponsor_id,asked_by,status) values('旧轮',$1,$2,$3,'agreed') returning id", [U1, S1, O])).id;
// 0770 在 0771 之前重跑两遍：0771 在它的视图末尾加了列，之后只重跑 0771
const m0770 = readFileSync('supabase/migrations/0770_arr_register.sql', 'utf8');
await db.exec(m0770); const kept = async () => q('select * from arr_claim order by id'), once = await kept();
for (let i = 0; i < 2; i++) await db.exec(m0770); eq(await kept(), once, '0770 可以重跑，以前的记录不变');
for (const f of files.filter((x) => x > '0770_arr_register.sql')) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
eq((await one('select status, sponsor_id, reg_id from arr_claim where id=$1', [oldClaim])), { status: 'agreed', sponsor_id: S1, reg_id: null }, '以前的担保记录保留');
eq((await one('select status from arr_claim where id=$1', [oldAsk])).status, 'expired', '上线时没答复的结束');
for (const u of [O, S1]) ok((await as(u, 'select id from api.arr_claim where id=$1', [oldClaim])).length === 1, '往轮的担保，当事人照旧看得到');
ok((await as(O2, 'select id from api.arr_claim where id=$1', [oldClaim])).length === 0, '别的单元看不到');
eq((await as(D, 'select quota, remaining from api.arr_sponsor'))[0], { quota: 2, remaining: 1 }, '原来填 5 篇的按 2 篇算');

const REG = 'select register_arr($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14) id';
const reg = async (uid, o) => (await as(uid, REG, [o.id ?? null, o.unit ?? null, o.contact ?? null, o.title ?? '虚构题目', o.track ?? 'NLP Applications', JSON.stringify(o.authors ?? [{ person_id: pO }, { person_id: pPROF }]), o.tracked === undefined ? true : o.tracked,
  o.resub === undefined ? false : o.resub, o.prev ?? null, o.score ?? null, o.none ?? false, o.mean ?? null, o.kr ?? null, o.ka ?? null]))[0].id;
const bad = async (what, re, uid, o) => { let e = null; try { await reg(uid, o); } catch (x) { e = x; } assert.ok(e, `${what}：应当报错`); assert.match(e.message, re, `${what}：${e.message}`); n++; };
const row = async (id, uid = D) => (await as(uid, 'select * from api.arr_registration where id=$1', [id]))[0];
const cap = async () => (await as(D, 'select name, cap, approved, pending, remaining from api.arr_cap'))[0];
const decide = (id, v, ve = null, nt = null) => as(D, 'select decide_arr($1,$2,$3,$4)', [id, v, ve, nt]);
const outbox = async () => (await one('select count(*)::int n from feishu_outbox')).n;

// ---------- 一、轮次 ----------
await bad('没有填截稿时间的旧轮次不能申请', /还没有填截稿时间/, O, { unit: U1 });
await no('成员不能开轮次', /需要权限/, M, "select open_arr_cycle('2027 年 1 月','2027-01-04','2027-01-02')");
await no('申请截止日必填', /申请截止日/, D, "select open_arr_cycle('2027 年 1 月','2027-01-04',null)");
await no('登记截止不能晚于截稿', /不能晚于截稿日/, D, "select open_arr_cycle('2027 年 1 月','2027-01-04','2027-01-09')");
await as(D, "select open_arr_cycle('2027 年 1 月','2027-01-04','2027-01-02')");
const cy = (await as(M, 'select name, to_char(month,\'YYYY-MM\') m, deadline, form_due, closed from api.arr_cycle where current'))[0];
eq([cy.name, cy.m, new Date(cy.deadline).toISOString(), new Date(cy.form_due).toISOString(), cy.closed], ['2027 年 1 月', '2027-01', '2027-01-05T11:59:00.000Z', '2027-01-07T11:59:00.000Z', false], 'AoE 换算、48 小时填表时限');
for (const u of [M, HR]) await no('只有中心负责人能指定要盯的作者', /由中心负责人设置/, u, 'select save_arr_tracked($1,20)', [pPROF]);
await as(D, 'select save_arr_tracked($1,20,$2)', [pPROF, 'P. Demo；Demo Prof']);
eq(await cap(), { name: '虚构老师', cap: 20, approved: 0, pending: 0, remaining: 20 }, '名额');

// ---------- 二、登记的必填和权限 ----------
await bad('别人不能替负责人登记', /由研究单元的负责人申请/, M, { unit: U1 });
await bad('有没有署名必答', /请注明作者里有没有 虚构老师/, O, { unit: U1, tracked: null });
await bad('说有、名单里没有', /作者名单里却没有/, O, { unit: U1, authors: [{ person_id: pO }] });
await bad('说没有、名单里有', /改为有/, O, { unit: U1, tracked: false });
await bad('是否重投必答', /请注明是不是重投/, O, { unit: U1, resub: null });
await bad('作者重复', /填了两次/, O, { unit: U1, authors: [{ person_id: pPROF }, { name: 'p demo' }] });
const r1 = await reg(O, { unit: U1, authors: [{ person_id: pO, joint: true }, { name: '外校甲', joint: true }, { name: 'Prof. Demo' }] });
let r = await row(r1);
eq(r.authors.map((a) => [a.name, a.joint, !!a.person_id]), [['虚构负责人', true, true], ['外校甲', true, false], ['虚构老师', false, true]], '手填的英文名认到本人');
eq([r.status, r.tracked_names, r.issues, r.can_decide], ['pending', '虚构老师', [], true], '待决定');
await bad('一个单元一轮只申请一篇', /已经申请过/, O, { unit: U1 });
eq((await cap()).pending, 1, '待定的单列');

// ---------- 三、决定走「决定」页，通过以前不能分配担保人 ----------
const dec = async (id) => (await as(D, "select id, kind_label, status, can_decide, ref_link, note from api.center_decision where ref_id=$1 order by seq desc", [id]))[0];
let d = await dec(r1);
eq([d.kind_label, d.status, d.can_decide, d.ref_link], ['ARR 投稿申请', 'open', true, `/outcome/arr/${r1}`], '在「决定」里');
await no('通过以前不能分配', /通过以后才能分配担保人/, D, 'select assign_arr($1,$2)', [r1, S1]);
for (const u of [O, SEC, PROF, HR]) await no('只有中心负责人能决定', /由中心负责人决定/, u, "select decide_arr($1,'approve')", [r1]);
await no('退回要写理由', /写明理由/, D, "select decide_arr($1,'return')", [r1]);
await no('换会要写哪个会', /建议投哪个会/, D, "select decide_arr($1,'move',null,'理由')", [r1]);
await as(D, 'select decide_center($1,false,$2)', [d.id, '请补方向']);
eq([(await row(r1)).status, (await row(r1)).decide_note], ['returned', '请补方向'], '在「决定」里退回');
await reg(O, { id: r1, track: 'Machine Learning' });
d = await dec(r1); eq(d.status, 'open', '改好再送一次');
await as(D, 'select decide_center($1,true,null)', [d.id]);
eq([(await row(r1)).status, (await dec(r1)).status, (await cap()).approved], ['approved', 'approved', 1], '通过');
// 0790：投稿池的情况每天合并一次，只给看得到投稿池的人；申请人只收自己那一篇的结果
{ const ms = await q("select user_id, level, src, status, payload->>'text' t from feishu_outbox where payload->>'key' like 'arr%' and payload->>'key' !~ '^arr_(open|close):' and level is not null order by id");
  ok(ms.length > 0 && ms.every((x) => x.src === 'submission' && x.level === (/退回了/.test(x.t) ? 'action' : 'info')), '退回要申请人改，其余是 info'); ok(ms.filter((x) => /退回了/.test(x.t)).every((x) => x.status === 'log'), '改好又交的，没发出的退回不再发');
  ok(ms.filter((x) => /投稿池/.test(x.t)).every((x) => x.user_id !== O), '看不到投稿池的申请人不收池子的情况');
  const mine = ms.filter((x) => x.user_id === O && x.status === 'held'); ok(mine.length === 1 && /」投稿申请通过了/.test(mine[0].t), '申请人只留最新的一条结果'); }
eq((await q("select count(*)::int n from todo_kind where kind like 'arr%'"))[0].n, 1, '不加新的一类待办');

// ---------- 四、担保：一人一轮最多 2 篇 ----------
await no('不能填超过 2 篇', /0 到 2 之间/, D, 'select save_arr_sponsor($1,true,3)', [S1]);
for (const u of [M, O, HR, SEC, PROF]) await no('只有中心负责人能分配', /由中心负责人分配/, u, 'select assign_arr($1,$2)', [r1, S1]);
await as(D, "select save_arr_sponsor($1,true,2,null,0,'Multimodality')", [S1]);
eq((await as(D, 'select tracks, remaining from api.arr_sponsor'))[0], { tracks: 'Multimodality', remaining: 2 }, '限定方向，中心负责人看得到');
// 担保人不必是中心的人（0798）：只写名字也行；写的是登记过资格的人，就算选了这个人
const cn = (await as(D, "select assign_arr($1,null,'外校乙') id", [r1]))[0].id; eq([(await row(r1)).sponsor_name, (await row(r1)).sponsor_id], ['外校乙', null], '研究单元的投稿可以只写名字');
await as(D, 'select withdraw_arr($1)', [cn]); eq((await row(r1)).sponsor_name, null, '只写名字的也能撤回');
const cs = (await as(D, "select assign_arr($1,null,'虚构担保人') id", [r1]))[0].id; eq((await row(r1)).sponsor_id, S1, '写的是登记过资格的人，认到本人');
await as(D, 'select withdraw_arr($1)', [cs]);
const c1 = (await as(D, 'select assign_arr($1,$2) id', [r1, S1]))[0].id;
eq([(await row(r1)).claim_id, (await one('select status from arr_claim where id=$1', [c1])).status, (await as(D, 'select remaining from api.arr_sponsor'))[0].remaining], [c1, 'agreed', 1], '分配即生效，占一个名额');
eq((await as(S1, 'select kind from api.my_todo')).filter((x) => /arr/.test(x.kind)), [], '不产生待办');
await no('已有担保人', /已有担保人/, D, 'select assign_arr($1,$2)', [r1, S1]);
eq((await q("select proname from pg_proc where proname in ('ask_arr','answer_arr')")).length, 0, '研究单元请担保人、担保人答复的入口都停了');
// 做不了：写明原因，名额退回，投稿池里看得到要另派
for (const u of [D, O, X]) await no('不是本人不能退', /不是分配给你的/, u, "select decline_arr($1,'x')", [c1]);
await no('要写原因', /写明做不了的原因/, S1, "select decline_arr($1,' ')", [c1]);
await as(S1, "select decline_arr($1,'本轮已有安排')", [c1]);
r = await row(r1);
eq([r.sponsor_name, r.declined, r.can_assign, (await as(D, 'select remaining from api.arr_sponsor'))[0].remaining], [null, [{ name: '虚构担保人', note: '本轮已有安排' }], true, 2], '退回后要另派');
eq([(await row(r1, O)).declined, (await row(r1, O)).sponsor_name], [null, null], '谁退过不告诉申请人');
await no('不能退两次', /已结束/, S1, "select decline_arr($1,'x')", [c1]);
const c2 = (await as(D, 'select assign_arr($1,$2) id', [r1, S1]))[0].id;
eq([(await row(r1, O)).sponsor_name, (await row(r1, O)).claim_id, (await row(r1, O)).can_assign], ['虚构担保人', null, false], '分配后申请人看得到名字');
for (const u of [O, S1, HR, PROF]) await no('只有中心负责人能撤回分配', /由中心负责人分配和撤回/, u, 'select withdraw_arr($1)', [c2]);
await as(D, 'select withdraw_arr($1)', [c2]); eq((await row(r1)).can_assign, true, '撤回后可以再分配');
// 换人
await as(D, 'select save_arr_sponsor($1,true,1)', [S2]);
const c3 = (await as(D, 'select assign_arr($1,$2) id', [r1, S2]))[0].id; eq((await row(r1)).sponsor_name, '虚构担保人二', '另派他人');
// 只改题目：通过和担保都还有效；改方向：重新决定，担保退出来
await reg(O, { id: r1, track: 'Machine Learning', title: '改了题目' });
eq([(await row(r1)).status, (await row(r1)).claim_id], ['approved', c3], '只改题目');
await reg(O, { id: r1, track: 'Multilingualism', title: '改了题目' });
eq([(await row(r1)).status, (await row(r1)).claim_id, (await one('select status from arr_claim where id=$1', [c3])).status, (await cap()).approved], ['pending', null, 'withdrawn', 0], '改了方向要重新决定');
await decide(r1, 'approve');

// ---------- 五、重投：分数从系统带出，1.5 分、1 分的规则 ----------
await db.exec('set session_replication_role = replica');
const sub = async (u, cycle, ac, st = 'rejected') => (await one("insert into submission(project_id,venue,cycle,title,status,ac_overall,source) values($1,'ACL ARR',$2,'虚构旧稿',$3,$4,'manual') returning id", [u, cycle, st, ac])).id;
const s2 = await sub(U2, '2026-10-01', null);
await q("insert into submission_review(submission_id,reviewer,overall) values($1,'R1',2.5),($1,'R2',3.5)", [s2]);
await db.exec('set session_replication_role = origin');
eq((await as(O2, "select to_char(cycle,'YYYY-MM') c, mean_overall, ac_overall from api.arr_prev where project_id=$1", [U2]))[0], { c: '2026-10', mean_overall: '3.00', ac_overall: null }, '带出上一轮');
const two = { unit: U2, authors: [{ name: '外校丙' }, { person_id: pPROF }], resub: true, kr: true, ka: false };
await bad('没有主审分必须填或注明', /还没有主审分/, O2, two);
await bad('沿用还是更换必答', /沿用还是更换/, O2, { ...two, none: true, kr: null });
await bad('分数按半分', /每 0.5 分/, O2, { ...two, score: 2.2 });
const r2 = await reg(O2, { ...two, none: true });
r = await row(r2);
eq([r.prev_none, r.prev_score, r.prev_mean, r.issues.map((x) => [x.code, x.block])], [true, null, '3.00', [['no_score', false]]], '结果还没出：提醒，不挡');
await reg(O2, { ...two, id: r2, score: 1.5 });
eq((await row(r2)).issues, [{ code: 'score15', block: true, prev: '2026-10' }], '1.5 分，下一轮不能投');
eq((await row(r2, O2)).issues.length, 1, '申请人也看得到自己稿子的问题');
for (const u of [SEC, HR, O, M]) eq(await row(r2, u), undefined, '秘书、人事、别的负责人看不到研究单元的申请');
await no('数据库不让通过', /1\.5 分.*下一轮不能重投/, D, "select decide_arr($1,'approve')", [r2]);
await no('「决定」页也不行', /不能通过/, D, 'select decide_center($1,true,null)', [(await dec(r2)).id]);
await q('update submission set ac_overall=1 where id=$1', [s2]);
eq([(await row(r2)).prev_score, (await row(r2)).issues[0].code], ['1.0', 'score1'], '投稿记录里有了分，以它为准；1 分不能再投');
await q('update submission set ac_overall=1.5, cycle=$2 where id=$1', [s2, '2026-08-01']);
eq((await row(r2)).issues, [], '隔了一轮（8 月之后是 10 月）可以投');
await q('update submission set ac_overall=2.5, cycle=$2 where id=$1', [s2, '2026-10-01']);
eq((await row(r2)).issues, [], '2.5 分可以投');
await reg(O2, { ...two, id: r2, resub: false });
eq((await row(r2)).issues.map((x) => [x.code, x.block, x.prev]), [['not_resub', false, '2026-10']], '有上一轮却说不是重投：提醒双方');
await decide(r2, 'move', 'ICLR 2028', '方向更合适');
r = await row(r2);
eq([r.status, r.suggest_venue, r.decide_note, (await dec(r2)).note, (await cap()).pending], ['moved', 'ICLR 2028', '方向更合适', '建议改投 ICLR 2028：方向更合适', 0], '换会：退出名额');
eq((await row(r2, O2)).suggest_venue, 'ICLR 2028', '申请人看得到建议');

// ---------- 六、中心以外的投稿 ----------
const out = (i, o = {}) => ({ contact: '外校联系人', title: `外校稿件 ${i}`, authors: [{ name: `外校作者${i}` }, { person_id: pPROF }], ...o });
for (const u of [M, O]) await bad('别人不能登记', /由署名的那位老师、中心负责人或秘书登记/, u, out(0));
await bad('联系人必填', /联系人/, SEC, out(0, { contact: null }));
const free = await reg(SEC, out(0, { tracked: false, authors: [{ name: '外校作者' }] }));
eq([(await row(free)).status, (await row(free)).tracked_names], ['pending', null], '没有要盯的老师署名，也一样要申请、能申请');
await as(SEC, 'select withdraw_arr_registration($1)', [free]);
await bad('上一轮年月必填', /上一轮的年月/, SEC, out(0, { resub: true, score: 2, kr: true, ka: true }));
await bad('上一轮分数必填', /还没有主审分/, SEC, out(0, { resub: true, prev: '2026-10', kr: true, ka: true }));
const x1 = await reg(PROF, out(1, { resub: true, prev: '2026-10', score: 1.5, mean: 2.75, kr: true, ka: true }));
eq([(await row(x1)).prev_mean, (await row(x1, SEC)).issues[0].code, (await row(x1, SEC)).can_edit, await row(x1, M)], ['2.75', 'score15', true, undefined], '手填的分数同样受规则限制；秘书能改，别人看不到');
await no('外校的也一样不让通过', /1\.5 分/, D, "select decide_arr($1,'approve')", [x1]);
await reg(SEC, { ...out(1), id: x1, resub: true, prev: '2026-08', score: 1.5, kr: true, ka: true });
await no('没通过不能定担保人', /通过以后/, D, "select assign_arr($1,null,'外校担保人')", [x1]);
const c0 = (await cap()).approved;
await decide(x1, 'approve');
eq((await cap()).approved, c0 + 1, '计入同一个 20 篇');
// 在系统里但没有登记过资格的人，也只记名字
const cq = (await as(D, "select assign_arr($1,null,'虚构无关人') id", [x1]))[0].id; eq([(await row(x1)).sponsor_name, (await row(x1)).sponsor_id], ['虚构无关人', null], '没登记资格的只记名字');
await as(D, 'select withdraw_arr($1)', [cq]);
const cx = (await as(D, "select assign_arr($1,null,'外校担保人') id", [x1]))[0].id;
eq([(await row(x1)).sponsor_name, (await row(x1, SEC)).sponsor_name], ['外校担保人', '外校担保人'], '可以写系统外的担保人');
await no('外校担保不能挂投稿', /没有投稿记录/, D, 'select link_arr_submission($1,null)', [cx]);
await no('不相干的人挂不了', /没有这项担保/, M, 'select link_arr_submission($1,null)', [cx]);
await as(D, 'select withdraw_arr($1)', [cx]);
await as(D, 'select assign_arr($1,$2)', [x1, S1]);
// S1 本轮：x1 一篇；再给 U1 一篇即满
await as(D, 'select assign_arr($1,$2)', [r1, S1]);
const x2 = await reg(SEC, out(2)); await decide(x2, 'approve');
await no('第三篇不行', /名额已用完/, D, 'select assign_arr($1,$2)', [x2, S1]);
await no('线下另占也算进 2 篇', /超过 2 篇/, D, 'select save_arr_sponsor($1,true,2,null,1)', [S1]);
await as(D, "select assign_arr($1,null,'外校担保人')", [x2]);
const x3 = await reg(SEC, out(3)), x4 = await reg(SEC, out(4)); await decide(x3, 'approve'); await decide(x4, 'approve');
await as(D, "select assign_arr($1,null,'外校 担保人')", [x3]);
await no('系统外同一个名字也最多 2 篇', /已担保 2 篇/, D, "select assign_arr($1,null,'外校担保人')", [x4]);
// 撤回申请：名额和担保一起退
const before = (await cap()).approved;
await no('别人不能撤回申请', /不存在，或你没有权限/, M, 'select withdraw_arr_registration($1)', [x1]);
await as(SEC, 'select withdraw_arr_registration($1)', [x1]);
eq([(await cap()).approved, (await as(D, 'select remaining from api.arr_sponsor where user_id=$1', [S1]))[0].remaining], [before - 1, 1], '撤回即退名额和担保');

// ---------- 七、20 篇上限 ----------
await as(D, 'select save_arr_tracked($1,6,$2)', [pPROF, 'P. Demo']);
const more = []; for (let i = 10; i < 14; i++) more.push(await reg(SEC, out(i)));
eq([(await cap()).approved, (await cap()).pending], [4, 4], '已通过 4、待定 4、上限 6');
eq((await row(more[0])).issues.map((x) => [x.code, x.block, x.n]), [['cap_tight', false, 8]], '待定的加起来超了，先提醒');
eq((await row(more[0], PROF)).issues.length, 1, '要盯的作者看得到'); eq((await row(more[0], SEC)).issues, [], '名额紧不告诉别人');
await decide(more[0], 'approve'); await decide(more[1], 'approve');
eq((await row(more[2])).issues.map((x) => [x.code, x.block, x.n]), [['cap', true, 6]], '满了'); eq((await row(more[2], SEC)).issues, [], '满了也不告诉别人');
await no('满了不能再通过', /虚构老师 这一轮已通过 6 篇，达到上限 6 篇/, D, "select decide_arr($1,'approve')", [more[2]]);
await decide(more[0], 'move', 'ICML', '让给更成熟的');
await decide(more[2], 'approve'); eq((await cap()).remaining, 0, '换会退出来的给下一篇');

// ---------- 八、第一作者和共同一作 5 篇 ----------
await as(D, 'select save_arr_tracked($1,40,$2)', [pPROF, '']);
const lead = [];
for (let i = 0; i < 6; i++) lead.push(await reg(SEC, out(30 + i, { authors: i % 2 ? [{ person_id: pM }, { person_id: pPROF }] : [{ name: `外校${i}`, joint: true }, { person_id: pM, joint: true }, { person_id: pPROF }] })));
for (const id of lead.slice(0, 5)) await decide(id, 'approve');
await no('第 6 篇第一作者不行', /虚构成员 这一轮作为第一作者或共同一作已通过 5 篇/, D, "select decide_arr($1,'approve')", [lead[5]]);
await reg(SEC, { ...out(35), id: lead[5], authors: [{ name: '外校5' }, { person_id: pM }, { person_id: pPROF }] });
await decide(lead[5], 'approve'); ok(true, '改为第二作者就可以');

// ---------- 九、投出后对上申请 ----------
const old = await one("insert into submission(project_id,venue,cycle,title,source) values($1,'ACL ARR','2026-08-01','补登的旧稿','manual') returning id", [U1]);
eq((await row(r1)).submission_id, null, '补登以前轮次的，不占本轮的申请');
const now = await one("insert into submission(project_id,venue,cycle,title,source) values($1,'ACL ARR','2027-01-01','本轮的稿','manual') returning id", [U1]);
eq([(await row(r1)).submission_id, (await one('select submission_id from arr_claim where reg_id=$1 and status=$2', [r1, 'agreed'])).submission_id], [now.id, now.id], '申请和担保一起对上');
await no('投出以后负责人不能撤回', /已经投出/, O, 'select withdraw_arr_registration($1)', [r1]);
await no('投出以后不能换会', /已经投出/, D, "select decide_arr($1,'move','X','y')", [r1]);
await as(O, 'select link_arr_registration($1,null)', [r1]);
eq((await one('select count(*)::int n from arr_claim where submission_id=$1', [now.id])).n, 0, '解开时一并解开');
await as(O, 'select link_arr_registration($1,$2)', [r1, now.id]);
await no('别的单元的投稿不能挂', /只能挂本研究单元/, D, 'select link_arr_registration($1,$2)', [r1, s2]);

// ---------- 十、截止和换轮 ----------
await q("select set_config('app.today', '2027-01-03', false)");
await bad('申请截止后不能新申请', /申请已于 2027-01-02 截止/, O2, { unit: U3 });
const late = await reg(D, { unit: U3 }); ok(late, '中心负责人可以补登');
await as(D, "select open_arr_cycle('2027 年 3 月','2027-03-15','2027-03-10','23:59','Asia/Shanghai')");
eq([(await row(late)).status, (await dec(late)).status, (await row(r1)).status, (await cap()).approved], ['expired', 'withdrawn', 'approved', 0], '换轮：没决定的结束，已通过的保留，名额重新起算');
await no('往轮不能再决定', /已经结束/, D, "select decide_arr($1,'return',null,'x')", [r1]);
// 上线前研究单元自己请好的担保人（没有 reg_id）：选同一人就接上，不重复占名额；换人则退掉
const mk = async (u, by) => (await one("insert into arr_claim(cycle,project_id,sponsor_id,asked_by,status) values('2027 年 3 月',$1,$2,$3,'agreed') returning id", [u, S1, by])).id;
const oldNow = await mk(U3, O2), oldTwo = await mk(U1, O);
const r3 = await reg(D, { unit: U3 }), r4 = await reg(O, { unit: U1 }); await decide(r3, 'approve'); await decide(r4, 'approve');
eq([(await row(r3)).claim_id, (await row(r3)).earlier.name, (await row(r3, O2)).earlier], [null, '虚构担保人', null], '不自动接上，提醒中心负责人');
await as(D, 'select assign_arr($1,$2)', [r3, S1]); await as(D, 'select assign_arr($1,$2)', [r4, S2]);
eq([(await row(r3)).claim_id, (await one('select status from arr_claim where id=$1', [oldTwo])).status, (await as(D, 'select used from api.arr_sponsor where user_id=$1', [S1]))[0].used], [oldNow, 'withdrawn', 1], '同一人接上，换人退掉');
// 做任务得币：分配的担保到截稿以后才给，中途退回的不给
await db.exec("update coin_task_setting set since = now() - interval '1 day'"); await q('select coin_task_tick()').catch(() => null);
eq((await one("select count(*)::int n from coin_task_award where code='arr' and source_key in (select id::text from arr_claim where reg_id=any($1))", [[r3, r4]])).n, 0, '截稿以前不给担保的币');

// ---------- 十一、谁看得到什么 ----------
const U5 = await unit(O), U6 = await unit(O2), SECRET = ['机密题目甲', '机密题目乙', '机密题目丙', '机密理由'];
await db.exec('set session_replication_role = replica'); await sub(U5, '2027-01-01', 2.5); await db.exec('set session_replication_role = origin');
const a = await reg(O, { unit: U5, title: SECRET[0], authors: [{ person_id: pM }, { person_id: pPROF }], resub: true, kr: true, ka: true });
const b = await reg(O2, { unit: U6, title: SECRET[1], authors: [{ name: '外校丁' }, { person_id: pPROF }] });
const c = await reg(SEC, out(50, { title: SECRET[2] }));
await decide(a, 'approve', null, SECRET[3]); await decide(b, 'return', null, SECRET[3]);
await as(D, 'select save_arr_sponsor($1,true,2)', [S2]);
await as(D, 'select assign_arr($1,$2)', [a, S2]);
const job = (await one("select id from arr_claim where reg_id=$1 and status='agreed'", [a])).id;
const WHO = { 中心负责人: D, 要盯的作者: PROF, 秘书: SEC, 人事: HR, 审计: AUD, 本单元负责人: O, 别的负责人: O2, 共同作者: M, 担保人: S2, 无关人: X };
const SEES = { 中心负责人: [a, b, c], 要盯的作者: [a, b, c], 秘书: [c], 人事: [], 审计: [], 本单元负责人: [a], 别的负责人: [b], 共同作者: [a], 担保人: [], 无关人: [] };
const views = (await q("select viewname v from pg_views where schemaname='api' order by 1")).map((x) => x.v);
let read = 0;
for (const [name, uid] of Object.entries(WHO)) {
  const seen = (await as(uid, 'select id from api.arr_registration where id=any($1)', [[a, b, c]])).map((x) => x.id).sort();
  eq(seen, [...SEES[name]].sort(), `${name}看得到的申请`);
  const full = ['中心负责人', '要盯的作者'].includes(name);
  // 全部接口视图扫一遍：看不到的申请，题目和理由哪里都不能出现
  const mayTitle = [a, b, c].map((id) => SEES[name].includes(id) || (name === '担保人' && id === a)), mayNote = SEES[name].includes(a) || SEES[name].includes(b);
  for (const v of views) {
    let txt; try { txt = JSON.stringify(await as(uid, `select * from api."${v}"`)); } catch { continue; }
    read++;
    SECRET.slice(0, 3).forEach((x, i) => { if (!mayTitle[i]) assert.ok(!txt.includes(x), `${name}在 api.${v} 里看到了${x}`); });
    if (!mayNote) assert.ok(!txt.includes(SECRET[3]), `${name}在 api.${v} 里看到了决定的理由`);
    if (!full && ![a, b, c].every((id) => SEES[name].includes(id))) [a, b, c].forEach((id, i) => { if (!mayTitle[i]) assert.ok(!txt.includes(id), `${name}在 api.${v} 里看到了申请编号`); });
  }
  eq((await as(uid, 'select 1 from api.arr_cap')).length, full ? 1 : 0, `${name}看名额`);
  const cl = await as(uid, 'select * from api.arr_claim where id=$1', [job]); eq(cl.length, full || name === '担保人' ? 1 : 0, `${name}看这项担保`);
  const sp = await as(uid, 'select user_name, used, remaining from api.arr_sponsor'); eq(sp.length, full || name === '人事' ? 2 : name === '担保人' ? 1 : 0, `${name}看担保人名单`);
  if (name === '人事') eq(sp.map((x) => [x.used, x.remaining]), [[null, null], [null, null]], '人事看不到分配了几篇');
  eq((await as(uid, 'select 1 from api.arr_prev where project_id=$1', [U5])).length, full || name === '本单元负责人' ? 1 : 0, `${name}看上一轮带出`);
  const cy1 = (await as(uid, 'select can_pool, can_outside from api.arr_cycle where current'))[0]; eq([cy1.can_pool, cy1.can_outside], [full, full || name === '秘书'], `${name}的入口`);
  // 接口直接调：看不到的申请和不存在的申请，报错一字不差
  const none = '00000000-0000-4000-8000-000000000000', err = async (sql, p) => { try { await as(uid, sql, p); return null; } catch (x) { return x.message; } };
  const SAME = [['select withdraw_arr_registration($1)', []], ['select link_arr_registration($1,null)', []], [REG, [null, null, 'x', 'x', '[{"name":"x"}]', false, false, null, null, false, null, null, null]]];
  for (const id of [a, b, c]) if (!SEES[name].includes(id)) for (const [sql, rest] of SAME) { const m = await err(sql, [id, ...rest]); ok(m && m === await err(sql, [none, ...rest]), `${name}直接调 ${sql.slice(7, 32)}：${m}`); }
  if (name !== '中心负责人') {
    for (const id of [a, b, c, none]) { eq(await err("select decide_arr($1,'approve')", [id]), '由中心负责人决定', `${name}不能决定`); eq(await err('select assign_arr($1,$2)', [id, S1]), '担保人由中心负责人分配', `${name}不能分配`); }
    eq(await err('select withdraw_arr($1)', [job]), await err('select withdraw_arr($1)', [none]), `${name}不能撤回分配`);
    if (name !== '本单元负责人') eq(await err('select link_arr_submission($1,null)', [job]), await err('select link_arr_submission($1,null)', [none]), `${name}挂投稿`);
  }
  if (name !== '担保人') eq(await err("select decline_arr($1,'x')", [job]), await err("select decline_arr($1,'x')", [none]), `${name}不能替担保人退`);
  // 内部函数不对接口开放
  ok(/permission denied/.test(await err('select arr_reg_issues($1)', [a]) ?? ''), `${name}不能直接算名额`);
}
ok(read > 1000, `视图读了 ${read} 次`);
// 担保人那一项：题目、方向、时限；没有研究单元、分数、理由
const mineJob = (await as(S2, 'select title, track, unit_code, project_id, note, can_decline, form_due from api.arr_claim where id=$1', [job]))[0];
eq([mineJob.title, mineJob.track, mineJob.unit_code, mineJob.project_id, mineJob.note, mineJob.can_decline, !!mineJob.form_due], [SECRET[0], 'NLP Applications', null, null, null, true, true], '担保人看到的');
eq([(await row(a, M)).can_edit, (await row(a, M)).decide_note, (await row(a, M)).sponsor_name], [false, SECRET[3], '虚构担保人二'], '共同作者看得到决定和担保人，改不了');
eq([(await row(a, PROF)).can_decide, (await row(a, PROF)).can_assign, (await row(a, PROF)).can_edit], [false, false, false], '要盯的作者只看不决定');
// 换了负责人，原负责人就看不到申请和它的决定
await q('update project set owner_id=$1 where id=$2', [X, U6]);
eq([await row(b, O2), (await as(O2, 'select 1 from api.center_decision where ref_id=$1', [b])).length, (await row(b, X)).id], [undefined, 0, b], '换了负责人');
// 系统外的老师：只写名字，也有自己的上限
const TRK = 'select save_arr_tracked(null,$1,$2,$3,$4,$5)', capOf = async (nm) => (await as(D, 'select id, person_id, cap, approved, pending, remaining, active from api.arr_cap where name=$1', [nm]))[0];
await no('没选人也没写名字', /请选择人员/, D, TRK, [5, null, true, ' ', null]);
await no('系统里有的要从人员里选', /请从人员里选/, D, TRK, [5, null, true, 'prof demo', null]);
await no('别人不能加', /由中心负责人设置/, HR, TRK, [5, null, true, '虚构外校老师', null]);
await as(D, TRK, [1, 'Ext Teacher；E. Teacher', true, '虚构外校老师', null]);
await no('不能重复加', /已经在名单里/, D, TRK, [5, null, true, 'ext teacher', null]);
const ext = await capOf('虚构外校老师');
eq([ext.person_id, ext.cap, ext.approved, ext.pending], [null, 1, 0, 0], '系统外的老师加进来了');
ok((await as(M, 'select watch from api.arr_cycle where current'))[0].watch.includes('虚构外校老师'), '申请表会问有没有这位老师');
await bad('说没有、名单里有（英文名）', /请把「有没有署名」改为有/, SEC, out(80, { tracked: false, authors: [{ name: '外校甲' }, { name: 'E Teacher' }] }));
await bad('两种写法是同一个人', /填了两次/, SEC, out(80, { authors: [{ name: 'Ext Teacher' }, { name: 'E. Teacher' }] }));
const e1 = await reg(SEC, out(81, { authors: [{ name: '外校甲' }, { name: 'E. Teacher' }] })), e2 = await reg(SEC, out(82, { authors: [{ name: '外校乙' }, { name: '虚构外校老师' }] }));
eq([(await row(e1)).tracked_names, (await capOf('虚构外校老师')).pending], ['虚构外校老师', 2], '英文写法认到本人，待定两篇');
await decide(e1, 'approve');
eq((await capOf('虚构外校老师')).remaining, 0, '到上限');
await no('到上限后不能再通过', /虚构外校老师/, D, "select decide_arr($1,'approve')", [e2]);
await as(D, TRK, [5, 'E. Teacher', true, null, ext.id]);
eq([(await capOf('虚构外校老师')).cap, (await capOf('虚构外校老师')).approved], [5, 1], '改上限，已通过的照算');
await decide(e2, 'approve'); eq((await capOf('虚构外校老师')).remaining, 3, '改了上限可以再通过');
await as(D, TRK, [5, null, false, null, ext.id]); eq((await capOf('虚构外校老师')).active, false, '可以停用');
// 停用要盯的作者，就不再看得到全部
await as(D, 'select save_arr_tracked($1,40,null,false)', [pPROF]); eq((await as(PROF, 'select 1 from api.arr_cap')).length, 0, '停用以后看不到名额');
const e = await one("select count(*)::int n from audit_log where entity in ('arr_registration','arr_tracked','arr_cycle')"); ok(e.n > 10, '改动都有审计');
let denied = null; await db.exec('set role app_api'); try { await q('select * from arr_registration'); } catch (x) { denied = x; } await db.exec('reset role'); ok(/permission denied/.test(denied?.message ?? ''), '表不直接对接口开放');
const all = async () => one('select (select count(*) from arr_registration)::int a, (select count(*) from arr_claim)::int b, (select count(*) from arr_reg_author)::int c, (select count(*) from arr_cycle)::int d');
const was = await all(); for (let i = 0; i < 2; i++) await db.exec(readFileSync('supabase/migrations/0771_arr_steps.sql', 'utf8')); eq(await all(), was, '迁移可以重跑，记录不变');
eq([await row(a, X), (await as(X, 'select 1 from api.audit_log')).length, (await as(AUD, "select 1 from api.audit_log where entity like 'arr_reg%'")).length], [undefined, 0, 0], '重跑以后权限不变');
console.log(`ARR 投稿申请和投稿池：${n} 项通过`);
