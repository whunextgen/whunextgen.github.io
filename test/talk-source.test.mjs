// 退组前谈一次 1v1、预算调整先由财务核对（0715）：没有 1v1 不能同意；已有的面谈记录直接算数；纪要只有中心负责人和本人看得到；
// 没核对的不能同意；退回；权限；只有一位财务时的办法；上线时已在等待的回到核对，不发消息。只用虚构人员和虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0;
const ok = (v, why) => { assert.ok(v, why); n++; };
const eq = (a, b, why) => { assert.deepEqual(a, b, why); n++; };
const as = async (uid, sql, p = []) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '']);
  await db.exec('set role app_api');
  try { return await q(sql, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)"); }
};
const no = async (re, uid, sql, p = []) => { let e; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `应当拒绝：${sql}`); assert.match(e.message, re); n++; };
const user = async (name, role = 'member', rank = 'intern') => {
  const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `ou_testts${String(++seq).padStart(4, '0')}`])).id;
  await q("insert into person(name,user_id,status,rank,kind) values($1,$2,'active',$3,'phd')", [name, id, rank]); return id; };
const pid = async (u) => (await one('select id from person where user_id=$1', [u])).id;
const quiet = async (fn) => { await db.exec('set session_replication_role = replica'); try { return await fn(); } finally { await db.exec('set session_replication_role = origin'); } };
const box = async (u) => (await one('select count(*)::int c from feishu_outbox where $1::uuid is null or user_id=$1', [u ?? null])).c;
const files = readdirSync('supabase/migrations').sort(), at = files.findIndex((f) => f.startsWith('0715'));
for (const f of files.slice(0, at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));

const D = await user('虚构主任', 'director', 'director'), FIN = await user('虚构财务', 'finance'), OWN = await user('虚构课题负责人', 'member', 'pi'), RS = await user('虚构研究员', 'member', 'researcher'),
  A = await user('虚构成员甲'), B = await user('虚构成员乙'), C = await user('虚构成员丙'), E = await user('虚构成员丁');
const today = (await one("select app_today()::text d")).d, year = Number(today.slice(0, 4)) + 1;
const T = await quiet(async () => (await one("insert into project(code,name,kind,owner_id,active,layer) values('ZT1','虚构课题甲','project',$1,true,'big') returning id", [OWN])).id);
await q("insert into budget_year(year,due_date,stage,plan_at,fixed_total,issued_at) values($1,app_today(),'issued',now(),900000,now()) on conflict (year) do update set stage='issued',fixed_total=900000,issued_at=now()", [year]);
const CAT = (await one('select id from budget_category where not labor and active and not coin order by sort limit 1')).id;
const BU = await quiet(async () => (await one("insert into project_budget(year,project_id,status,submitted_at,issued_at) values($1,$2,'submitted',now(),now()) returning id", [year, T])).id);
const line = (p) => quiet(async () => (await one('insert into project_budget_line(budget_id,category_id,purpose,q1,q2,q3,q4,applied,fixed) values($1,$2,$3,0,0,0,0,10000,10000) returning id', [BU, CAT, p])).id);
const L = []; for (const p of ['虚构一', '虚构二', '虚构三', '虚构四', '虚构五']) L.push(await line(p));
const submit = async (u, l, amt = 12000) => (await as(u, "select submit_fixed_change($1,$2,'虚构原因') v", [l, amt]))[0].v;
const dec = (kind, ref) => one('select id,status,note from center_decision where kind=$1 and ref_id=$2 order by seq desc limit 1', [kind, ref]);
const view = async (u, id) => (await as(u, 'select * from api.center_decision where id=$1', [id]))[0];

// ---------- 一、上线 ----------
const old = await submit(OWN, L[0]); const od = await dec('fixed_change', old);
eq((await view(D, od.id)).can_decide, true, '上线前中心负责人可以直接决定');
const b0 = await box();
for (const f of files.slice(at)) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
eq(await box(), b0, '上线不发消息');
const ov = await view(D, od.id); eq([ov.ready, ov.can_decide, ov.status], [false, false, 'open'], '已在等待的回到财务核对，事项还在');
const todo = async (u, k) => (await as(u, 'select obj_id from api.my_todo where kind=$1', [k])).map((x) => x.obj_id);
ok((await todo(FIN, 'fixed_check')).includes(od.id), '进财务的待办'); ok(!(await todo(D, 'director_decide')).includes(od.id), '不在中心负责人的待办');

// ---------- 二、预算核对 ----------
await no(/财务还没有核对/, D, 'select decide_center($1,true)', [od.id]);
await no(/由财务核对/, OWN, "select check_fixed_change($1,true,'虚构卡')", [old]); await no(/由财务核对/, RS, "select check_fixed_change($1,true,'虚构卡')", [old]);
await no(/由财务核对/, D, "select check_fixed_change($1,true,'虚构卡')", [old]);
await no(/写明经费来源/, FIN, "select check_fixed_change($1,true,'  ')", [old]);
eq((await view(FIN, od.id)).can_check, true, '财务看得到并可核对'); eq(await view(RS, od.id), undefined, '无关的人看不到');
await as(FIN, "select check_fixed_change($1,true,'虚构经费卡甲','余额够')", [old]);
const cv = await view(D, od.id); eq([cv.ready, cv.can_decide, cv.fund_check.by, cv.fund_check.source, cv.fund_check.note, cv.fund_check.self], [true, true, '虚构财务', '虚构经费卡甲', '余额够', false], '决定里显示核对人和经费来源'); ok(cv.fund_check.at, '有核对时间');
ok((await todo(D, 'director_decide')).includes(od.id), '进中心负责人的待办'); ok(!(await todo(FIN, 'fixed_check')).includes(od.id), '财务的待办消失');
await no(/已经核对过/, FIN, "select check_fixed_change($1,true,'虚构卡')", [old]);
eq(Number((await one('select fixed from project_budget_line where id=$1', [L[0]])).fixed), 10000, '核对不改金额');
await as(D, 'select decide_center($1,true)', [od.id]); eq(Number((await one('select fixed from project_budget_line where id=$1', [L[0]])).fixed), 12000, '同意后核定数调整');
// 退回
const f2 = await submit(OWN, L[1], 8000), d2 = await dec('fixed_change', f2);
await no(/写明退回的理由/, FIN, 'select check_fixed_change($1,false)', [f2]);
await as(FIN, "select check_fixed_change($1,false,null,'虚构：来源不明')", [f2]);
eq((await one('select status,note from fixed_change where id=$1', [f2])), { status: 'rejected', note: '虚构：来源不明' }); eq((await dec('fixed_change', f2)).status, 'returned', '退回即办结'); eq((await view(OWN, d2.id)).note, '虚构：来源不明', '提交人看得到理由');
await submit(OWN, L[1], 8000); ok(true, '退回后可以重新提交');
// 核对后中心负责人仍可退回
const m0 = [await box(D), await box(FIN)]; const f3 = await submit(OWN, L[2]); eq([await box(D), await box(FIN)], [m0[0], m0[1] + 1], '提交时只通知财务');
await as(FIN, "select check_fixed_change($1,true,'虚构项目乙')", [f3]); eq(await box(D), m0[0] + 1, '核对通过才通知中心负责人'); await as(D, "select decide_center($1,false,'虚构：不调')", [(await dec('fixed_change', f3)).id]); eq((await one('select status from fixed_change where id=$1', [f3])).status, 'rejected');
// 财务自己提交：只有一位时本人核对并注明；有两位时由另一位核对
await quiet(() => q('update project set owner_id=$1 where id=$2', [FIN, T]));
const f4 = await submit(FIN, L[3]); const d4 = await dec('fixed_change', f4); ok((await todo(FIN, 'fixed_check')).includes(d4.id), '只有一位财务：本人核对');
const FIN2 = await user('虚构财务乙', 'finance');
await no(/另一位财务/, FIN, "select check_fixed_change($1,true,'虚构卡')", [f4]); ok(!(await todo(FIN, 'fixed_check')).includes(d4.id)); ok((await todo(FIN2, 'fixed_check')).includes(d4.id), '有第二位财务：由另一位核对');
await quiet(() => q('update app_user set active=false where id=$1', [FIN2]));
await as(FIN, "select check_fixed_change($1,true,'虚构卡')", [f4]); eq((await view(D, d4.id)).fund_check.self, true, '注明是本人核对');
// 一位财务都没有：由中心负责人核对，仍须写明来源
await quiet(() => q('update project set owner_id=$1 where id=$2', [OWN, T])); const f5 = await submit(OWN, L[4]); await quiet(() => q('update app_user set active=false where id=$1', [FIN]));
await no(/还没有核对/, D, 'select decide_center($1,true)', [(await dec('fixed_change', f5)).id]); await as(D, "select check_fixed_change($1,true,'虚构卡')", [f5]); await as(D, 'select decide_center($1,true)', [(await dec('fixed_change', f5)).id]); eq((await one('select status from fixed_change where id=$1', [f5])).status, 'done');

// ---------- 三、退组前 1v1 ----------
const rm = async (u) => { await as(RS, "select propose_removal($1,'虚构依据')", [await pid(u)]); return dec('removal', await pid(u)); };
const alive = async (u) => (await one('select status from person where user_id=$1', [u])).status;
const r1 = await rm(A); const v1 = await view(D, r1.id); eq([v1.needs_talk, v1.talk_on], [true, null]);
ok((await todo(D, 'director_talk')).includes(r1.id), '待办写的是待 1v1'); ok(!(await todo(D, 'director_decide')).includes(r1.id));
await no(/先和本人谈一次 1v1/, D, 'select decide_center($1,true)', [r1.id]); eq(await alive(A), 'active', '没谈不能退组');
await no(/由中心负责人登记/, RS, 'select log_center_talk($1,app_today())', [r1.id]); await no(/填写 1v1 的日期/, D, 'select log_center_talk($1,null)', [r1.id]);
await no(/不能在以后/, D, 'select log_center_talk($1,app_today()+1)', [r1.id]); await no(/提出之后谈的/, D, 'select log_center_talk($1,app_today()-3)', [r1.id]);
await no(/不需要 1v1/, D, 'select log_center_talk($1,app_today())', [await quiet(async () => (await one("insert into center_decision(kind,ref_id,title,body) values('proposal',gen_random_uuid(),'虚构提案','虚构') returning id")).id)]);
const bx = await box();
await as(D, "select log_center_talk($1,app_today(),'虚构纪要甲')", [r1.id]); eq(await box(), bx, '登记不发消息');
const v1b = await view(D, r1.id); eq([v1b.talk_note, !!v1b.talk_on], ['虚构纪要甲', true]); await no(/已经有一次/, D, 'select log_center_talk($1,app_today())', [r1.id]);
const pv = await view(RS, r1.id); eq([pv.talk_on, pv.talk_note], [null, null], '提出人看不到 1v1 和纪要');
const seen = async (u) => (await as(u, "select close_note from api.dmeet where close_note like '虚构纪要%'")).length;
eq([await seen(A), await seen(D), await seen(RS), await seen(OWN), await seen(B)], [1, 1, 0, 0, 0], '纪要只有本人和中心负责人看得到');
ok((await todo(D, 'director_decide')).includes(r1.id), '登记后可以决定'); await as(D, 'select decide_center($1,true)', [r1.id]); eq(await alive(A), 'left', '同意即离开');
// 退回不需要 1v1
const r2 = await rm(B); await as(D, "select decide_center($1,false,'虚构：依据不足')", [r2.id]); eq([await alive(B), (await dec('removal', await pid(B))).status], ['active', 'returned']);
// 已有的面谈记录：提出之前的不算，和别人谈的不算，取消的不算，提出之后和本人办结的算
const meet = (host, guest, off, st = 'done') => quiet(() => q("insert into dmeet(host_id,guest_id,starts_at,minutes,status) values($1,$2,now()+$3::interval,30,$4)", [host, guest, off, st]));
const r3 = await rm(C); await meet(D, C, '-2 days'); await meet(D, E, '0'); await meet(RS, C, '0'); await meet(D, C, '0', 'cancelled'); await meet(D, C, '1 day');
await no(/先和本人谈一次 1v1/, D, 'select decide_center($1,true)', [r3.id]);
await meet(D, C, '0'); ok((await view(D, r3.id)).talk_on, '提出之后的面谈直接算数'); await as(D, 'select decide_center($1,true)', [r3.id]); eq(await alive(C), 'left');
// 没有账号的人：按档案登记
const np = (await one("insert into person(name,status,rank,kind) values('虚构未登录','active','intern','phd') returning id")).id;
await as(RS, "select propose_removal($1,'虚构依据')", [np]); const r4 = await dec('removal', np); await as(D, 'select log_center_talk($1,app_today())', [r4.id]); await as(D, 'select decide_center($1,true)', [r4.id]); eq((await one('select status from person where id=$1', [np])).status, 'left');

// ---------- 四、学期考核 ----------
const rev = async (u, c, goals) => { const id = await quiet(async () => { const i = (await one("insert into term_review(term,person_id,user_id,track,status) values('2099春',$1,$2,'group','open') returning id", [await pid(u), u])).id; await q('insert into term_reviewer(review_id,user_id) values($1,$2)', [i, RS]); return i; });
  await as(RS, 'select draft_term_review($1,$2,$3,$4,app_today()+60)', [id, c, '虚构意见', goals ?? null]); return id; };
const t1 = await rev(B, 'leave'), td = await dec('term_review', t1); eq((await view(D, td.id)).needs_talk, true); ok(!(await view(D, td.id)).body.includes('申辩'), '材料里不再写申辩');
await no(/不再书面申辩/, B, "select defend_term_review($1,'虚构申辩')", [t1]);
await no(/先和本人谈一次 1v1/, D, 'select decide_center($1,true)', [td.id]); await no(/先和本人谈一次 1v1/, D, 'select decide_term_review($1,true)', [t1]);
await as(D, "select log_center_talk($1,app_today(),'虚构纪要乙')", [td.id]); await as(D, 'select decide_center($1,true)', [td.id]); eq([await alive(B), (await one('select status from term_review where id=$1', [t1])).status], ['left', 'done']);
const t2 = await rev(E, 'improve', '虚构目标'), te = await dec('term_review', t2); eq((await view(D, te.id)).needs_talk, false, '需改进的不要 1v1');
await as(E, "select defend_term_review($1,'虚构申辩')", [t2]); await as(D, 'select decide_center($1,true)', [te.id]); eq([await alive(E), (await one('select status from term_review where id=$1', [t2])).status], ['active', 'done'], '其他结论不变');

// ---------- 五、不谈直接同意（0812） ----------
const F = await user('虚构成员戊'), G = await user('虚构成员己'), H = await user('虚构成员庚');
const r5 = await rm(F);
await no(/中心负责人决定/, RS, "select decide_without_talk($1,'虚构理由')", [r5.id]); await no(/写明不谈/, D, "select decide_without_talk($1,'  ')", [r5.id]); await no(/不超过 400/, D, 'select decide_without_talk($1,$2)', [r5.id, '虚'.repeat(401)]);
await no(/先和本人谈一次 1v1/, D, "select decide_center($1,true,'虚构说明')", [r5.id]); eq(await alive(F), 'active', '只写说明不算免谈');
await no(/不需要 1v1/, D, "select decide_without_talk($1,'虚构理由')", [await quiet(async () => (await one("insert into center_decision(kind,ref_id,title,body) values('proposal',gen_random_uuid(),'虚构提案二','虚构') returning id")).id)]);
const dm = (await one('select count(*)::int c from dmeet')).c;
await as(D, "select decide_without_talk($1,'虚构理由甲')", [r5.id]); eq(await alive(F), 'left');
eq((await one('select count(*)::int c from dmeet')).c, dm, '不产生面谈记录');
const w = await view(D, r5.id); eq([w.status, w.note, w.talk_waived, w.talk_on], ['approved', '虚构理由甲', '虚构理由甲', null]); eq((await view(RS, r5.id)).talk_waived, null);
await no(/已办结/, D, "select decide_without_talk($1,'虚构理由')", [r5.id]);
const r6 = await rm(G); await as(D, 'select log_center_talk($1,app_today())', [r6.id]); await no(/已经有一次/, D, "select decide_without_talk($1,'虚构理由')", [r6.id]); await as(D, "select decide_center($1,false,'虚构：不同意')", [r6.id]);
const t3 = await rev(H, 'leave'), tg = await dec('term_review', t3); await as(D, "select decide_without_talk($1,'虚构理由乙')", [tg.id]); eq([await alive(H), (await one('select status from term_review where id=$1', [t3])).status], ['left', 'done'], '学期考核一样办');
console.log(`talk-source: ${n} passed`); process.exit(0);
