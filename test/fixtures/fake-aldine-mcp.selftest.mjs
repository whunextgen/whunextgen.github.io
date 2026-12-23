// 假 Aldine 的自测：node test/fixtures/fake-aldine-mcp.selftest.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createFakeAldine } from './fake-aldine-mcp.mjs';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }, eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const SITE = 'https://zhengze.example', CB = `${SITE}/cb`;
const f = createFakeAldine({ site: SITE, users: [{ id: 'u1', name: '虚构甲', email: 'a@example.com', sub: 's1' }, { id: 'u2', name: '虚构乙', email: 'b@example.com', sub: 's2' }],
  projects: [{ id: 'proj1', name: '一', owner: 'u1', files: { 'main.tex': 'first line here\nsame words\nsame words\n' } }, { id: 'proj2', name: '二', owner: 'u2', access: { u1: 'view' }, files: { 'main.tex': 'other text here' } }],
  // 正则一侧的换令牌：授权码写成「编号|nonce」
  oidc: async (r) => { const [sub, nonce] = new URLSearchParams(await r.text()).get('code').split('|'); return Response.json({ id_token: `x.${Buffer.from(JSON.stringify({ sub, nonce })).toString('base64url')}.x` }); } });
const get = (p, h = {}, o = {}) => f.fetch(new Request(`${SITE}/nas/aldine${p}`, { headers: h, ...o }));
const form = (p, o) => get(p, { 'content-type': 'application/x-www-form-urlencoded' }, { method: 'POST', body: new URLSearchParams(o).toString() });
const parse = async (r) => { const t = await r.text(); return JSON.parse(/event-stream/.test(r.headers.get('content-type')) ? t.split('\n').find((l) => l.startsWith('data:')).slice(5) : t); };
const call = async (token, name, args = {}, o = {}) => { const r = await get('/mcp', { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }), ...o });
  if (r.status !== 200) return { status: r.status }; const m = await parse(r); assert.equal(m.id, 7); const t = m.result.content[0].text; return { isError: !!m.result.isError, data: m.result.isError ? t : JSON.parse(t) }; };

// 单点登录、Cookie 只对网页接口有效
const st = await get('/api/auth/oauth/oidc'), au = new URL(st.headers.get('location')), stc = st.headers.get('set-cookie').split(';')[0];
eq((await get(`/api/auth/oauth/oidc/callback?state=${au.searchParams.get('state')}&code=s1`)).status, 400, '没有 state Cookie 的回调不认');
const cb = await get(`/api/auth/oauth/oidc/callback?state=${au.searchParams.get('state')}&code=${encodeURIComponent(`s1|${au.searchParams.get('nonce')}`)}`, { cookie: stc });
const sid = /aldine_session=[^;]+/.exec(cb.headers.getSetCookie().join('\n'))[0];
eq((await (await get('/api/auth/me', { cookie: sid })).json()).user.id, 'u1'); eq((await (await get('/api/projects', { cookie: sid })).json()).length, 2);
eq((await get('/mcp', { cookie: sid }, { method: 'POST', body: '{}' })).status, 401, '/mcp 不认登录 Cookie');
await get('/api/auth/logout', { cookie: sid }, { method: 'POST', body: '{}' }); eq(f.openSessions(), 0);

// OAuth：登记、同意、换令牌
const { client_id } = await (await get('/oauth/register', {}, { method: 'POST', body: JSON.stringify({ redirect_uris: [CB] }) })).json();
const verifier = 'v'.repeat(50), auth = (o = {}) => `${SITE}/nas/aldine/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id, redirect_uri: CB, state: 'st1', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', scope: 'projects', ...o })}`;
await assert.rejects(f.consent(auth({ redirect_uri: 'https://evil.example/' }), 'u1'), /not registered/); await assert.rejects(f.consent(auth({ code_challenge: 'x' }), 'u1'), /code_challenge/); n += 2;
eq(new URL(await f.consent(auth(), 'u1', 'deny')).searchParams.get('error'), 'access_denied');
eq((await get('/api/oauth/consent', {}, { method: 'POST', body: '{}' })).status, 401, '没登录 Aldine 的不能同意');
const code = async () => { const b = new URL(await f.consent(auth(), 'u1')); assert.equal(b.searchParams.get('state'), 'st1'); return b.searchParams.get('code'); };
const swap = async (c, v = verifier) => (await form('/oauth/token', { grant_type: 'authorization_code', code: c, client_id, redirect_uri: CB, code_verifier: v })).json();
eq((await swap(await code(), 'w'.repeat(50))).error, 'invalid_grant', 'PKCE 不对'); eq(f.exchanges, 0);
const c1 = await code(), t1 = await swap(c1);
ok(t1.access_token.startsWith('aldn_') && t1.refresh_token.startsWith('aldr_') && t1.expires_in === 86400);
ok((await call(t1.access_token, 'ping')).data.ok); eq((await swap(c1)).error, 'invalid_grant'); eq((await call(t1.access_token, 'ping')).status, 401, '授权码重放作废整组');
// 刷新轮换、重放、过期、作废
const re = async (t) => (await form('/oauth/token', { grant_type: 'refresh_token', refresh_token: t, client_id })).json();
let t2 = await swap(await code()); f.expireAccess('u1'); eq((await call(t2.access_token, 'ping')).status, 401);
const t3 = await re(t2.refresh_token); ok((await call(t3.access_token, 'ping')).data.ok); eq((await re(t2.refresh_token)).error, 'invalid_grant'); eq((await call(t3.access_token, 'ping')).status, 401, '旧刷新令牌再来，新的也作废');
t2 = await swap(await code()); await form('/oauth/revoke', { token: t2.refresh_token }); eq((await call(t2.access_token, 'ping')).status, 401);

// 工具：权限、版本、四种错误、批注
const T = (await swap(await code())).access_token, args = { project: 'proj1', path: 'main.tex' };
for (f.rpc of ['json', 'sse']) eq((await call(T, 'read_file', args)).data.totalLines, 4);
const v0 = (await call(T, 'read_file', args)).data.contentVersion;
ok((await call(T, 'edit_file', { ...args, base_version: v0, edits: [{ quote: 'first line', replacement: 'opening line' }] })).data.commit); eq(f.file('proj1', 'main.tex').split('\n')[0], 'opening line here');
const e = async (tool, a) => { const r = await call(T, tool, { ...args, ...a }); assert.equal(r.isError, false); return r.data.error; };
eq(await e('edit_file', { base_version: v0, edits: [{ quote: 'opening line', replacement: '' }] }), 'version_conflict');
eq(await e('edit_file', { edits: [{ quote: 'not in the file', replacement: '' }] }), 'stale_anchor');
eq(await e('edit_file', { edits: [{ quote: 'same words', replacement: '' }] }), 'ambiguous_anchor');
f.editing = { project: 'proj1', path: 'main.tex', editors: ['虚构乙'] }; eq(await e('edit_file', { edits: [{ quote: 'opening line', replacement: '' }] }), 'user_editing'); f.editing = null;
eq(await e('batch_write', { message: 'm', files: [{ path: 'new.tex', content: 'x' }, { path: 'main.tex', edits: [{ quote: 'not in the file', replacement: '' }] }] }), 'stale_anchor'); eq(f.file('proj1', 'new.tex'), undefined, '有一处不行全部不写');
ok((await call(T, 'write_file', { project: 'proj2', path: 'main.tex', content: 'x' })).isError, '只读的不能写'); ok((await call(T, 'read_file', { project: 'nosuch', path: 'x' })).isError);
const cid = (await call(T, 'add_comment', { ...args, quote: 'opening line', body: 'why', suggestion: 'first line' })).data.id;
await call(T, 'reply_comment', { project: 'proj1', comment_id: cid, body: 'ok' }); eq((await call(T, 'list_comments', { project: 'proj1' })).data.comments[0].replies.length, 1);
ok((await call(T, 'accept_suggestion', { project: 'proj1', comment_id: cid })).data.accepted); eq((await call(T, 'list_comments', { project: 'proj1' })).data.comments.length, 0);

// 慢编译：断开后接着编，不另起一次；不回话、断网
f.compile = 'slow'; const ac = new AbortController(), slow = call(T, 'compile', { project: 'proj1' }, { signal: ac.signal }); setTimeout(() => ac.abort(), 20); await assert.rejects(slow); n++;
const status = async () => (await get('/api/projects/proj1/compile-status?branch=main', { authorization: `Bearer ${T}` })).json();
ok((await status()).running); f.finishCompile('proj1'); const done = await status(); ok(!done.running && done.result.ok && done.finishedAt); eq(f.compiles, 1); ok((await call(T, 'get_pdf_url', { project: 'proj1' })).data.pdfUrl.includes('sig='));
f.hang = { tool: 'write_file', when: 'after' }; const ac2 = new AbortController(), h = call(T, 'write_file', { project: 'proj1', path: 'late.tex', content: 'late' }, { signal: ac2.signal }); setTimeout(() => ac2.abort(), 20); await assert.rejects(h); n++; eq(f.file('proj1', 'late.tex'), 'late'); f.hang = null;
f.down = true; await assert.rejects(call(T, 'ping'), /fetch failed/); n++; f.down = false;
eq((await get('/mcp', { authorization: `Bearer ${T}` }, { method: 'POST', body: 'x'.repeat(2 * 1024 * 1024 + 1) })).status, 413);
ok(f.requests.some((r) => r.via === 'browser') && f.calls('write_file').at(-1).args.path === 'late.tex' && f.calls('write_file').at(-1).user === 'u1', '记下每个请求');
console.log(`fake-aldine-mcp 自测：${n} 项通过`);
