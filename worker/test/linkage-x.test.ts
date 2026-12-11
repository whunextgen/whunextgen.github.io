// 联动 x 线（0410–0413）的接口层：网站人员与论文 PR、NAS 探测、健康检查、通讯录比对、飞书事件、群里 @ 人按 union_id 换编号、对外地址可配。
// 内存数据库里应用全部迁移，GitHub、飞书、NAS 用假的。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { siteYaml, sitePatch, siteChangePr, siteChangeSync, ghClient, b64utf8, probeSvc, healthCheck, contactSync, feishuEvent, botOpenIds,
  setSite, SITE, OIDC_ISSUER, OIDC_CLIENTS, OIDC_DISCOVERY, DEFAULT_SITE, MCP_TOOLS, MCP_READ_TOOLS, type Run } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };

// ---------- yml ----------
ok(siteYaml({ name: 'Demo Person', order: 9000, tags: [], authors: ['A B', "C'D"], skip: null }) === "name: Demo Person\norder: 9000\ntags: []\nauthors:\n  - A B\n  - 'C''D'\n", '生成 yml', siteYaml({ authors: ['A'] }));
ok(sitePatch("id: '1'\nname: X\ncategory: Intern\nleftAt: \"2026-08\"\n", { category: 'RA', leftAt: null }) === "id: '1'\nname: X\ncategory: RA\n", '改类别、删离开年月');
ok(sitePatch('name: X\n', { leftAt: '2026-12' }) === "name: X\nleftAt: '2026-12'\n", '没有的键加在末尾');

// ---------- 假的 GitHub ----------
const files = new Map<string, string>([['content/people/demo-old.yml', "id: '1'\nname: Demo Old\ncategory: Intern\n"]]);
const ghLog: string[] = [];
let prN = 100;
const gfetch = (async (u: string, init?: RequestInit) => {
  const url = new URL(u); const m = init?.method ?? 'GET'; const path = decodeURIComponent(url.pathname.replace('/repos/demo/site', ''));
  ghLog.push(`${m} ${path}`);
  const res = (status: number, j: unknown) => new Response(JSON.stringify(j), { status });
  if (path === '/pulls' && m === 'GET') return res(200, []);
  if (path.startsWith('/contents/') && m === 'GET') { const f = files.get(path.slice(10)); return f ? res(200, { content: b64utf8(f), sha: 'abc' }) : res(404, { message: 'Not Found' }); }
  if (path.startsWith('/contents/') && m === 'PUT') { const b = JSON.parse(String(init!.body)); ghLog.push(`body ${atob(b.content).length}`); return res(201, {}); }
  if (path === '/git/ref/heads/main') return res(200, { object: { sha: 'main1' } });
  if (path === '/git/refs') return res(201, {});
  if (path === '/pulls' && m === 'POST') { prN++; return res(201, { number: prN, html_url: `https://github.com/demo/site/pull/${prN}` }); }
  if (/^\/pulls\/\d+$/.test(path)) return res(200, { merged: true, state: 'closed' });
  return res(404, { message: 'no' });
}) as typeof fetch;
const gh = ghClient('demo/site', 'tok', gfetch);
{ const r = await siteChangePr(gh, 'demo/site', { id: 'x', seq: 1, kind: 'person_rank', path: 'content/people/demo-old.yml', op: 'patch', slug: 'demo-old', fields: { category: 'Intern' }, title: 't', summary: 's' });
  ok('skipped' in r, '与网站相同的不提 PR', JSON.stringify(r)); }
{ const r = await siteChangePr(gh, 'demo/site', { id: 'x', seq: 2, kind: 'person_rank', path: 'content/people/demo-old.yml', op: 'patch', slug: 'demo-old', fields: { category: 'RA' }, title: 't', summary: 's' });
  ok('number' in r && ghLog.includes('PUT /contents/content/people/demo-old.yml'), '改类别提 PR', JSON.stringify(r)); }
let e1 = ''; try { await siteChangePr(gh, 'demo/site', { id: 'x', seq: 3, kind: 'person_leave', path: 'content/people/nobody.yml', op: 'patch', slug: 'nobody', fields: { leftAt: '2026-12' }, title: 't', summary: 's' }); } catch (e) { e1 = (e as Error).message; }
ok(/网站上没有/.test(e1), '要改的条目网站上没有：报原因', e1);

// ---------- 数据库：事件 → 排队 → PR → 合并 ----------
const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p as any[])).rows as any[];
const run: Run = async (u, text, params) => { await db.query(`select set_config('app.uid', $1, false)`, [u ?? '']); return (await db.query(text, params as any[])).rows as any[]; };
const [hr] = await q(`insert into app_user (name, role, feishu_union_id) values ('虚构人事', 'director', 'on_demo_hr') returning id`);
const [pe] = await q(`insert into person (name, status, rank, name_en) values ('虚构新人', 'active', 'assistant', 'Demo Newcomer') returning id`);
await q(`select emit_event('person', $1, 'joined')`, [pe.id]);
const env = { GITHUB_NEWS_REPO: 'demo/site', GITHUB_NEWS_TOKEN: 'tok' } as any;
await siteChangeSync(env, run, gfetch);
const [c] = await q(`select state, slug, pr_number from site_change where obj_id = $1`, [pe.id]);
ok(c?.pr_number && c.slug === 'demo-newcomer' && ghLog.includes('PUT /contents/content/people/demo-newcomer.yml'), '新人加入：开了网站 PR', JSON.stringify(c));
const [pp] = await q(`select site_person_slug from person where id = $1`, [pe.id]);
ok(c.state === 'merged' && pp.site_person_slug === 'demo-newcomer', '合并后档案记下网站条目', JSON.stringify([c, pp]));

// ---------- NAS 探测、健康检查 ----------
const up = { fetch: async () => new Response('ok') }, down = { fetch: async () => new Response('bad', { status: 502 }) }, broken = { fetch: async () => { throw new Error('tunnel'); } };
ok((await probeSvc(up, '/')).ok && !(await probeSvc(down, '/')).ok && (await probeSvc(broken, '/')).error === 'tunnel', 'NAS 探测');
await q(`select cron_beat('[{"step":"coin_tick","ok":true}]'::jsonb, 10)`);
const hrun: Run = async (u, text, params) => [{ role: 'app_api', me: 0, h: (await run(u, 'select public.health_status() h', []))[0].h }];
{ const [h, st] = await healthCheck({ NAS: up, ALDINE: down } as any, hrun);
  ok(st === 503 && h.db === true && h.nas === true && h.aldine === false && (h.cron as any).fresh === true, '健康检查：Aldine 不通即 503', JSON.stringify(h)); }
{ const [h, st] = await healthCheck({ NAS: up, ALDINE: up } as any, hrun); ok(st === 200 && h.ok === true, '都通即 200', JSON.stringify(h)); }

// ---------- 通讯录比对 ----------
const [u1] = await q(`insert into app_user (name, role, feishu_union_id, active) values ('虚构离职者', 'member', 'on_demo_left', true) returning id`);
await q(`insert into person (name, user_id, status) values ('虚构离职者', $1, 'active')`, [u1.id]);
const fakeFs = (async (path: string) => {
  if (path.startsWith('/auth/v3/')) return { tenant_access_token: 't-demo' };
  if (path.startsWith('/contact/v3/users/batch?user_id_type=union_id')) return { code: 0, data: { items: [{ union_id: 'on_demo_left', name: '虚构离职者', status: { is_resigned: true } }] } };
  if (path.startsWith('/contact/v3/users/batch?user_id_type=open_id')) return { code: 0, data: { items: [] } };
  if (path.startsWith('/contact/v3/users/on_')) return { code: 0, data: { user: { open_id: 'ou_botdemo0000001' } } };
  return { code: 1 };
}) as any;
const r = await contactSync({ FEISHU_APP_ID: 'a', FEISHU_APP_SECRET: 'b' } as any, run, fakeFs);
ok(r.checked >= 2, '比对了在用账号', JSON.stringify(r));
const [cc] = await q(`select kind, source from contact_change where user_id = $1`, [u1.id]);
ok(cc?.kind === 'left' && cc.source === 'sync', '离职记进通讯录变化', JSON.stringify(cc));
ok((await q(`select 1 from my_todo_all where kind = 'contact_change' and user_id = $1`, [hr.id])).length === 1, '进人事（有 people.manage 的人）待办');

// ---------- 飞书事件 ----------
await q(`select feishu_tenant_save('tk_demo')`);
const evEnv = { FEISHU_VERIFICATION_TOKEN: 'vt' } as any;
const post = (b: unknown) => new Request('https://x/feishu/event', { method: 'POST', body: JSON.stringify(b) });
ok((await feishuEvent(post({ type: 'url_verification', token: 'bad', challenge: 'c' }), evEnv, run, async () => 'tk_demo')).status === 403, '校验令牌不对拒绝');
ok((await (await feishuEvent(post({ type: 'url_verification', token: 'vt', challenge: 'c1' }), evEnv, run, async () => 'tk_demo')).json() as any).challenge === 'c1', '回 challenge');
const [u2] = await q(`insert into app_user (name, role, feishu_union_id, active) values ('虚构旧名', 'member', 'on_demo_rename', true) returning id`);
ok((await feishuEvent(post({ header: { token: 'vt', event_type: 'contact.user.updated_v3', tenant_key: 'other' }, event: { object: { union_id: 'on_demo_rename', name: '虚构新名' } } }), evEnv, run, async () => 'tk_demo')).status === 403, '别的租户的事件拒绝');
await feishuEvent(post({ header: { token: 'vt', event_type: 'contact.user.updated_v3', tenant_key: 'tk_demo' }, event: { object: { union_id: 'on_demo_rename', name: '虚构新名' } } }), evEnv, run, async () => 'tk_demo');
const [cr] = await q(`select kind, new_name, source from contact_change where user_id = $1`, [u2.id]);
ok(cr?.kind === 'renamed' && cr.new_name === '虚构新名' && cr.source === 'event', '改名事件记下', JSON.stringify(cr));

// ---------- 群里 @：两个应用不同时按 union_id 换 ----------
{ const m = await botOpenIds({ FEISHU_APP_ID: 'login', FEISHU_BOT_APP_ID: 'bot' } as any, 't', [{ name: '甲', feishu_union_id: 'on_x', feishu_open_id: 'ou_loginapp00001' }, { name: '乙', feishu_union_id: null, feishu_open_id: 'ou_loginapp00002' }], fakeFs);
  ok(m.get('甲') === 'ou_botdemo0000001' && !m.has('乙'), '按 union_id 换成发消息应用的 open_id；只有登录应用 open_id 的不乱用', JSON.stringify([...m])); }
{ const m = await botOpenIds({ FEISHU_APP_ID: 'login' } as any, 't', [{ name: '乙', feishu_union_id: null, feishu_open_id: 'ou_loginapp00002' }], fakeFs);
  ok(m.get('乙') === 'ou_loginapp00002', '同一个应用时登录记下的 open_id 照用'); }

// ---------- 对外地址可配、工具数 ----------
setSite('https://portal.example.org');
ok(SITE === 'https://portal.example.org' && OIDC_ISSUER === 'https://portal.example.org/oidc' && OIDC_DISCOVERY.token_endpoint === 'https://portal.example.org/oidc/token'
  && OIDC_CLIENTS.aldine.redirectUris[0].startsWith('https://portal.example.org/nas/aldine/'), '对外地址随环境变量改');
setSite(undefined); ok(SITE === DEFAULT_SITE, '不设即默认地址');
ok([...MCP_READ_TOOLS].every((t) => MCP_TOOLS.some((x) => x.name === t)), '只读工具都在工具清单里');

console.log(bad ? `linkage-x: ${bad}/${n} failed` : `linkage-x: all passed (${n})`);
if (bad) process.exit(1);
