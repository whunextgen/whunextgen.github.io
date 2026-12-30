// 里程碑与成果（0303）。只用虚构数据。核对：
// 一、表、视图、Worker 白名单（VIEWS、RPC）和 MCP 工具；
// 二、回填：按正式库的形状造 21 轮投稿（本稿在审 8、已重投 7、未送审退回 1，前作已重投 3、在审 2），回填两遍，点数不变；
// 三、投稿登记与里程碑同步：登记投稿 = 投稿点，评审 → 评审结果点，状态 → 被拒、录用、撤稿点，状态改回去点随之去掉；
// 四、投稿点 → 平行投稿报备；录用、发表 → 成果（同一篇只一条）；成果 → 论文支持；
// 五、权限：旁人、课题负责人不能打点，财务岗只能改错，已结束的研究单元能补登录用、发表，不能登新投稿；
// 六、研究目录的最近里程碑取里程碑表；七、可见性不放宽。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const MIG = readdirSync('supabase/migrations').sort();
for (const f of MIG) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0;
const TODAY = '2026-12-09';
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.today',$2,false)", [uid || '', TODAY]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const fails = (uid, sql, p, re) => assert.rejects(() => call(uid, sql, p), re);
await q("select set_config('app.today',$1,false)", [TODAY]);

// ---------- 一、模型与白名单 ----------
const cols = async (v) => (await q("select column_name c from information_schema.columns where table_schema = 'api' and table_name = $1 order by ordinal_position", [v])).map((r) => r.c);
const mcols = await cols('milestone'), acols = await cols('achievement');
for (const c of ['id', 'project_id', 'code', 'name', 'topic_id', 'topic_code', 'kind', 'kind_label', 'on_date', 'sort_on', 'period_start', 'venue', 'cycle', 'relation', 'desk', 'submission_id', 'snapshot_id', 'snapshot_seq', 'note', 'created_by_name', 'achievement_id', 'can_edit']) { assert.ok(mcols.includes(c), `api.milestone 少了 ${c}`); n++; }
for (const c of ['id', 'project_id', 'title', 'venue', 'year', 'link', 'doi', 'author_ids', 'author_names', 'other_authors', 'accept_id', 'publish_id', 'status', 'can_edit', 'can_post']) { assert.ok(acols.includes(c), `api.achievement 少了 ${c}`); n++; }
// 改过的视图只在末尾加列
const ru = await cols('research_unit');
assert.deepEqual(ru.slice(0, 20), ['id', 'code', 'name', 'topic_id', 'topic_code', 'topic_name', 'owner_id', 'owner_name', 'unit_status', 'recruiting', 'aldine_main', 'period_start', 'snapshot_id', 'snapshot_in', 'biweekly_in', 'biweekly_missed', 'milestone_venue', 'milestone_cycle', 'milestone_status', 'milestone_relation']); n++;
assert.deepEqual(ru.slice(20), ['mine', 'milestone_kind', 'milestone_on', 'stall', 'stage', 'stage_name', 'stage_who', 'stage_venue', 'stage_due', 'stage_note', 'rounds']); n++;
assert.deepEqual((await cols('parallel_report')).slice(-6), ['milestone_id', 'unit_id', 'unit_code', 'unit_name', 'milestone_venue', 'milestone_cycle']); n++;
assert.equal((await cols('paper_post')).at(-1), 'achievement_id'); n++;
const worker = readFileSync('worker/src/index.ts', 'utf8');
const whitelist = worker.slice(worker.indexOf('export const VIEWS'), worker.indexOf(']);', worker.indexOf('export const VIEWS')));
for (const v of ['milestone', 'achievement']) { assert.ok(whitelist.includes(`'${v}'`), `${v} 不在 VIEWS 里`); n++; }
for (const fn of ['milestone_save', 'milestone_delete', 'achievement_save']) { assert.ok(new RegExp(`\\n  ${fn}: \\[`).test(worker), `${fn} 不在 RPC 里`); n++; }
assert.ok(/submit_parallel_report: \[[^\n]*\['milestone', 'uuid'\]\]/.test(worker) && /register_paper_post: \[[^\n]*\['achievement', 'uuid'\]\]/.test(worker), '报备、论文支持的 RPC 末尾加了选填参数'); n++;
assert.ok(/name: 'milestones'/.test(worker) && /readView\(run, uid, 'milestone'/.test(worker) && /readView\(run, uid, 'achievement'/.test(worker), 'MCP 的 milestones 以持有人身份读同两张视图'); n++;
// 页面用到的视图都在白名单里
for (const f of ['web/src/milestones.tsx', 'web/src/pages/Research.tsx']) {
  const src = readFileSync(f, 'utf8');
  for (const v of new Set([...src.matchAll(/[a-z]+:\s*\[\s*'([a-z_]+)'\s*[,\]]/g)].map((m) => m[1]))) { assert.ok(whitelist.includes(`'${v}'`), `${f} 用的 ${v} 不在 VIEWS 里`); n++; }
}
// 迁移里除回填的 insert 外不改、不删已有数据
const mig = readFileSync('supabase/migrations/' + MIG.find((f) => f.startsWith('0303_')), 'utf8');
const body = mig.replace(/--[^\n]*/g, '').replace(/\$\$[\s\S]*?\$\$/g, '');
assert.ok(!/^\s*(update|delete)\b/im.test(body), '迁移顶层没有 update、delete'); n++;
assert.ok(!/\btruncate\b/i.test(body), '迁移没有 truncate'); n++;

// ---------- 人和单元 ----------
const userAccount = async (name, role = 'member') => (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
// 账号一律有人员档案（0305 起名单、组织者挂在档案上），与正式库一致
const user = async (...a) => { const id = await userAccount(...a); await q("insert into person(name,user_id,status) values($1,$2,'active')", [a[0], id]); return id; };
const TO = await user('虚构课题负责人'), P = await user('虚构单元负责人'), A = await user('虚构成员甲'), B = await user('虚构成员乙'), X = await user('虚构旁人');
const F = await user('虚构财务', 'finance'), D = await user('虚构中心负责人', 'director'), S = await user('虚构助理');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='assistant'", [S]);
const topic = (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-M','虚构课题',$1,'big',true,false,'project') returning id", [TO]))[0].id;
const unit = async (code, active = true) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values($1,$1,$2,'paper',$3,$4,false,'project','2026-11-20') returning id", [code, P, topic, active]))[0].id;
const U = await unit('DEMO-M-01'), UE = await unit('DEMO-M-02', false), UB = await unit('DEMO-M-03');
await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-11-01'), ($1,$3,'2026-11-01'), ($4,$2,'2026-11-01')", [U, A, B, UE]);
const cnt = async (sql, p = []) => Number((await q(sql, p))[0].n);

// ---------- 二、回填 ----------
// 照正式库的形状（12-08 只读核对）：21 轮。本稿：在审 8（导入 6、自行填报 2，其中 1 轮自行填报的没有评审）、已重投 7、未送审退回 1；前作：已重投 3、在审 2。
// 迁移跑的时候还没有触发器，这里用 replica 插入，模拟迁移前已有的数据
await db.exec('set session_replication_role = replica');
const shape = [...Array(6).fill(['self', 'review', 'import', 3]), ['self', 'review', 'manual', 3], ['self', 'review', 'manual', 0],
  ...Array(7).fill(['self', 'resubmitted', 'import', 3]), ['self', 'desk_reject', 'import', 0], ...Array(3).fill(['prior', 'resubmitted', 'import', 3]), ...Array(2).fill(['prior', 'review', 'import', 3])];
let i = 0;
for (const [rel, st, src, nrev] of shape) {
  i++;
  const sid = (await q("insert into submission(project_id,relation,venue,cycle,forum,title,status,source,submitted_on) values($1,$2,'虚构会议',$3,$4,'虚构稿',$5,$6,$7) returning id",
    [UB, rel, `2026-${String((i % 9) + 1).padStart(2, '0')}-01`, src === 'import' ? `fakeforum${i}` : null, st, src, i % 10 === 0 ? null : `2026-${String((i % 9) + 1).padStart(2, '0')}-10`]))[0].id;
  for (let k = 0; k < nrev; k++) await q("insert into submission_review(submission_id,reviewer,overall) values($1,$2,3)", [sid, `R${k}`]);
}
await db.exec('set session_replication_role = origin');
assert.equal(await cnt('select count(*) n from submission where project_id = $1', [UB]), 21); n++;
assert.equal(await cnt('select count(*) n from milestone where project_id = $1', [UB]), 0); n++;
const backfill = mig.slice(mig.indexOf('-- ---------- 回填'));
await db.exec(backfill); await db.exec(backfill);   // 跑两遍
const kinds = async (p) => Object.fromEntries((await q("select kind || case when desk then '(桌拒)' else '' end k, count(*)::int n from milestone where project_id = $1 group by 1", [p])).map((r) => [r.k, r.n]));
assert.deepEqual(await kinds(UB), { submit: 21, review: 19, 'reject(桌拒)': 1 }); n++;
assert.equal(await cnt("select count(*) n from milestone where project_id = $1 and source = 'backfill'", [UB]), 41); n++;
assert.equal(await cnt("select count(*) n from milestone where project_id = $1 and relation = 'prior'", [UB]), 10); n++;            // 前作 5 轮：投稿、评审各一
assert.equal(await cnt("select count(*) n from milestone where project_id = $1 and kind <> 'submit' and on_date is not null", [UB]), 0); n++;   // 评审、被拒的日期不明，空着
assert.equal(await cnt("select count(*) n from milestone m join submission s on s.id = m.submission_id where m.kind = 'submit' and m.on_date is distinct from s.submitted_on", []), 0); n++;
assert.equal(await cnt('select count(*) n from achievement', []), 0); n++;
await db.exec(backfill);
assert.equal(await cnt('select count(*) n from milestone where project_id = $1', [UB]), 41); n++;   // 再跑一遍也不重复
// 时间线：没有日期的按投稿日、轮次排；同一轮投稿在前、评审在后
const tl = await call(X, 'select kind, sort_on, submission_id from api.milestone where project_id = $1 order by sort_on, kind_ord', [UB]);
assert.equal(tl.length, 41); n++;
const firstOf = (sid, k) => tl.findIndex((r) => r.submission_id === sid && r.kind === k);
assert.ok(tl.filter((r) => r.kind === 'review').every((r) => firstOf(r.submission_id, 'submit') < firstOf(r.submission_id, 'review')), '同一轮投稿点在评审点之前'); n++;

// ---------- 三、投稿登记与里程碑同步 ----------
const SAVE = 'select milestone_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) as id';
const mark = (uid, o) => call(uid, SAVE, [o.id ?? null, o.project ?? U, o.kind ?? null, o.on ?? null, o.venue ?? null, o.cycle ?? null, o.submission ?? null, o.snapshot ?? null, o.note ?? null, o.title ?? null, o.number ?? null, o.link ?? null, o.scale ?? null, o.desk ?? null, o.achievement ?? null]).then((r) => r[0].id);
const pt = async (id) => (await q('select * from milestone where id = $1', [id]))[0];
// 打投稿点 = 登记一轮投稿
const m1 = await mark(A, { kind: 'submit', on: '2026-10-10', venue: 'ACL ARR', cycle: '2026-10', title: '虚构稿件', link: 'https://openreview.net/forum?id=fakeA12345', note: '第一次投' });
const s1 = (await pt(m1)).submission_id;
const sub1 = (await q('select * from submission where id = $1', [s1]))[0];
assert.deepEqual([sub1.venue, sub1.title, sub1.status, sub1.source, sub1.created_by, sub1.forum, new Date(sub1.submitted_on).toISOString().slice(0, 10)], ['ACL ARR', '虚构稿件', 'review', 'manual', A, 'fakeA12345', '2026-10-10']); n++;
assert.deepEqual([(await pt(m1)).kind, (await pt(m1)).note, (await pt(m1)).source, (await pt(m1)).created_by], ['submit', '第一次投', 'manual', A]); n++;
// 照旧用投稿登记（submission_save，网页「登记投稿」、MCP）登的，也有投稿点
const s2 = (await call(B, "select submission_save(null,$1,'self','EMNLP','2026-11',null,'虚构稿件二','review',null,5,null,null,null) as id", [U]))[0].id;
assert.equal(await cnt("select count(*) n from milestone where submission_id = $1 and kind = 'submit'", [s2]), 1); n++;
// 登记第一份评审 → 评审结果点（只一个）；评审删光，自动生成的点随之去掉
const r1 = (await call(B, "select review_save(null,$1,'R1',3,null,null,null,null,null,null) as id", [s2]))[0].id;
await call(B, "select review_save(null,$1,'R2',4,null,null,null,null,null,null)", [s2]);
assert.equal(await cnt("select count(*) n from milestone where submission_id = $1 and kind = 'review'", [s2]), 1); n++;
await call(B, 'select review_delete($1)', [r1]);
assert.equal(await cnt("select count(*) n from milestone where submission_id = $1 and kind = 'review'", [s2]), 1); n++;
await call(B, "select review_delete(id) from api.submission_review where submission_id = $1", [s2]);
assert.equal(await cnt("select count(*) n from milestone where submission_id = $1 and kind = 'review'", [s2]), 0); n++;
// 在投稿登记里改状态：未送审退回 → 被拒（桌拒）点；改回在审，点去掉
const st = (uid, sid, s) => call(uid, "select submission_save($1,null,null,venue,to_char(cycle,'YYYY-MM'),number,title,$2,null,scale,null,null,null) from api.submission where id = $1", [sid, s]);
await st(B, s2, 'desk_reject');
assert.deepEqual((await q("select kind, desk from milestone where submission_id = $1 and kind <> 'submit'", [s2])).map((r) => [r.kind, r.desk]), [['reject', true]]); n++;
await st(B, s2, 'rejected');
assert.deepEqual((await q("select kind, desk from milestone where submission_id = $1 and kind <> 'submit'", [s2])).map((r) => [r.kind, r.desk]), [['reject', false]]); n++;
await st(B, s2, 'review');
assert.equal(await cnt("select count(*) n from milestone where submission_id = $1 and kind <> 'submit'", [s2]), 0); n++;
// 投稿点不能单独删（跟着投稿登记）；删除这一轮投稿，点一并去掉
await fails(A, 'select milestone_delete($1)', [(await q("select id from milestone where submission_id = $1 and kind = 'submit'", [s2]))[0].id], /删除这一轮投稿/); n++;
await call(B, 'select submission_delete($1)', [s2]);
assert.equal(await cnt('select count(*) n from milestone where submission_id = $1', [s2]), 0); n++;
// 打评审结果、被拒点：挂在某一轮上，必须选是哪一轮；同一轮不重复
await fails(A, SAVE, [null, U, 'review', '2026-11-20', null, null, null, null, null, null, null, null, null, null, null], /哪一轮/); n++;
const mr = await mark(A, { kind: 'review', on: '2026-11-20', submission: s1, note: '分数 3/3.5/4' });
assert.deepEqual([(await pt(mr)).kind, new Date((await pt(mr)).on_date).toISOString().slice(0, 10), (await pt(mr)).venue], ['review', '2026-11-20', 'ACL ARR']); n++;
await assert.rejects(() => mark(A, { kind: 'review', on: '2026-11-21', submission: s1 }), /已经登过评审结果/); n++;
await assert.rejects(() => mark(A, { kind: 'submit', on: '2026-11-21', submission: s1 }), /已经有投稿点/); n++;
await assert.rejects(() => mark(A, { kind: 'submit', on: '2026-12-31', venue: 'X', cycle: '2026-12', title: 'Y' }), /晚于今天/); n++;
await assert.rejects(() => mark(A, { kind: 'submit', venue: 'X', cycle: '2026-12', title: 'Y' }), /请填日期/); n++;
// 开题、完整稿：直接记点，可挂阶段稿（只能是本单元的）
await db.exec('set session_replication_role = replica');
const snap = (await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-11-23',1,'https://example.test/s',$2) returning id", [U, A]))[0].id;
const snapB = (await q("insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,'2026-11-23',1,'https://example.test/t',$2) returning id", [UB, A]))[0].id;
await db.exec('set session_replication_role = origin');
const mk = await mark(P, { kind: 'kickoff', on: '2026-09-01', note: '开题' });
const md = await mark(A, { kind: 'draft', on: '2026-11-25', snapshot: snap });
await assert.rejects(() => mark(A, { kind: 'draft', on: '2026-11-25', snapshot: snapB }), /不是这个研究单元的/); n++;
const dv = (await call(X, 'select * from api.milestone where id = $1', [md]))[0];
assert.deepEqual([dv.kind_label, dv.snapshot_seq, new Date(dv.period_start).toISOString().slice(0, 10)], ['完整稿', 1, '2026-11-23']); n++;   // 期次与迭代历史同一口径
assert.equal((await call(X, 'select period_start from api.milestone where id = $1', [mk]))[0].period_start !== null, true); n++;

// ---------- 四、报备、成果、论文支持 ----------
// 平行投稿报备从投稿点发起：报备记录关联投稿点；不是投稿点、不在名单上的都不行；不给投稿点照旧
const REP = 'select submit_parallel_report($1,$2,$3,$4,$5,$6,$7,$8) as s';
const form = ['虚构合作项目', '虚构合作单位', true, '共同通讯', '虚构成员甲, 虚构合作者', null, null];
const rs = (await call(A, REP, [...form, m1]))[0].s;
const rrow = (await call(A, 'select * from api.parallel_report where seq = $1', [rs]))[0];
assert.deepEqual([rrow.milestone_id, rrow.unit_id, rrow.unit_code, rrow.milestone_venue], [m1, U, 'DEMO-M-01', 'ACL ARR']); n++;
await fails(A, REP, [...form, mk], /投稿点上/); n++;
await fails(X, REP, [...form, m1], /本人所在研究单元/); n++;
assert.equal((await call(X, 'select submit_parallel_report($1,$2,$3,$4,$5,$6,$7) as s', form))[0].s > rs, true); n++;   // 原来的 7 个参数照旧
assert.equal((await call(X, 'select count(*)::int n from api.parallel_report where milestone_id = $1', [m1]))[0].n, 0); n++;   // 旁人看不到别人的报备
assert.equal((await call(S, 'select count(*)::int n from api.parallel_report where milestone_id = $1', [m1]))[0].n, 1); n++;   // 受理人看得到

// 录用（挂在某一轮）→ 成果一条；再登发表，补全同一条，不另起
const ma = await mark(A, { kind: 'accept', on: '2026-12-01', submission: s1, link: 'https://arxiv.org/abs/2512.00001' });
assert.equal((await q('select status from submission where id = $1', [s1]))[0].status, 'accepted'); n++;          // 那一轮的状态随之改为已录用
let ach = await q('select * from achievement where project_id = $1', [U]);
assert.equal(ach.length, 1); n++;
assert.deepEqual([ach[0].title, ach[0].venue, ach[0].year, ach[0].accept_id, ach[0].link, ach[0].publish_id], ['虚构稿件', 'ACL ARR', 2026, ma, 'https://arxiv.org/abs/2512.00001', null]); n++;
const mp = await mark(A, { kind: 'publish', on: '2026-12-08', submission: s1, venue: 'ACL 2027', link: 'https://doi.org/10.1234/fake.5678' });
ach = await q('select * from achievement where project_id = $1', [U]);
assert.equal(ach.length, 1); n++;
assert.deepEqual([ach[0].publish_id, ach[0].venue, ach[0].doi, ach[0].link], [mp, 'ACL 2027', '10.1234/fake.5678', 'https://arxiv.org/abs/2512.00001']); n++;
await assert.rejects(() => mark(A, { kind: 'publish', on: '2026-12-08', achievement: ach[0].id }), /已经登过发表/); n++;
const av = (await call(X, 'select * from api.achievement where id = $1', [ach[0].id]))[0];
assert.deepEqual([av.status, av.can_edit, av.can_post], ['published', false, false]); n++;
// 没有登记投稿的录用（期刊）：要填去向和题目；之后发表时指明成果，同样只一条
await assert.rejects(() => mark(B, { kind: 'accept', on: '2026-11-30' }), /会议或期刊和题目/); n++;
const mj = await mark(B, { kind: 'accept', on: '2026-11-30', venue: '虚构期刊', title: '虚构期刊稿' });
const aj = (await q('select id from achievement where accept_id = $1', [mj]))[0].id;
await mark(B, { kind: 'publish', on: '2026-12-05', achievement: aj });
assert.equal(await cnt('select count(*) n from achievement where project_id = $1', [U]), 2); n++;
// 只登发表（没有录用点）：新起一条
const mpo = await mark(A, { kind: 'publish', on: '2026-12-06', venue: '虚构研讨会', title: '虚构短文' });
assert.equal(await cnt('select count(*) n from achievement where project_id = $1', [U]), 3); n++;
// 在投稿登记里直接把某一轮改为已录用（网页、MCP 的 submission_save）也生成成果；改回去，点和只靠它的成果一并去掉
const s3 = (await call(A, "select submission_save(null,$1,'self','NAACL','2026-10',null,'虚构稿件三','review',null,5,null,null,null) as id", [U]))[0].id;
await st(A, s3, 'accepted');
assert.equal(await cnt("select count(*) n from achievement a join milestone m on m.id = a.accept_id where m.submission_id = $1", [s3]), 1); n++;
await st(A, s3, 'review');
assert.equal(await cnt("select count(*) n from milestone where submission_id = $1 and kind = 'accept'", [s3]), 0); n++;
// 撤销录用不删成果（0373）：标为已撤回，没撤回的仍是 3 条
assert.equal(await cnt('select count(*) n from achievement where project_id = $1 and withdrawn_at is null', [U]), 3); n++;
assert.equal(await cnt('select count(*) n from achievement where project_id = $1 and withdrawn_at is not null', [U]), 1); n++;
// 前作的录用只记点，不生成成果
const sp = (await call(A, "select submission_save(null,$1,'prior','COLING','2026-09',null,'虚构前作','review',null,5,null,null,null) as id", [U]))[0].id;
await st(A, sp, 'accepted');
assert.equal(await cnt("select count(*) n from milestone where submission_id = $1 and kind = 'accept'", [sp]), 1); n++;
assert.equal(await cnt('select count(*) n from achievement where project_id = $1 and withdrawn_at is null', [U]), 3); n++;
// 删录用点：那一轮改回在审；成果已有发表点的留下（录用链接置空），只靠录用点的去掉
const s4 = (await call(A, "select submission_save(null,$1,'self','ICLR','2026-09',null,'虚构稿件四','review',null,10,null,null,null) as id", [U]))[0].id;
const ma4 = await mark(A, { kind: 'accept', on: '2026-12-02', submission: s4 });
await call(A, 'select milestone_delete($1)', [ma4]);
assert.deepEqual([(await q('select status from submission where id = $1', [s4]))[0].status, await cnt("select count(*) n from achievement where title = '虚构稿件四' and withdrawn_at is null")], ['review', 0]); n++;
await call(D, 'select milestone_delete($1)', [ma]);
assert.deepEqual((await q("select accept_id, publish_id from achievement where title = '虚构稿件'"))[0], { accept_id: null, publish_id: mp }); n++;

// 改成果：作者只能从负责人和名单里选（署名顺序照数组）；中心以外的作者另写
const ACH = 'select achievement_save($1,$2,$3,$4,$5,$6,$7,$8)';
await fails(A, ACH, [aj, '虚构期刊稿', '虚构期刊', 2026, null, null, [A, X], null], /名单里选/); n++;
await call(A, ACH, [aj, '虚构期刊稿（终稿）', '虚构期刊', 2026, 'https://example.test/j', '10.5555/fake', [B, P, A], '虚构合作者']);
const aj2 = (await call(X, 'select * from api.achievement where id = $1', [aj]))[0];
assert.deepEqual([aj2.title, aj2.author_names, aj2.other_authors, aj2.doi], ['虚构期刊稿（终稿）', '虚构成员乙、虚构单元负责人、虚构成员甲', '虚构合作者', '10.5555/fake']); n++;
await fails(A, ACH, [aj, '虚构', null, null, null, 'not-a-doi', [], null], /DOI/); n++;

// 论文支持从成果发起：记下关联的成果；旁人不行；不给成果照旧
const PP = 'select register_paper_post($1,$2,$3,$4,$5) as s';
const ps = (await call(A, PP, ['https://arxiv.org/abs/2512.00001', null, null, null, ach[0].id]))[0].s;
assert.equal((await call(X, 'select achievement_id from api.paper_post where seq = $1', [ps]))[0].achievement_id, ach[0].id); n++;
await fails(X, PP, ['https://arxiv.org/abs/2512.00002', null, null, null, aj], /从成果发起/); n++;
assert.ok((await call(X, 'select register_paper_post($1) as s', ['https://arxiv.org/abs/2512.00003']))[0].s > ps); n++;

// ---------- 五、权限 ----------
for (const who of [X, TO, F, S, null]) { await assert.rejects(() => mark(who, { kind: 'kickoff', on: '2026-12-01' }), /负责人、名单里的人和中心负责人|请先登录/); n++; }
assert.ok(await mark(D, { kind: 'kickoff', on: '2026-12-01' })); n++;                                 // 中心负责人
// 改错：负责人、名单里的人、中心负责人、财务岗；旁人、课题负责人不行
for (const who of [X, TO]) { await assert.rejects(() => mark(who, { id: mk, note: '改' }), /可以修改/); n++; await fails(who, 'select milestone_delete($1)', [mk], /可以删除/); n++; await fails(who, ACH, [aj, '改', null, null, null, null, [], null], /可以修改成果/); n++; }
await mark(F, { id: mk, on: '2026-09-02', note: '财务改错' });
assert.deepEqual([new Date((await pt(mk)).on_date).toISOString().slice(0, 10), (await pt(mk)).note], ['2026-09-02', '财务改错']); n++;
assert.equal((await call(F, 'select can_edit from api.milestone where id = $1', [mk]))[0].can_edit, true); n++;
assert.equal((await call(X, 'select can_edit from api.milestone where id = $1', [mk]))[0].can_edit, false); n++;
await call(F, 'select milestone_delete($1)', [mk]);
assert.equal(await cnt('select count(*) n from milestone where id = $1', [mk]), 0); n++;
// 改投稿点的日期，那一轮的投稿日随之改
await mark(A, { id: m1, on: '2026-10-11', note: '第一次投' });
assert.equal(new Date((await q('select submitted_on from submission where id = $1', [s1]))[0].submitted_on).toISOString().slice(0, 10), '2026-10-11'); n++;
// 已结束的研究单元：不能登新投稿、开题、完整稿（网页、MCP 的 submission_save 也拦）；名单里的人可以补登评审、录用、发表
await assert.rejects(() => mark(A, { project: UE, kind: 'submit', on: '2026-12-01', venue: 'ACL ARR', cycle: '2026-12', title: '虚构' }), /已结束/); n++;
await assert.rejects(() => mark(A, { project: UE, kind: 'kickoff', on: '2026-12-01' }), /已结束/); n++;
await fails(A, "select submission_save(null,$1,'self','ACL ARR','2026-12',null,'虚构','review',null,5,null,null,null)", [UE], /已结束/); n++;
await db.exec('set session_replication_role = replica');
const se = (await q("insert into submission(project_id,relation,venue,cycle,title,status,source) values($1,'self','ACL ARR','2026-08-01','虚构已结束的稿','review','manual') returning id", [UE]))[0].id;
await db.exec('set session_replication_role = origin');
await db.exec(backfill);
await call(A, "select submission_save($1,null,null,'ACL ARR','2026-08',null,'虚构已结束的稿','resubmitted',null,5,null,null,null)", [se]);   // 已登的一轮照旧能改
const mea = await mark(A, { project: UE, kind: 'accept', on: '2026-12-03', submission: se });
await mark(P, { project: UE, kind: 'publish', on: '2026-12-08', submission: se });
assert.equal(await cnt('select count(*) n from achievement where project_id = $1', [UE]), 1); n++;
assert.ok(mea); n++;

// ---------- 六、研究目录的最近里程碑取里程碑表 ----------
const dir = async (uid, code) => (await call(uid, 'select * from api.research_unit where code = $1', [code]))[0];
let d1 = await dir(X, 'DEMO-M-01');
assert.deepEqual([d1.milestone_kind, new Date(d1.milestone_on).toISOString().slice(0, 10), d1.milestone_venue, d1.milestone_status], ['publish', '2026-12-08', 'ACL ARR', 'published']); n++;   // 12-08 的发表最近
await mark(A, { kind: 'draft', on: TODAY });
d1 = await dir(X, 'DEMO-M-01');
assert.deepEqual([d1.milestone_kind, d1.milestone_venue, d1.milestone_status], ['draft', null, 'draft']); n++;
// 前作不算；只有前作的研究单元没有最近里程碑
const UP = await unit('DEMO-M-04');
await call(D, "select submission_save(null,$1,'prior','ACL ARR','2026-10',null,'虚构前作二','review',null,5,null,null,null)", [UP]);
assert.equal((await dir(X, 'DEMO-M-04')).milestone_kind, null); n++;
// 回填过来的单元：最近的是日期最晚的投稿点
const db1 = await dir(X, 'DEMO-M-03');
const latest = (await q("select max(coalesce(m.on_date, s.submitted_on, m.cycle)) d from milestone m join submission s on s.id = m.submission_id where m.project_id = $1 and m.relation = 'self'", [UB]))[0].d;
assert.equal(db1.milestone_cycle !== null && new Date(latest) >= new Date(db1.milestone_cycle), true); n++;
// 已结束的照旧只有负责人、名单里的人、财务岗和中心负责人看得到
assert.equal(await dir(X, 'DEMO-M-02'), undefined); n++;
assert.equal((await dir(A, 'DEMO-M-02')).milestone_kind, 'publish'); n++;

// ---------- 七、可见性不放宽 ----------
assert.deepEqual(await call(null, 'select id from api.milestone'), []); n++;
assert.deepEqual(await call(null, 'select id from api.achievement'), []); n++;
// 里程碑的范围不超过投稿登记：凡挂在投稿上的点，看得到点就看得到那一轮
for (const who of [X, A, F]) {
  const seen = new Set((await call(who, 'select id from api.submission')).map((r) => r.id));
  const ms = await call(who, 'select submission_id from api.milestone where submission_id is not null');
  assert.ok(ms.length > 0 && ms.every((r) => seen.has(r.submission_id)), '里程碑不比投稿登记看得多'); n++;
}
// 报备照旧只有提交人、受理人和中心负责人看得到
for (const [who, k] of [[X, 1], [A, 1], [B, 0], [S, 2], [D, 2]]) { assert.equal((await call(who, 'select count(*)::int n from api.parallel_report')).at(0).n, k); n++; }

console.log(`milestones：${n} 项断言全部通过`);
