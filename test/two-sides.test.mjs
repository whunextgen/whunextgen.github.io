// 科研和后台两个界面（1.20.35；0795）。只用虚构数据。核对：
// 一、成员、课题负责人、秘书、财务岗、人事岗、中心负责人各看到哪一边、哪几项，权限取自数据库；进后台先到哪；
// 二、每个旧地址换到哪（成果、研究目录、总览页），按人分；记住的一边不改变只在一边的地址；
// 三、总览上的数和点进去的列表用同一份算法，行数相等；
// 四、申请投稿：哪些池能申请、一次点到哪、先填什么、审稿资格沿用、错误写在哪一项旁边；
// 五、首页「我提交的」只列本人交的；六、决定按研究、财务、人事分；七、迁移跑两次，两样新东西的权限。
import { PGlite } from '@electric-sql/pglite';
import { build } from '../web/node_modules/esbuild/lib/main.js';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };

// ---------- 载入前端的算法 ----------
const web = fileURLToPath(new URL('../web', import.meta.url));
const contents = `export * as nav from './nav'; export * as stage from './native/research/stage'; export * as fin from './native/finance/numbers'; export * as blocks from './native/decide/blocks';
export * as apply from './native/outcome/applyCore'; export * as arr from './native/outcome/arrText'; export * as sent from './native/home/submitted'; export * as ppl from './native/overview/PeopleHome'; export * as res from './native/overview/ResearchHome';`;
const out = await build({ stdin: { resolveDir: `${web}/src`, loader: 'ts', contents }, bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', alias: { '@': `${web}/src` },
  loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'empty' }, define: { 'import.meta.env.DEV': 'false', 'import.meta.env': '{}' }, logLevel: 'error' });
const none = () => {}, store = { getItem: () => null, setItem: none, removeItem: none };
const fake = { localStorage: store, sessionStorage: store,
  document: { documentElement: { dataset: {}, classList: { add: none, remove: none, toggle: none }, style: { setProperty: none } }, addEventListener: none, removeEventListener: none, querySelector: () => null, createElement: () => ({ style: {}, setAttribute: none, appendChild: none }), createTextNode: none, getElementsByTagName: () => [{ appendChild: none }], head: { appendChild: none } },
  window: { addEventListener: none, removeEventListener: none, matchMedia: () => ({ matches: false, addEventListener: none, removeEventListener: none }), location: { hash: '', origin: '', pathname: '/' }, localStorage: store, sessionStorage: store } };
// 浏览器的几样只在载入时给个空壳；常驻会让 PGlite 当成浏览器
const mod = { exports: {} };
new Function('require', 'module', 'exports', ...Object.keys(fake), out.outputFiles[0].text)(createRequire(`${web}/package.json`), mod, mod.exports, ...Object.values(fake));
const { nav, stage, fin, blocks, apply, arr, sent, ppl, res } = mod.exports;

// ---------- 数据库 ----------
const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), sql = (f) => readFileSync(`supabase/migrations/${f}`, 'utf8');
for (const f of files) await db.exec(sql(f));
const mine = files.find((f) => f.startsWith('0795'));
await db.exec(sql(mine)); ok(true, '0795 跑第二次不出错');
ok(/^-- 指南：(已同步|不涉及)（/m.test(sql(mine)) && !/^\s*(begin|commit|end|rollback)\s*;\s*$/im.test(sql(mine)) && !/concurrently|^\\/im.test(sql(mine)), '迁移的写法能过发布检查');
const q = async (s, p = []) => (await db.query(s, p)).rows;
const as = async (uid, fn) => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false)", [uid]); await db.exec('set role app_api'); try { return await fn(); } finally { await db.exec('reset role'); } };
const user = async (name, role = 'member', rbac = null) => {
  const id = (await q('insert into app_user(name,role) values($1,$2) returning id', [name, role]))[0].id;
  await q("insert into person(name,user_id,status) values($1,$2,'active')", [name, id]);
  if (rbac) await q('insert into rbac_grant (user_id, role_id, from_date) select $1, id, current_date - 1 from rbac_role where code = $2', [id, rbac]);
  return id;
};
const M = await user('虚构成员'), T = await user('虚构课题负责人'), S = await user('虚构秘书', 'member', 'assistant'), F = await user('虚构财务', 'finance'), H = await user('虚构人事', 'member', 'hr'), D = await user('虚构负责人', 'director');
await q("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-S','虚构课题',$1,'big',true,false,'project')", [T]);
const who = {};
for (const [k, id, inTopic] of [['成员', M, false], ['课题负责人', T, true], ['秘书', S, false], ['财务岗', F, false], ['人事岗', H, false], ['中心负责人', D, false]])
  who[k] = { me: (await as(id, () => q('select id, name, role, perms, scoped, has_salary from api.me')))[0], inTopic };

// ---------- 一、谁看到哪一边、哪几项 ----------
const FRONT = [['首页', ['任务']], ['智能体', []], ['研究', ['迭代', '立项']], ['会议', []], ['单据', []]];
const shape = (items) => items.map((i) => [i.label, i.children.map((c) => c.label)]);
const BACK = {
  成员: [], 课题负责人: [],
  秘书: [['研究', ['目录', '投稿', '立项', '宣传']], ['财务', ['预算']]],
  财务岗: [['决定', []], ['研究', ['目录', '立项', '资源']], ['人事', ['名单']], ['财务', ['单据', '预算', '项目', '工资']], ['设置', []]],
  人事岗: [['研究', ['目录']], ['人事', ['名单', '招聘']], ['财务', ['工资']], ['设置', []]],
  中心负责人: [['总览', []], ['决定', []], ['研究', ['目录', '投稿', '立项', '资源', '宣传']], ['人事', ['名单', '招聘']], ['财务', ['单据', '预算', '项目', '工资']], ['设置', []]],
};
const LAND = { 秘书: '/s-research', 财务岗: '/s-finance', 人事岗: '/s-people', 中心负责人: '/s-center' };
for (const [k, { me, inTopic }] of Object.entries(who)) {
  const back = nav.backNav(me, inTopic);
  eq(shape(nav.sideNav(me)), FRONT, `${k}：科研一边`);
  eq(shape(back), BACK[k], `${k}：后台一边`);
  ok(!shape(nav.sideNav(me)).flat(2).some((x) => ['成果', '财务', '人员', '决定', '总览'].includes(x)), `${k}：科研一边没有总览、成果、财务、人员、决定`);
  if (back.length) eq(nav.landing(me, back), LAND[k], `${k}：进后台先到`);
  const found = nav.searchPages(me, inTopic, {}).flatMap((g) => g.pages.map((p) => p[0]));
  ok(['/s-center', '/s-research', '/s-people', '/s-finance'].every((h) => !found.includes(h) || !(nav.sideRoute(h, me, inTopic) ?? nav.financeRoute(h, me, inTopic))), `${k}：搜索里不列打不开的总览`);
  if (k === '成员') ok(!found.some((x) => x.startsWith('/s-')), '成员搜索里没有总览 ' + found.filter((x) => x.startsWith('/s-')));
  for (const it of back) eq(nav.sideRoute(it.href, me, inTopic), null, `${k}：${it.label} 点开就是这一页，不再跳`);
}

// ---------- 二、旧地址 ----------
const U = '11111111-2222-3333-4444-555555555555', A = '66666666-7777-8888-9999-000000000000';
const main = readFileSync('web/src/main.tsx', 'utf8'), at = main.indexOf('export function movedRoute');
const moved = new Function(main.slice(at, main.indexOf('\n}\n', at) + 2).replace('export function movedRoute(route: string): string | null', 'return function (route)'))();
const land = (route, k) => {
  const { me, inTopic } = who[k]; let r = route;
  for (let i = 0; i < 6; i++) { const x = moved(r) ?? nav.budgetRoute(r, me) ?? nav.wageRoute(r, me) ?? nav.financeRoute(r, me, inTopic) ?? nav.sideRoute(r, me, inTopic); if (!x) return r; r = x; }
  return assert.fail(`${route} 跳不完`);
};
const same = (r) => [r, r, r];
const MOVES = [   // [旧地址, 看得到目录的人, 其他人]
  ['/outcome', '/research/all', '/research'], ['/outcome/milestones', '/research/all', '/research'], ['/milestones', '/research/all', '/research'], ['/milestones?kind=accept', '/research/all/accepted', '/research'],
  ['/outcome/milestones?kind=submit', '/research/all/sub', '/research'], [`/outcome/${U}/${A}`, `/unit/${U}/outcome/${A}`, `/unit/${U}/outcome/${A}`], same(`/outcome/arr/${A}`),
  same('/research'), ['/research/mine', '/research', '/research'], ['/research/missing', '/research/all/missing', '/research'], [`/research/${U}`, `/research/all/${U}`, `/unit/${U}`], ['/research/all', '/research/all', '/research'],
  same('/research/apply'), [`/projects/${A}`, `/research/apply/${A}`, `/research/apply/${A}`], ['/select', '/research', '/research'], ['/projects', '/research', '/research'], same('/promotion'), same('/paper-post'), same('/parallel-report'),
];
// 投稿池只在后台（1.20.37）：中心负责人、秘书打开是后台的那一页；财务岗、人事岗和其他人到「研究」。一份申请的地址人人照旧，由页面转到研究单元
for (const [k, w] of Object.entries(who)) for (const r of ['/outcome/arr', '/outcome/arr/p/ICML%202027', '/outcome/arr/p/ARR?step=2']) {
  const duty = nav.navSees(w.me, w.inTopic).seesDuty; eq(land(r, k), duty ? r : '/research', `${k}：${r}`);
  eq([nav.searchPages(w.me, w.inTopic, {}).flatMap((g) => g.pages.map((p) => p[0])).includes('/outcome/arr'), nav.sideOf('/outcome/arr', nav.sideNav(w.me), nav.backNav(w.me, w.inTopic), 'front')], [duty, duty ? 'back' : 'front'], `${k}：搜索里有没有投稿池、在哪一边`);
}
for (const [k, w] of Object.entries(who)) { const dir = nav.navSees(w.me, w.inTopic).seesDir; for (const [from, a, b] of MOVES) eq(land(from, k), dir ? a : b, `${k}：${from}`); }
const OVER = {
  '/resource': { 成员: '/unit/mine/resource', 课题负责人: '/resource', 秘书: '/unit/mine/resource', 财务岗: '/resource', 人事岗: '/unit/mine/resource', 中心负责人: '/resource' },   // 没有资源页的成员到自己单元的「资源」
  '/s-center': { 成员: '/', 课题负责人: '/', 秘书: '/s-research', 财务岗: '/s-finance', 人事岗: '/s-people', 中心负责人: '/s-center' },
  '/s-research': { 成员: '/research', 课题负责人: '/research', 秘书: '/s-research', 财务岗: '/s-research', 人事岗: '/s-research', 中心负责人: '/s-research' },
  '/s-people': { 成员: '/', 课题负责人: '/', 秘书: '/s-research', 财务岗: '/s-people', 人事岗: '/s-people', 中心负责人: '/s-people' },
  '/s-finance': { 成员: '/requests', 课题负责人: '/requests', 秘书: '/requests', 财务岗: '/s-finance', 人事岗: '/requests', 中心负责人: '/s-finance' },
};
for (const [from, by] of Object.entries(OVER)) for (const [k, to] of Object.entries(by)) eq(land(from, k), to, `${k}：${from}`);
// 哪一边：只在一边的地址就是那一边，两边都有的照上次的；没有后台的人总在科研
const side = (k, route, last) => { const { me, inTopic } = who[k], cur = `/${route.split('/')[1]}`; return nav.sideOf(nav.navAt(route, cur), nav.sideNav(me), nav.backNav(me, inTopic), last); };
for (const last of ['front', 'back']) {
  for (const [r, want] of [['/research/all', 'back'], ['/research', 'front'], ['/iterate', 'front'], ['/people', 'back'], [`/unit/${U}`, last], ['/requests', last]]) eq(side('中心负责人', r, last), want, `${r} 在哪一边（上次 ${last}）`);
  eq(side('成员', '/requests', last), 'front', '没有后台的人总在科研');
}

// ---------- 三、总览的数等于列表的行 ----------
const YEAR = 2026, unit = (id, o = {}) => ({ id, code: id, name: `虚构单元${id}`, topic_id: 't', unit_status: 'active', snapshot_in: false, aldine_main: 'x', period_start: '2026-12-21', mine: false, ...o });
const STG = (stage, stage_name, stage_who = null, stage_venue = null, stage_note = null) => ({ stage, stage_name, stage_who, stage_venue, stage_note, rounds: [] });
const units = [unit('a', { snapshot_in: true, ...STG('review', '在审', 'venue', 'ACL ARR 2026-10') }), unit('b', { aldine_main: null, ...STG('writing', '写稿', null, null, 'AAAI 2026-08 未录用') }), unit('c', { snapshot_in: true, aldine_main: null, ...STG('fill', '要补齐', 'applicant', 'ICML 2027') }), unit('d', { unit_status: 'ended', ...STG('accepted', '录用', null, 'ACL 2026') }), unit('e', { unit_status: 'applying', ...STG('applying', '申请中') })];
const subm = (project_id, status, o = {}) => ({ id: `${project_id}${status}`, project_id, relation: 'self', venue: 'ACL ARR', cycle: '2026-10-01', title: '虚构题目', submitted_on: null, status, prev_id: null, mean_overall: null, scale: '5', ...o });
const data = { units, subs: [subm('a', 'review'), subm('b', 'rejected'), subm('d', 'accepted')], ms: [], regs: [], achs: [{ id: 'z', project_id: 'd', title: '虚构题目', venue: 'ACL', year: YEAR, status: 'accepted', accept_on: '2026-05-02', publish_on: null, submission_id: 'daccepted', created_at: '2026-05-02' }] };
const st = stage.yearsOf(data);
for (const [f, rows] of [['all', ['a', 'b', 'c']], ['in', ['a', 'c']], ['unbound', ['b', 'c']], ['review', ['a']], ['todo', ['c']], ['wait', []], ['writing', ['b']], ['accepted', ['d']], ['year', ['d']]]) {
  eq(units.filter((u) => stage.dirMatch(f, u, st(u.id), YEAR)).map((u) => u.id), rows, `目录筛选 ${f}`);
  eq(stage.dirCount(f, units, st, YEAR), rows.length, `数等于行：${f}`); eq(stage.dirFilter(f), f, `地址里认得 ${f}`);
}
eq(['active', 'sub', 'missing', 'xx'].map(stage.dirFilter), ['all', 'review', 'all', 'all'], '旧地址里的筛选照旧认'); eq(units.filter(stage.noDraft).map((u) => u.id), ['b'], '本期未交');
eq(units.map(stage.stageText), ['ACL ARR 2026-10 · 在审', '写稿 · AAAI 2026-08 未录用', 'ICML 2027 · 要补齐', 'ACL 2026 · 录用', '申请中'], '一句状态'); eq(units.map(stage.stageTone), ['doing', 'off', 'wait', 'done', 'doing'], '点的颜色');
const num = res.researchNumbers(data); eq([num.active, num.given, num.review, num.unbound, num.venues], [3, 2, 1, 2, [['ARR', 1]]], '研究总览的数');
const now = '2026-12-30', card = (id, cutoff_date, status = 'active') => ({ card_id: id, status, cutoff_date, cur: '100', actual: '10', commit: '5' });
const cards = [card('1', '2026-12-29'), card('3', '2027-02-28'), card('2', '2026-12-30'), card('4', '2027-03-01'), card('5', '2027-01-05', 'settled')];
eq(fin.validCards(cards, now).map((c) => c.card_id), ['3', '2', '4'], '有效期内：当天还算'); eq(fin.soonCards(cards, now).map((c) => c.card_id), ['2', '3'], '60 天内到期，先到期的在前'); eq(fin.availOf(fin.validCards(cards, now)), 255, '有效期内可用');
const req = (status, o = {}) => ({ id: status, status, step: null, amount: '8', posted_amount: null, posted_on: null, voucher_no: null, ...o });
eq([req('pending', { step: 'check' }), req('pending', { step: 'director' }), req('committed'), req('at_school'), req('posted'), req('returned')].filter(fin.atFinance).map((r) => r.status), ['pending', 'committed', 'at_school'], '等财务办');
eq([req('posted', { posted_on: '2026-12-01' }), req('posted', { posted_on: '2026-11-30' }), req('committed')].filter((r) => fin.postedIn(r, '2026-12')).length, 1, '本月入账'); eq(fin.lastMonths('2027-01-15'), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'], '近 6 个月跨年');
const src = (f) => readFileSync(`web/src/native/${f}`, 'utf8');
for (const [f, xs] of [['finance/Requests.tsx', ['atFinance', 'noVoucher', 'postedIn']], ['finance/Cards.tsx', ['validCards', 'soonCards']], ['people/PeoplePage.tsx', ['joinedIn', 'onRoll']], ['research/ResearchPage.tsx', ['dirMatch']],
  ['overview/CenterHome.tsx', ['atFinance', 'validCards', 'soonCards', 'peopleNumbers', 'researchNumbers']], ['finance/Overview.tsx', ['atFinance', 'noVoucher', 'postedIn', 'validCards', 'soonCards']]]) for (const x of xs) ok(src(f).includes(x), `${f} 用同一份 ${x}`);
const P = (status, o = {}) => ({ id: status, name: '虚构', status, joined_on: '2026-12-03', left_on: null, unassigned: false, units: [], ...o });
const people = { rows: [P('active', { unassigned: true }), P('offroll'), P('onboarding'), P('left'), P('ignored')] }, pn = ppl.peopleNumbers(people, { scope: 'all', rows: [{ status: 'new' }, { status: 'interview' }] });
eq([pn.on, pn.none, pn.joining, pn.cands], [2, 1, 1, 1], '人事总览的数'); eq(people.rows.filter((p) => ppl.joinedIn(p, '2026-12')).length, 3, '本月加入：在岗的和后来离开的，还没入职的不算'); eq(ppl.peopleNumbers(people, { scope: 'self', rows: [] }).cands, null, '看不到招聘的人没有这个数');

// ---------- 四、申请投稿 ----------
const T0 = Date.parse('2026-12-30T12:00:00+08:00');
const pool = (name, o = {}) => ({ name, title: name, venue: name, month: '2027-01-01', live: true, over: false, closed: false, closes_on: null, abstract_at: null, deadline: '2027-01-20T12:00:00Z', ask_eligible: true, rules: { tracks: [], first_cap: null }, ...o });
const P1 = pool('ICML', { deadline: '2027-01-10T12:00:00Z' }), P2 = pool('ARR'), pools = [P2, P1, pool('旧', { deadline: '2026-12-01T12:00:00Z' }), pool('关', { closed: true }), pool('不收', { live: false }), pool('没定时间', { deadline: null })];
eq(apply.openPools(pools, T0).map((c) => c.name), ['ICML', 'ARR'], '还收申请的池，先截止的在前');
eq(apply.applyBy(pool('x', { closes_on: '2027-01-02' })), Date.parse('2027-01-02T23:59:59+08:00'), '申请截止日按北京时间当天结束');
const reg = (o = {}) => ({ id: 'r', cycle: 'ICML', project_id: 'a', status: 'pending', venue: 'ICML', track: null, authors: [], created_at: '2026-12-20T00:00:00Z', can_edit: true, live: true, issues: [], steps: { state: 'wait', can_number: false, can_check: false }, ...o });
const act0 = apply.unitAct([], pools, 'a', T0); eq([act0.kind, act0.pools.map((c) => c.name)], ['apply', ['ICML', 'ARR']], '没申请过：能申请两个');
eq(apply.freePools(pools, [reg()], 'a', T0).map((c) => c.name), ['ARR'], '有在办的申请，那个池不再列'); eq(apply.freePools(pools, [reg({ project_id: 'b' })], 'a', T0).length, 2, '别的单元的申请不影响');
eq(apply.freePools(pools, [reg({ status: 'withdrawn' })], 'a', T0).length, 2, '撤回以后可以再申请');
const number = reg({ status: 'approved', steps: { state: 'number', can_number: true } });
for (const [r, want] of [[reg({ issues: [{ code: 'missing' }] }), 'fill'], [reg({ status: 'returned' }), 'fill'], [number, 'number'], [reg({ status: 'approved', steps: { state: 'todo', can_check: true } }), 'check'], [reg({ status: 'approved', steps: { state: 'sponsor' } }), null], [reg({ status: 'approved', stage: 'unsent', can_send: true, steps: { state: 'done' } }), 'sent'], [reg({ status: 'approved', stage: 'review', steps: { state: 'number', can_number: true } }), null]]) eq(apply.nextOf(r), want, `在办的申请下一步：${want}`);
eq(apply.unitAct([number], pools, 'a', T0).kind, 'number', '在办的申请有要办的，先办它'); eq(apply.unitAct([], [pools[2]], 'a', T0), null, '没有开着的池就没有按钮');
eq([apply.subFirst({ by: 5 }, 9), apply.subFirst({ by: 9 }, 5), apply.subFirst({ by: 9 }, null), apply.subFirst(null, 5)], [true, false, true, false], '页头主按钮：投稿更急时才换');
// 预填
const persons = [{ id: 'p1', name: '虚构甲', user_id: 'u1' }, { id: 'p2', name: '虚构乙', user_id: 'u2' }];
const members = [{ user_id: 'u1', person_id: 'p1', person_name: '虚构甲', user_name: '虚构甲', left_on: null }, { user_id: 'u2', person_id: 'p2', person_name: '虚构乙', user_name: '虚构乙', left_on: null }, { user_id: 'u3', person_id: null, person_name: '虚构丙', user_name: null, left_on: '2026-01-01' }];
const base = { unit: { id: 'a', name: '虚构单元', owner_id: 'u2' }, pool: P1, cycles: pools, regs: [], subs: [], members, people: persons };
let f = apply.prefill(base); eq([f.title, f.authors.map((x) => x.name), f.authors.map((x) => x.eligible), f.track], ['虚构单元', ['虚构乙', '虚构甲'], [null, null], ''], '没有投稿：题目用单元名，作者是负责人加名单里在的人，资格要自己填');
f = apply.prefill({ ...base, subs: [subm('a', 'rejected', { title: '旧题目', cycle: '2026-05-01' }), subm('a', 'review', { title: '新题目' }), subm('a', 'review', { title: '前作', cycle: '2026-12-01', relation: 'prior' }), subm('b', 'review', { title: '别人的', cycle: '2026-12-01' })] });
eq(f.title, '新题目', '题目取本单元最近一篇，前作和别的单元不算');
const past = reg({ status: 'withdrawn', live: false, track: '甲类', authors: [{ person_id: 'p1', name: '虚构甲', joint: true, eligible: true }, { person_id: 'p2', name: '虚构乙', joint: true, eligible: false }] });
f = apply.prefill({ ...base, regs: [past] }); eq([f.authors.map((x) => [x.name, x.eligible, x.joint]), f.track, f.seen], [[['虚构甲', true, false], ['虚构乙', false, false]], '甲类', ['p1', 'p2']], '同一个会申请过：作者按上次的次序，类型和资格照上次，并标明');
eq(apply.prefill({ ...base, pool: P2, regs: [past] }).seen, [], '资格只在同一个会、同一年沿用'); eq(apply.prefill({ ...base, regs: [past], pool: { ...P1, rules: { tracks: ['乙类'], first_cap: null } } }).track, '', '名单里没有的类型不预填');
for (const [m, k] of [['请填写稿件题目', 'title'], ['请选方向', 'track'], ['请写明联系人', 'contact'], ['说不清的错误', null]]) eq(apply.errorField(m), k, `「${m}」写在 ${k ?? '表头'}`);
eq([arr.trackName('ICML'), arr.trackName('ACL ARR')], ['投稿类型', '方向'], '方向的叫法按投稿池');

// ---------- 五、我提交的 ----------
const mk = (o) => sent.mySubmitted({ me: { id: 'u1', name: '虚构甲' }, regs: [], uapps: [], reqs: [], petty: [], res: [], dec: [], projects: [{ id: 'a', owner_id: 'u1', layer: 'paper' }], ...o }, T0);
const rq = (o) => ({ id: 'q', title: '虚构采购', amount: '12', status: 'committed', step: null, requested_by: 'u1', created_at: '2026-12-01T00:00:00Z', posted_on: null, ...o });
eq(mk({ reqs: [rq({}), rq({ id: 'q2', requested_by: 'u2' }), rq({ id: 'q3', status: 'posted', posted_on: '2026-10-01', created_at: '2026-09-01T00:00:00Z' }), rq({ id: 'q4', status: 'posted', posted_on: '2026-12-20', created_at: '2026-12-10T00:00:00Z' })] }).map((s) => [s.key, s.done]), [['req:q4', true], ['req:q', false]], '只列本人的；办完的留 30 天；新的在前');
const dec = (id, kind, isMine = true) => ({ id, kind, ref_id: id, title: '虚构提议', status: 'open', mine: isMine, created_at: '2026-12-02', decided_at: null });
eq(mk({ dec: [dec('d', 'proposal'), dec('d2', 'arr_register'), dec('d3', 'unit'), dec('d4', 'proposal', false)] }).map((s) => s.key), ['dec:d'], '投稿和立项的决定不重复列，别人的不列');
eq(mk({}), [], '没有交过的，这一块不出现');

// ---------- 六、决定按哪一块分 ----------
const def = (await q("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'center_decision_kind_check'"))[0].d, kinds = [...def.matchAll(/'(\w+)'/g)].map((x) => x[1]);
eq(Object.fromEntries(kinds.map((k) => [k, blocks.blockOf(k)])), { unit: 'research', tier: 'finance', fixed_change: 'finance', period_report: 'research', project_end: 'research', trial_appeal: 'people', admission: 'people', term_review: 'people', removal: 'people', assist_removal: 'people', post_removal: 'people', proposal: 'research', card_settle: 'finance', arr_register: 'research' }, '每一类决定都分到一块');
eq(blocks.byBlock([{ kind: 'tier' }, { kind: 'unit' }]).map((g) => g.label), ['研究', '财务'], '空的块不出现，次序固定');

// ---------- 七、0795 ----------
const pr = async (code) => (await q("insert into project(code,name,owner_id,layer,active,proposed,kind,parent_id) select $1,$1,$2,'paper',true,false,'project',id from project where code='DEMO-S' returning id", [code, T]))[0].id;
const x1 = await pr('DEMO-S-1'), x2 = await pr('DEMO-S-2');
await db.exec('set session_replication_role = replica');
for (const [p, d, s] of [[x1, '2026-12-07', 1], [x2, '2026-12-07', 1], [x1, '2026-12-21', 2]]) await q("insert into snapshot(project_id, period_start, seq, link, submitted_by) values($1,$2,$4,'https://example.org/demo',$3)", [p, d, T, s]);
await db.exec('set session_replication_role = default');
eq(await as(M, () => q('select period_start::text p, n from api.draft_period order by 1')), [{ p: '2026-12-07', n: 2 }, { p: '2026-12-21', n: 1 }], '每期交了几个研究单元');
eq((await as('', () => q('select * from api.draft_period'))).length, 0, '没登录的读不到');
const watched = (uid, list) => as(uid, async () => (await q('select arr_watched(null, $1::jsonb) w', [JSON.stringify(list)]))[0].w);
eq(await watched(M, [{ person_id: null, name: '虚构路人' }]), null, '不占名额的作者名单返回空');
await assert.rejects(() => watched('', []), /请先登录/); n++;
// 名额要盯的作者在名单里：返回名字，前端写「占谁的名额」；认法和 register_arr 一样
const pid = (await q("insert into person(name,status) values('虚构名额作者','active') returning id"))[0].id;
const PN = (await as(D, () => q("select save_arr_pool(null, $1::jsonb, 'ICML') v", [JSON.stringify({ caps: [{ person_id: pid, cap: 2 }] })])))[0].v;
const w2 = (list) => as(M, async () => (await q('select arr_watched($1, $2::jsonb) w', [PN, JSON.stringify(list)]))[0].w);
eq([await w2([{ person_id: pid, name: 'x' }]), await w2([{ person_id: null, name: ' 虚构名额作者 ' }]), await w2([{ person_id: null, name: '虚构路人' }])], ['虚构名额作者', '虚构名额作者', null], '按编号或名字认出要盯的作者');
const wk = readFileSync('worker/src/index.ts', 'utf8'); ok(wk.includes("'draft_period'") && /arr_watched: \[\['pool', 'text'\], \['authors', 'jsonb'\]\]/.test(wk), '接口里登记了新视图和新动作');
console.log(`two-sides：${n} 项断言全部通过`);
process.exit(0);   // 渲染页面时留下的定时器不等
