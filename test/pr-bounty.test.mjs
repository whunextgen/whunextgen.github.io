// PR 悬赏、任务发币数额、研究单元推进与写稿两项奖励（0697）。只用虚构人员、虚构 GitHub 账号
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const files = readdirSync('supabase/migrations').sort();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
// 上线前已经合并的 PR：跑到 0696 时先放一条
for (const f of files) {
  if (f.startsWith('0697')) await q("insert into gh_pr (number, title, author, state, merged_at) values (900, '上线前合并的 PR', 'fake-author', 'closed', now() + interval '5 minutes')");
  await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
}
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid || '']); await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); } catch (e) { assert.match(e.message, re); n++; return; } assert.fail(`没有报错：${re}`); };
const at = (s) => q("select set_config('app.now', $1, false), set_config('app.today', $2, false)", [`${s}+08`, s.slice(0, 10)]);
const user = async (name, role = 'member') => {
  const id = (await one("insert into app_user(name, role, feishu_open_id) values($1, $2, 'demo-open-' || md5($1)) returning id", [name, role])).id;
  await q("insert into person(name, user_id, status) values($1, $2, 'active')", [name, id]);
  return id;
};
const gh = (u, login, id = null) => q("insert into github_account (user_id, login, gh_id, confirmed_at) values ($1, $2, $3, now())", [u, login, id]);
let dn = 0;
const pr = (number, author, by, x = {}) => call(null, 'select assist_github_event($1, $2, $3::jsonb) v', [`b-${++dn}`, 'pull_request', JSON.stringify({
  kind: 'pr', action: 'closed', number, title: `示例 PR ${number}`, url: `https://github.com/example/repo/pull/${number}`, branch: 'x', author, author_id: null, draft: false, state: 'closed', merged: true, merged_at: '2026-12-22T02:00:00Z', merged_by: by, merged_by_id: null, ...x })]);
const tier = (uid, number, t, note = null) => call(uid, 'select pr_tier_set($1, $2, $3) v', [number, t, note]).then((r) => Number(r[0].v));
const sum = async (u, like = '%') => Number((await one('select coalesce(sum(amount), 0) s from coin_task_award where user_id = $1 and code like $2', [u, like])).s);

// ---------- 一、数额 ----------
const amt = Object.fromEntries((await q('select code, amount, streak, uncapped from coin_task_rule')).map((r) => [r.code, r]));
eq(['pr_small', 'pr_mid', 'pr_large', 'attend', 'motion', 'course_attend', 'vote', 'second', 'snapshot', 'oral', 'poster', 'review_adopted', 'submission', 'unit_ontime', 'unit_progress', 'writing', 'biweekly', 'issue_ontime', 'issue_late'].map((c) => Number(amt[c].amount)),
  [10, 30, 80, 2, 5, 3, 2, 2, 50, 100, 50, 30, 50, 200, 150, 40, 10, 20, 10], '各规则数额');
eq([amt.s_attend.streak, amt.s_snapshot.streak, amt.s_biweekly.streak], [{ 3: 5, 6: 15, 12: 40 }, { 3: 60, 6: 150 }, { 3: 20, 6: 50, 12: 120 }], '连续奖励');
eq(Object.keys(amt).filter((c) => amt[c].uncapped).sort(), ['pr_large', 'pr_mid', 'pr_small'], '只有 PR 悬赏不占上限');

// ---------- 二、定档 ----------
await q("update path_param set value = to_jsonb('2026-12-21T00:00:00+08'::timestamptz) where key = 'pr_bounty_from'");
await at('2026-12-22 10:00:00');
const D = await user('虚构中心负责人', 'director'), D2 = await user('虚构另一位负责人', 'director'), W = await user('虚构作者'), G = await user('虚构合并人'), O = await user('虚构旁人'), F = await user('虚构财务岗', 'finance'), N = await user('虚构未登记');
await gh(W, 'fake-author', 11); await gh(G, 'fake-merger', 22); await gh(D, 'fake-director', 33);

await pr(1, 'fake-author', 'fake-merger');
eq(await sum(W), 0, '合并后先待定档，不自动发');
await raises(/不能给自己的 PR 定档/, () => tier(W, 1, 'large'));
await raises(/由中心负责人或这个 PR 的合并人定档/, () => tier(O, 1, 'small'));
await raises(/由中心负责人或这个 PR 的合并人定档/, () => tier(F, 1, 'small'));   // 有 people.manage 没有 task.assign
await raises(/请选定/, () => tier(G, 1, 'huge'));
eq((await call(O, 'select * from api.pr_bounty')).length, 0, '旁人看不到待定档');
eq((await call(W, 'select number, mine, can_tier, tier from api.pr_bounty')), [{ number: 1, mine: true, can_tier: false, tier: null }], '作者看到自己的，不能定');
eq((await call(G, 'select number, mine, can_tier, author_name, has_account from api.pr_bounty')), [{ number: 1, mine: false, can_tier: true, author_name: null, has_account: true }], '合并人能定；看不到账号对应的成员姓名');
eq(await tier(G, 1, 'mid', '说明'), 30, '合并人定中档');
eq(await one("select code, amount::int a, note, source_key from coin_task_award where user_id = $1", [W]), { code: 'pr_mid', a: 30, note: 'PR #1 合并，定为中档：示例 PR 1', source_key: 'pr:1' }, '写明 PR 编号和档位');
eq(await one("select amount::int a, remain::int r, kind, expires_on::text e from coin_ledger where user_id = $1", [W]), { a: 30, r: 30, kind: 'task', e: '2027-01-31' }, '名义币季末作废');
// 重复：再定、换档、再来一次合并事件、再跑发币
await raises(/已经定过档/, () => tier(G, 1, 'mid'));
await raises(/已经定过档/, () => tier(D, 1, 'large'));
await raises(/已经定过档/, () => tier(D, 1, 'none'));
await pr(1, 'fake-author', 'fake-merger');
await call(null, 'select coin_tick()'); await call(null, 'select coin_tick()');
eq(await sum(W, 'pr_%'), 30, '每个 PR 只发一次');

// 自己合并自己的：合并人不能定；中心负责人或有任务指派权限的人定
await pr(2, 'fake-merger', 'fake-merger');
await raises(/不能给自己的 PR 定档/, () => tier(G, 2, 'small'));
await raises(/由中心负责人或这个 PR 的合并人定档/, () => tier(O, 2, 'small'));
await q("insert into rbac_role (code, name) values ('demo_assign', '虚构指派岗') on conflict do nothing");
const role = (await one("select id from rbac_role where code = 'demo_assign'")).id;
await q("insert into rbac_role_perm (role_id, perm) values ($1, 'task.assign')", [role]);
await q("insert into rbac_grant (user_id, role_id, from_date) values ($1, $2, '2026-12-01')", [O, role]);
eq(await tier(O, 2, 'small'), 10, '有任务指派权限的人定');
await pr(3, 'fake-author', 'fake-merger');
await raises(/由中心负责人或这个 PR 的合并人定档/, () => tier(O, 3, 'small'));   // 合并人不是作者时，任务指派权限不够
// 中心负责人也不能给自己的定
await pr(4, 'fake-director', 'fake-director');
await raises(/不能给自己的 PR 定档/, () => tier(D, 4, 'large'));
eq(await tier(D2, 4, 'large'), 80, '另一位中心负责人定');
// 登录名改过的按编号认人：旧名被别人用了也不算他的
await pr(5, 'fake-author', 'fake-merger', { author_id: '99' });
eq((await call(D2, 'select has_account from api.pr_bounty where number = 5'))[0].has_account, false, '编号对不上：不算有账号');

// ---------- 三、没有账号不发，确认后补定；不计可改定 ----------
await pr(6, 'fake-newcomer', 'fake-merger');
await raises(/还没有已确认的 GitHub 账号/, () => tier(G, 6, 'large'));
eq((await call(G, 'select tier, has_account from api.pr_bounty where number = 6'))[0], { tier: null, has_account: false }, '保留待定档');
await call(N, "select set_github_login('fake-newcomer')");
await raises(/不能给自己的 PR 定档/, () => tier(N, 6, 'large'));
await raises(/还没有已确认的 GitHub 账号/, () => tier(G, 6, 'large'));   // 登记了还没确认
await call(F, 'select confirm_github_login($1, true)', [N]);
eq(await tier(G, 6, 'none'), 0, '不计：不发');
eq(await tier(G, 6, 'large'), 80, '不计之后可以改定');
eq((await one('select count(*)::int c from assist_post')).c, 0, '登记账号不进助理岗名单');
eq((await q('select * from feedback_pool()')).length, 0, '也不进议题轮转');
eq((await call(D2, "select count(*)::int c from api.assist_board"))[0].c, 0, '轮转看板不列只登记了账号的人');

// ---------- 四、起算之前合并的不发 ----------
await pr(7, 'fake-author', 'fake-merger', { merged_at: '2026-12-20T10:00:00Z' });
await raises(/起算之前合并/, () => tier(D2, 7, 'large'));
await pr(8, 'fake-author', 'fake-merger', { action: 'edited', merged_at: null });   // 旧 PR 改标题，没带合并时刻：不当作刚合并
await raises(/还没有合并/, () => tier(D2, 8, 'large'));
await raises(/起算之前合并/, () => tier(D2, 900, 'large'));
await q("update path_param set value = to_jsonb('2026-01-01T00:00:00+08'::timestamptz) where key = 'pr_bounty_from'");
await raises(/起算之前合并/, () => tier(D2, 900, 'large'));   // 把起算改早，上线前合并的也不发
eq((await call(D2, 'select count(*)::int c from api.pr_bounty where number in (8, 900)'))[0].c, 0, '也不列出来');
await q("update path_param set value = to_jsonb('2026-12-21T00:00:00+08'::timestamptz) where key = 'pr_bounty_from'");
// 没有登录、不在册的
await raises(/请先登录/, () => tier(null, 3, 'small'));
await q('update app_user set active = false where id = $1', [W]);
await raises(/不在册/, () => tier(G, 3, 'small'));
eq((await one('select tier from gh_pr where number = 3')).tier, null, '没发成的仍待定档');
await q('update app_user set active = true where id = $1', [W]);

// ---------- 五、不占每人每季上限 ----------
await q("insert into coin_task_award (user_id, code, source_key, amount, q_start) values ($1, 'organize', 'demo-fill', 2990, '2026-11-01')", [W]);
eq(await tier(G, 3, 'large'), 80, '上限只剩 10 时照发全额');
eq(Number((await one("select coin_task_give($1, 'attend', 'demo-1', 2) v", [W])).v), 2, 'PR 的币不挤占别的奖励');
eq(Number((await one("select coin_task_give($1, 'oral', 'demo-2', 100) v", [W])).v), 8, '别的奖励仍按 3,000 封顶');
await pr(9, 'fake-author', 'fake-merger');
eq(await tier(G, 9, 'small'), 10, '到顶以后 PR 照发');

// ---------- 六、数额只影响以后：已发的不补、连续奖励不重发 ----------
await q("insert into coin_task_award (user_id, code, source_key, amount, q_start) values ($1, 's_snapshot', '0:3', 20, '2026-11-01')", [O]);
await q("select coin_streak_give($1, 's_snapshot', '{0,1,2}')", [O]);
eq(await sum(O, 's_snapshot'), 20, '节点已发过：不补差、不重发');
await q("select coin_streak_give($1, 's_snapshot', '{0,1,2,3,4,5}')", [O]);
eq(await sum(O, 's_snapshot'), 170, '下一个节点按新数额');

// ---------- 七、研究单元推进：平分，一期结束后结一次 ----------
eq((await one("select (value #>> '{}')::date = token_period((value #>> '{}')::date) v from path_param where key = 'iter_coin_from'")).v, true, '默认是某一期的第一天');
await q("update path_param set value = to_jsonb('2026-12-21'::date) where key = 'iter_coin_from'");
const A = await user('虚构写稿甲'), B = await user('虚构写稿乙'), C = await user('虚构写稿丙');
const T = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMOBT','虚构课题',$1,'big',true,false,'project') returning id", [D2])).id;
const unit = async (code) => (await one("insert into project(code,name,owner_id,layer,active,proposed,kind,checked_at,created_at,aldine_project_id,parent_id) values($1,$1,$2,'paper',true,false,'project','2026-11-01','2026-11-01',lower($1),$3) returning id", [code, A, T])).id;
const U1 = await unit('DEMOB1'), U2 = await unit('DEMOB2'), U3 = await unit('DEMOB3');
let h = 0;
const commit = (u, when, who) => q("insert into aldine_commit_seen(unit_id,hash,aldine,committed_at,author,user_id) values($1,$2,'demo',$3,'署名',$4)", [u, (++h).toString(16).padStart(40, 'd'), `${when}+08`, who]);
const bw = (u, per) => q("insert into biweekly_report(project_id,period_start,stage,question,done,changed_judgment,division,next_plan,submitted_by) values($1,$2,'idea','问','做','变','分','下',$3)", [u, per, A]);
for (const u of [U1, U3]) await bw(u, '2026-12-21');
await bw(U1, '2026-12-07'); await commit(U1, '2026-12-08 10:00', A);            // 起算之前的一期
await commit(U1, '2026-12-22 10:00', A); await commit(U1, '2026-12-22 20:00', A); await commit(U1, '2026-12-23 10:00', B); await commit(U1, '2026-12-23 11:00', null);
await commit(U2, '2026-12-22 10:00', C);                                       // 没登双周表：没推进齐
await commit(U3, '2026-12-22 10:00', null);                                    // 对不上人：没人可发
await at('2026-12-30 10:00:00'); await call(null, 'select coin_tick()');
eq(await sum(A, 'unit_progress'), 0, '这一期还没结束');
await at('2027-01-04 10:00:00'); await call(null, 'select coin_tick()');
eq(await sum(A, 'unit_progress'), 0, '刚结束的头一天不结，等末日的提交读进来');
await at('2027-01-05 01:00:00'); await call(null, 'select coin_tick()');
eq([await sum(A, 'unit_progress'), await sum(B, 'unit_progress'), await sum(C, 'unit_progress')], [75, 75, 0], '两人平分 150；没推进齐的不发');
eq((await call(A, "select project_name from api.coin_task_award where code = 'unit_progress'")), [{ project_name: 'DEMOB1' }], '记到研究单元');
// 之后有人认领署名：不重分；U3 还没结过，认领后补上
await q('update aldine_commit_seen set user_id = $1 where user_id is null', [C]);
await call(null, 'select coin_tick()'); await call(null, 'select coin_tick()');
eq([await sum(A, 'unit_progress'), await sum(B, 'unit_progress'), await sum(C, 'unit_progress')], [75, 75, 150], '结过的不重分，没结过的补结一次');

// ---------- 八、写稿：一期里至少 3 个不同的北京时间日期 ----------
eq([await sum(A, 'writing'), await sum(B, 'writing'), await sum(C, 'writing')], [0, 0, 0], '不满 3 天不发');
await at('2027-01-06 12:00:00');
await commit(U1, '2027-01-04 00:30', B); await commit(U1, '2027-01-04 23:30', B); await commit(U1, '2027-01-05 08:00', B); await call(null, 'select coin_tick()');
eq(await sum(B, 'writing'), 0, '同一天几次算一天；上一期的不并进来');
await commit(U2, '2027-01-06 08:00', B); await call(null, 'select coin_tick()'); await call(null, 'select coin_tick()');
eq(await sum(B, 'writing'), 40, '跨研究单元合计满 3 天，发一次');
await commit(U2, '2027-01-07 08:00', B); await commit(U2, '2027-01-08 08:00', B); await commit(U2, '2027-01-09 08:00', B); await call(null, 'select coin_tick()');
eq(await sum(B, 'writing'), 40, '一期只发一次');
// ---------- 九、合写的人（0711）：写稿、推进平分都算；同一人在一次提交里两个署名只算一份 ----------
{
  await at('2027-01-20 12:00:00');
  const E = await user('虚构合写甲'), F = await user('虚构合写乙'), G = await user('虚构合写丙');
  const U4 = await unit('DEMOB4');
  await q("insert into project_member(project_id,user_id,joined_on) values($1,$2,'2026-10-01'),($1,$3,'2026-10-01'),($1,$4,'2026-10-01')", [U4, E, F, G]);
  await q("update person set aldine_names = '{乙的别名}' where user_id = $1", [F]);
  const cs = ['04', '05', '06'].map((d) => ({ hash: (++h).toString(16).padStart(40, 'd'), date: `2027-01-${d}T03:00:00Z`, author: '虚构合写甲', people: d === '06' ? ['虚构合写甲', '虚构合写乙', '虚构合写丙'] : ['虚构合写甲', '虚构合写乙', '乙的别名'] }));
  const put = () => call(null, "select aldine_watch_save($1,'demob4',$2::jsonb,null)", [U4, JSON.stringify(cs)]);
  await put(); await call(null, 'select coin_tick()'); await put(); await call(null, 'select coin_tick()');
  eq([await sum(E, 'writing'), await sum(F, 'writing'), await sum(G, 'writing')], [40, 40, 0], '合写满 3 天的也发，只发一次');
  eq([await sum(E, 'unit_progress'), await sum(F, 'unit_progress'), await sum(G, 'unit_progress')], [50, 50, 50], '推进奖励三人平分，两个署名不多分');
}
await raises(/permission denied|不能执行/, () => call(A, 'select iter_coin_tick()'));
await raises(/permission denied/, () => call(A, 'select * from gh_pr'));
console.log(`PR 悬赏与任务发币 ${n} 项通过`);
