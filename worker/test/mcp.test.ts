// MCP 接口的端到端测试：内存数据库里应用全部迁移，真的走一遍 JSON-RPC。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { mcp, sha256hex, newToken, MCP_TOOLS, setReadLogWindow, type Run } from '../src/index.ts';
setReadLogWindow(0);   // 逐次记，攒着记的另见下文（0612）
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
const uid = ((await db.query(`insert into app_user (name, role, feishu_open_id) values ('测试成员', 'member', 'ou_mcp_test') returning id`)).rows[0] as any).id as string;
const ro = newToken(), rw = newToken();
ok(/^clain_[A-Za-z0-9_-]{43}$/.test(ro) && ro !== rw, '令牌格式');
ok((await sha256hex('abc')) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-256');
await db.query(`select set_config('app.uid', $1, false)`, [uid]);
await db.query(`select create_api_token('只读', $1, $2, false, 30)`, [await sha256hex(ro), ro.slice(-4)]);
await db.query(`select create_api_token('可写', $1, $2, true, 30)`, [await sha256hex(rw), rw.slice(-4)]);
// 登记研究单元 key 用的：有 secret.manage 的中心负责人，和一个研究单元
const dirId = ((await db.query(`insert into app_user (name, role, feishu_open_id, feishu_union_id) values ('测试负责人', 'director', 'ou_mcp_dir', 'on_mcp_dir') returning id`)).rows[0] as any).id as string;
const bigId = ((await db.query(`insert into project (code, name, kind, owner_id) values ('X-00', '测试项目', 'project', $1) returning id`, [dirId])).rows[0] as any).id as string;
const unitId = ((await db.query(`insert into project (code, name, kind, owner_id, layer, parent_id) values ('X-00-01', '测试单元', 'project', $1, 'paper', $2) returning id`, [dirId, bigId])).rows[0] as any).id as string;
// 研究目录：再造一个已结束的研究单元（只有负责人、名单里的人、财务岗和中心负责人看得到）
await db.query(`insert into project (code, name, kind, owner_id, layer, parent_id, active) values ('X-00-02', '已结束的测试单元', 'project', $1, 'paper', $2, false)`, [dirId, bigId]);
const dw = newToken();
await db.query(`select set_config('app.uid', $1, false)`, [dirId]);
await db.query(`select create_api_token('可写', $1, $2, true, 30)`, [await sha256hex(dw), dw.slice(-4)]);
await db.exec(`set role app_api`);
const run: Run = async (u, text, params) => { await db.query(`select set_config('app.uid', $1, false)`, [u ?? '']); return (await db.query(text, params as any[])).rows as any[]; };
let id = 0;
const call = async (token: string | null, method: string, params?: unknown, note = false) => {
  const r = await mcp(new Request('https://x/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', ...(note ? {} : { id: ++id }), method, params }) }), run, '测试用的加密口令');
  return { status: r.status, body: r.status === 202 ? null : (await r.json()) as any };
};
const tool = async (token: string, name: string, args: unknown = {}) => {
  const r = await call(token, 'tools/call', { name, arguments: args }); const c = r.body?.result; const text = c?.content?.[0]?.text as string;
  let data: any = null; try { data = JSON.parse(text); } catch { /* 不是 JSON 就是错误说明 */ }
  return { isError: !!c?.isError, text, data };
};

ok((await call(null, 'initialize')).status === 401, '没有令牌被拒');
ok((await call('clain_' + 'x'.repeat(43), 'initialize')).status === 401, '不存在的令牌被拒');
ok((await mcp(new Request('https://x/mcp'), run)).status === 405, '只接受 POST');
const init = await call(ro, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } });
ok(init.status === 200 && init.body.result.protocolVersion === '2025-03-26' && init.body.result.capabilities.tools && init.body.result.serverInfo.name === 'clain-portal', '握手');
ok((await call(ro, 'notifications/initialized', undefined, true)).status === 202, '通知不回内容');
const tl = await call(ro, 'tools/list');
ok(tl.body.result.tools.length === MCP_TOOLS.length && tl.body.result.tools.every((t: any) => t.name && t.inputSchema?.type === 'object'), '工具清单');
const me = await tool(ro, 'whoami');
ok(!me.isError && me.data.id === uid && me.data.token_can_write === false, '身份是令牌持有人', me.text);
const lv = await tool(ro, 'list_views', { keyword: 'project' });
ok(!lv.isError && lv.data.some((v: any) => v.view === 'project' && v.columns.some((c: string) => c.startsWith('name:'))), '列出视图和列', lv.text?.slice(0, 200));
const all = await tool(ro, 'list_views');
for (const view of ['hr_interview_opportunity','hr_replacement_option','hr_interview_refusal_balance','hr_interview_trial_stats']) {
  ok(all.data.some((item: any) => item.view === view), '面试视图已登记：' + view);
  const result = await tool(ro, 'read_view', { view });
  ok(!result.isError && Array.isArray(result.data?.rows), '应用角色可以读取面试视图：' + view, result.text);
}

ok(all.data.every((v: any) => v.columns.length > 0), '登记的视图在数据库里都存在', JSON.stringify(all.data?.filter((v: any) => !v.columns.length).map((v: any) => v.view)));
const rv = await tool(ro, 'read_view', { view: 'budget_category', limit: 3 });
ok(!rv.isError && Array.isArray(rv.data.rows) && rv.data.rows.length <= 3, '读视图', rv.text?.slice(0, 200));
ok((await tool(ro, 'read_view', { view: 'app_user' })).isError, '不在清单里的表读不到');
ok((await tool(ro, 'read_view', { view: 'project; drop table x' })).isError, '视图名只认清单');
// 研究单元主页的几栏，智能体用只读令牌按研究单元编号读得到（docs/manual/member.md 十四节）
const up = await tool(ro, 'read_view', { view: 'project', filters: { id: unitId } });
ok(!up.isError && up.data.rows.length === 1 && up.data.rows[0].layer === 'paper', '读研究单元概况：project', up.text?.slice(0, 200));
for (const view of ['snapshot', 'query', 'biweekly_status', 'biweekly_report', 'project_member', 'unit_exec', 'unit_coin_balance', 'compute_grant', 'api_grant', 'submission', 'trial', 'request']) {
  const r = await tool(ro, 'read_view', { view, filters: { project_id: unitId } });
  ok(!r.isError && Array.isArray(r.data?.rows), '读研究单元概况：' + view, r.text?.slice(0, 200));
}
// 研究目录（research_units）：只读，与网页「研究 › 课题与研究单元」同一张视图，可见性照网页，不带预算数字
ok(tl.body.result.tools.some((t: any) => t.name === 'research_units'), '工具清单里有研究目录');
const rd = await tool(ro, 'research_units');
ok(!rd.isError && rd.data.count === 1 && rd.data.units[0].code === 'X-00-01' && rd.data.units[0].topic_code === 'X-00' && rd.data.units[0].unit_status === 'active'
  && rd.data.units[0].snapshot_in === false && rd.data.units[0].biweekly_in === false && rd.data.units[0].mine === false && rd.data.units[0].recruiting === true, '研究目录：默认列申请中和进行中的', rd.text?.slice(0, 300));
ok(Object.keys(rd.data.units[0]).every((k) => !/budget|amount|fixed|used|money|cap/.test(k)), '研究目录不带预算数字', Object.keys(rd.data.units[0] ?? {}).join(','));
ok((await tool(ro, 'research_units', { status: 'ended' })).data.count === 0, '已结束的研究单元旁人看不到');
ok((await tool(dw, 'research_units', { status: 'ended' })).data.units?.[0]?.code === 'X-00-02', '已结束的中心负责人看得到');
ok((await tool(dw, 'research_units')).data.count === 1, '不给 status 时不列已结束的');
ok((await tool(ro, 'research_units', { mine: true })).data.count === 0 && (await tool(dw, 'research_units', { mine: true })).data.count === 1, '我参与的：负责人或在名单上');
ok((await tool(ro, 'research_units', { topic: 'X-00' })).data.count === 1 && (await tool(ro, 'research_units', { topic: 'NOPE' })).data.count === 0, '按课题编号筛');
ok((await tool(ro, 'research_units', { missing: true, recruiting: true })).data.count === 1, '本期未交、在招募');
ok((await tool(ro, 'research_units', { status: 'bogus' })).isError, 'status 只认三种');
const la = await tool(ro, 'list_actions', { keyword: 'time_log' });
ok(la.data.some((x: any) => x.action === 'save_time_log' && x.params.includes('items:jsonb')), '列出操作和参数', la.text);
const dp = await tool(ro, 'list_actions', { keyword: 'director_pass' });
ok(dp.data.some((x: any) => x.action === 'motion_director_pass' && x.params.includes('id:uuid') && x.params.includes('note:text')), 'MCP 列出中心负责人直接通过及参数', dp.text);
// 群通知、私信、单独下达（0671、0672）经 MCP 走得通：参数顺序和类型对得上，只有中心负责人能办
await run(null, 'select 1', []); await db.exec('reset role');
const dnUid = ((await db.query(`insert into app_user (name, role, feishu_open_id) values ('虚构收件人', 'member', 'ou_mcp_demo') returning id`)).rows[0] as any).id as string;
const personId = ((await db.query(`insert into person (name, user_id, status, rank) values ('虚构收件人', $1, 'active', 'intern') returning id`, [dnUid])).rows[0] as any).id as string;
await db.exec('set role app_api');
const dnAct = (token: string, action: string, args: unknown) => tool(token, 'call_action', { action, args });
ok((await dnAct(rw, 'notice_post', { group: 'assist', text: '虚构' })).text?.includes('只有中心负责人'), '群通知只有中心负责人能发');
const dnNp = await dnAct(dw, 'notice_post', { group: 'assist', text: '虚构通知', mention: [personId], url: '#/tasks', btn: '去看' });
ok(dnNp.data?.result?.status === 'queued' && dnNp.data.result.group === '协助群', 'MCP 发协助群通知', dnNp.text);
const dnGd = await dnAct(dw, 'notice_post', { group: 'group', text: '虚构全员通知', mention: 'all' });
ok(dnGd.data?.result?.status === 'draft' && (await tool(dw, 'read_view', { view: 'notice_draft' })).data.rows.length === 1, 'MCP 发全员群先存草稿', dnGd.text);
ok(!(await dnAct(dw, 'notice_draft_drop', { id: dnGd.data?.result?.draft_id })).isError, 'MCP 作废草稿');
const dnPm = await dnAct(dw, 'notify_person', { person: personId, text: '虚构私信', at: null });
const dnOb = await tool(dw, 'read_view', { view: 'outbox' });
ok(dnOb.data.rows.some((r: any) => r.target === '虚构收件人' && r.status === 'queued') && dnOb.data.rows.some((r: any) => r.target === '协助群' && r.mention === '虚构收件人'), '队列视图写明发给谁、@ 了谁', dnOb.text?.slice(0, 300));
ok((await tool(rw, 'read_view', { view: 'outbox' })).data.rows.length === 0, '成员读不到队列');
ok((await dnAct(dw, 'notice_recall', { outbox_id: dnPm.data?.result?.outbox_id })).data?.result?.status === 'cancelled', 'MCP 撤回没发出的私信', dnPm.text);
const dnDt = await dnAct(dw, 'director_task_create', { code: 'demo_task', title: '虚构任务', manual: true });
ok(!dnDt.isError, 'MCP 新建单独下达的任务', dnDt.text);
await db.exec('reset role'); await db.query(`update path_param set value = 'true' where key = 'director_task_on'`); await db.exec('set role app_api');
const dnDa = await dnAct(dw, 'director_task_assign', { task: 'demo_task', person: personId, due_at: new Date(Date.now() + 5 * 86400e3).toISOString(), note: '虚构说明' });
ok(!dnDa.isError && (await tool(dw, 'read_view', { view: 'director_task_item' })).data.rows.some((r: any) => r.title === '虚构任务' && r.note === '虚构说明' && r.assigned), 'MCP 单独下达', dnDa.text);
ok(!(await dnAct(dw, 'director_task_unassign', { item: dnDa.data?.result })).isError, 'MCP 撤销单独下达');
ok((await tool(ro, 'list_actions', { keyword: 'set_council_chat' })).data.some((x: any) => x.action === 'set_council_chat'), '选联席会议的群已登记');
const deniedW = await tool(ro, 'call_action', { action: 'save_time_log', args: { period: '2026-11-16', items: [] } });
ok(deniedW.isError && /只读/.test(deniedW.text), '只读令牌不能办理业务', deniedW.text);
const biz = await tool(rw, 'call_action', { action: 'save_time_log', args: { period: '2026-11-16', items: [] } });
ok(biz.isError && /不再登记时间/.test(biz.text), '业务检查照常生效，原因原样返回', biz.text);
ok((await tool(rw, 'call_action', { action: 'no_such', args: {} })).isError, '不在清单里的操作调不了');
const okCall = await tool(rw, 'call_action', { action: 'revoke_api_token', args: { id: '00000000-0000-0000-0000-000000000000' } });
ok(okCall.isError && /令牌不存在/.test(okCall.text), '参数按类型传到函数', okCall.text);
const logs = await tool(rw, 'read_view', { view: 'api_call' });
const writes = logs.data.rows.filter((r: any) => !String(r.action).startsWith('read:') && r.action !== 'notice_post');
ok(writes.length === 2 && writes.every((r: any) => r.ok === false && r.token_name === '可写' && r.via === 'mcp'), '写操作留了记录', logs.text?.slice(0, 300));
// 读取也留痕（0412）：api_call 同一操作 10 分钟内只记一条，api_read_day 逐次累计
await tool(rw, 'read_view', { view: 'api_call' });
const reads = (await tool(rw, 'read_view', { view: 'api_call' })).data.rows.filter((r: any) => r.action === 'read:api_call');
ok(reads.length === 1 && reads[0].ok === true, '读取抽样记进 api_call', JSON.stringify(reads));
const day = (await tool(rw, 'read_view', { view: 'api_read_day' })).data.rows.find((r: any) => r.action === 'read:api_call');
ok(day && day.calls >= 3, '读取按日累计', JSON.stringify(day));
// 攒着记（0612）：一分钟内同一读取只在第一次写库，其余攒到下一次（上面刚记过一次，这几次都攒着）
setReadLogWindow(60_000);
const dayOf = async () => (await tool(rw, 'read_view', { view: 'api_read_day' })).data.rows.find((r: any) => r.action === 'read:api_read_day')?.calls ?? 0;
const d0 = await dayOf(); await dayOf(); await dayOf();
ok(await dayOf() === d0, '一分钟内的读取攒着，不再写库');
setReadLogWindow(0);
await dayOf();
ok(await dayOf() === d0 + 5, '过了窗口一并记上攒的次数');
// 课题的钱（0302）：执行按研究单元分列、兑给研究单元的币、设备在用的研究单元，智能体读得到；支出申请的研究单元选填
ok(/topic_unit_exec/.test(init.body.result.instructions) && /unit_id（哪个研究单元在用）选填/.test(init.body.result.instructions), '使用说明写了课题的钱怎么读、研究单元选填');
for (const view of ['topic_unit_exec', 'budget_coin_exchange', 'project_asset', 'line_exec']) {
  const r = await tool(ro, 'read_view', { view, filters: view === 'topic_unit_exec' ? { topic_id: bigId } : {} });
  ok(!r.isError && Array.isArray(r.data?.rows), '读课题的钱：' + view, r.text?.slice(0, 200));
}
ok((await tool(ro, 'list_views', { keyword: 'project_asset' })).data[0]?.columns.some((c: string) => c.startsWith('unit_id:')), '设备视图带在用的研究单元');
ok((await tool(ro, 'list_actions', { keyword: 'submit_project_request' })).data[0]?.params.includes('unit_id:uuid'), '提交支出申请的 unit_id 仍在参数里（选填）');
ok((await tool(ro, 'list_actions', { keyword: 'asset_unit' })).data.some((x: any) => x.action === 'set_asset_unit' && x.params.join() === 'stock:uuid,unit:uuid'), '设备在用单元走 call_action，不另设工具');
ok(!MCP_TOOLS.some((x) => /asset|money|exec/.test(x.name)), '没有新增写工具');
await db.exec('reset role');
await db.exec('set session_replication_role = replica');
const resId = ((await db.query(`insert into resource (kind, name, total) values ('asset', '测试工作站', 1) returning id`)).rows[0] as any).id as string;
const stockId = ((await db.query(`insert into resource_stock (resource_id, qty, received_on, project_id, expense_request_id) values ($1, 1, '2027-01-05', $2, gen_random_uuid()) returning id`, [resId, bigId])).rows[0] as any).id as string;
await db.exec('set session_replication_role = origin');
await db.exec('set role app_api');
const sau = await tool(rw, 'call_action', { action: 'set_asset_unit', args: { stock: stockId, unit: unitId } });
ok(sau.isError && /课题负责人或财务岗/.test(sau.text), '成员不能改设备在用的研究单元', sau.text);
const sad = await tool(dw, 'call_action', { action: 'set_asset_unit', args: { stock: stockId, unit: unitId } });
ok(!sad.isError, '课题负责人填在用的研究单元', sad.text);
const ua = await tool(ro, 'read_view', { view: 'project_asset', filters: { unit_id: unitId } });
ok(ua.data?.rows.length === 1 && ua.data.rows[0].unit_code === 'X-00-01' && ua.data.rows[0].project_id === bigId && ua.data.rows[0].can_set_unit === false, '按研究单元读得到课题出资、在本单元用的设备', ua.text?.slice(0, 300));
ok((await tool(dw, 'call_action', { action: 'set_asset_unit', args: { stock: stockId, unit: bigId } })).isError, '在用的只能是本课题下的研究单元');
// 里程碑与成果（0303）：只读工具 milestones；打点经 call_action 调 milestone_save，与网页同一套权限
ok(tl.body.result.tools.some((t: any) => t.name === 'milestones') && /milestones/.test(init.body.result.instructions), '工具清单和使用说明里有里程碑与成果');
ok((await tool(ro, 'list_actions', { keyword: 'milestone' })).data.some((x: any) => x.action === 'milestone_save' && x.params[0] === 'id:uuid' && x.params.includes('submission_id:uuid')), '打点在操作清单里');
ok((await tool(ro, 'list_actions', { keyword: 'achievement_save' })).data[0]?.params.includes('authors:uuid[]'), '改成果：作者按名单选人');
ok((await tool(ro, 'list_actions', { keyword: 'submit_parallel_report' })).data[0]?.params.at(-1) === 'milestone:uuid', '报备可挂投稿点（末尾选填）');
ok((await tool(ro, 'list_actions', { keyword: 'register_paper_post' })).data[0]?.params.at(-1) === 'achievement:uuid', '论文支持可挂成果（末尾选填）');
const msArgs = { project_id: unitId, kind: 'submit', on: '2026-12-01', venue: 'ACL ARR', cycle: '2026-12', title: '测试稿件' };
const msRo = await tool(ro, 'call_action', { action: 'milestone_save', args: msArgs });
ok(msRo.isError && /只读/.test(msRo.text), '只读令牌不能打点', msRo.text);
const msX = await tool(rw, 'call_action', { action: 'milestone_save', args: msArgs });
ok(msX.isError && /负责人、名单里的人和中心负责人/.test(msX.text), '不在名单上的成员不能打点', msX.text);
const msD = await tool(dw, 'call_action', { action: 'milestone_save', args: msArgs });
ok(!msD.isError && /^[0-9a-f-]{36}$/.test(String(msD.data?.result)), '负责人打投稿点', msD.text);
const msR = await tool(ro, 'milestones', { unit: unitId });
ok(!msR.isError && msR.data.count === 1 && msR.data.milestones[0].kind === 'submit' && msR.data.milestones[0].venue === 'ACL ARR' && msR.data.milestones[0].submission_title === '测试稿件', '只读令牌读得到里程碑', msR.text?.slice(0, 300));
const subId = msR.data.milestones[0].submission_id;
ok((await tool(ro, 'read_view', { view: 'submission', filters: { project_id: unitId } })).data.rows.some((r: any) => r.id === subId), '投稿点就是投稿登记的那一轮');
const acc = await tool(dw, 'call_action', { action: 'milestone_save', args: { project_id: unitId, kind: 'accept', on: '2026-12-05', submission_id: subId } });
ok(!acc.isError, '登录用', acc.text);
const msA = await tool(ro, 'milestones', { topic: 'X-00', kind: 'accept' });
ok(msA.data.count === 1 && msA.data.achievements.length === 1 && msA.data.achievements[0].title === '测试稿件' && msA.data.achievements[0].status === 'accepted', '录用生成成果，按课题、类型筛', msA.text?.slice(0, 300));
ok((await tool(ro, 'milestones', { kind: 'bogus' })).isError && (await tool(ro, 'milestones', { unit: 'x' })).isError, '类型和编号要校验');
ok((await tool(ro, 'research_units')).data.units[0].milestone_kind === 'accept', '研究目录的最近里程碑取里程碑表');
// 登记研究单元的 API key：只有可写、有 secret.manage 的令牌能办
const sua = await tool(ro, 'set_unit_key', { project: unitId, key: 'sk-gr-abc123456789' });
ok(sua.isError && /只读/.test(sua.text), '只读令牌不能登记 key', sua.text);
const sub = await tool(rw, 'set_unit_key', { project: unitId, key: 'sk-gr-abc123456789' });
ok(sub.isError && /无权执行此操作/.test(sub.text), '没有 secret.manage 的成员不能登记 key', sub.text);
const badp = await tool(rw, 'set_unit_key', { project: 'x', key: 'sk-gr-abc123456789' });
ok(badp.isError && /编号有误/.test(badp.text), '研究单元编号要校验', badp.text);
const made = await tool(dw, 'set_unit_key', { project: unitId, key: 'sk-gr-abc123456789' });
ok(!made.isError && made.data?.ok === true && made.data.owner?.union_id === 'on_mcp_dir', '登记成功并返回负责人的飞书编号', made.text);
const dv = await tool(dw, 'read_view', { view: 'unit_api_key', filters: { project_code: 'X-00-01' } });
ok(dv.data.rows[0]?.has_key === true && /…6789$/.test(dv.data.rows[0]?.key_hint ?? ''), '掩码存进了中台', dv.text);
// 名单改挂人员档案（0305）：读名单带 person_id 和档案姓名；写操作按档案收 person_id，旧的 user_id 照收
await db.exec('reset role');
const memPerson = ((await db.query(`insert into person (name, user_id, status) values ('测试成员（档案名）', $1, 'active') returning id`, [uid])).rows[0] as any).id as string;
const offPerson = ((await db.query(`insert into person (name, status) values ('没登录过的测试人', 'active') returning id`)).rows[0] as any).id as string;
await db.exec('set role app_api');
ok((await tool(ro, 'list_actions', { keyword: 'project_member' })).data.some((x: any) => x.action === 'add_project_member' && x.params.join() === 'project_id:uuid,person_id|user_id:uuid'), '加入名单的人员参数写明收 person_id 或 user_id');
ok((await tool(ro, 'list_views', { keyword: 'person_pick' })).data[0]?.columns.some((c: string) => c.startsWith('linked:')), '选人视图 person_pick 带有没有登录过');
const addOff = await tool(dw, 'call_action', { action: 'add_project_member', args: { project_id: unitId, person_id: offPerson } });
ok(!addOff.isError, '按档案把没登录过的人加进名单', addOff.text);
const addOld = await tool(dw, 'call_action', { action: 'add_project_member', args: { project_id: unitId, user_id: uid } });
ok(!addOld.isError, '旧调用按账号加人照用', addOld.text);
const pm = (await tool(dw, 'read_view', { view: 'project_member', filters: { project_id: unitId } })).data.rows;
ok(pm.length === 2 && pm.some((r: any) => r.person_id === offPerson && r.user_id === null && r.person_name === '没登录过的测试人' && r.linked === false)
  && pm.some((r: any) => r.person_id === memPerson && r.user_id === uid && r.user_name === '测试成员（档案名）'), '读名单返回 person_id 和档案姓名', JSON.stringify(pm).slice(0, 400));
const noRec = await tool(dw, 'call_action', { action: 'add_project_member', args: { project_id: unitId, user_id: dirId } });
ok(noRec.isError && /此人还没有人员档案，请人事先建档/.test(noRec.text), '账号没有档案的报清楚的错', noRec.text);
const rmOff = await tool(dw, 'call_action', { action: 'remove_project_member', args: { project_id: unitId, person_id: offPerson } });
ok(!rmOff.isError, '按档案移出名单', rmOff.text);
ok((await tool(ro, 'read_view', { view: 'selection_roster' })).data.rows.every((r: any) => 'person_id' in r), '双选名单带 person_id');
const toks = await tool(rw, 'read_view', { view: 'api_token' });
const mine = toks.data.rows.find((r: any) => r.name === '可写');
const rev = await tool(rw, 'call_action', { action: 'revoke_api_token', args: { id: mine.id } });
ok(!rev.isError, '可写令牌办成一件事', rev.text);
ok((await call(rw, 'ping')).status === 401, '停用后立即失效');
ok((await call(ro, 'nope')).body.error?.code === -32601, '不认识的方法');
console.log(bad ? `${bad} failed of ${n}` : `ok ${n}`);
process.exit(bad ? 1 : 0);
