// 报告申请里的当场提交从 Aldine 交阶段稿（0294）：当场提交连同报告申请一个事务；本人稿件已并入研究单元（0304），旧入口报错。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, now = '2026-12-02T10:00:00+08';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-02',false), set_config('app.now',$2,false)", [uid || '', now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const val = async (uid, sql, p = []) => Object.values((await call(uid, sql, p))[0])[0];
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let seq = 0;
const userAccount = async (name) => (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, 'member', `on_demoald${String(++seq).padStart(4, '0')}`]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const P = await user('虚构课题负责人'), A = await user('虚构甲'), B = await user('虚构乙'), X = await user('虚构旁人');
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [P]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [P, topic]))[0].id;
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit, B]);
const per = String((await q("select token_period('2026-12-02'::date) d"))[0].d);
const H1 = 'a'.repeat(40), H2 = 'b'.repeat(40), H3 = 'c'.repeat(40);
const savePer = (uid, o = {}) => val(uid, 'select save_aldine_personal_snapshot($1,$2,$3,$4,$5,$6,$7)',
  [o.topic ?? topic, o.title ?? '综述', o.aldine ?? 'demoproj11', o.commit ?? H1, o.file ?? 'DemoPdfTok11', o.size ?? 4096, o.note ?? null]);
const snap = async (sid) => (await q('select seq, person_id, title, link, aldine_project, aldine_commit from snapshot where id = $1', [sid]))[0];
const pdf = async (sid) => (await q('select status, file_token, link from snapshot_pdf where snapshot_id = $1', [sid]))[0];

// ---------- 一、二、本人稿件已并入研究单元（0304）：旧入口一调用就说明去处，什么也不留下 ----------
const GONE = /本人稿件已并入研究单元，请用研究单元编号/;
await raises(GONE, () => call(A, 'select * from aldine_personal_meta($1,$2)', [topic, '综述']));
await raises(GONE, () => savePer(A, { note: '虚构的本期改动' }));
await raises(GONE, () => call(A, "select save_personal_snapshot($1,'综述','https://demo.feishu.cn/docx/DemoAldPer1',null)", [topic]));
assert.equal((await q('select count(*)::int c from snapshot'))[0].c, 0); n++;
// 研究单元照旧从 Aldine 交
const ru = await val(B, 'select save_aldine_snapshot($1,$2,$3,$4,$5,$6,$7)', [unit, 'demoproj11', H1, 'DemoPdfTok11', 4096, null, [B]]);
assert.deepEqual(await snap(ru.id), { seq: 1, person_id: null, title: null, link: 'https://clain-finance.pages.dev/nas/aldine/p/demoproj11', aldine_project: 'demoproj11', aldine_commit: H1 }); n++;
assert.deepEqual(await pdf(ru.id), { status: 'done', file_token: 'DemoPdfTok11', link: 'https://clain-finance.pages.dev/nas/aldine/p/demoproj11' }); n++;
await q('delete from snapshot where id = $1', [ru.id]);
// 第一次交阶段稿即绑定该项目（0370）；下面换个项目交，先清掉绑定
await q('update project set aldine_project_id = null where id = $1', [unit]);

// ---------- 三、报告申请里当场从 Aldine 提交 ----------
const sess = async (held, start, cfp) => (await q(`insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar','med',$1,$2,60,$3,'2026-12-01T10:00:00+08') returning id`, [held, start, cfp]))[0].id;
const S1 = await sess('2026-12-04', '2026-12-04T20:00:00+08', '2026-12-04T18:00:00+08');
const neu = (uid, o = {}) => val(uid, 'select apply_new_aldine($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [o.session ?? S1, o.unit ?? null, o.topic ?? null, o.title ?? null, o.aldine ?? 'demoproj21', o.commit ?? H1, o.file ?? 'DemoPdfTok21', o.size ?? 4096, o.note ?? null, o.authors ?? null]);
// 上传之前：这一场收不收、研究单元本期交没交
await call(B, 'select aldine_apply_check($1,$2)', [S1, unit]); n++;
await raises(/这一场不存在/, () => call(B, 'select aldine_apply_check($1,$2)', [topic, unit]));
await raises(GONE, () => neu(B, { unit, topic, title: '综述' }));
await raises(/请选研究单元/, () => neu(B));
// 研究单元：名单里的人当场交，阶段稿和报告申请一起办
await raises(/有改动的人/, () => neu(B, { unit, authors: [X] }));
assert.equal((await q('select count(*)::int c from snapshot where project_id = $1', [unit]))[0].c, 0); n++;   // 不成的不留下
const u1 = await neu(B, { unit, authors: [B, P], note: '虚构' });
assert.deepEqual([(await snap(u1.id)).aldine_project, (await snap(u1.id)).aldine_commit, (await pdf(u1.id)).status], ['demoproj21', H1, 'done']); n++;
assert.equal((await q('select seminar from snapshot_pitch where id = $1 and snapshot_id = $2', [u1.pitch, u1.id]))[0].seminar, 'med'); n++;
await raises(/已经交了阶段稿/, () => call(B, 'select aldine_apply_check($1,$2)', [S1, unit]));
await raises(/已经交了阶段稿/, () => neu(B, { unit, file: 'DemoPdfTok22' }));
// 本人稿件：当场交也不收，研究单元本期那一份不受影响
await raises(GONE, () => neu(B, { topic, title: '方案报告', aldine: 'demoproj22', file: 'DemoPdfTok23' }));
assert.equal((await q('select count(*)::int c from snapshot where person_id is not null'))[0].c, 0); n++;
assert.equal((await pdf(u1.id)).file_token, 'DemoPdfTok21'); n++;
// 截止以后不收
now = '2026-12-04T18:30:00+08';
await raises(/截止/, () => call(A, 'select aldine_apply_check($1,null)', [S1]));
await raises(/截止/, () => neu(B, { unit, file: 'DemoPdfTok25' }));
// 只给接口层的角色：未登录的不能调
await raises(/请先登录/, () => call(null, 'select aldine_apply_check($1,null)', [S1]));

console.log(`aldine-personal: ${n} assertions passed`);
