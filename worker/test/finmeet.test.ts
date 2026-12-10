// 财务人事会议（0324）的 MCP 只读工具：内存数据库里应用全部迁移，真的走一遍 JSON-RPC。只用虚构人员。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { mcp, sha256hex, newToken, MCP_TOOLS, RPC, VIEWS, type Run } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p as any[])).rows[0] as any;
const D1 = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构主任甲', 'director', 'demo-fm-d1') returning id`)).id as string;
const D2 = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构主任乙', 'director', 'demo-fm-d2') returning id`)).id as string;
const F = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构财务', 'finance', 'demo-fm-f') returning id`)).id as string;
const M = (await one(`insert into app_user (name, role, feishu_open_id) values ('虚构成员', 'member', 'demo-fm-m') returning id`)).id as string;
const token = async (u: string) => { const t = newToken(); await db.query(`select set_config('app.uid', $1, false)`, [u]);
  await db.query(`select create_api_token('只读', $1, $2, false, 30)`, [await sha256hex(t), t.slice(-4)]); return t; };
const tD2 = await token(D2), tF = await token(F), tM = await token(M);
await db.query(`select set_config('app.uid', '', false)`);
// 上一场（已开过）和下一场；上一场记了一件交办事项给财务岗
const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const S0 = (await one(`insert into meeting_session (kind, held_on, starts_at, minutes, status) values ('finance', $1::date - 7, ($1::date - 7) + time '18:00', 60, 'done') returning id`, [day])).id;
await one(`insert into meeting_session (kind, held_on, starts_at, minutes, status) values ('finance', $1::date + 3, now() + interval '3 days', 60, 'scheduled') returning id`, [day]);
await db.query(`insert into attend_event (kind, held_on, started_at, ended_at) values ('finance', $1::date - 7, now() - interval '7 days', now() - interval '7 days' + interval '1 hour')`, [day]);
const T = (await one(`insert into task (title, assignee, due_date, created_by, session_id) values ('虚构交办事项', $1, $2::date + 2, $3, $4) returning id`, [F, day, D1, S0])).id;
await db.exec(`set role app_api`);
const run: Run = async (u, text, params) => { await db.query(`select set_config('app.uid', $1, false)`, [u ?? '']); return (await db.query(text, params as any[])).rows as any[]; };
let id = 0;
const tool = async (tok: string, name: string, args: unknown = {}) => {
  const r = await mcp(new Request('https://x/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) }), run, '测试用的加密口令');
  const c = ((await r.json()) as any).result; const text = c?.content?.[0]?.text as string;
  let data: any = null; try { data = JSON.parse(text); } catch { /* 错误说明 */ }
  return { isError: !!c?.isError, text, data };
};

const t = MCP_TOOLS.find((x) => x.name === 'finance_meeting');
ok(t && /只读/.test(t.description), 'MCP 有只读的财务人事会议工具');
ok(['finmeet', 'finmeet_item', 'finmeet_topic'].every((v) => VIEWS.has(v)), '视图登记');
ok(RPC.finmeet_assign && RPC.finmeet_item_update && RPC.finmeet_submit && RPC.finmeet_withdraw, '操作登记');

let r = await tool(tD2, 'finance_meeting');
ok(!r.isError && r.data.sessions.length === 1 && r.data.sessions[0].status === 'scheduled', '第二位中心负责人：给最近一场还没开的', r.text);
const p = r.data.sessions[0]?.agenda_parts;
ok(p && p.review.length === 1 && p.review[0].task_id === T && /^「虚构交办事项」（虚构财务）：进行中，计划 /.test(p.review[0].line), '议程第一部分列出上次的交办事项', JSON.stringify(p?.review));
ok(p && ['budget', 'account', 'salary', 'api', 'budget_wait', 'settle', 'sync'].every((k) => p.finance.some((x: { key: string }) => x.key === k))
  && p.hr.map((x: { key: string }) => x.key).join() === 'join,exit,labor,recruit,assist,hr_approval,hr_reminder,review,parallel', '财务、人事各行（0327 起含年度预算、学校账同步等）', JSON.stringify(p?.finance.map((x: { key: string }) => x.key)));
ok(r.data.items.length === 1 && r.data.items[0].owner_name === '虚构财务', '附交办事项');
r = await tool(tD2, 'finance_meeting', { all: true, items: false });
ok(r.data.sessions.length === 2 && r.data.items === undefined, '全部各场、不附事项');
r = await tool(tF, 'finance_meeting');
ok(r.data.sessions.length === 1 && r.data.items[0].mine === true, '财务岗参会，看得到自己负责的');
r = await tool(tM, 'finance_meeting');
ok(!r.isError && r.data.sessions.length === 0 && r.data.items.length === 0 && r.data.member === false, '普通成员看不到');
r = await tool(tD2, 'finance_meeting', { session: 'x' });
ok(r.isError && /会议编号有误/.test(r.text), '编号校验');

if (bad) { console.log(`finmeet: ${bad}/${n} failed`); process.exit(1); }
console.log(`finmeet: all passed (${n})`);
