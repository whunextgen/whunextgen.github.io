// 个人页与双选（#393，0682）。只用虚构数据。核对：
//   一、登录的成员看得到同事的个人页：负责的课题、所在的研究单元、最近双周表、GitHub（已确认的）、是否关联 Aldine；
//   二、隐私：视图里没有币、工资、证件、联系方式、备注；没确认的 GitHub 只有本人看得到；已离开、待确认的只有本人和管人员的人看得到；未登录看不到；
//   三、待立项的课题、申请中的研究单元、已结束的研究单元和已移出的名单不列；
//   四、页面：名义币只在本人的个人页取；双选页介绍点开才显示，姓名进个人页；人事各页姓名进个人页。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-18',false), set_config('app.now','2026-12-18T10:00:00+08:00',false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '']);
  await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const user = async (name, { role = 'member', kind = 'ra', status = 'active' } = {}) => {
  const id = (await one('insert into app_user(name,role) values($1,$2) returning id', [name, role])).id;
  const pid = (await one("insert into person(name,user_id,status,kind,rank,note) values($1,$2,$3,$4,'assistant','虚构备注') returning id", [name, id, status, kind])).id;
  return { id, pid };
};
const D = await user('虚构中心负责人', { role: 'director', kind: 'teacher' });
const O = await user('虚构课题负责人', { kind: 'teacher' }), A = await user('虚构甲'), B = await user('虚构乙');
const L = await user('虚构已离开', { status: 'left' });
const proj = async (code, layer, owner, extra = {}) => (await one(
  `insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$1,$2,$3,$4,$5,$6,'project') returning id`,
  [code, owner, layer, extra.parent ?? null, extra.active ?? true, extra.proposed ?? false])).id;
const T = await proj('DEMO-P', 'big', O.id), T2 = await proj('DEMO-P2', 'big', O.id, { proposed: true });
const U = await proj('DEMO-P-01', 'paper', O.id, { parent: T }), U2 = await proj('DEMO-P-02', 'paper', O.id, { parent: T, proposed: true });
const U3 = await proj('DEMO-P-03', 'paper', B.id, { parent: T });
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-12-01'),($3,$2,'2026-12-01')", [U, A.id, U2]);
await q("insert into project_member(project_id,user_id,joined_on,left_on) values($1,$2,'2026-11-01','2026-12-10')", [U3, A.id]);
await q(`insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by)
  values($1,'2026-12-07','abstract','虚构问题','虚构已完成','虚构判断','虚构分工','虚构下一步',$2)`, [U, O.id]);
await q("insert into github_account(user_id,login,confirmed_at) values($1,'demo-a',now())", [A.id]);
await q("insert into github_account(user_id,login) values($1,'demo-b')", [B.id]);
await q("update person set aldine_sub = 'demo-sub' where id = $1", [A.pid]);
const page = async (viewer, pid) => (await call(viewer, 'select * from api.person_page where id=$1', [pid]))[0];

// ---------- 一、同事的个人页 ----------
const a = await page(B.id, A.pid);
assert.equal(a.name, '虚构甲'); assert.equal(a.mine, false); n++;
assert.deepEqual(a.units.map((x) => x.code), ['DEMO-P-01'], '在名单里的研究单元；申请中的、已移出的不列'); n++;
assert.equal(a.units[0].topic_code, 'DEMO-P'); assert.equal(a.units[0].owner, false); n++;
assert.equal(a.units[0].biweekly.next_plan, '虚构下一步', '最近一期双周表'); n++;
assert.equal(a.github, 'demo-a'); assert.equal(a.aldine_linked, true); n++;
const o = await page(A.id, O.pid);
assert.deepEqual(o.topics.map((x) => x.code), ['DEMO-P'], '负责的课题；待立项的不列'); n++;
assert.equal(o.units.find((x) => x.code === 'DEMO-P-01').owner, true, '标出负责人'); n++;

// ---------- 二、隐私 ----------
const cols = Object.keys(a).sort();
assert.deepEqual(cols, ['aldine_linked', 'github', 'id', 'kind', 'mine', 'name', 'rank_label', 'scholar_url', 'status', 'topics', 'units', 'user_id'], '只有这些列：没有币、工资、证件、联系方式、备注'); n++;
assert.ok(!JSON.stringify(a).includes('demo-sub'), '不给出 Aldine 的账号标识'); n++;
assert.equal((await page(A.id, B.pid)).github, null, '没确认的 GitHub 账号别人看不到'); n++;
assert.equal((await page(B.id, B.pid)).github, 'demo-b', '本人看得到'); n++;
assert.equal(await page(A.id, L.pid), undefined, '已离开的，普通成员看不到'); n++;
assert.equal((await page(D.id, L.pid)).name, '虚构已离开', '管人员的人看得到'); n++;
assert.equal((await call(null, 'select count(*)::int c from api.person_page'))[0].c, 0, '未登录看不到'); n++;

// ---------- 四、页面 ----------
const src = (f) => readFileSync('web/src/' + f, 'utf8');
const pp = src('personPage.tsx');
assert.ok(/p\.mine && <MyCoins/.test(pp) && (pp.match(/\['coin_mine'\]/g) ?? []).length === 1, '名义币只在本人的个人页显示，取只返回本人的 coin_mine'); n++;
const sel = src('selectTree.tsx');
assert.ok(sel.includes('personHref(m.person_id)') && /open && r\.intro/.test(sel), '双选页：姓名进个人页，介绍点开才显示'); n++;
for (const f of ['pages/People.tsx', 'pages/hr/Summary.tsx', 'native/unit/parts.tsx', 'native/topic/TopicPage.tsx']) { assert.ok(src(f).includes('personHref('), `${f} 的姓名进个人页`); n++; }
assert.ok(readFileSync('worker/src/index.ts', 'utf8').includes("'person_page'"), '视图进了白名单'); n++;
console.log(`person-page: ${n} 项通过`);
