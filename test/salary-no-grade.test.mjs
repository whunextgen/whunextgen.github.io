// 0690 工资表收没有职级的人（#387），编了多少人提交多少人（反馈 #100110）。只用虚构人员和金额。
// 一、没有职级：金额和原因必填，三步走完后私信和工资条带原因，本人只看自己已确认的；
// 二、改了 18 人的职级、草稿仍是 10 人：没列入的 8 人写明是谁、为什么；定职级同时列入草稿后，提交就是 18 人；
// 三、一次列入多人是一个事务，重试不卡住；
// 四、工资页：改完名单再点「提交确认」，窗口里是最新的人数；只有劳务的人、没列入的人都写明。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
const db = new PGlite({ parsers: { 1082: (x) => x } });
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, seq = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ok = (x, m) => { assert.ok(x, m); n++; };
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, `demo_${++seq}`])).id;
const person = async (name, uid = null, status = 'active') => (await one("insert into person(name,user_id,kind,status) values($1,$2,'ra',$3) returning id", [name, uid, status])).id;
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.today','2026-12-20',false)", [uid || '']); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); } };
const raises = async (re, uid, sql, p = []) => { let e = null; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `应当报错：${re}`); assert.match(e.message, re); n++; };
const lastMsg = async (uid) => (await one('select payload from feishu_outbox where user_id=$1 order by id desc limit 1', [uid]))?.payload?.text ?? '';
const leftOut = (m) => as(F, 'select person_name, why, in_prev from api.salary_left_out where month=$1 order by person_name', [m]);
const mon = (m) => as(F, 'select * from api.salary_month where month=$1', [m]).then((r) => r[0]);
const through = async (m) => { await as(F, 'select submit_salary_month($1)', [m]); await as(D, 'select director_decide_salary_month($1,true,null)', [m]); await as(F, 'select confirm_salary_month($1)', [m]); };

const F = await user('虚构财务', 'finance'), D = await user('虚构负责人', 'director'), U1 = await user('虚构学生甲'), U2 = await user('虚构学生乙');
const p1 = await person('虚构学生甲', U1), p2 = await person('虚构学生乙', U2);
const g = (await as(F, "select save_pay_grade(null,'research','九级',100,true) v"))[0].v;
const g2 = (await as(F, "select save_pay_grade(null,'research','八级',200,true) v"))[0].v;

// ---------- 一、没有职级 ----------
await as(F, 'select set_person_grade($1,$2)', [p2, g]);
await as(F, "select open_salary_month('2026-11-01',false)");
const add = "select add_salary_line('2026-11-01',$1,'in',$2,$3) v";
await raises(/还没有定职级.*请填写本月金额和发放原因/, F, add, [p1, null, null]);
await raises(/请填写本月金额和发放原因/, F, add, [p1, 300, '  ']);
await raises(/请填写本月金额和发放原因/, F, add, [p1, null, '虚构：数据标注']);
await raises(/要大于 0/, F, add, [p1, 0, '虚构：数据标注']);
await raises(/不超过 200 个字/, F, add, [p1, 300, '虚'.repeat(201)]);
await raises(/需要权限/, U1, add, [p1, 300, '虚构']);
const l1 = (await as(F, add, [p1, 300, '虚构：数据标注']))[0].v;
await raises(/发放原因/, F, 'select set_salary_amount($1,350,null)', [l1]);
await raises(/要大于 0/, F, "select set_salary_amount($1,0,'虚构')", [l1]);
await as(F, "select set_salary_amount($1,350,'虚构：数据标注 7 天')", [l1]);
await as(F, "select add_salary_line('2026-11-01',$1,'in')", [p2]);   // 有职级的照旧自动取，不用写
eq((await as(F, "select person_name, grade_label, base::int, amount::int, adjust_note from api.salary_line order by person_name")), [
  { person_name: '虚构学生乙', grade_label: '研究 九级', base: 100, amount: 100, adjust_note: null }, { person_name: '虚构学生甲', grade_label: null, base: 0, amount: 350, adjust_note: '虚构：数据标注 7 天' }]);
eq((await as(U1, 'select 1 from api.salary_line')).length, 0, '草稿时本人看不到');
await as(F, "select submit_salary_month('2026-11-01')");
ok(/2026-11 工资表 2 人，合计 450\.00 元/.test(await lastMsg(D)), '提交私信写明人数和合计');
await as(D, "select director_decide_salary_month('2026-11-01',true,null)");
eq((await as(U1, 'select 1 from api.salary_line')).length, 0, '支出确认前本人看不到');
await as(F, "select confirm_salary_month('2026-11-01')");
ok((await lastMsg(U1)).includes('实发 350.00 元（虚构：数据标注 7 天）'), '私信写明发放原因');
ok(/实发 100\.00 元，可在/.test(await lastMsg(U2)), '没有调整的不带原因');
eq((await as(U1, 'select person_name, amount::int, adjust_note from api.salary_line')), [{ person_name: '虚构学生甲', amount: 350, adjust_note: '虚构：数据标注 7 天' }], '本人只看自己的');
eq((await as(U1, 'select 1 from api.salary_left_out')).length, 0, '没有工资权限的人看不到谁没列入');
eq((await leftOut('2026-11-01')).length, 0, '已确认的月份不列');

// ---------- 二、改了 18 人，草稿只有 10 人 ----------
await as(F, "select unconfirm_salary_month('2026-11-01','虚构：重来')"); await as(F, "select delete_salary_month('2026-11-01')");
await q('update person set pay_grade_id=null');
await q("update person set status='left', left_on='2026-10-01' where id = any($1)", [[p1, p2]]);
const P = [];
for (let i = 1; i <= 18; i++) P.push(await person(`虚构成员${String(i).padStart(2, '0')}`));
for (const x of P.slice(0, 10)) await as(F, 'select set_person_grade($1,$2)', [x, g]);
await as(F, "select open_salary_month('2026-11-01',false)");
eq((await as(F, "select add_salary_lines('2026-11-01',$1,'in') v", [P.slice(0, 10)]))[0].v, 10);
await as(F, "select add_salary_line('2026-11-01',$1,'out',50,'虚构：临时劳务')", [P[17]]);
await through('2026-11-01');
await as(F, "select open_salary_month('2026-12-01',true)");
// 沿用名单：上一张里没有职级的不带过来，但写明是谁
ok((await leftOut('2026-12-01')).some((x) => x.person_name === '虚构成员18' && x.why === 'no_grade' && x.in_prev), '上一张有、没有职级的列出来');
// 只改人员档案（原来页面的做法）：18 人都有职级，表里仍是 10 人；没列入的 8 人写明
for (const x of P) await as(F, 'select set_person_grade($1,$2)', [x, g2]);
let m = await mon('2026-12-01');
eq([m.people, Number(m.total)], [10, 1000], '复现：改了 18 人，草稿仍是 10 人、金额还是旧职级');
let left = await leftOut('2026-12-01');
eq([left.length, new Set(left.map((x) => x.why)).size, left[0].why], [8, 1, 'ready'], '没列入的 8 人都是「已定职级，还没列入」');
// 定职级同时改草稿：不在表里的列入，在表里的改基本工资；手工改过的实发保留
const adj = (await one("select id from salary_line where month='2026-12-01' and person_id=$1", [P[0]])).id;
await as(F, "select set_salary_amount($1,150,'虚构：半月')", [adj]);
for (const x of P) await as(F, "select set_person_grade($1,$2,'2026-12-01','in')", [x, g2]);
m = await mon('2026-12-01');
eq([m.people, Number(m.total)], [18, 17 * 200 + 150], '改了 18 人，草稿就是 18 人');
eq((await one('select base::int, amount::int, adjust_note from salary_line where id=$1', [adj])), { base: 200, amount: 150, adjust_note: '虚构：半月' });
eq((await leftOut('2026-12-01')).length, 0);
await as(F, "select submit_salary_month('2026-12-01')");
ok(/2026-12 工资表 18 人，合计 3,550\.00 元/.test(await lastMsg(D)), '提交就是 18 人');
await raises(/已提交中心负责人确认/, F, "select set_person_grade($1,$2,'2026-12-01','in')", [P[0], g]);
eq((await one('select pay_grade_id v from person where id=$1', [P[0]])).v, g2, '草稿改不了时，人员档案也不改');
// 没有职级、后来定了职级的：基本工资补上，手填的金额和原因保留
await as(D, "select director_decide_salary_month('2026-12-01',false,'虚构：退回')");

// ---------- 三、一次列入多人 ----------
await as(F, "select remove_salary_line(id) from api.salary_line where month='2026-12-01'");
await raises(/不在岗/, F, "select add_salary_lines('2026-12-01',$1,'in')", [[...P, p1]]);
eq((await mon('2026-12-01')).people, 0, '有一位列不进，整批不列入，不会只进前几位');
eq((await as(F, "select add_salary_lines('2026-12-01',$1,'in') v", [P.slice(0, 10)]))[0].v, 10);
eq((await as(F, "select add_salary_lines('2026-12-01',$1,'in') v", [[...P, P[0]]]))[0].v, 8, '已在表里的跳过，再点一次把剩下的补齐');
await raises(/至少勾选一人/, F, "select add_salary_lines('2026-12-01','{}','in')");
await raises(/需要权限/, U1, "select add_salary_lines('2026-12-01',$1,'in')", [P]);
// 职级停用的，写明原因；支出确认时移出已离开的人，告诉财务岗和中心负责人
await as(F, "select remove_salary_line(id) from api.salary_line where month='2026-12-01' and person_name in ('虚构成员17','虚构成员16')");
await as(F, 'select set_person_grade($1,$2)', [P[16], g]); await as(F, "select save_pay_grade($1,'research','九级',100,false)", [g]);
eq((await leftOut('2026-12-01')).map((x) => [x.person_name, x.why]), [['虚构成员16', 'ready'], ['虚构成员17', 'grade_off']]);
await as(F, "select submit_salary_month('2026-12-01')"); await as(D, "select director_decide_salary_month('2026-12-01',true,null)");
await q("update person set status='left', left_on='2026-11-15' where id=$1", [P[1]]);
await as(F, "select confirm_salary_month('2026-12-01')");
for (const u of [F, D]) ok(/移出了已离开的人：虚构成员02/.test(await lastMsg(u)), '移出了谁写明');

// ---------- 四、工资页 ----------
const wreq = createRequire(new URL('../web/package.json', import.meta.url));
const esbuild = wreq('esbuild'), React = wreq('react'), { renderToStaticMarkup } = wreq('react-dom/server');
const SRC = path.resolve('web/src');
let FIX = {}, CALLS = [];
globalThis.__sal = { useViews: (spec) => ({ data: Object.fromEntries(Object.entries(spec).map(([k, [v]]) => [k, FIX[v] ?? []])), reload: () => {} }), rpc: async (fn, a) => { CALLS.push([fn, a]); return null; } };
// 只把取数换成虚构数据；fake 里另给要替换的模块
const bundle = async (fake = {}) => {
  const r = await esbuild.build({ stdin: { contents: "export { FinSalary, FinPayslip } from './native/finance/Salary'", resolveDir: SRC, loader: 'ts' }, bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', define: { __APP_VERSION__: '"0"' }, logLevel: 'silent',
    plugins: [{ name: 'fake', setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.kind === 'entry-point') return;
        if (/\/api$/.test(a.path)) return { path: 'api', namespace: 'fake' };
        if (fake[a.path]) return { path: a.path, namespace: 'fake' };
        if (/\.css$/.test(a.path)) return { path: a.path, namespace: 'fake' };
        if (a.path.startsWith('@/')) { const base = path.join(SRC, a.path.slice(2)); return { path: ['.tsx', '.ts', '/index.tsx', '/index.ts'].map((e) => base + e).find(existsSync) }; }
        if (!a.path.startsWith('.') && !path.isAbsolute(a.path)) return { path: a.path, external: true };
      });
      b.onLoad({ filter: /.*/, namespace: 'fake' }, (a) => ({ loader: 'js', contents: a.path === 'api' ? 'module.exports = new Proxy(globalThis.__sal, { get: (t, k) => k in t ? t[k] : () => null })' : fake[a.path] ?? '' }));
    } }] });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', r.outputFiles[0].text)((x) => wreq(x), mod, mod.exports);
  return mod.exports;
};
const month = (people, total, extra = {}) => ({ month: '2026-12-01', status: 'draft', legacy: false, note: null, people, total: String(total), labor_n: 1, labor_total: '80', labor_pending: 0, can_submit: true, can_director_decide: false, can_confirm_pay: false, ...extra });
const line = (i, x = {}) => ({ id: `l${i}`, month: '2026-12-01', person_id: `p${i}`, person_name: `虚构成员${i}`, grade_label: '研究 九级', base: '100', amount: '100', adjust_note: null, campus: 'in', legacy: false, ...x });
const lo = (i, why, in_prev = false) => ({ month: '2026-12-01', person_id: `p${i}`, person_name: `虚构成员${i}`, grade_label: null, base: null, why, in_prev, prev_campus: null, labor_n: 0 });
const fix = (k, leftRows) => { FIX = { pay_grade: [{ id: 'g', track: 'research', grade: '九级', label: '研究 九级', base: '100', active: true, people: 1 }], salary_month: [month(k, k * 100)], salary_line: Array.from({ length: k }, (_, i) => line(i + 1)), salary_people: [], salary_left_out: leftRows,
  labor_entry: [{ id: 'e', month: '2026-12-01', person_id: 'p99', person_name: '虚构劳务', amount: '80', source: 'topic', status: 'confirmed', topic_name: '虚构课题' }], labor_line: [] }; };
const me = { id: 'f', name: '虚构财务', role: 'finance', perms: ['salary.read', 'salary.manage'], scoped: [] };
fix(18, [lo(20, 'ready'), lo(21, 'no_grade', true)]);
const real = await bundle();
let html = renderToStaticMarkup(React.createElement(real.FinSalary, { me }));
for (let i = 1; i <= 18; i++) assert.ok(html.includes(`虚构成员${i}<`), `草稿整张列出，第 ${i} 位也在`); n++;
ok(html.includes('虚构劳务') && html.includes('只有课题劳务') && html.includes('合计 18 人，另有 1 人只有劳务'), '只有劳务的人也列出');
ok(html.includes('没列入这张表的人') && html.includes('已定职级，还没列入') && html.includes('虚构成员20') && html.includes('没有职级，要填金额和发放原因'), '没列入的人写明原因');
FIX = { salary_line: [line(1, { grade_label: null, base: '0', amount: '350', adjust_note: '虚构：数据标注 7 天' })] };
html = renderToStaticMarkup(React.createElement(real.FinPayslip));
ok(html.includes('发放原因') && html.includes('虚构：数据标注 7 天') && !html.includes('基本工资'), '没有职级的工资条写发放原因，不写基本工资 0');

// 工具栏的按钮由 useFinBar 按依赖更新：照 useEffect 的规则模拟，改完名单（10 → 18 人）再点「提交确认」
const cells = []; let at = 0;
globalThis.__hooks = { useState: (v) => { const i = at++; if (!(i in cells)) cells[i] = v; return [cells[i], (x) => { cells[i] = x; }]; } };
let bar = null, deps = null;
globalThis.__bar = (b, d) => { if (!deps || d.some((x, i) => !Object.is(x, deps[i]))) { bar = b; deps = d; } };
// 真实的取数钩子在数据没变时返回同一个对象
let memo = null; const uv = globalThis.__sal.useViews; globalThis.__sal.useViews = (s) => (memo?.fix === FIX ? memo.r : (memo = { fix: FIX, r: uv(s) }).r);
const kitNames = ['BarBtn', 'DetailHead', 'Foot', 'Head', 'ListGroup', 'ListRow', 'MoreMenu', 'PrimaryBtn', 'RunAct', 'Split', 'StepStrip', 'Table', 'Timeline'];
const fakeMod = await bundle({ react: 'module.exports = { ...require("real-react"), ...globalThis.__hooks }', './kit': `module.exports = { ${kitNames.map((k) => `${k}: function ${k}() { return null; }`).join(', ')}, md: String, useFinBar: (b, d) => globalThis.__bar(b, d) }`,
  '../kit': 'module.exports = { Empty: () => null, Loading: () => null, Panel: () => null }', '@/hooks/use-mobile': 'module.exports = { useIsMobile: () => false }', 'real-react': 'module.exports = {}' });
const draw = () => { at = 0; return fakeMod.FinSalary({ me }); };
const find = (el, name) => { if (!el || typeof el !== 'object') return null; if (Array.isArray(el)) { for (const x of el) { const r = find(x, name); if (r) return r; } return null; } return el.type?.name?.replace(/\d+$/, '') === name ? el : find(el.props?.children, name); };
fix(10, [11, 12, 13, 14, 15, 16, 17, 18].map((i) => lo(i, 'ready'))); draw();
fix(18, []); draw();
bar.primary.props.onClick();
let act = find(draw(), 'RunAct').props.act;
let hint = renderToStaticMarkup(act.hint);
ok(hint.includes('18 人，合计') && !hint.includes('10 人，合计'), `提交窗口写最新的人数：${hint}`);
ok(hint.includes('1 人只有劳务、没有工资条：虚构劳务') && hint.includes('在岗和非编的人员都已列入'), '劳务和未列入写明');
// 窗口开着时名单又变了：跟着变，并写明谁没列入
fix(17, [lo(18, 'ready')]); act = find(draw(), 'RunAct').props.act; hint = renderToStaticMarkup(act.hint);
ok(hint.includes('17 人，合计') && hint.includes('还有 1 人没列入这张表') && hint.includes('已定职级，还没列入的 1 人：虚构成员18'), `提交前写明谁没列入：${hint}`);
await act.run({}); eq(CALLS.at(-1), ['submit_salary_month', { month: '2026-12-01' }]);

// ---------- 五、接口登记 ----------
const worker = readFileSync('worker/src/index.ts', 'utf8');
ok(worker.includes("'salary_left_out'") && /add_salary_lines: \[\['month', 'date'\], \['people', 'uuid\[\]'\]/.test(worker) && /add_salary_line: .*\['amount', 'numeric'\], \['note', 'text'\]/.test(worker), '视图和 RPC 已登记');
console.log(`salary-no-grade: ${n} assertions passed`); await db.close();
