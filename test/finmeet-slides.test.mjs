// 财务人事会议按幻灯展示（0788，反馈 #75、#73）。只用虚构数据。核对：
// 一、权限没有放宽：只有参会人读得到议程、会议页和图里的数；翻页只有中心负责人和秘书岗能写；图里不带工资和逐人金额；
// 二、图里的数和那一行文字写的是同一个；
// 三、页序：一页一个主题、长的分页、议程的每一行都在某一页上；停的那一页没有了，停在同一主题；
// 四、界面：和研讨会同一套翻页，不自动翻、不计时、不设结束。
import { PGlite } from '@electric-sql/pglite';
import { build } from '../web/node_modules/esbuild/lib/main.js';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
let NOW = '2026-12-10T10:00:00+08:00';
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [uid ?? '', NOW.slice(0, 10), NOW]);
  await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const no = async (what, re, uid, sql, p = []) => { let e = null; try { await as(uid, sql, p); } catch (x) { e = x; } assert.ok(e, `${what}：应当报错`); assert.match(e.message, re, `${what}：${e.message}`); n++; };
await db.exec("update path_param set value = to_jsonb('2026-11-01T00:00:00+08'::timestamptz) where key = 'schedule_live_from'");
const user = async (name, role = 'member', rank = 'assistant', grant) => { const id = (await one('insert into app_user(name,role,feishu_open_id) values($1,$2,$3) returning id', [name, role, 'demo-' + name])).id;
  await q("insert into person(name,user_id,status,rank,joined_on) values($1,$2,'active',$3,'2026-01-01')", [name, id, rank]); if (grant) await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code = $2", [id, grant]); return id; };
const D = await user('虚构中心负责人', 'director', 'director'), F = await user('虚构财务', 'finance'), S = await user('虚构秘书', 'member', 'assistant', 'assistant'), H = await user('虚构人事', 'member', 'assistant', 'hr'), M = await user('虚构成员', 'member', 'researcher');
const T = (await one("insert into card_template(code,name) values('ZT','虚构模板') returning id")).id, sub = (await one("insert into template_subject(template_id,code,name) values($1,'m','虚构材料费') returning id", [T])).id;
const et = (await one("insert into expense_type(name) values('虚构耗材') returning id")).id, fp = (await one("insert into fund_project(name,template_id) values('虚构项目',$1) returning id", [T])).id;
const C = (await one("insert into fund_card(card_no,name,template_id,start_date,cutoff_date,end_rule,project_id,year,status,school_balance) values('Z1','虚构卡甲',$1,'2026-01-01','2027-01-05','recall',$2,2026,'active',50000) returning id", [T, fp])).id;
await q("insert into expense_request(code,card_id,subject_id,expense_type_id,title,amount,eta_date,status,created_at) values('ZR1',$1,$2,$3,'虚构采购',3200,'2026-12-30','pending','2026-12-09T10:00:00+08')", [C, sub, et]);
const sess = async (d) => (await one("insert into meeting_session(kind,held_on,starts_at,minutes,status) values('finance',$1,$2,60,'scheduled') returning id", [d, `${d}T18:00:00+08`])).id;
const S0 = await sess('2026-12-10'), S1 = await sess('2026-12-17');
NOW = '2026-12-10T18:00:30+08:00'; await as(null, 'select meeting_schedule_tick()');
for (let i = 1; i <= 10; i++) await as(S, 'select finmeet_assign($1,$2,$3,$4,null)', [S0, `虚构事项${i}`, F, i < 4 ? '2026-12-15' : '2026-12-30']);
NOW = '2026-12-10T20:05:00+08:00'; await as(null, 'select meeting_schedule_tick()'); eq((await one('select status from meeting_session where id = $1', [S0])).status, 'done', '没人散会，到点自己收尾');
NOW = '2026-12-17T18:00:30+08:00'; await as(null, 'select meeting_schedule_tick()');
const E = (await one('select event_id from meeting_session where id = $1', [S1])).event_id; ok(E, '到点自动开会');

// ---------- 一、权限 ----------
const parts = async (u) => (await as(u, 'select agenda_parts p from api.finmeet where id = $1', [S1]))[0]?.p;
for (const [who, u, may] of [['中心负责人', D, true], ['财务岗', F, true], ['秘书岗', S, true], ['人事岗', H, false], ['成员', M, false], ['没登录', null, false]]) {
  eq([!!(await parts(u)), (await as(u, 'select id from api.meeting_page where id = $1', [S1])).length === 1, (await as(u, "select id from api.meeting_list where id = $1", [S1])).length === 1], [may, may, may], who + '看不看得到，和原来一样');
}
const flip = (u, pos) => as(u, 'select deck_set($1,$2)', [E, JSON.stringify(pos)]);
await flip(D, { key: 'fin:account', page: 1 }); await flip(S, { key: 'fin:review', page: 2 });
eq((await as(F, 'select pos from api.meeting_deck where event_id = $1', [E]))[0].pos, { key: 'fin:review', page: 2 }, '参会人跟着看');
for (const [who, u] of [['财务岗', F], ['人事岗', H], ['成员', M]]) { let e = null; try { await flip(u, { key: 'signin' }); } catch (x) { e = x; } ok(e, who + '不能翻给大家看'); }
eq((await as(F, 'select can_run, code from api.meeting_page where id = $1', [S1]))[0], { can_run: false, code: null }, '财务岗参会，不主持，看不到签到码');
for (const f of ['finmeet_req_n(text)', 'finmeet_finance(timestamptz,timestamptz)', 'finmeet_hr(timestamptz,timestamptz)']) eq((await one("select has_function_privilege('app_api', $1, 'execute') p", [f])).p, false, f + ' 接口层不能直接调');

// ---------- 二、图里的数 ----------
const p = await parts(F), rows = [...p.finance, ...p.hr], at = (k) => rows.find((x) => x.key === k);
const yuan = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
eq(at('pending').n, { n: 1, sum: 3200 }); ok(at('pending').line.replace(/\.00/g, '').includes(yuan(3200)));
eq(at('expiry').n, { n: 1, list: [{ name: '虚构卡甲', on: '2027-01-05', left: 50000 }] }); ok(at('expiry').line.includes('虚构卡甲') && at('expiry').line.replace(/\.00/g, '').includes(yuan(50000)));
// 带数的只有这几行、这几个字段；工资没有，也没有逐人的
const ALLOW = { account: 'bal in in_n out out_n', petty: 'n sum', pending: 'n sum', committed: 'n sum', at_school: 'n sum', returned: 'n sum', cards: 'n out', expiry: 'n list', api: 'api coin', budget_wait: 'shift cap line fixed report card', resource: 'review give',
  budget: 'step done all', issue: 'api api_all done all', join: 'new doing login', exit: 'leaving handover', labor: 'n sum', recruit: 'slot invite failed interview', hr_approval: 'n', hr_reminder: 'soon late', review: 'term level join', parallel: 'n' };
for (const r of [...rows, ...p.review, ...p.decide]) if (r.n) eq(Object.keys(r.n).filter((k) => !(ALLOW[r.key] ?? '').split(' ').includes(k)), [], `${r.key} 没有多带数`);
ok(at('salary') && !('n' in at('salary')), '工资那一行不带数');
const strip = (x) => x.map(({ n: _, ...r }) => Object.keys(r).filter((k) => !['key', 'line', 'year', 'stale'].includes(k))).flat(); eq(strip(rows), [], '每一行除了数，还是原来那几样');

// ---------- 三、页序 ----------
const js = (await build({ entryPoints: ['web/src/native/meet/finSlides.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral' })).outputFiles[0].text;
const { finSlides, finAt, finPos, finBars, finTrend, short } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const xs = finSlides(p), keys = [...new Set(xs.map((x) => x.key))];
eq(keys, ['fin:review', 'fin:budget', 'fin:account', 'fin:request', 'fin:cards', 'fin:wait', 'fin:pay', 'fin:people', 'fin:hr', 'fin:decide'], '一页一个主题');
eq(xs.filter((x) => x.key === 'fin:review').map((x) => [x.page, x.pages, x.rows.length]), [[1, 2, 8], [2, 2, 2]], '分工多的分页');
const shown = xs.flatMap((x) => x.rows.map((r) => r.line)); eq([...shown].sort(), [...p.review, ...p.finance, ...p.hr, ...p.decide].map((r) => r.line).sort(), '议程的每一行都在，只出现一次');
eq(finSlides({ ...p, finance: [...p.finance, { key: 'later', line: '虚构：以后多的一行' }] }).filter((x) => x.rows.some((r) => r.key === 'later')).map((x) => x.key), ['fin:pay'], '以后多的行不漏掉');
eq([finAt(xs, { key: 'signin' }), finAt(xs, { key: 'fin:review', page: 2 }), finAt(xs, { key: 'fin:review', page: 9 }), finAt(xs, { key: 'pages:x' })], [0, 2, 2, 0]);
for (let i = 0; i <= xs.length; i++) assert.equal(finAt(xs, finPos(xs, i)), i); n++;
eq(finBars(xs.find((x) => x.key === 'fin:request')), [], '只有一样有数的不画图');
const two = { key: 'fin:request', all: [{ key: 'pending', n: { n: 1, sum: 3200 } }, { key: 'committed', n: { n: 0, sum: 0 } }, { key: 'petty', n: { n: 2, sum: 500 } }] }; eq(finBars(two).map((b) => [b.label, b.value, b.note]), [['待审批', 3200, '1 笔'], ['备用金未结清', 500, '2 笔']]);
const cards = { key: 'fin:cards', all: [{ key: 'expiry', n: { n: 2, list: [{ name: '虚构卡甲', on: '2027-01-05', left: 50000 }, { name: '虚构卡乙', on: '2027-01-09', left: 100 }] } }] }; eq(finBars(cards)[0], { label: '虚构卡甲', value: 50000, note: '01-05 截止' });
eq(finBars({ ...xs.find((x) => x.key === 'fin:request'), all: [] }), [], '没有数的不画图');
const ss = [['c', '2026-12-17', 3], ['a', '2026-12-03', 1], ['b', '2026-12-10', 2], ['z', '2026-12-24', 4]].map(([id, d, v]) => ({ id, held_on: d, starts_at: `${d}T10:00:00Z`, event_id: 'e', agenda_parts: { finance: [{ key: 'account', line: '', n: { in: v, out: 0 } }] } }));
eq(finTrend(ss, 'c').map((x) => [x.label, x.in]), [['12/3', 1], ['12/10', 2], ['12/17', 3]], '走势按时间排，不看以后的'); eq([short(128000), short(950), short(12500, true)], ['12.8 万', '950', '12.5K']);

// ---------- 四、界面 ----------
const src = (f) => readFileSync('web/src/' + f, 'utf8').replace(/\/\/.*$/gm, ''), fd = src('native/meet/FinDeck.tsx');
ok(/useShared\(/.test(fd) && /<DeckFrame/.test(fd), '和研讨会同一套翻页'); ok(!/setInterval|setTimeout|timer=|end_meeting|query|质疑/.test(fd), '不计时、不自动翻、不设结束、不写质疑');
ok(/m\.kind === 'finance' && !set/.test(src('live.tsx')) && !/FinMeetLive/.test(src('live.tsx')), '旧地址换到幻灯页'); ok(/m\.open && m\.kind !== 'finance'/.test(src('live.tsx')), '旧页也不出散会');
console.log(`finmeet-slides：${n} 项断言全部通过`);
