// 退回的研究单元申请改了重新提交；在岗成员都可以申请，不看级别（0778）。只用虚构数据。核对：
//   一、退回后改名称、说明、成员重交：还是同一条申请，重新待决定，待决定只有一条，退回原因留得住；多次退回；
//   二、换课题重交：编号按新课题重编，集群 QoS 名跟着换；正在等决定的不能换课题；
//   三、联席会议时期退回的旧申请同样能重交；四、没有研究级别的（行政级别、没有人员档案的账号）都能申请；
//   五、退回的不占「不超过两个」的名额，重交按同一口径查；六、停用、离开、待入职的被拒；
//   七、旧名字不合规矩的先告诉申请人；八、连点两次只算一次；九、以前的退回原因谁看得到；十、0778 可以重跑。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const M = readFileSync('supabase/migrations/0778_unit_reapply.sql', 'utf8');
await db.exec(M); await db.exec(M);   // 十
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-29',false), set_config('app.now','2026-12-29T10:00:00+08:00',false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '']);
const call = async (uid, sql, p = []) => { await ctx(uid); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); await ctx(null); } };
const raises = async (re, fn) => { let e = null; try { await fn(); } catch (x) { e = x; } assert.ok(e, `应当报错：${re}`); assert.match(e.message, re); n++; };
const user = async (name, rank, { role = 'member', kind = 'ra', status = 'active' } = {}) => {
  const id = (await one('insert into app_user(name,role,kind,feishu_open_id) values($1,$2,$3,$4) returning id', [name, role, kind, 'demo-' + name])).id;
  await q('insert into person(name,user_id,status,kind,rank) values($1,$2,$3,$4,$5)', [name, id, status, kind, rank]);
  return id;
};
const D = await user('虚构中心负责人', 'director', { role: 'director', kind: 'teacher' });
const T = await user('虚构课题负责人甲', 'researcher', { kind: 'teacher' }), T2 = await user('虚构课题负责人乙', 'researcher', { kind: 'teacher' });
const A = await user('虚构申请人', 'assistant'), B = await user('虚构成员乙', 'intern'), C = await user('虚构成员丙', 'intern'), O = await user('虚构旁人', 'assistant');
const topic = async (code, name, owner, kind = 'project') => (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values($1,$2,$3,'big',true,false,$4) returning id", [code, name, owner, kind])).id;
const P1 = await topic('P-21', '虚构课题一', T), P2 = await topic('P-22', '虚构课题二', T2), P3 = await topic('P-03', '虚构公共课题三', T, 'public');
await q("update project set hosts_units = true where code = 'P-03'");
const W = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('P-23','虚构待立项课题',$1,'big',true,true,'project') returning id", [T])).id;
const NOTE = '虚构说明：研究内容和拟使用的经费、资源';
const put = async (uid, id, t, name, note = NOTE, members = null) => (await call(uid, 'select propose_unit($1,$2,$3,null,null,$4,$5) v', [id, t, name, note, members]))[0].v;
const openOf = (u) => q("select id, title, body from center_decision where kind = 'unit' and ref_id = $1 and status = 'open'", [u]);
const back = async (u, note) => call(D, 'select decide_center($1,false,$2)', [(await openOf(u))[0].id, note]);
const agree = async (u) => call(D, 'select decide_center($1,true,null)', [(await openOf(u))[0].id]);
const mine = async (uid, u) => (await call(uid, 'select code, name, parent_id, proposed, return_note, member_names, name_problems, returns, parent_ok_at is not null as sent from api.unit_apply where id = $1', [u]))[0];
const todo = async (uid, k) => (await call(uid, 'select kind, obj_id, title from api.my_todo')).filter((x) => x.kind === k);

// ---------- 一、退回后重交，多次 ----------
const u1 = await put(A, null, P1, '虚构长文本推理的错误传播机制', NOTE, B);
eq((await mine(A, u1)).code, 'P-21-01');
await back(u1, '虚构原因一：说明写得太短');
let r = await mine(A, u1);
eq([r.return_note, r.returns, r.sent], ['虚构原因一：说明写得太短', [], false], '退回原因在申请上，历史里还没有');
eq((await todo(A, 'unit_back')).map((x) => x.obj_id), [u1], '申请人的待办有一条');
eq((await todo(D, 'director_decide')).length, 0, '中心负责人没有待决定的');
const d1 = (await one("select id from center_decision where ref_id = $1", [u1])).id;
await raises(/已办结/, () => call(D, 'select decide_center($1,true,null)', [d1]));
await raises(/已退回/, () => call(D, 'select return_unit($1,$2)', [u1, '虚构再退一次']));
await raises(/仅申请人/, () => put(O, u1, P1, '虚构长文本推理的错误传播机制'));
eq(await put(A, u1, P1, '虚构长文本推理的错误传播与修正', NOTE + '（补充）', C), u1, '同一条申请');
r = await mine(A, u1);
eq([r.code, r.name, r.return_note, r.member_names, r.sent], ['P-21-01', '虚构长文本推理的错误传播与修正', null, '虚构成员丙', true]);
eq(r.returns.map((x) => [x.note, x.by]), [['虚构原因一：说明写得太短', '虚构中心负责人']], '以前的退回原因看得到');
eq((await openOf(u1)).length, 1, '待决定只有一条');
assert.match((await openOf(u1))[0].body, /以前退回过 1 次，最近一次（\d{4}-\d\d-\d\d）：虚构原因一/); n++;
eq([(await todo(A, 'unit_back')).length, (await todo(D, 'director_decide')).length], [0, 1], '待办换到中心负责人');
eq((await call(D, "select count(*)::int c from api.center_decision where ref_id = $1 and can_decide", [u1]))[0].c, 1, '决定页一条');
await back(u1, '虚构原因二：再改');
await put(A, u1, P1, '虚构长文本推理的错误传播与修正', NOTE + '（再补充）', C);
r = await mine(A, u1);
eq(r.returns.map((x) => x.note), ['虚构原因二：再改', '虚构原因一：说明写得太短'], '两次的原因都在，新的在前');
eq((await openOf(u1)).length, 1);

// ---------- 八、同样的内容再交一次不算 ----------
const evs = async (u) => (await one("select count(*)::int c from object_event where obj_kind = 'unit' and obj_id = $1 and event = 'reapplied'", [u])).c;
const before = await evs(u1);
eq(await put(A, u1, P1, '虚构长文本推理的错误传播与修正', NOTE + '（再补充）', C), u1);
eq([await evs(u1), (await openOf(u1)).length], [before, 1], '重复提交不再记一次');
await put(A, u1, P1, '虚构长文本推理的错误传播与修正', NOTE + '（等决定时改说明）', C);
eq([await evs(u1), (await openOf(u1)).length], [before + 1, 1], '等决定时改内容照旧可以，仍是一条');
assert.match((await openOf(u1))[0].body, /等决定时改说明/); n++;

// ---------- 二、换课题 ----------
await raises(/所挂课题不能改/, () => put(A, u1, P2, '虚构长文本推理的错误传播与修正'));
await back(u1, '虚构原因三：换到课题二');
await raises(/尚未立项/, () => put(A, u1, W, '虚构长文本推理的错误传播与修正'));
await q("insert into project(code,name,owner_id,layer,active,parent_id,kind) values('P-22-04','虚构已有单元',$1,'paper',true,$2,'project')", [T2, P2]);
eq(await put(A, u1, P2, '虚构长文本推理的错误传播与修正'), u1);
eq(await one('select code, parent_id p, kind, cluster_qos q from project where id = $1', [u1]), { code: 'P-22-05', p: P2, kind: 'project', q: 'unit_p_22_05' }, '编号和 QoS 名随新课题');
eq((await mine(A, u1)).returns.length, 3, '换课题后退回记录还在');
assert.match((await openOf(u1))[0].body, /所挂课题：虚构课题二/); n++;
eq((await q("select data->>'from_code' f, data->>'code' t from object_event where obj_id = $1 and event = 'reapplied' order by id desc limit 1", [u1]))[0], { f: 'P-21-01', t: 'P-22-05' });
await back(u1, '虚构原因四：换到公共课题');
await put(A, u1, P3, '虚构长文本推理的错误传播与修正');
eq(await one('select code, kind from project where id = $1', [u1]), { code: 'P-03-01', kind: 'project' }, '换到 P-03 仍是普通研究单元');

// ---------- 九、以前的退回原因谁看得到 ----------
await agree(u1);
eq((await one('select proposed from project where id = $1', [u1])).proposed, false, '重交后同意即成立');
eq((await mine(A, u1)).returns.length, 4, '成立后申请人还能看');
eq((await mine(D, u1)).returns.length, 4, '中心负责人能看');
eq((await mine(O, u1)).returns, [], '其他成员看不到');
await raises(/不是待决定的申请/, () => put(A, u1, P3, '虚构长文本推理的错误传播与修正', '虚构改'));

// ---------- 三、联席会议时期退回的 ----------
const u2 = (await one(`insert into project(code,name,owner_id,layer,active,parent_id,kind,proposed,apply_note,applied_at,return_note,checked_at)
  values('P-21-09','文献综述',$1,'paper',true,$2,'project',true,'虚构旧说明','2026-11-20','联席会议表决未通过','2026-11-22') returning id`, [B, P1])).id;
r = await mine(B, u2);
eq(r.return_note, '联席会议表决未通过');
assert.match(r.name_problems.join('；'), /体裁/, '七、旧名字哪里不合规矩，打开表单就有'); n++;
eq((await call(T, 'select name_problems p from api.unit_apply where id = $1', [u2]))[0].p, [], '只给申请人');
await raises(/命名规矩/, () => put(B, u2, P1, '文献综述'));
await put(B, u2, P1, '虚构检索增强里的证据冲突怎么消解');
r = await mine(B, u2);
eq([r.code, r.return_note, r.returns.map((x) => x.note)], ['P-21-09', null, ['联席会议表决未通过']], '旧的退回原因补进记录');
eq((await openOf(u2)).length, 1);
await back(u2, '虚构新原因'); await put(B, u2, P1, '虚构检索增强里的证据冲突怎么消解');
eq((await mine(B, u2)).returns.map((x) => x.note), ['虚构新原因', '联席会议表决未通过'], '不重复补');

// ---------- 四、不看级别 ----------
const N0 = (await one("insert into app_user(name,role,feishu_open_id) values('虚构无档案','member','demo-n0') returning id")).id, NA = await user('虚构行政', 'admin_10', { kind: 'ra' });
for (const [u, name] of [[N0, '虚构多模态检索的鲁棒性分析'], [NA, '虚构科研管理里的流程瓶颈']]) { const id = await put(u, null, P1, name); eq((await openOf(id)).length, 1); await agree(id); }
eq((await q("select 1 from path_param where key = 'unit_apply_min_rank'")).length, 0, '级别参数已停用');

// ---------- 五、名额 ----------
const E = await user('虚构名额', 'assistant');
const e1 = await put(E, null, P1, '虚构低资源方言语音识别的数据增强'), e2 = await put(E, null, P1, '虚构图神经网络的可解释性度量');
await raises(/不超过两个/, () => put(E, null, P1, '虚构强化学习奖励塑形的稳定性'));
await back(e1, '虚构退回');
await raises(/在那一份上改好重新提交/, () => put(E, null, P1, '虚构低资源方言语音识别的数据增强'));
const e3 = await put(E, null, P1, '虚构强化学习奖励塑形的稳定性');
await raises(/不超过两个/, () => put(E, e1, P1, '虚构低资源方言语音识别的数据增强'));
await call(E, 'select withdraw_unit($1)', [e3]);
eq(await put(E, e1, P1, '虚构低资源方言语音识别的数据增强'), e1, '重交不把自己算进去');
await put(E, e2, P1, '虚构图神经网络的可解释性度量', '虚构：等决定的改内容不再查名额'); n++;
await raises(/不超过两个/, () => put(E, null, P1, '虚构强化学习奖励塑形的稳定性'));
for (const k of ['虚构经费审批里的等待时间差异', '虚构经费材料往返次数的成因', '虚构报销差错来源的归类方法']) { await put(NA, null, P1, k); n++; }
// 毕业论文研究单元：退回的写明在那一份上重交；重交后标记还在
const S = await user('虚构硕士', 'intern', { kind: 'master' });
const s1 = (await call(S, 'select propose_thesis_unit($1,$2,null,null,$3,null) v', [P1, '虚构跨语言知识迁移的评测方法', NOTE]))[0].v;
await back(s1, '虚构退回');
await raises(/已退回.*在那一份上改好重新提交/, () => call(S, 'select propose_thesis_unit($1,$2,null,null,$3,null) v', [P1, '虚构另一个题目的知识迁移', NOTE]));
await put(S, s1, P2, '虚构跨语言知识迁移的评测方法');
eq(await one("select thesis, code from project where id = $1", [s1]), { thesis: true, code: 'P-22-05' }, '前一份搬走后空出的编号可以再用');
eq((await q('select 1 from project_member m where m.project_id = $1 and m.user_id = $2 and m.left_on is null', [s1, T2])).length, 1, '硕士的默认合作者换成新课题的负责人');
const sev = await evs(s1);
await put(S, s1, P2, '虚构跨语言知识迁移的评测方法');
eq(await evs(s1), sev, '自动加的合作者不算内容不同');

// ---------- 六、不在岗的 ----------
const X = await user('虚构停用', 'assistant'), L = await user('虚构已离开', 'assistant', { status: 'left' }), J = await user('虚构待入职', 'intern', { status: 'onboarding' });
const x1 = await put(X, null, P1, '虚构检索去噪的判据选择'); await back(x1, '虚构退回');
await q('update app_user set active = false where id = $1', [X]);
await raises(/请先登录/, () => put(X, null, P1, '虚构检索排序的偏差来源'));
await raises(/请先登录/, () => put(X, x1, P1, '虚构检索去噪的判据选择'));
for (const u of [L, J]) await raises(u === L ? /请先登录|在岗成员/ : /在岗成员/, () => put(u, null, P1, '虚构检索召回的遗漏来源'));

// ---------- 页面 ----------
const seg = readFileSync('web/src/native/research/UnitApplySeg.tsx', 'utf8'), form = readFileSync('web/src/pages/Apply.tsx', 'utf8');
assert.ok(seg.split("t('重新提交')").length >= 3 && /u\.returns/.test(seg), '列表行和详情都有「重新提交」，详情列以前的退回'); n++;
assert.ok(/name_problems/.test(form) && /u\.return_note/.test(form), '表单里写退回原因和名字要改的地方'); n++;
assert.ok(/people_pick/.test(seg) && !/data\.users/.test(seg), '选成员用人人读得到的名单'); n++;
for (const f of ['web/src/guide.tsx', 'web/src/pages/Apply.tsx', 'docs/manual/unit-owner.md', 'docs/manual/member.md']) { assert.ok(!/不受成长路径级别|要求的最低级别|所挂课题不能修改/.test(readFileSync(f, 'utf8')), f); n++; }
console.log(`unit-reapply: ${n} 项通过`);
await db.close(); process.exit(0);
