// 联动修补第二轮 l 线（0480）：Aldine 只用已有接口。每天读绑定项目：提交计入停滞判断、批注指派和 @ 进待办并随解决关掉、
// 项目读不到连续几次即解除绑定并告诉负责人；编译额度用完告诉资源岗（一天一次）；归档、转所有者、作废 MCP 令牌进待办，点已办关掉。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await db.exec("update path_param set value = to_jsonb('2099-01-05'::text) where key = 'biweekly_until'");   // 本文件测的是还登双周表的各期（2027-01-04 起取消，见 biweekly-end.test.mjs）
await db.exec("update path_param set value = 'true'::jsonb where key = 'aldine_watch_on'");
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0; const today = '2026-12-10';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '', today]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const sys = (sql, p = []) => as(null, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const user = async (name, role = 'member') => {
  const id = (await q("insert into app_user(name,role,feishu_open_id,email) values($1,$2,$3,$4) returning id", [name, role, 'ou_testwatch' + Math.random().toString(36).slice(2, 8), `${Math.random().toString(36).slice(2, 8)}@example.com`]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]); return id;
};
const outbox = async (uid, re) => (await q("select payload->>'text' t from feishu_outbox where user_id = $1", [uid])).some((r) => re.test(r.t ?? ''));
const todos = (uid, kind) => q('select * from my_todo_all where user_id = $1 and kind = $2', [uid, kind]);
const H = (c) => c.repeat(40);

const P = await user('虚构负责人'), A = await user('虚构甲'), B = await user('虚构乙'), D = await user('虚构中心负责人', 'director'), R = await user('虚构资源岗');
const resRole = (await one("select r.id from rbac_role r join rbac_role_perm rp on rp.role_id = r.id where rp.perm = 'resource.grant' and r.code <> 'director' limit 1"))?.id;
if (resRole) await q("insert into rbac_grant(user_id, role_id, from_date) values($1,$2,'2026-01-01')", [R, resRole]);
await q("update person set aldine_names = '{虚构甲旧名}' where user_id = $1", [A]);
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-W','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const U = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,aldine_project_id) values('DEMO-W-01','DEMO-W-01',$1,'paper',$2,true,false,'project',now(),'demowatch1') returning id", [P, topic])).id;
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-10-01'),($1,$3,'2026-10-01')", [U, A, B]);

// ---------- 一、该读的项目；读到提交记进来，按名字（含用过的名字）对人 ----------
const list = await sys('select * from aldine_watch_list()');
eq(list.map((r) => [r.unit_id, r.aldine, r.act_as]), [[U, 'demowatch1', P]], '绑定的进行中研究单元以负责人身份读');
await raises(/当前角色不能/, () => call(A, 'select * from aldine_watch_list()'));
const commits = [{ hash: H('a'), date: '2026-12-08T03:00:00Z', author: '虚构甲旧名' }, { hash: H('b'), date: '2026-12-01T03:00:00Z', author: '路人' }, { hash: 'zz', date: 'x', author: '虚构乙' }];
const r1 = (await sys("select aldine_watch_save($1,'demowatch1',$2::jsonb,null,'owner','虚构负责人') r", [U, JSON.stringify(commits)]))[0].r;
eq(r1.commits, 2, '两条有效提交记下，坏的跳过');
eq((await one('select user_id from aldine_commit_seen where hash = $1', [H('a')])).user_id, A, '按用过的名字对到人');
eq((await one('select last_hash from aldine_watch where unit_id = $1', [U])).last_hash, H('a'), '记下最新的一条');
ok(Number((await one("select count(*) c from object_event where obj_id = $1 and event = 'aldine_commits'", [U])).c) === 1, '有新提交发事件');
eq((await sys("select aldine_watch_save($1,'demowatch1',$2::jsonb,null) r", [U, JSON.stringify(commits)]))[0].r.commits, 0, '重复的不再记');
eq((await sys('select * from aldine_watch_list()')).length, 0, '读过的当天不再读');
eq((await sys("select aldine_watch_save($1,'otherproj',$2::jsonb,null) r", [U, '[]']))[0].r.skipped, true, '绑定已变的不记');

// ---------- 一之二、合写的人各记一行；没读完的位置；系统署名（0711） ----------
{
  const L = async () => (await sys('select * from aldine_watch_list()')).find((r) => r.unit_id === U);
  const save = async (cs, scan) => (await sys("select aldine_watch_save($1,'demowatch1',$2::jsonb,null,null,null,$3::jsonb) r", [U, JSON.stringify(cs), scan === null ? null : JSON.stringify(scan)]))[0].r;
  const who = async (h) => (await q('select name, user_id from aldine_commit_person where hash = $1 order by name', [h])).map((r) => [r.name, r.user_id]);
  eq(await who(H('a')), [['虚构甲旧名', A]], '第一作者也在每人一行里');
  // 以前只记了第一作者的提交，再读到时补上合写人，不多算一次提交
  const co = [{ hash: H('a'), date: '2026-12-08T03:00:00Z', author: '虚构甲旧名', people: ['虚构甲旧名', '虚构乙', '乙的笔名', 'Aldine', 'Assistant'] }];
  const st = { top: H('a'), skip: 250, since: '2026-11-24T00:00:00Z', last: null, seen: false };
  eq((await save(co, st)).commits, 0, '补合写人不多算提交');
  eq((await who(H('a'))).map((x) => x[1]).sort(), [A, B, null].sort(), '合写的各对各的，系统和智能体署名不记');
  eq((await L()).scan, st, '没读完的不等一天，下一轮带着位置接着读');
  await save([], null); eq((await L()).scan, st, '这一轮没读到提交记录：位置不动');
  await save([], {}); eq(await L(), undefined, '读完了：清掉位置，当天不再读');
  await q("update aldine_watch set checked_at = now() - interval '2 days', scan_from = '2026-11-20T00:00:00Z' where unit_id = $1", [U]);
  eq(new Date((await L()).since).toISOString(), '2026-11-24T03:00:00.000Z', '往回多看 14 天');
  await q("update aldine_watch set scan_from = '2026-12-01T00:00:00Z' where unit_id = $1", [U]);
  eq(new Date((await L()).since).toISOString(), '2026-12-01T00:00:00.000Z', '不早于开始记的时候');
  await q('update aldine_watch set checked_at = now() where unit_id = $1', [U]);
  // 认领合写的署名
  await raises(/智能体/, () => call(B, "select claim_aldine_name($1,'assistant')", [U]));
  eq((await call(B, "select claim_aldine_name($1,'乙的笔名') k", [U]))[0].k, 1, '合写的署名也能认领');
  eq((await who(H('a'))).filter((x) => x[1] === B).length, 2); eq((await one('select user_id from aldine_commit_seen where hash = $1', [H('a')])).user_id, A, '第一作者不变');
  // 系统署名
  await save([{ hash: H('9'), date: '2026-12-07T03:00:00Z', author: 'Aldine', people: [] }], {});
  await raises(/系统自己提交/, () => call(B, "select claim_aldine_name($1,'Aldine')", [U]));
  await raises(/系统自己提交/, () => call(B, "select claim_aldine_name($1,' aldine ')", [U]));
  await q("update person set aldine_names = aldine_names || 'Aldine'::text where user_id = $1", [B]);
  eq((await one("select aldine_match_user($1,'Aldine') u", [U])).u, null, '以前误认领过的也不再对人');
  await q("update aldine_commit_seen set user_id = $2 where hash = $1", [H('9'), B]);
  eq((await who(H('9')))[0][1], null, '系统提交不算到任何人');
  const un = (await call(B, 'select unclaimed from api.unit_progress where project_id = $1', [U]))[0].unclaimed;
  ok(!un.includes('Aldine') && !(await todos(B, 'aldine_claim')).some((t) => /署名[^）]*Aldine/.test(t.title)), '系统署名不进待认领和待办');
}

// ---------- 二、停滞：0621 前一期里有提交的算有动静；0621 起提交只是三项之一 ----------
const V = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at,created_at,aldine_project_id) values('DEMO-W-02','DEMO-W-02',$1,'paper',$2,true,false,'project','2026-08-01','2026-08-01','demowatch2') returning id", [P, topic])).id;
await q("update path_param set value = '\"2026-08-01\"' where key = 'daily_from'").catch(() => null);
await q("select set_config('app.today','2027-01-20',false)");
const stall0 = (await one('select unit_stall($1) s', [V])).s;
const cur = (await one("select token_period(app_today())::text d")).d;
const prev = new Date(Date.parse(cur + 'T00:00:00Z') - 13 * 86400e3).toISOString().slice(0, 10);
const sysOn = async (d, sql, p = []) => { await q("select set_config('app.uid','',false), set_config('app.today',$1,false)", [d]); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
await sysOn('2027-01-20', "select aldine_watch_save($1,'demowatch2',$2::jsonb,null)", [V, JSON.stringify([{ hash: H('c'), date: `${prev}T04:00:00Z`, author: '虚构负责人' }])]);
await q("select set_config('app.today','2027-01-20',false)");
const stall1 = (await one('select unit_stall($1) s', [V])).s;
ok(stall0 !== 'active' && stall1 === stall0, `0621 起只有提交不能免停滞：还要双周表、专题会讨论（${stall0} → ${stall1}；三项推进见 unit-progress.test.mjs）`);
await q("select set_config('app.today',$1,false)", [today]);

// ---------- 三、批注：指派、@ 进待办；正则写的质疑批注不算；解决或改派关掉 ----------
// 研讨会记入的质疑（只要一条带批注编号的，不走会上流程）
await call(A, "select save_aldine_snapshot($1,'demowatch1',repeat('c',40),'DemoFile0001',1000,null,null)", [U]);
const SEM = (await one('select code from seminar order by code limit 1')).code;
const pitch = (await one("insert into snapshot_pitch(snapshot_id, seminar, status) select id, $2, 'accepted' from snapshot where project_id = $1 returning id", [U, SEM])).id;
await q("insert into query(project_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by,aldine_comment_id) values($1,$3,'2026-12-07','li','虚构质疑',$2,'open',$2,'q-c1')", [U, B, pitch]);
const cm = [{ id: 'c-1', assignee: '虚构甲', text: '请改这一段', path: 'main.tex', line: 12 }, { id: 'c-2', assignee: null, text: '@虚构乙 看一下数字' }, { id: 'c-3', assignee: '路人', text: '没人' }, { id: 'q-c1', assignee: '虚构负责人', text: '质疑' }];
const r3 = (await sys("select aldine_watch_save($1,'demowatch1','[]'::jsonb,$2::jsonb) r", [U, JSON.stringify(cm)]))[0].r;
eq(r3.opened, 2, '指派一条、@ 一条');
const ta = await todos(A, 'aldine_comment'), tb = await todos(B, 'aldine_comment');
ok(ta.length === 1 && /指派给你.*c-1.*main\.tex:12/.test(ta[0].title) && ta[0].link.endsWith('/nas/aldine/p/demowatch1'), '甲的待办带批注编号和位置');
ok(tb.length === 1 && /提到了你.*c-2/.test(tb[0].title), '乙被 @ 到');
eq((await todos(P, 'aldine_comment')).length, 0, '质疑批注不重复进待办');
await sys("select aldine_watch_save($1,'demowatch1','[]'::jsonb,$2::jsonb)", [U, JSON.stringify(cm)]);
eq((await q('select * from aldine_comment_task where closed_at is null')).length, 2, '再读不重复开');
// c-1 解决（不在开着的里了），c-2 改成指派给负责人
const r4 = (await sys("select aldine_watch_save($1,'demowatch1','[]'::jsonb,$2::jsonb) r", [U, JSON.stringify([{ id: 'c-2', assignee: '虚构负责人', text: '看一下数字' }])]))[0].r;
eq([r4.opened, r4.closed], [1, 2], '负责人新开一条，甲乙两条关掉');
eq((await todos(A, 'aldine_comment')).length + (await todos(B, 'aldine_comment')).length, 0, '解决、不再提到的待办消失');
eq((await q("select close_reason from aldine_comment_task where comment_id = 'c-1'"))[0].close_reason, 'resolved');
eq((await todos(P, 'aldine_comment')).length, 1);
// 读不到批注（传 null）不动待办
await sys("select aldine_watch_save($1,'demowatch1','[]'::jsonb,null)", [U]);
eq((await todos(P, 'aldine_comment')).length, 1, '读不到批注时不关');

// ---------- 四、项目读不到：连续两次解除绑定并告诉负责人；别的错不算 ----------
await sys("select aldine_watch_miss($1,'demowatch1',500,'Aldine 返回 500')", [U]);
await sys("select aldine_watch_miss($1,'demowatch1',404,'没有这个项目')", [U]);
eq((await one('select aldine_project_id from project where id = $1', [U])).aldine_project_id, 'demowatch1', '一次 404 还不解除');
const gone = (await sys("select aldine_watch_miss($1,'demowatch1',404,'没有这个项目') g", [U]))[0].g;
ok(gone === true, '第二次解除');
eq((await one('select aldine_project_id, aldine_main from project where id = $1', [U])), { aldine_project_id: null, aldine_main: null }, '绑定清掉');
ok(await outbox(P, /Aldine 项目 demowatch1 连续几天都打不开.*已解除绑定/), '负责人收到');
eq((await todos(P, 'aldine_comment')).length, 0, '批注待办随之关掉');
ok((await todos(P, 'unit_aldine_bind')).some((x) => x.obj_id === U), '进「还没有绑定」待办');
ok(Number((await one("select count(*) c from object_event where obj_id = $1 and event = 'aldine_unbound' and data->>'by' = 'aldine_missing'", [U])).c) === 1, '解除绑定的事件');

// ---------- 五、编译额度用完：告诉资源岗，一天一次 ----------
await call(A, "select aldine_quota_report('demowatch2', null)");
await call(B, "select aldine_quota_report('demowatch2', $1)", [V]);
const quotaTo = resRole ? R : D;
const sent = (await q("select payload->>'text' t from feishu_outbox where user_id = $1 and payload->>'text' like '%编译额度用完了%'", [quotaTo]));
eq(sent.length, 1, '一天只告诉一次');
ok(/虚构甲.*DEMO-W-02/.test(sent[0].t), '说清谁、哪个研究单元');
eq((await one('select count(*)::int c from aldine_quota_hit where unit_id = $1', [V])).c, 2, '每次都记下');
await raises(/编号不对/, () => call(A, "select aldine_quota_report('BAD id', null)"));

// ---------- 六、Aldine 没有接口的：归档、转所有者、作废令牌进待办 ----------
await call(P, "select set_unit_aldine($1,'demowatch1')", [U]);
await q("update project set owner_id = $2 where id = $1", [U, A]);
let to = await todos(P, 'aldine_owner');
ok(to.length === 1 && /所有者转给 虚构甲/.test(to[0].title), '原负责人收到转所有者待办');
// 新负责人登录读到项目已归自己：自动关掉
await sys("select aldine_watch_save($1,'demowatch1','[]'::jsonb,null,'owner','虚构甲')", [U]);
eq((await todos(P, 'aldine_owner')).length, 0, '读到已归新负责人，自动关');
await call(A, 'select end_unit($1)', [U]);
to = await todos(A, 'aldine_archive');
ok(to.length === 1 && /已结束.*归档/.test(to[0].title), '结束时负责人收到归档待办');
const mid = to[0].obj_id;
await raises(/办理人或中心负责人/, () => call(B, 'select aldine_manual_done($1, true, null)', [mid]));
await raises(/写明原因/, () => call(A, 'select aldine_manual_done($1, false, null)', [mid]));
await call(A, "select aldine_manual_done($1, true, '已归档')", [mid]);
eq((await todos(A, 'aldine_archive')).length, 0, '点已办关掉');
await raises(/已经办结/, () => call(A, 'select aldine_manual_done($1, true, null)', [mid]));
// 成员离开：管账号的人收到作废令牌的待办
const pB = (await one('select id from person where user_id = $1', [B])).id;
await q("select emit_event('person', $1, 'left', 'active', 'left', '{}'::jsonb)", [pB]);
const tk = await todos(D, 'aldine_token');
ok(tk.length === 1 && /虚构乙 已离开中心.*MCP 令牌/.test(tk[0].title) && tk[0].link === '#/people', '作废 MCP 令牌的待办');
eq((await call(D, "select kind, can_do from api.aldine_manual where kind = 'token'")).map((r) => [r.kind, r.can_do]), [['token', true]], '页面和 MCP 能看到、能办');
await q("select emit_event('person', $1, 'returned', 'left', 'active', '{}'::jsonb)", [pB]);
eq((await todos(D, 'aldine_token')).length, 0, '恢复在岗撤掉');

// ---------- 七、看得到读取情况 ----------
const w = await call(P, 'select * from api.aldine_watch where unit_id = $1', [V]);
ok(w.length === 1 && w[0].quota_hits_this_month === 2, '研究单元的 Aldine 读取情况');

console.log(`aldine-watch: ${n} 项通过`);
