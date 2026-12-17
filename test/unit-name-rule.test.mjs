// 研究单元命名规矩（0654）。全部为虚构账号和名字。核对：
// 一、规则本身：体裁、活动、人名、中英混写、太短、毕业论文；合规的中文、英文名字通过；
// 二、拦在申请（propose_unit）和改名（rename_project）上；标记毕业论文研究单元只查第四条；
// 三、改名：负责人、所挂课题的负责人、中心负责人都能改，别人不能；改名记入动态；
// 四、api.unit_name_check：只列不合规的，给中心负责人和本人看，带截止日（参数）。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
for (const f of readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (s, p = []) => (await db.query(s, p)).rows;
let n = 0, k = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
const user = async (name, rank = 'researcher', role = 'member', en = null) => {
  const id = (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, role, `on_demounr${String(++k).padStart(4, '0')}`]))[0].id;
  await q("insert into person(name,user_id,status,rank,name_en) values($1,$2,'active',$3,$4)", [name, id, rank, en]);
  return id;
};
const call = async (uid, s, p = []) => {
  await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid || '']);
  await db.exec('set role app_api');
  try { return await q(s, p); } finally { await db.exec('reset role'); }
};
const probs = async (name, thesis = false) => (await q('select unit_name_problems($1,$2) p', [name, thesis]))[0].p;
const warns = async (name) => (await q('select unit_name_warnings($1) w', [name]))[0].w;
const codes = async (name, thesis = false) => (await q('select array_agg(code order by code) c from unit_name_findings($1,$2) where block', [name, thesis]))[0].c ?? [];

const Dir = await user('虚构中心负责人', 'pi', 'director');
const L = await user('虚构课题负责人', 'pi');
const UO = await user('虚构单元负责人', 'researcher');
const X = await user('虚构旁人', 'researcher');
await user('虚构墨凌霄', 'researcher', 'member', 'Lingxiao Mo');   // 档案里的人：中文名三个字以上、英文名

// ---------- 一、规则 ----------
const fail = async (name, code, thesis = false) => { const c = await codes(name, thesis); ok(c.includes(code), `「${name}」应因 ${code} 不收，实得 ${JSON.stringify(c)}`); };
const pass = async (name, thesis = false) => { const p = await probs(name, thesis); ok(p.length === 0, `「${name}」应通过，实得 ${JSON.stringify(p)}`); };

await fail('Review', 'genre');
await fail('综述', 'genre');
await fail('毕业论文', 'genre');
await fail('ICLR 2027 Paper', 'genre');
await fail('知识库构建', 'activity');
await fail('数据整理', 'activity');
await fail('Dataset Construction', 'activity');
await fail('长程推理的失败模式（DaMing）', 'person');
await fail('长程推理的失败模式 (Da Ming)', 'person');
await fail('Scaling Laws for Retrieval - Lingxiao Mo', 'person');
await fail('长程推理的失败模式（Lingxiao Mo）', 'person');
await fail('虚构墨凌霄的长程推理研究', 'person');
await fail('数量语义绑定 Benchmark', 'mixed');
await fail('Scaling 推理 laws for agents', 'mixed');
await fail('Xyzzy', 'short');                                   // 单个代号：看不出问题
await fail('毕业论文1', 'genre');                                 // 汉字后紧跟编号
await fail('Xyzzy survey', 'short');                              // 代号加体裁词：去掉体裁词只剩一个词
await pass('多模态推理评测：面向长程任务的失败归因');          // 正常中文题目
await fail('Qiuniu 1.0', 'short');
await fail('知识蒸馏'.slice(0, 3), 'short');
await fail('学位论文：大模型推理中的数量语义', 'thesis', true);
ok(!(await codes('学位论文：大模型推理中的数量语义', false)).includes('thesis'), '不是毕业论文研究单元的不查第四条');

await pass('大模型在长程推理中的失败模式');
await pass('Why Do Language Agents Fail at Long-Horizon Planning?');
await pass('Xyzzy: Transferring Skills across Embodiments');      // 代号加一句说明
await pass('基于 LLM 的多轮对话一致性评估');                        // 缩写不算混写
await pass('Qiuniu 1.0 中的数量语义绑定');                          // 后跟版本号的专名不算混写
await pass('面向 VLA 的长时程操作规划方法', true);                  // 毕业论文研究单元用论文题目
await pass('Fine-Tuning Small Models for Tool Use (LoRA)');        // 括号里不是人名
await pass('Diffusion Policies for Dexterous Manipulation');
ok((await warns('多 Agent 协作中的分工涌现')).length === 1, '中文名里的一个普通英文词只提示');
ok((await probs('多 Agent 协作中的分工涌现')).length === 0, '提示不拦');
ok((await warns('大模型在长程推理中的失败模式')).length === 0, '纯中文没有提示');
ok((await q("select unit_name_pinyin('Tuning') a, unit_name_pinyin('Deep') b, unit_name_pinyin('Ming') c"))
  .every((r) => r.a && !r.b && r.c), '拼音判断：Deep 不是拼音');

// ---------- 二、申请、改名、标记 ----------
const T = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-NR','虚构课题',$1,'big',true,false,'project') returning id", [L]))[0].id;
const pu = 'select propose_unit(null,$1,$2,null,null,$3,null) v';
await raises(/不符合命名规矩：.*没写研究的问题/, () => call(UO, pu, [T, 'Survey', '虚构说明']));
await raises(/不符合命名规矩：.*人名/, () => call(UO, pu, [T, '虚构的推理研究（DaMing）', '虚构说明']));
const A = (await call(UO, pu, [T, '虚构任务中的推理失败模式', '虚构说明']))[0].v;
ok(!!A, '合规的名字可以申请');
await raises(/不符合命名规矩/, () => call(UO, 'select propose_unit($1,$2,$3,null,null,$4,null)', [A, T, '论文', '虚构说明']));

// 已成立的研究单元（照线上：名字是旧的、不合规的，直接写入）
const U = (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,recruiting) values('DEMO-NR-09','毕业论文',$1,'paper',$2,true,false,'project',true) returning id", [UO, T]))[0].id;
await raises(/先把「毕业论文」改成论文题目/, () => call(UO, 'select set_unit_thesis($1,true)', [U]));

// 四、清单：本人和中心负责人看得到，旁人看不到
const mine = await call(UO, 'select unit_id, problems, due from api.unit_name_check where unit_id = $1', [U]);
ok(mine.length === 1 && mine[0].problems.length >= 1, '本人看得到自己不合规的研究单元');
ok(String(mine[0].due).startsWith('2026-12-21') || new Date(mine[0].due).toISOString().startsWith('2026-12-2'), '截止日来自参数');
ok((await call(Dir, 'select count(*)::int c from api.unit_name_check where unit_id = $1', [U]))[0].c === 1, '中心负责人看得到');
ok((await call(X, 'select count(*)::int c from api.unit_name_check'))[0].c === 0, '旁人看不到');
ok((await call(null, 'select count(*)::int c from api.unit_name_check'))[0].c === 0, '未登录看不到');
ok((await q('select count(*)::int c from unit_name_check where unit_id = $1', [A]))[0].c === 0, '合规的不列');
await q(`update path_param set value = '"2026-12-28"' where key = 'unit_name_due'`);
ok(String((await q('select due::text d from unit_name_check where unit_id = $1', [U]))[0].d) === '2026-12-28', '改参数即改截止日');

// 三、改名
await raises(/名称由负责人修改/, () => call(X, 'select rename_project($1,$2)', [U, '虚构任务中的数量语义']));
await raises(/不符合命名规矩/, () => call(UO, 'select rename_project($1,$2)', [U, 'Benchmark']));
await call(L, 'select rename_project($1,$2)', [U, '虚构任务中的数量语义']);
ok((await q('select name from project where id = $1', [U]))[0].name === '虚构任务中的数量语义', '所挂课题的负责人可以改');
ok((await q("select count(*)::int c from feishu_outbox where user_id = $1 and payload->>'text' like '研究单元改名：%你负责的研究单元%'", [UO]))[0].c === 1, '课题负责人改名通知研究单元负责人');
await call(Dir, 'select rename_project($1,$2)', [U, '虚构任务中的数量语义绑定']);
await call(UO, 'select rename_project($1,$2)', [U, '虚构任务中的数量语义绑定机制']);
const ev = await q("select from_state, to_state, data->>'by' by from object_event where obj_kind = 'unit' and obj_id = $1 and event = 'renamed' order by id", [U]);
assert.deepEqual(ev.map((e) => e.by), ['topic_owner', 'director', 'owner']); n++;
ok(ev[0].from_state === '毕业论文' && ev[2].to_state === '虚构任务中的数量语义绑定机制', '动态记旧名和新名');
ok((await q('select count(*)::int c from unit_name_check where unit_id = $1', [U]))[0].c === 0, '改好以后不再列出');
ok((await q("select count(*)::int c from audit_log where entity = 'project' and entity_id = $1 and action = 'UPDATE'", [U]))[0].c >= 3, '审计日志也有记录');
const msg = (await call(UO, 'select set_unit_thesis($1,true) m', [U]))[0].m;
ok(/已标记|加入名单|须有一位/.test(msg), '改成题目后可以标记毕业论文研究单元');
await raises(/不符合命名规矩：.*毕业论文/, () => call(UO, 'select rename_project($1,$2)', [U, '硕士学位论文：虚构任务中的数量语义']));

// 课题改名照旧只由负责人改
await raises(/名称由负责人修改/, () => call(Dir, 'select rename_project($1,$2)', [T, '虚构课题改名']));

// 接口：页面提交前调
const chk = (await call(UO, 'select unit_name_check($1,$2) r', ['数量语义绑定 Benchmark', false]))[0].r;
ok(chk.problems.length === 1 && Array.isArray(chk.warnings), '接口返回不收的理由和提示');
await raises(/请先登录/, () => call(null, 'select unit_name_check($1,$2)', ['综述', false]));

console.log(`unit-name-rule: ${n} 项通过`);
