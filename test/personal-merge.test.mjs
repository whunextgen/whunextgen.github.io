// 本人稿件并入研究单元（0304）：搬迁正确（研究单元、person 置空、第几次排在后面、作者/讲稿/PDF/质疑跟着走）、重复跑不变、
// 找不到研究单元或有没对应的本人稿件就中止、约束拦住新的本人稿件、旧入口给清楚的报错、旧链接打开的是研究单元那一份、MCP 报错。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const MIG = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
const M0304 = MIG.find((f) => f.startsWith('0304_'));
assert.ok(M0304, '有 0304 迁移');
const sql0304 = readFileSync('supabase/migrations/' + M0304, 'utf8');
let n = 0;
const okn = (c, msg) => { assert.ok(c, msg); n++; };

// 迁移到 0303 为止的库，造出与正式库同样形状的本人稿件（id 与正式库的 4 份一致，其余全是虚构的）
const SID = { a: '3fee0b5c-4858-4a14-9ec0-7b60f8f45193', b: 'f4af58d7-de64-43a8-b7e4-fd052a56e4b9', c: '0dfd6d39-811e-47c1-a29f-6dc626f097f4', d: '10a1af87-ab2b-426c-ab30-914b1fb1adfb' };
const PER = '2026-11-23';
async function before0304({ skipUnit = null, extra = false } = {}) {
  const db = new PGlite();
  for (const f of MIG) if (f < '0304') await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
  const q = async (s, p = []) => (await db.query(s, p)).rows;
  let k = 0;
  const user = async (name) => (await q('insert into app_user(name,role,feishu_union_id) values($1,$2,$3) returning id', [name, 'member', `on_demomrg${String(++k).padStart(4, '0')}`]))[0].id;
  const L = await user('虚构课题负责人'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙'), D = await user('虚构丁'), X = await user('虚构旁人');
  const topic = async (code) => (await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values($1,$2,$3,'big',true,false,'project') returning id", [code, '虚构课题 ' + code, L]))[0].id;
  const unit = async (code, parent, owner, proposed = false) => (await q("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$2,$3,'paper',$4,true,$5,'project') returning id", [code, '虚构单元 ' + code, owner, parent, proposed]))[0].id;
  const T10 = await topic('P-10'), T11 = await topic('P-11');
  const U = {};
  U.a = await unit('P-10-01', T10, A); U.b = await unit('P-10-04', T10, B);
  if (skipUnit !== 'P-11-01') U.c = await unit('P-11-01', T11, C, true);
  U.d = await unit('P-11-03', T11, D, true);
  // P-10-01、P-10-04 在 11-23 那一期已有自己的第 1 次阶段稿（正式库就是这样）
  const own = {};
  for (const [key, owner] of [['a', A], ['b', B]]) {
    own[key] = (await q('insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,1,$3,$4) returning id', [U[key], PER, `https://demo.feishu.cn/docx/DemoMrgUnit${key}01`, owner]))[0].id;
    await q('insert into snapshot_author(snapshot_id,user_id) values($1,$2)', [own[key], owner]);
  }
  // 本人稿件：各 1 版，挂在课题之下，作者是本人；上过研讨会（讨论结束）；有 PDF；有会上记的质疑
  const per = { a: [T10, A, '开题稿', 'fin'], b: [T10, B, '综述', 'fin'], c: [T11, C, '开题稿', 'med'], d: [T11, D, '开题稿', 'med'] };
  const pitch = {};
  for (const [key, [t, who, title, sem]] of Object.entries(per)) {
    await q('insert into snapshot(id,project_id,person_id,title,period_start,seq,link,submitted_by) values($1,$2,$3,$4,$5,1,$6,$3)', [SID[key], t, who, title, PER, `https://demo.feishu.cn/docx/DemoMrgPer${key}01`]);
    await q('insert into snapshot_author(snapshot_id,user_id) values($1,$2)', [SID[key], who]);
    await q("update snapshot_pdf set status='done', file_token=$2 where snapshot_id=$1", [SID[key], `DemoMrgTok${key}01`]);
    pitch[key] = (await q("insert into snapshot_pitch(snapshot_id,seminar,status) values($1,$2,'closed') returning id", [SID[key], sem]))[0].id;
  }
  for (const key of ['a', 'b', 'c']) for (let i = 0; i < 2; i++)
    await q("insert into query(project_id,person_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by) values($1,$2,$3,$4,'ju',$5,$6,'open',$6)", [per[key][0], per[key][1], pitch[key], PER, `虚构质疑 ${key}${i}`, X]);
  if (extra) await q('insert into snapshot(project_id,person_id,title,period_start,seq,link,submitted_by) values($1,$2,$3,$4,1,$5,$2)', [T10, X, '方案报告', PER, 'https://demo.feishu.cn/docx/DemoMrgPerX01']);
  return { db, q, L, A, B, C, D, X, T10, T11, U, own, pitch };
}
const raisesDb = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };

// ---------- 一、搬迁 ----------
const w = await before0304();
const { db, q, A, B, C, D, X, T10, T11, U, own, pitch } = w;
await db.exec(sql0304);
const snap = async (id) => (await q('select project_id, person_id, title, seq, period_start::text p from snapshot where id = $1', [id]))[0];
const want = { a: [U.a, 2], b: [U.b, 2], c: [U.c, 1], d: [U.d, 1] };   // P-10-01、P-10-04 本期已有第 1 次，并入的记第 2 次
for (const [key, [uid, seq]] of Object.entries(want)) {
  const s = await snap(SID[key]);
  assert.deepEqual([s.project_id, s.person_id, s.seq, s.p], [uid, null, seq, PER]); n++;
}
assert.deepEqual([(await snap(SID.a)).title, (await snap(SID.b)).title], ['开题稿', '综述']); n++;                       // 原来的说明留着
assert.deepEqual([(await snap(own.a)).seq, (await snap(own.a)).project_id], [1, U.a]); n++;                           // 单元自己的那一份不动
assert.equal((await q('select count(*)::int c from snapshot where person_id is not null'))[0].c, 0); n++;
// 作者、报告申请、PDF 跟着走（按 snapshot_id），经视图仍可读
const as = async (uid, fn, today = '2026-12-08') => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false)", [uid || '', today, `${today}T10:00:00+08`]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const call = (uid, s, p = [], today) => as(uid, () => q(s, p), today);
for (const [key, who] of [['a', A], ['b', B], ['c', C], ['d', D]]) {
  const v = (await call(X, 'select project_code, authors, person_id, can_edit from api.snapshot where id = $1', [SID[key]]))[0];
  assert.deepEqual([v.project_code, v.authors.map((x) => x.id), v.person_id, v.can_edit], [{ a: 'P-10-01', b: 'P-10-04', c: 'P-11-01', d: 'P-11-03' }[key], [who], null, false]); n++;
  assert.equal((await call(X, 'select count(*)::int c from api.snapshot_pitch where snapshot_id = $1', [SID[key]]))[0].c, 1); n++;
}
assert.equal((await call(X, 'select snapshot_pdf_file($1) t', [SID.a]))[0].t, 'DemoMrgToka01'); n++;
// 质疑跟着到研究单元；由研究单元负责人组队
const qs = await q('select project_id, person_id, pitch_id from query order by body');
assert.deepEqual(qs.map((r) => [r.project_id, r.person_id]), [[U.a, null], [U.a, null], [U.b, null], [U.b, null], [U.c, null], [U.c, null]]); n++;
assert.equal((await call(A, 'select count(*)::int c from api.query where project_id = $1 and can_team', [U.a]))[0].c, 2); n++;
assert.equal((await call(X, 'select snapshot_seq from api.query where pitch_id = $1 limit 1', [pitch.a]))[0].snapshot_seq, 2); n++;

// ---------- 二、重复跑：什么都不变 ----------
const all = async () => q('select id, project_id, person_id, seq, title from snapshot order by id');
const allQ = async () => q('select id, project_id, person_id from query order by id');
const s1 = await all(), q1 = await allQ();
await db.exec(sql0304);
assert.deepEqual(await all(), s1); n++;
assert.deepEqual(await allQ(), q1); n++;

// ---------- 三、约束和旧入口：再也写不进本人稿件 ----------
await raisesDb(/snapshot_no_person/, () => q('insert into snapshot(project_id,person_id,title,period_start,seq,link,submitted_by) values($1,$2,$3,$4,9,$5,$2)', [T10, X, '综述', PER, 'https://demo.feishu.cn/docx/DemoMrgBad01']));
await raisesDb(/snapshot_no_person/, () => q('update snapshot set person_id = $2 where id = $1', [SID.a, A]));
await raisesDb(/query_no_person/, () => q("insert into query(project_id,person_id,pitch_id,period_start,axis,body,raised_by,status,recorded_by) values($1,$2,$3,$4,'ju','x',$2,'open',$2)", [T10, X, pitch.a, PER]));
const GONE = /本人稿件已并入研究单元，请用研究单元编号/;
await raisesDb(GONE, () => call(X, "select save_personal_snapshot($1,'综述','https://demo.feishu.cn/docx/DemoMrgBad02')", [T10]));
await raisesDb(GONE, () => call(X, "select save_personal_snapshot($1,'综述','https://demo.feishu.cn/docx/DemoMrgBad02',null,null)", [T10]));
await raisesDb(GONE, () => call(X, "select * from aldine_personal_meta($1,'综述')", [T10]));
await raisesDb(GONE, () => call(X, "select save_aldine_personal_snapshot($1,'综述','demoproj01',$2,'DemoMrgTok0001',1000,null)", [T10, 'a'.repeat(40)]));
await raisesDb(GONE, () => call(X, "select * from snapshot_upload_meta($1,'综述')", [T10]));
await raisesDb(GONE, () => call(X, "select snapshot_upload_save($1,'DemoMrgTok0002','a.pdf',1000)", [T10]));
const S1 = (await q("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until,cfp_sent_at) values('seminar','fin','2026-12-11','2026-12-11T20:00:00+08',60,'2026-12-11T18:00:00+08','2026-12-08T09:00:00+08') returning id"))[0].id;
await raisesDb(GONE, () => call(X, "select apply_new($1,null,$2,'综述','https://demo.feishu.cn/docx/DemoMrgBad03',null,null,true)", [S1, T10]));
await raisesDb(GONE, () => call(X, "select apply_new_aldine($1,null,$2,'综述','demoproj01',$3,'DemoMrgTok0003',1000,null,null)", [S1, T10, 'a'.repeat(40)]));
assert.deepEqual((await call(A, "select apply_info('fin',$1) i", [S1]))[0].i.topics, []); n++;                        // 不再列可挂的课题
assert.equal((await q('select count(*)::int c from snapshot where person_id is not null'))[0].c, 0); n++;
// 研究单元照常交：P-10-01 本期（12-07 起）交的记第 3 次；同一期还是只能一份
const cur = (await call(A, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoMrgUnita02') id", [U.a]))[0].id;
assert.deepEqual([(await snap(cur)).seq, (await snap(cur)).p], [3, '2026-12-07']); n++;
assert.equal((await call(A, "select save_snapshot($1,'https://demo.feishu.cn/docx/DemoMrgUnita03') id", [U.a]))[0].id, cur); n++;
await raisesDb(/snapshot_period_once/, () => q('insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,9,$3,$4)', [U.a, '2026-12-07', 'https://demo.feishu.cn/docx/DemoMrgBad04', A]));
await raisesDb(/snapshot_seq_once/, () => q('insert into snapshot(project_id,period_start,seq,link,submitted_by) values($1,$2,2,$3,$4)', [U.a, '2026-12-21', 'https://demo.feishu.cn/docx/DemoMrgBad05', A]));
// 研究单元的报告申请、讨论结束的提醒不再提「本人稿件」
await q("insert into seminar_organizer(seminar,user_id) values('fin',$1) on conflict do nothing", [X]);
const pid = (await call(A, 'select apply_submit($1,$2) id', [S1, cur]))[0].id;
okn(pid, '研究单元用本期阶段稿申请');
const txt = (await q("select payload->>'text' t from feishu_outbox where payload->>'text' like '阶段稿待接收：%' order by id desc limit 1"))[0].t;
assert.match(txt, /^阶段稿待接收：研究单元「虚构单元 P-10-01」的第 3 次阶段稿/); n++;
// 申请中的研究单元收了阶段稿：研究目录照旧只算进行中的（P-11-01、P-11-03 不进「本期已交」）
const rd = await call(X, "select code, unit_status from api.research_unit where code in ('P-11-01','P-11-03') order by 1");
assert.deepEqual(rd.map((r) => r.unit_status), ['applying', 'applying']); n++;

// ---------- 四、旧链接：#/snapshot/<id>、#/query/<id> 打开的是研究单元那一份 ----------
// 阶段稿页、质疑页按 id 读视图：读到的已是研究单元，页首面包屑链到研究单元主页「迭代历史」
const old = (await call(X, 'select project_id, project_code, title, seq from api.snapshot where id = $1', [SID.b]))[0];
assert.deepEqual([old.project_id, old.project_code, old.title, old.seq], [U.b, 'P-10-04', '综述', 2]); n++;
const oq = (await call(X, 'select project_id, project_code, person_id from api.query where pitch_id = $1 limit 1', [pitch.c]))[0];
assert.deepEqual([oq.project_id, oq.project_code, oq.person_id], [U.c, 'P-11-01', null]); n++;
const mainSrc = readFileSync('web/src/main.tsx', 'utf8'), objSrc = readFileSync('web/src/objects.tsx', 'utf8'), unitSrc = readFileSync('web/src/native/unit/DraftPane.tsx', 'utf8');
okn(/\/\^\\\/snapshot\\\/\(\[0-9a-f-\]\{36\}\)\$\//.test(mainSrc) && /r\.snapId\) return <SnapshotPage id=\{r\.snapId\} /.test(readFileSync('web/src/native/registry.tsx', 'utf8')), '#/snapshot/<id> 仍打开阶段稿页');
okn(objSrc.includes("unitHref(s.project_id, 'history')"), '阶段稿页面包屑链到研究单元主页「迭代历史」');
okn(!objSrc.includes('{person_name} 的稿件') && !/s\.person_name|q\.person_name|px\.person_name/.test(objSrc), '阶段稿页、质疑页不再按本人稿件显示');
okn(unitSrc.includes('`#/snapshot/${x.s.id}`') && unitSrc.includes('s.title ?'), '研究单元「迭代历史」同一期多一份时各占一格，写出原来的说明');
okn(!readFileSync('web/src/iterate.tsx', 'utf8').includes('PersonalSnapshotDialog') && !readFileSync('web/src/aldine.tsx', 'utf8').includes('PersonalSnapshotDialog'), '网页上本人稿件的对话框已撤');
okn(!/value="person"/.test(readFileSync('web/src/apply.tsx', 'utf8')), '报告申请对话框不再有本人稿件一项');

// ---------- 五、MCP：旧参数给清楚的报错 ----------
const W = await import('../worker/src/index.ts');
assert.equal(W.PERSONAL_GONE, '本人稿件已并入研究单元，请用研究单元编号'); n++;
for (const o of [{ kind: 'person', project: T10, title: '综述', aldine: 'demoproj01' }, { project: U.a, title: '综述', aldine: 'demoproj01' }]) {
  const r = W.aldineFields((k) => (o[k] == null ? '' : String(o[k])), true);
  assert.deepEqual(r, { error: W.PERSONAL_GONE }); n++;
}
assert.equal(W.aldineFields((k) => ({ project: U.a, aldine: 'demoproj01' })[k] ?? '', true).kind, 'unit'); n++;
okn(!('save_personal_snapshot' in W.RPC) && W.GONE_ACTIONS.save_personal_snapshot === W.PERSONAL_GONE, 'save_personal_snapshot 不在操作清单里，旧调用有去处');
const ald = W.MCP_TOOLS.find((x) => x.name === 'aldine_snapshot');
okn(!('kind' in ald.inputSchema.properties) && !('title' in ald.inputSchema.properties), 'aldine_snapshot 不再有 kind、title');
// 经 MCP 调 call_action：旧的 save_personal_snapshot 报这句话，apply_new 给课题的报数据库的同一句话
await q("select set_config('app.uid', $1, false)", [A]);
const token = W.newToken();
await q("select create_api_token('测试', $1, $2, true, 30)", [await W.sha256hex(token), token.slice(-4)]);
await db.exec('set role app_api');
const run = async (u, text, params) => { await db.query("select set_config('app.uid', $1, false), set_config('app.today', '2026-12-08', false), set_config('app.now', '2026-12-08T10:00:00+08', false)", [u ?? '']); return (await db.query(text, params)).rows; };
let rid = 0;
const tool = async (name, args) => {
  const r = await W.mcp(new Request('https://x/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }) }), run, 'vault', {});
  const c = (await r.json()).result; return { isError: !!c?.isError, text: String(c?.content?.[0]?.text ?? '') };
};
let r = await tool('call_action', { action: 'save_personal_snapshot', args: { topic: T10, title: '综述', link: 'https://demo.feishu.cn/docx/DemoMrgBad06' } });
okn(r.isError && r.text.includes(W.PERSONAL_GONE), `call_action save_personal_snapshot 报错说明去处：${r.text}`);
r = await tool('call_action', { action: 'apply_new', args: { session: S1, topic: T10, title: '综述', link: 'https://demo.feishu.cn/docx/DemoMrgBad07', shared: true } });
okn(r.isError && r.text.includes(W.PERSONAL_GONE), `call_action apply_new 给课题的报错：${r.text}`);
r = await tool('aldine_snapshot', { kind: 'person', project: T10, title: '综述', aldine: 'demoproj01' });
okn(r.isError && r.text.includes(W.PERSONAL_GONE), `aldine_snapshot kind=person 报错：${r.text}`);
await db.exec('reset role');
assert.equal((await q('select count(*)::int c from snapshot where person_id is not null'))[0].c, 0); n++;

// ---------- 六、中止：要搬的找不到研究单元；有没对应的本人稿件 ----------
const w2 = await before0304({ skipUnit: 'P-11-01' });
await raisesDb(/0304：找不到研究单元 P-11-01/, () => w2.db.exec(sql0304));
assert.equal((await w2.q('select count(*)::int c from snapshot where person_id is not null'))[0].c, 4); n++;   // 整个迁移回滚（PGlite 一次 exec 即一个隐式事务）
const w3 = await before0304({ extra: true });
await raisesDb(/0304：还有未对应研究单元的本人稿件/, () => w3.db.exec(sql0304));

console.log(`personal-merge: ${n} assertions passed`);
