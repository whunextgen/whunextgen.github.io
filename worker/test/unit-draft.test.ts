// 研究单元页的稿子（src/unit-draft.ts）：内存数据库里应用全部迁移，Aldine 用假的，照真的走单点登录。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import app, { ByteLru, draftDeps, isFileRoute, oidc, unitDraftRoute, OIDC_CLIENTS, OIDC_ISSUER, type Run } from '../src/index.ts';
import { unitDrafts, pickOutput, outputPath, DRAFT_KEEP_MS, DRAFT_RETRY_MS } from '../src/unit-draft.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };

const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p as any[])).rows as any[];
const user = async (name: string) => { const id = (await q(`insert into app_user (name, role, feishu_open_id) values ($1, 'member', $2) returning id`, [name, `test_${name}`]))[0].id as string; await q(`insert into person (name, user_id, status) values ($1, $2, 'active')`, [name, id]); return id; };
const P = await user('虚构负责人'), X = await user('虚构旁人'), G = await user('虚构离开的人');
const project = async (code: string, owner: string, layer: string, parent: string | null, aldine: string | null) => {
  const id = (await q(`insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values($1,$2,$3,$4,$5,true,false,'project') returning id`, [code, `虚构 ${code}`, owner, layer, parent]))[0].id as string;
  if (aldine) await q(`update project set aldine_main = $2 where id = $1`, [id, aldine]);
  return id;
};
const topic = await project('DEMO-T', P, 'big', null, null);
const U = await project('DEMO-1', P, 'paper', topic, 'demoproj01'), U2 = await project('DEMO-2', P, 'paper', topic, null), U3 = await project('DEMO-3', G, 'paper', topic, 'demoproj03');
await q(`update app_user set active = false where id = $1`, [G]);
await db.exec(`set role app_api`);
let turn: Promise<unknown> = Promise.resolve();   // PGlite 一条连接：设人和查询连着做，不让别人插进来
const run = ((u, text, params) => { const p = turn.then(async () => { await db.query(`select set_config('app.uid', $1, false)`, [u ?? '']); return (await db.query(text, params as any[])).rows as any[]; }); turn = p.catch(() => null); return p; }) as Run;

// ---------- 假的 Aldine ----------
const S = 'test-session-secret', SITE = 'https://clain-finance.pages.dev', CB = OIDC_CLIENTS.aldine.redirectUris[0], T0 = Date.parse('2026-12-30T06:05:00Z');
const enc = (s: string) => new TextEncoder().encode(s), b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as ArrayBuffer).toString('base64url');
const PDF = '%PDF-1.4\n虚构稿件\n%%EOF\n', url = (id: string, t: number) => `/nas/aldine/api/projects/${id}/output?branch=main&path=.aldine-out%2Fmain.pdf&t=${t}`;
const J = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...h } });
const sessions = new Map<string, string>(); let seen: string[] = [], logins: string[] = [];
const A = { down: false, denied: false, status: null as any, log: [{ hash: 'c'.repeat(40), date: '2026-12-30T05:00:00Z', author: '虚构负责人' }] as any[], pdf: PDF as string | null, big: 0, slow: 0 };
const reset = (o: Partial<typeof A> = {}) => { Object.assign(A, { down: false, denied: false, status: { running: false, result: { ok: true, pdf: '.aldine-out/main.pdf', pdfUrl: url('demoproj01', T0), pages: 3 }, finishedAt: T0 + 9 }, pdf: PDF, big: 0, slow: 0 }, o); seen = []; logins = []; };
const svc = { async fetch(req: Request): Promise<Response> {
  if (A.down) throw new Error('connect ECONNREFUSED');
  const u = new URL(req.url), p = u.pathname.replace('/nas/aldine', ''); seen.push(`${req.method} ${p}`);
  const ck = Object.fromEntries((req.headers.get('cookie') ?? '').split(/;\s*/).filter(Boolean).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]));
  if (p === '/api/auth/oauth/oidc') {
    const verifier = b64u(crypto.getRandomValues(new Uint8Array(32))), state = 'st' + Math.random().toString(16).slice(2), to = new URL(`${OIDC_ISSUER}/authorize`);
    for (const [k, v] of Object.entries({ response_type: 'code', client_id: 'aldine', redirect_uri: CB, scope: 'openid email profile', state, nonce: 'n1', code_challenge: b64u(await crypto.subtle.digest('SHA-256', enc(verifier))), code_challenge_method: 'S256' })) to.searchParams.set(k, v);
    return new Response(null, { status: 302, headers: { location: to.toString(), 'set-cookie': `aldine_oauth_state=${state}.${verifier}; Path=/nas/aldine` } });
  }
  if (p === '/api/auth/oauth/oidc/callback') {
    const verifier = ck.aldine_oauth_state.split('.')[1];
    const t = await (await oidc(new Request(`${SITE}/oidc/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: u.searchParams.get('code') ?? '', redirect_uri: CB, code_verifier: verifier, client_id: 'aldine' }) }), S, run, undefined)).json() as any;
    if (!t.id_token) return J({ error: t.error_description }, 400);
    const sid = 'SECRETSID' + Math.random().toString(16).slice(2), sub = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString()).sub;
    sessions.set(sid, sub); logins.push(sub);
    return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': `aldine_session=${sid}; Path=/nas/aldine` } });
  }
  if (!sessions.has(ck.aldine_session ?? '')) return J({ error: 'Sign in required' }, 401);
  if (p === '/api/auth/logout') { sessions.delete(ck.aldine_session); return J({ ok: true }); }
  if (A.slow) await new Promise((r) => setTimeout(r, A.slow));
  const [, , , , what = ''] = p.split('/');
  if (A.denied) return J({ error: 'Forbidden' }, 403);
  if (what === 'compile-status') return J(A.status);
  if (what === 'log') return J(A.log);
  if (what === '') return J({ id: 'demoproj01', rootFile: 'paper/main.tex' });
  if (what === 'output') {
    if (A.big) { let left = A.big; return new Response(new ReadableStream({ pull(c) { if (left <= 0) { c.close(); return; } left -= 65536; c.enqueue(new Uint8Array(65536)); } })); }
    return A.pdf === null ? J({ error: 'artifact not found' }, 404) : new Response(enc(A.pdf), { headers: { 'content-type': 'application/pdf' } });
  }
  return J({ error: 'not found' }, 404);
} };

// ---------- 记下所有日志，最后核对没有会话和地址 ----------
const logged: string[] = [], out: string[] = [];
for (const k of ['error', 'warn', 'info'] as const) console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
let clock = T0 + 60_000;
const make = (o = {}) => unitDrafts({ ...draftDeps(run, svc, S), memory: new ByteLru(1 << 20, 1 << 19), now: () => clock, ...o });
const get = async (drafts: ReturnType<typeof make>, unit: string, uid: string | null = X, tail = '', h: Record<string, string> = {}) => {
  const u = new URL(`https://x/api/unit-draft/${unit}${tail}`), r = await unitDraftRoute(new Request(u, { headers: h }), u, drafts, uid, {});
  if (!r) return { status: 0, text: '', result: null as any, r: null };
  const text = await r.text(); out.push(text, JSON.stringify([...r.headers]));
  let result: any = null; try { result = JSON.parse(text).result; } catch { /* PDF */ }
  return { status: r.status, text, result, r };
};

// ---------- 纯函数 ----------
ok(outputPath('main.tex') === '.aldine-out/main.pdf' && outputPath('paper/a.TEX') === 'paper/.aldine-out/a.pdf' && !outputPath('../x.tex') && !outputPath('/x.tex') && !outputPath(null), '主文件排出的 PDF 放在哪');
ok(pickOutput(null, 'p') === null && pickOutput({ result: null }, 'p') === null && pickOutput({ result: { ok: false, pdf: null } }, 'p') === 'failed' && pickOutput({ result: { pdf: 'a', pdfTruncated: true } }, 'p') === 'failed', '没排过、没排成分得开');
ok((pickOutput({ result: { pdfUrl: '/o?t=1', pdfStale: true }, finishedAt: T0 }, 'p') as any).at === null, '没成的那次的时间不当排版时间');

// ---------- 谁能看 ----------
reset(); let d = make();
ok((await get(d, U, null)).status === 401 && !seen.length, '没登录的不给，也不去 Aldine');
const env = { SESSION_SECRET: S, APP_ORIGIN: 'https://x', ALDINE: svc } as any;
for (const h of [{}, { cookie: 'fp_session=forged' }] as Record<string, string>[]) { const r = await app.fetch(new Request(`https://x/api/unit-draft/${U}`, { headers: h }), env).catch((e: any) => ({ status: String(e) })); ok(r.status === 401 && !seen.length, '整条接口：没有会话、会话是假的都拒绝', String(r.status)); }
ok(!isFileRoute(`/api/unit-draft/${U}`) && !isFileRoute(`/api/unit-draft/${U}/pdf`), '访问令牌不开这个接口');
const a = await get(d, U);
ok(a.status === 200 && a.result.state === 'ok' && a.result.typeset_at === new Date(T0).toISOString() && a.result.commit_at === '2026-12-30T05:00:00.000Z', '不在名单里的成员也看得到，带排版和提交时间', a.text);
ok(logins.join() === P, '以研究单元负责人的身份登录', logins.join());
ok(!/demoproj|nas\/aldine|sig=|SECRET/.test(a.text) && a.result.url.startsWith(`/api/unit-draft/${U}/pdf?v=`), '返回里没有项目编号、Aldine 地址和会话', a.text);
const pdf = await get(d, U, X, a.result.url.slice(a.result.url.indexOf('/pdf')));
ok(pdf.status === 200 && pdf.text === PDF && pdf.r!.headers.get('cache-control') === 'private, max-age=300' && logins.length === 1, 'PDF 从内存给，不再登录');
const part = await get(d, U, X, '/pdf', { range: 'bytes=0-4' });
ok(part.status === 206 && part.text === '%PDF-' && part.r!.headers.get('cache-control') === 'no-store', '接得住分段');
ok(sessions.size === 0 && seen.at(-1) === 'POST /api/auth/logout', '办完退出');
ok(!seen.some((x) => /mcp|\/compile$/.test(x)) && seen.filter((x) => x.startsWith('POST')).join() === 'POST /api/auth/logout', '不编译、不写', seen.join('; '));

// ---------- 项目由库里定 ----------
reset(); d = make();
await get(d, U, X, '?aldine=evilproj99&project=evilproj99&path=main.tex'); await get(d, U, X, '/pdf?v=evilproj99&project=evilproj99');
ok(seen.some((x) => x.includes('demoproj01')) && !seen.some((x) => x.includes('evil')), '网址里带的项目编号不理');
ok((await get(d, 'evilproj99')).status === 0 && (await get(d, topic)).status === 404 && (await get(d, '00000000-0000-4000-8000-000000000000')).status === 404, '只认研究单元的编号；课题、没有的单元不给');

// ---------- 同时打开、60 秒 ----------
reset({ slow: 20 }); d = make();
const many = await Promise.all(Array.from({ length: 30 }, (_, i) => get(d, U, i % 2 ? X : P, i % 3 ? '' : '/pdf')));
ok(many.every((x) => x.status === 200) && logins.length === 1 && seen.filter((x) => x.endsWith('/output')).length === 1, '30 人同时打开只登录一次、取一次', `${logins.length}`);
clock += DRAFT_KEEP_MS - 1; await get(d, U); ok(logins.length === 1, '60 秒内不再问');
clock += 2; await get(d, U); ok(logins.length === 2 && seen.filter((x) => x.endsWith('/output')).length === 1, '过了 60 秒再问一次；没重新排版的不重取 PDF');
A.status.result.pdfUrl = url('demoproj01', T0 + 3600_000); A.pdf = PDF.replace('稿件', '新稿'); clock += DRAFT_KEEP_MS + 1;
const fresh = await get(d, U), fp = await get(d, U, X, '/pdf'); ok(fresh.result.typeset_at === new Date(T0 + 3600_000).toISOString() && fp.text.includes('新稿'), '重新排过的换成新的');

// ---------- 各种没有稿的 ----------
const state = async (o: Partial<typeof A>, unit = U) => { reset(o); const x = await get(make(), unit); ok(x.status === 200 && (x.result.state === 'ok') === !!x.result.url, '有稿才有地址', x.text); return x.result.state; };
ok(await state({}, U2) === 'unbound' && !seen.length, '没绑定：不去 Aldine');
ok(await state({}, U3) === 'no_access' && !seen.length, '负责人已停用：不以他的身份登录');
ok(await state({ denied: true }) === 'no_access', '负责人打不开这个项目');
ok(await state({ status: { running: false, result: null, finishedAt: null }, pdf: null }) === 'never', '从没排过版');
ok(await state({ status: { running: false, result: { ok: false, pdf: null, errors: [] }, finishedAt: T0 } }) === 'failed', '最近一次没排出来');
ok(await state({ status: { running: true, result: null }, pdf: null }) === 'busy', '正在排');
ok(await state({ pdf: '%PDF-1.4\n写到一半' }) === 'failed', '不完整的 PDF 不给');
ok(await state({ pdf: '<html>%%EOF' }) === 'failed', '不是 PDF 的不给');
ok(await state({ down: true }) === 'down', '连不上');
for (const bad of ['https://evil.example/x.pdf', '//evil.example/nas/aldine/api/projects/demoproj01/output?x', '/nas/aldine/api/projects/otherproj1/output?path=a.pdf', '/nas/aldine/api/projects/demoproj01/files?path=a'])
  ok(await state({ status: { result: { ok: true, pdfUrl: bad } } }) === 'down' && !seen.some((x) => /output|files|evil/.test(x)), '地址不对的不去取', bad);
reset({ big: 1 << 20 }); const big = await get(make({ max: 1 << 18 }), U); ok(big.result.state === 'large' && !big.result.url, '超过上限的不收', big.text);
reset({ status: { result: null, finishedAt: null }, log: A.log }); const old = await get(make(), U);
ok(old.result.state === 'ok' && old.result.typeset_at === null && old.result.url, 'Aldine 重启过、不记得哪次排的：按主文件找到留着的那份，时间留空');
reset({ status: { result: null, lastPdf: { pdfUrl: url('demoproj01', T0), compileId: T0, pdfStale: false } } }); ok((await get(make(), U)).result.typeset_at === new Date(T0).toISOString(), '新版 Aldine 给的 lastPdf');
// 没有响应：很快可以重试；一直不回话的到时先告诉人
reset({ down: true }); d = make(); await get(d, U); A.down = false; clock += DRAFT_RETRY_MS + 1; ok((await get(d, U)).result.state === 'ok', '恢复以后重试就有');
reset({ slow: 80 }); d = make({ wait: 20 }); ok((await get(d, U)).result.state === 'down', '等太久的先说没有响应');
await new Promise((r) => setTimeout(r, 400)); ok((await get(d, U)).result.state === 'ok' && logins.length === 1, '那一次读完的留给下一次');
ok((await get(d, U, X, '/pdf')).status === 200, '取得到 PDF'); reset({ down: true }); ok((await get(make(), U, X, '/pdf')).status === 502, '取不到的 PDF 说明');

ok(logged.length > 0 && !logged.concat(out).some((x) => /SECRETSID|aldine_session|\/output\?|code=|evil/.test(x)), '日志和返回里没有会话、授权码、PDF 地址', logged.join('\n'));
console.log(`unit-draft: ${n - bad}/${n}`);
if (bad) process.exit(1);
