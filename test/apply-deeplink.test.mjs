// 提交报告申请一步办（0275）：对话框的数据、用已有阶段稿申请、当场提交阶段稿并申请、不重复、截止后不收；征稿卡片的按钮和说明；只原地改截止还没到的卡片；
// 截止时一份报告申请都没有的研讨会自动取消（不追溯、可关）。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0, now = '2026-12-02T10:00:00+08';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-02',false), set_config('app.now',$2,false)", [uid || '', now]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
let seq = 0;
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, role, `on_demoapply${String(++seq).padStart(4, '0')}`]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const D = await user('虚构主任', 'director'), O = await user('虚构组织'), A = await user('虚构负责人'), B = await user('虚构成员'), X = await user('虚构旁人');
await q("insert into seminar_organizer(seminar,user_id) values ('cog',$1)", [O]);
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [A]))[0].id;
const unit = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('DEMO-T-1','虚构研究单元',$1,'paper',$2,true,false,'project') returning id", [A, topic]))[0].id;
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01')", [unit, B]);
const sess = async (sem, held, start, cfp, sent = true) => (await q(`insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar',$1,$2,$3,60,$4,$5) returning id`,
  [sem, held, start, cfp, sent ? '2026-12-01T10:00:00+08' : null]))[0].id;
const S1 = await sess('cog', '2026-12-04', '2026-12-04T20:00:00+08', '2026-12-04T18:00:00+08');
const SN = await sess('cog', '2026-12-11', '2026-12-11T20:00:00+08', '2026-12-11T18:00:00+08', false);

// ---------- 对话框 ----------
let info = (await call(A, "select apply_info('cog',$1) i", [S1]))[0].i;
assert.deepEqual([info.seminar.name, info.session.id, info.session.starts_at, info.session.cfp_until, info.closed], ['认知基础', S1, '12月4日（周五）20:00', '12月4日（周五）18:00', null]); n++;
assert.deepEqual([info.snapshots.length, info.units.map((u) => u.name), info.units[0].roster.map((r) => r.name).sort()], [0, ['虚构研究单元'], ['虚构成员', '虚构负责人'].sort()]); n++;
assert.equal((await call(A, "select apply_info('cog') i"))[0].i.session.id, S1); n++;                        // 不指定场次：接下来最早的一场
await raises(/不是这个研讨会/, () => call(A, "select apply_info('med',$1)", [S1]));
// 我的待办：开着征稿、本人还没提交的
let open = await call(A, 'select session_id, applied, eligible, url from api.apply_open');
assert.deepEqual(open, [{ session_id: S1, applied: false, eligible: true, url: `#/iterate/apply/cog/${S1}` }]); n++;
assert.equal((await call(X, 'select eligible from api.apply_open'))[0].eligible, false); n++;                // 不在研究单元里、没交过本人稿件的不提醒

// ---------- 当场提交阶段稿并申请：一个事务 ----------
const neu = (uid, shared = true) => call(uid, "select apply_new($1,$2,null,null,'https://demo.feishu.cn/docx/DemoApplyDoc1','本期改了第三节',$3,$4) id", [S1, unit, [A, B], shared]);
await raises(/组织内获得链接的人可阅读/, () => neu(B, false));
assert.equal((await q('select count(*)::int c from snapshot where project_id=$1', [unit]))[0].c, 0); n++;   // 没勾选的，什么都没留下
await raises(/负责人和名单里的人|研究单元/, () => neu(X));
const pid = (await neu(B))[0].id;
const px = (await q('select x.seminar, x.status, s.link, s.project_id from snapshot_pitch x join snapshot s on s.id = x.snapshot_id where x.id=$1', [pid]))[0];
assert.deepEqual([px.seminar, px.status, px.link, px.project_id], ['cog', 'pending', 'https://demo.feishu.cn/docx/DemoApplyDoc1', unit]); n++;
assert.ok((await q("select 1 from feishu_outbox where user_id=$1 and payload->>'text' like '阶段稿待接收：%'", [O])).length === 1); n++;   // 组织者收到待接收
// 不重复：同一份阶段稿再申请同一个研讨会
const sid = (await q('select id from snapshot where project_id=$1', [unit]))[0].id;
await raises(/已经提交过/, () => call(A, 'select apply_submit($1,$2)', [S1, sid]));
await raises(/已经交了阶段稿/, () => neu(A));
info = (await call(A, "select apply_info('cog',$1) i", [S1]))[0].i;
assert.deepEqual([info.snapshots.map((s) => [s.label, s.applied]), info.units.length], [[['虚构研究单元', 'pending']], 0]); n++;
open = await call(B, 'select applied from api.apply_open');
assert.deepEqual(open, [{ applied: true }]); n++;
// 本人稿件已并入研究单元（0304）：不能再交，当场提交也不收；可挂的课题不再列出
await raises(/本人稿件已并入研究单元，请用研究单元编号/, () => call(B, "select save_personal_snapshot($1,'开题稿','https://demo.feishu.cn/docx/DemoApplyDoc2',null) id", [topic]));
await raises(/本人稿件已并入研究单元，请用研究单元编号/, () => call(B, "select apply_new($1,null,$2,'综述','https://demo.feishu.cn/docx/DemoApplyDoc3',null,null,true)", [S1, topic]));
assert.deepEqual(info.topics, []); n++;
assert.equal(info.snapshots[0].kind, 'unit'); n++;

// ---------- 截止以后不收，指向下一场 ----------
now = '2026-12-04T18:00:01+08';
await raises(/本场报告申请已截止/, () => call(B, 'select apply_submit($1,$2)', [S1, sid]));
await raises(/本场报告申请已截止/, () => call(B, "select apply_new($1,$2,null,null,'https://demo.feishu.cn/docx/DemoApplyDoc3',null,null,true)", [S1, unit]));
info = (await call(B, "select apply_info('cog',$1) i", [S1]))[0].i;
assert.deepEqual([info.closed, info.next.id, info.next.url], ['本场报告申请已截止', SN, `#/iterate/apply/cog/${SN}`]); n++;
assert.equal((await call(B, 'select count(*)::int c from api.apply_open'))[0].c, 0); n++;
now = '2026-12-02T10:00:00+08';

// ---------- 征稿卡片：按钮直达这一场，「报告申请」一句话 ----------
const card = (await q("select session_card_json($1,'cfp') c", [S1]))[0].c;
assert.deepEqual(card.buttons, [{ text: '提交报告申请', url: `#/iterate/apply/cog/${S1}`, primary: true }]); n++;
assert.deepEqual(card.fields.find((f) => f[0] === '报告申请'), ['报告申请', '点下方「提交报告申请」，选本期阶段稿（还没交的可以当场提交），截止 12月4日（周五）18:00']); n++;
const rem = (await q("select session_card_json($1,'remind') c", [S1]))[0].c;
assert.equal(rem.buttons[0].url, `#/iterate/apply/cog/${S1}`); n++;
assert.match((await q("select session_card_text($1,'cfp') t", [S1]))[0].t, /报告申请：点下方「提交报告申请」/); n++;
// 已发出的卡片只原地改截止还没到的
const S0 = await sess('med', '2026-12-02', '2026-12-02T20:00:00+08', '2026-12-02T09:00:00+08');   // 截止已过
for (const s of [S1, S0]) await q("insert into feishu_outbox(target,payload,status,sent_at) values('group',$1,'sent',now())", [{ text: '研讨会征稿：旧', card: { title: '旧', buttons: [{ text: '提交阶段稿', url: '#/iterate' }] }, ref: { session: s, kind: 'cfp' } }]);
await call(null, 'select apply_refresh_cfp_cards()');
const edits = await q("select payload from feishu_outbox where payload ? 'edit_of'");
assert.deepEqual(edits.map((e) => e.payload.ref.session), [S1]); n++;
assert.equal(edits[0].payload.card.buttons[0].url, `#/iterate/apply/cog/${S1}`); n++;
await raises(/当前角色/, () => call(A, 'select apply_refresh_cfp_cards()'));

// ---------- 截止时一份报告申请都没有的，自动取消 ----------
const S3 = await sess('hum', '2026-12-03', '2026-12-03T20:00:00+08', '2026-12-03T18:00:00+08');   // 没有报告申请
const S4 = await sess('fin', '2026-12-03', '2026-12-03T20:00:00+08', '2026-12-03T18:00:00+08');   // 有一份待定的
const S5 = await sess('med', '2026-12-03', '2026-12-03T21:00:00+08', '2026-12-03T18:00:00+08');   // 没有
const S6 = await sess('hum', '2026-12-05', '2026-12-05T20:00:00+08', '2026-11-30T18:00:00+08');   // 上线前就过了截止的
const S7 = await sess('hum', '2026-12-10', '2026-12-10T20:00:00+08', '2026-12-10T18:00:00+08', false);   // 下一场
await call(A, "select pitch_snapshot($1, array['fin'])", [sid]);
// 上线时已过截止的不追溯：迁移里那一句
await q(readFileSync('supabase/migrations/0275_apply_deeplink.sql', 'utf8').match(/update meeting_session set auto_cancel = false where[^;]*;/)[0].replace('now()', "'2026-12-02T10:00:00+08'::timestamptz"));   // 用测试里的“今天”，不依赖真实时钟
const st = async () => Object.fromEntries((await q('select id, status from meeting_session where id = any($1)', [[S3, S4, S5, S6]])).map((r) => [r.id, r.status]));
const tick = () => call(null, 'select session_auto_cancel_empty() n').then((r) => r[0].n);
now = '2026-12-03T17:59:00+08';
assert.equal(await tick(), 0); n++;                                                                          // 截止前不取消
now = '2026-12-03T18:01:00+08';
await call(D, 'select set_auto_cancel_empty_seminar(false)');
assert.equal(await tick(), 0); n++;                                                                          // 关掉了不取消
await raises(/中心负责人/, () => call(O, 'select set_auto_cancel_empty_seminar(true)'));
await call(D, 'select set_auto_cancel_empty_seminar(true)');
assert.equal(await tick(), 2); n++;
const s = await st();
assert.deepEqual([s[S3], s[S4], s[S5], s[S6]], ['cancelled', 'scheduled', 'cancelled', 'scheduled']); n++;      // 有报告申请的、上线前过了截止的都不动
const notice = (await q("select payload->>'text' t from feishu_outbox where payload->>'text' like '研讨会取消：%人文社会%'"))[0].t;
assert.equal(notice, '研讨会取消：原定 12月3日（周四）20:00（北京时间）的「人文社会」主题研讨会取消。原因：本场截止时没有报告申请。下一场照常征稿，定于 12月5日（周六）20:00（北京时间）。'); n++;
assert.ok(!/已接收的阶段稿可等下一场|快照/.test(notice)); n++;
assert.equal(await tick(), 0); n++;                                                                          // 只取消一次
// 手动取消仍由排期的岗位办，原因照写
await raises(/排期的岗位/, () => call(X, 'select cancel_session($1,$2)', [S7, '虚构原因']));
console.log(`apply-deeplink: ${n} assertions passed`);
