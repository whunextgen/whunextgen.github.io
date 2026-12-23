// 假的 Aldine，供「正则 MCP 并入 Aldine 工具」的测试用。只在内存里，不监听端口：createFakeAldine() 返回的对象直接当 env.ALDINE 用。
// 路径和行为照上游（trahloff/Aldine 的 apps/server/src/oauth/*、mcp/server.ts、mcp/tools.ts）：
//   单点登录：GET /api/auth/oauth/oidc → 正则授权 → 回调换令牌 → aldine_session Cookie
//   OAuth 2.1：/oauth/register、同意页的 /api/oauth/client 与 /api/oauth/consent（只认浏览器会话）、/oauth/token（授权码、刷新并轮换）、/oauth/revoke
//   /mcp：无状态，只认 Bearer（登录 Cookie 回 401），回 SSE（默认）或 JSON；结构化错误不带 isError
// 全部是虚构数据。令牌都是明显的假值，带 FAKE 字样。
import { createHash, randomBytes } from 'node:crypto';

export const DEFAULT_PATHS = {
  authorize: '/oauth/authorize', token: '/oauth/token', register: '/oauth/register', revoke: '/oauth/revoke',
  client: '/api/oauth/client', consent: '/api/oauth/consent', tokens: '/api/tokens', mcp: '/mcp',
};
export const FAKE_TOOLS = ['ping', 'list_projects', 'project_structure', 'read_file', 'edit_file', 'write_file', 'batch_write', 'commit', 'compile', 'get_pdf_url', 'wordcount',
  'list_citations', 'list_labels', 'references_add', 'list_comments', 'add_comment', 'reply_comment', 'resolve_comment', 'edit_comment', 'assign_comment', 'accept_suggestion',
  'delete_comment', 'list_people', 'create_project', 'trash_project'];
const WRITES = new Set(['edit_file', 'write_file', 'batch_write', 'commit', 'references_add', 'accept_suggestion', 'trash_project']);
const BROWSER = 'x-fake-browser';   // 测试里「成员的浏览器」发的请求带这个头，好与正则服务器发的分开
const MCP_BODY_MAX = 2 * 1024 * 1024;

const b64u = (b) => Buffer.from(b).toString('base64url');
const rnd = (n = 18) => b64u(randomBytes(n)).replace(/[-_]/g, 'x');
const s256 = (v) => createHash('sha256').update(v).digest('base64url');
const reply = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const cookiesOf = (req) => Object.fromEntries((req.headers.get('cookie') ?? '').split(/;\s*/).filter(Boolean).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]));
class Denied extends Error {}

/**
 * users: [{ id, name, email, sub }]，sub 是正则的账号编号（单点登录用）
 * projects: [{ id, name, owner, access: { 用户编号: 'edit' | 'view' }, files: { 路径: 正文 } }]
 * oidc: 正则一侧的 fetch（只会请求 /oidc/token），不给则不能单点登录
 */
export function createFakeAldine({ site = 'https://zhengze.example', base = '/nas/aldine', users = [], projects = [], oidc = null, paths = {} } = {}) {
  const P = { ...DEFAULT_PATHS, ...paths }, issuer = `${site}${base}`;
  const sessions = new Map(), clients = new Map(), codes = new Map(), access = new Map(), refresh = new Map(), oidcState = new Map();
  const store = new Map();
  let n = 0;
  const secrets = new Set();
  const issue = (prefix) => { const t = `${prefix}FAKE_${rnd()}`; secrets.add(t); return t; };

  const fake = {
    requests: [],          // 收到的每个请求：{ method, path, query, via: server|browser, auth: cookie|bearer|none, user, rpc, tool, args, body }
    issuer, paths: P,
    // ---- 可配置 ----
    rpc: 'sse',            // sse | json
    down: false,           // true：连不上（fetch 直接抛错）
    hang: null,            // { tool, when: 'before' | 'after' }：不回话直到对方中止；after 是先改了再不回话
    accessTtl: 86400,      // 新发访问令牌的有效秒数
    refreshDelay: 0,       // 刷新要多久（毫秒），用来让并发撞在一起
    editing: null,         // { project, path, editors }：有人正在这里打字
    huge: 0,               // read_file 返回这么多字节
    compile: 'ok',         // ok | slow（等 finishCompile）| fail
    // ---- 计数 ----
    compiles: 0, refreshes: 0, exchanges: 0, registrations: 0, lastResult: null,
    browserHeader: BROWSER,
  };
  const wait = (ms, signal) => new Promise((ok, no) => {
    const t = ms === Infinity ? null : setTimeout(ok, ms);
    const stop = () => { clearTimeout(t); no(new DOMException('aborted', 'AbortError')); };
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  });

  // ---------- 项目 ----------
  const addProject = (p) => {
    const q = { id: p.id, name: p.name, owner: p.owner, access: { ...(p.access ?? {}), [p.owner]: 'edit' }, version: 1, files: new Map(), comments: [], commits: [], agentCreated: !!p.agentCreated, compile: { running: false, result: null, finishedAt: null, done: null } };
    for (const [path, content] of Object.entries(p.files ?? {})) q.files.set(path, { content, version: 1 });
    commit(q, 'Create project', null);
    store.set(q.id, q); return q;
  };
  const commit = (p, message, by) => { const hash = createHash('sha1').update(`${p.id}${++n}`).digest('hex'); p.commits.unshift({ hash, message, author: by ? 'Assistant' : 'Aldine', onBehalfOf: by?.name ?? null, date: new Date().toISOString() }); return hash; };
  const head = (p) => ({ branch: 'main', head: p.commits[0].hash });
  const projectOf = (user, id, write = false) => {
    if (!id) throw new Denied('Pass a project id — this token is not scoped to a single project (use list_projects)');
    const p = store.get(id);
    if (!p) throw new Denied(`No project "${id}" is reachable with this token — call list_projects for the ids you can use`);
    if (!p.access[user.id]) throw new Denied('You do not have access to this project');
    if (write && p.access[user.id] !== 'edit') throw new Denied('You can view this project, not change it: ask its owner for edit access');
    return p;
  };
  const candidates = (text, at) => at.slice(0, 3).map((i, k) => ({ line: text.slice(0, i).split('\n').length, text: text.slice(text.lastIndexOf('\n', i) + 1).split('\n')[0], occurrence: k + 1 }));
  const anchor = (text, e, i) => {
    if (typeof e.quote !== 'string' || e.quote.length < 8) return { error: 'invalid_quote', edit_index: i, reason: 'the quote must be at least 8 characters', candidates: [] };
    const hits = []; for (let at = text.indexOf(e.quote); at >= 0; at = text.indexOf(e.quote, at + 1)) hits.push(at);
    if (!hits.length) return { error: 'stale_anchor', edit_index: i, reason: 'the quote is not in the file — re-read it and anchor on the current text (candidates are the nearest lines)', candidates: candidates(text, [0]) };
    if ((hits.length > 1 && !e.occurrence) || (e.occurrence ?? 1) > hits.length) return { error: 'ambiguous_anchor', edit_index: i, reason: `the quote appears ${hits.length} times — resend with the occurrence of the candidate you mean (no re-read needed)`, candidates: candidates(text, hits) };
    return { at: hits[(e.occurrence ?? 1) - 1] };
  };
  const conflict = (p, path, baseVersion) => {
    const f = p.files.get(path), v = f?.version ?? 0;
    return baseVersion !== undefined && (v > baseVersion || baseVersion > p.version) ? { error: 'version_conflict', reason: 'this file changed after that read', currentVersion: p.version, fileVersion: v } : null;
  };
  const applyEdits = (p, path, edits, force) => {
    const f = p.files.get(path); if (!f) throw new Denied(`No file "${path}" on this branch`);
    if (fake.editing?.project === p.id && fake.editing.path === path && !force) {
      const blocked = [{ path, edit_index: 0, editors: fake.editing.editors, retry_after_ms: 4000 }];
      return { error: 'user_editing', edit_index: 0, editors: fake.editing.editors, retry_after_ms: 4000, blocked, reason: 'someone is typing there right now' };
    }
    let text = f.content;
    for (const [i, e] of edits.entries()) { const a = anchor(text, e, i); if (a.error) return a; text = text.slice(0, a.at) + e.replacement + text.slice(a.at + e.quote.length); }
    return { text };
  };
  const put = (p, path, content) => { p.version++; p.files.set(path, { content, version: p.version }); };
  const thread = (p, id) => { const c = p.comments.find((x) => x.id === id); if (!c) throw new Denied('No such comment'); return c; };
  const findThread = (user, a, write) => { if (a.project) { const p = projectOf(user, a.project, write); return [p, thread(p, a.comment_id)]; } throw new Denied('Pass a project id — this token is not scoped to a single project (use list_projects)'); };
  const pdf = (p) => ({ pdfUrl: `${issuer}/api/projects/${p.id}/output?branch=main&path=.aldine-out%2Fmain.pdf&exp=1&sig=FAKESIG`, pdfFile: '.aldine-out/main.pdf', pages: 3, deepLink: `${issuer}/p/${p.id}` });
  // 编译：对方断开不影响它接着编；slow 的等 finishCompile
  const startCompile = (p) => {
    if (p.compile.running) return p.compile.promise;
    fake.compiles++;
    const c = p.compile; c.running = true;
    c.promise = new Promise((ok) => { c.done = () => {
      const bad = fake.compile === 'fail';
      c.result = { ok: !bad, pdf: bad ? null : '.aldine-out/main.pdf', pdfUrl: bad ? null : `${base}/api/projects/${p.id}/output?branch=main&path=.aldine-out%2Fmain.pdf&t=1`, pages: bad ? null : 3,
        errors: bad ? [{ type: 'error', file: 'main.tex', line: 2, message: 'Undefined control sequence' }] : [], log: '', durationMs: 5 };
      c.running = false; c.finishedAt = Date.now(); ok(c.result);
    }; });
    if (fake.compile !== 'slow') c.done();
    return c.promise;
  };
  fake.finishCompile = (id) => store.get(id).compile.done?.();

  // ---------- 工具 ----------
  const tools = {
    ping: (u) => ({ ok: true, user: u.name }),
    list_projects: (u) => ({ projects: [...store.values()].filter((p) => p.access[u.id]).map((p) => ({ id: p.id, name: p.name, branches: ['main'], rootFile: 'main.tex', engine: 'pdflatex', agentCreated: p.agentCreated, canEdit: p.access[u.id] === 'edit' })) }),
    project_structure: (u, a) => { const p = projectOf(u, a.project); return { files: [...p.files.keys()], rootFile: 'main.tex', engine: 'pdflatex', memory: [...p.files.keys()].filter((f) => /^(FINDINGS|DECISIONS|TASKS|RESULTS)\.md$/.test(f)), contentVersion: p.version, ...head(p) }; },
    read_file: (u, a) => {
      const p = projectOf(u, a.project), f = p.files.get(a.path); if (!f) throw new Denied(`No file "${a.path}" on this branch`);
      const lines = f.content.split('\n'), from = a.from_line ?? 1, to = Math.min(a.to_line ?? lines.length, lines.length);
      return { content: fake.huge ? 'x'.repeat(fake.huge) : lines.slice(from - 1, to).join('\n'), totalLines: lines.length, ...(a.from_line || a.to_line ? { from_line: from, to_line: to } : {}), path: a.path, contentVersion: p.version, fileVersion: f.version, ...head(p) };
    },
    edit_file: (u, a) => {
      const p = projectOf(u, a.project, true), fail = (b) => ({ ...b, path: a.path, contentVersion: p.version, ...head(p) });
      const c = conflict(p, a.path, a.base_version); if (c) return fail(c);
      const r = applyEdits(p, a.path, a.edits, a.force); if (r.error) return fail(r);
      put(p, a.path, r.text); const h = commit(p, a.message ?? `Edit ${a.path}`, u);
      return { applied: a.edits.length, path: a.path, contentVersion: p.version, fileVersion: p.version, commit: h, ...head(p) };
    },
    write_file: (u, a) => {
      const p = projectOf(u, a.project, true), c = conflict(p, a.path, a.base_version);
      if (c) return { ...c, path: a.path, contentVersion: p.version, ...head(p) };
      put(p, a.path, a.content); const h = commit(p, a.message ?? `Update ${a.path}`, u);
      return { ok: true, path: a.path, contentVersion: p.version, fileVersion: p.version, commit: h, ...head(p) };
    },
    batch_write: (u, a) => {
      const p = projectOf(u, a.project, true), todo = [];
      for (const f of a.files) {
        const fail = (b) => ({ ...b, path: f.path, contentVersion: p.version, ...head(p) });
        const c = conflict(p, f.path, f.base_version); if (c) return fail(c);
        if (f.content !== undefined) { todo.push([f.path, f.content]); continue; }
        const r = applyEdits(p, f.path, f.edits ?? [], a.force); if (r.error) return fail(r);
        todo.push([f.path, r.text]);
      }
      for (const [path, text] of todo) put(p, path, text);
      const h = commit(p, a.message, u);
      return { ok: true, paths: todo.map(([x]) => x), contentVersion: p.version, commit: h, ...head(p) };
    },
    commit: (u, a) => { const p = projectOf(u, a.project, true); return { committed: false, ...head(p) }; },
    compile: async (u, a, signal) => {
      const p = projectOf(u, a.project), run = startCompile(p);
      const r = await Promise.race([run, wait(Infinity, signal)]);
      return { ok: r.ok, errors: r.errors, errorsTotal: r.errors.length, warningsTotal: 0, ...(r.ok ? pdf(p) : { pdfUrl: null, pages: null }), pdfStale: false, contentVersion: p.version, ...head(p) };
    },
    get_pdf_url: (u, a) => { const p = projectOf(u, a.project); if (!p.compile.result?.ok) throw new Denied('No output yet — compile first'); return { ok: true, ...pdf(p), pdfStale: false, ...head(p) }; },
    wordcount: (u, a) => { const p = projectOf(u, a.project); return { rootFile: 'main.tex', total: p.files.get('main.tex')?.content.split(/\s+/).length ?? 0, files: [], ...head(p) }; },
    list_citations: (u, a) => ({ citations: [], ...head(projectOf(u, a.project)) }),
    list_labels: (u, a) => ({ labels: [], ...head(projectOf(u, a.project)) }),
    references_add: (u, a) => { const p = projectOf(u, a.project, true), file = a.bibFile ?? 'references.bib'; put(p, file, `${p.files.get(file)?.content ?? ''}@misc{fake2026,}\n`); commit(p, 'Add reference', u); return { key: 'fake2026', bibFile: file, duplicate: false, created: false, ...head(p) }; },
    list_comments: (u, a) => { const p = projectOf(u, a.project); return { comments: p.comments.filter((c) => (a.include_resolved || !c.resolved) && (!a.path || c.path === a.path)), ...head(p) }; },
    add_comment: (u, a) => {
      const p = projectOf(u, a.project), f = p.files.get(a.path); if (!f) throw new Denied(`No file "${a.path}" on this branch`);
      const at = anchor(f.content, a, 0); if (at.error) { const { edit_index, ...e } = at; return { ...e, path: a.path, ...head(p) }; }
      const c = { id: `c${rnd(6)}`, path: a.path, line: f.content.slice(0, at.at).split('\n').length, quote: a.quote, author: 'Assistant', onBehalfOf: u.name, body: a.body, suggestion: a.suggestion ?? null, resolved: false, assignee: null, replies: [] };
      p.comments.push(c); return { id: c.id, path: c.path, line: c.line, ...head(p) };
    },
    reply_comment: (u, a) => { const [, c] = findThread(u, a); c.replies.push({ author: 'Assistant', onBehalfOf: u.name, body: a.body }); return { id: c.id, replies: c.replies.length }; },
    resolve_comment: (u, a) => { const [, c] = findThread(u, a); c.resolved = a.resolved !== false; return { id: c.id, resolved: c.resolved }; },
    edit_comment: (u, a) => { const [, c] = findThread(u, a); if (a.reply_index === undefined) { if (a.body) c.body = a.body; if (a.suggestion !== undefined) c.suggestion = a.suggestion; } else c.replies[a.reply_index].body = a.body; return { id: c.id, edited: true }; },
    assign_comment: (u, a) => { const [, c] = findThread(u, a); c.assignee = a.to === 'me' ? u.name : a.to; return { id: c.id, assignee: c.assignee }; },
    delete_comment: (u, a) => { const [p, c] = findThread(u, a, true); p.comments = p.comments.filter((x) => x !== c); return { id: c.id, deleted: true }; },
    accept_suggestion: (u, a) => {
      const [p, c] = findThread(u, a, true), r = applyEdits(p, c.path, [{ quote: c.quote, replacement: c.suggestion ?? '' }], a.force);
      if (r.error) return { error: r.error, reason: r.reason, quote: c.quote, path: c.path, ...(r.blocked ? { editors: r.editors, retry_after_ms: r.retry_after_ms, blocked: r.blocked } : {}), ...head(p) };
      put(p, c.path, r.text); c.resolved = true; return { id: c.id, accepted: true, resolved: true, path: c.path, contentVersion: p.version, commit: commit(p, a.message ?? `Accept suggestion in ${c.path}`, u), ...head(p) };
    },
    list_people: (u, a) => { const p = projectOf(u, a.project); return { people: Object.keys(p.access).map((id) => users.find((x) => x.id === id)?.name) }; },
    create_project: (u, a) => { const p = addProject({ id: `new${++n}proj`, name: a.name, owner: u.id, agentCreated: true, files: { 'main.tex': '\\documentclass{article}\n', 'references.bib': '' } }); return { id: p.id, name: p.name, contentVersion: p.version, files: [...p.files.keys()] }; },
    trash_project: (u, a) => { const p = projectOf(u, a.project, true); store.delete(p.id); return { trashed: true }; },
  };

  const mcp = async (req, rec, user) => {
    if (req.method !== 'POST') return reply({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null }, 405);
    if (Buffer.byteLength(rec.body) > MCP_BODY_MAX) return reply({ error: 'Request body is too large' }, 413);
    let m; try { m = JSON.parse(rec.body); } catch { return reply({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }, 400); }
    rec.rpc = m.method;
    if (m.id === undefined) return new Response(null, { status: 202 });
    const out = (result, error) => {
      const msg = JSON.stringify({ jsonrpc: '2.0', id: m.id, ...(error ? { error } : { result }) });
      return fake.rpc === 'json' ? new Response(msg, { headers: { 'content-type': 'application/json' } })
        : new Response(`: keep-alive\n\nevent: message\ndata: ${msg}\n\n`, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
    };
    if (m.method === 'initialize') return out({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'aldine', version: 'fake' } });
    if (m.method === 'tools/list') return out({ tools: FAKE_TOOLS.map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })) });
    if (m.method !== 'tools/call') return out(null, { code: -32601, message: 'Method not found' });
    const name = m.params?.name, args = m.params?.arguments ?? {};
    rec.tool = name; rec.args = args;
    if (!Object.hasOwn(tools, name)) return out(null, { code: -32602, message: `Tool ${name} not found` });
    const hung = fake.hang?.tool === name ? fake.hang : null;
    if (hung?.when === 'before') await wait(Infinity, req.signal);
    let result;
    try { const body = await tools[name](user, args, req.signal); fake.lastResult = body; result = { content: [{ type: 'text', text: JSON.stringify(body) }] }; }
    catch (e) { if (!(e instanceof Denied)) throw e; fake.lastResult = e.message; result = { content: [{ type: 'text', text: e.message }], isError: true }; }
    if (hung) await wait(Infinity, req.signal);
    return out(result);
  };

  // ---------- OAuth ----------
  const oauthError = (error, error_description, status = 400) => reply({ error, error_description }, status, { 'cache-control': 'no-store' });
  const mint = (userId, clientId, family) => {
    const token = issue('aldn_'), r = issue('aldr_');
    access.set(token, { userId, family, exp: Date.now() + fake.accessTtl * 1000, revoked: false });
    refresh.set(r, { userId, clientId, family, access: token, used: false, revoked: false });
    return { access_token: token, token_type: 'Bearer', expires_in: fake.accessTtl, refresh_token: r, scope: 'projects' };
  };
  const burn = (family) => { for (const t of [...access.values(), ...refresh.values()]) if (t.family === family) t.revoked = true; };
  const authorizeParams = (g) => {
    const c = clients.get(g('client_id'));
    if (!c) return oauthError('invalid_client', 'Unknown client');
    if (!c.redirectUris.includes(g('redirect_uri'))) return oauthError('invalid_request', 'redirect_uri is not registered');
    if (g('response_type') !== 'code') return oauthError('invalid_request', 'response_type must be "code"');
    if (g('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(g('code_challenge') ?? '')) return oauthError('invalid_request', 'code_challenge (S256, base64url) is required');
    if (g('scope') && g('scope').split(' ').some((x) => x !== 'projects')) return oauthError('invalid_scope', 'Only the "projects" scope is available');
    if (g('resource') && g('resource') !== `${issuer}/mcp`) return oauthError('invalid_target', "resource must be this server's MCP endpoint");
    return c;
  };
  const token = async (body) => {
    const f = new URLSearchParams(body), g = (k) => f.get(k);
    if (g('resource') && g('resource') !== `${issuer}/mcp`) return oauthError('invalid_target', "resource must be this server's MCP endpoint");
    if (g('grant_type') === 'authorization_code') {
      const c = codes.get(g('code'));
      if (c?.used) { burn(c.family); return oauthError('invalid_grant', 'The authorization code is invalid or has expired'); }
      if (c) c.used = true;
      if (!c || c.clientId !== g('client_id') || c.redirectUri !== g('redirect_uri') || s256(g('code_verifier') ?? '') !== c.challenge) return oauthError('invalid_grant', 'The authorization code is invalid or has expired');
      fake.exchanges++; c.family = rnd();
      return reply(mint(c.userId, c.clientId, c.family), 200, { 'cache-control': 'no-store' });
    }
    if (g('grant_type') === 'refresh_token') {
      fake.refreshes++;
      const r = refresh.get(g('refresh_token')), bad = () => oauthError('invalid_grant', 'The refresh token is invalid, expired, or revoked');
      if (!r || r.revoked) return bad();
      if (r.used) { burn(r.family); return bad(); }       // 换过的刷新令牌再来：整组作废（与上游一致）
      if (r.clientId !== g('client_id')) return bad();
      r.used = true; access.get(r.access).revoked = true;
      const next = mint(r.userId, r.clientId, r.family);
      if (fake.refreshDelay) await new Promise((ok) => setTimeout(ok, fake.refreshDelay));
      return r.revoked ? bad() : reply(next, 200, { 'cache-control': 'no-store' });
    }
    return oauthError('unsupported_grant_type', 'grant_type must be authorization_code or refresh_token');
  };
  const discovery = () => ({ issuer, authorization_endpoint: `${issuer}${P.authorize}`, token_endpoint: `${issuer}${P.token}`, registration_endpoint: `${issuer}${P.register}`, revocation_endpoint: `${issuer}${P.revoke}`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true, scopes_supported: ['projects'] });

  // ---------- 单点登录 ----------
  const ssoStart = () => {
    const state = rnd(), verifier = b64u(randomBytes(32)), nonce = rnd(), cb = `${issuer}/api/auth/oauth/oidc/callback`, to = new URL(`${site}/oidc/authorize`);
    oidcState.set(state, { verifier, nonce, cb });
    for (const [k, v] of Object.entries({ response_type: 'code', client_id: 'aldine', redirect_uri: cb, scope: 'openid email profile', state, nonce, code_challenge: s256(verifier), code_challenge_method: 'S256' })) to.searchParams.set(k, v);
    return new Response(null, { status: 302, headers: { location: to.toString(), 'set-cookie': `aldine_oauth_state=${state}; HttpOnly; SameSite=Lax; Path=${base}; Max-Age=600; Secure` } });
  };
  const ssoBack = async (u, cookie) => {
    const state = u.searchParams.get('state'), s = oidcState.get(state);
    if (!s || cookie !== state) return reply({ error: 'OAuth state mismatch — please try again' }, 400);
    oidcState.delete(state);
    const r = await oidc(new Request(`${site}/oidc/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: u.searchParams.get('code') ?? '', redirect_uri: s.cb, code_verifier: s.verifier, client_id: 'aldine' }) }));
    const t = await r.json();
    if (!t.id_token) return reply({ error: `Single sign-on failed: ${t.error_description}` }, 400);
    const claims = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString()), user = users.find((x) => x.sub === claims.sub);
    if (claims.nonce !== s.nonce || !user) return reply({ error: 'Single sign-on failed' }, 400);
    const h = new Headers({ location: `${base}/` });
    h.append('set-cookie', `aldine_oauth_state=; Path=${base}; Max-Age=0`);
    h.append('set-cookie', `aldine_session=${login(user.id)}; HttpOnly; SameSite=Lax; Path=${base}; Max-Age=2592000`);
    return new Response(null, { status: 302, headers: h });
  };
  const login = (userId) => { const sid = issue('sid_'); sessions.set(sid, userId); return sid; };

  // ---------- 入口 ----------
  const handle = async (req) => {
    const u = new URL(req.url), ck = cookiesOf(req), bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
    const tk = bearer ? access.get(bearer) : null, live = tk && !tk.revoked && tk.exp > Date.now() ? tk : null;
    const byToken = live ? users.find((x) => x.id === live.userId) : null, byCookie = users.find((x) => x.id === sessions.get(ck.aldine_session)) ?? null;
    const path = u.pathname.startsWith(`${base}/`) ? u.pathname.slice(base.length) : u.pathname;
    const rec = { method: req.method, path, query: u.search, via: req.headers.get(BROWSER) ? 'browser' : 'server', auth: bearer ? 'bearer' : ck.aldine_session ? 'cookie' : 'none',
      user: (byToken ?? byCookie)?.id ?? null, rpc: null, tool: null, args: null, body: '' };
    fake.requests.push(rec);
    if (fake.down) throw new TypeError('fetch failed');
    if (req.method !== 'GET') rec.body = await req.text();
    if (path === P.mcp) {
      // 只认 Bearer；登录 Cookie 不算
      if (!byToken) return reply({ error: 'A valid access token is required' }, 401, { 'www-authenticate': `Bearer ${bearer ? 'error="invalid_token", ' : ''}resource_metadata="${site}/.well-known/oauth-protected-resource${base}/mcp"` });
      return mcp(req, rec, byToken);
    }
    if (['/.well-known/oauth-authorization-server', `/.well-known/oauth-authorization-server${base}`].includes(path)) return reply(discovery());
    if (['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', `/.well-known/oauth-protected-resource${base}/mcp`].includes(path)) return reply({ resource: `${issuer}/mcp`, authorization_servers: [issuer], scopes_supported: ['projects'] });
    if (path === P.register && req.method === 'POST') {
      const b = JSON.parse(rec.body || '{}');
      if (!Array.isArray(b.redirect_uris) || !b.redirect_uris.length || b.redirect_uris.some((x) => !/^https:\/\//.test(x))) return oauthError('invalid_redirect_uri', 'redirect_uris is required');
      if (b.token_endpoint_auth_method && b.token_endpoint_auth_method !== 'none') return oauthError('invalid_client_metadata', 'token_endpoint_auth_method must be "none"');
      fake.registrations++;
      return reply({ client_id: fake.addClient(b.redirect_uris), client_name: b.client_name ?? 'client', redirect_uris: b.redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, 201);
    }
    if (path === P.token && req.method === 'POST') return token(rec.body);
    if (path === P.revoke && req.method === 'POST') {
      const t = new URLSearchParams(rec.body).get('token');
      if (refresh.has(t)) burn(refresh.get(t).family); else if (access.has(t)) access.get(t).revoked = true;
      return reply({});
    }
    if (path === P.client) { const c = authorizeParams((k) => u.searchParams.get(k)); return c instanceof Response ? c : reply({ name: 'client', redirectHost: new URL(u.searchParams.get('redirect_uri')).host }); }
    if (path === P.consent && req.method === 'POST') {
      if (bearer) return reply({ error: 'Access tokens cannot authorize connectors — sign in to do this' }, 403);
      if (!byCookie) return reply({ error: 'Sign in required' }, 401);
      const b = JSON.parse(rec.body || '{}'), c = authorizeParams((k) => b[k]);
      if (c instanceof Response) return c;
      const to = new URL(b.redirect_uri), set = (o) => { for (const [k, v] of Object.entries({ ...o, state: b.state, iss: issuer })) if (v !== undefined) to.searchParams.set(k, v); return reply({ redirectTo: to.toString() }); };
      if (b.decision === 'deny') return set({ error: 'access_denied', error_description: 'The user declined' });
      if (b.decision !== 'allow') return reply({ error: 'decision must be "allow" or "deny"' }, 400);
      const code = issue('code_'); codes.set(code, { clientId: b.client_id, redirectUri: b.redirect_uri, challenge: b.code_challenge, userId: byCookie.id, used: false });
      return set({ code });
    }
    if (path === '/api/auth/oauth/oidc') return ssoStart();
    if (path === '/api/auth/oauth/oidc/callback') return ssoBack(u, ck.aldine_oauth_state);
    const user = bearer ? byToken : byCookie;
    if (path === '/api/auth/me') return reply({ user: user ? { id: user.id, name: user.name, email: user.email } : null });
    if (!user) return reply({ error: 'Sign in required' }, 401);
    if (path === '/api/auth/logout') { sessions.delete(ck.aldine_session); return reply({ ok: true }); }
    if (path === P.tokens && req.method === 'POST') return reply({ token: issue('aldn_') }, 201);   // 自建令牌：正则不该来这里，测试据此断言
    if (path === '/api/projects') return reply([...store.values()].filter((p) => p.access[user.id]).map((p) => ({ id: p.id, name: p.name, ownerName: users.find((x) => x.id === p.owner)?.name, access: p.owner === user.id ? 'owner' : 'member', createdAt: '2026-11-01T00:00:00Z' })));
    const m = /^\/api\/projects\/([a-z0-9]+)\/(compile|compile-status|log)$/.exec(path);
    if (m) {
      const p = store.get(m[1]);
      if (!p || !p.access[user.id]) return reply({ error: p ? 'You do not have access to this project' : 'project not found' }, p ? 403 : 404);
      if (m[2] === 'log') return reply(p.commits);
      if (m[2] === 'compile') return reply(await Promise.race([startCompile(p), wait(Infinity, req.signal)]));
      return reply({ running: p.compile.running, result: p.compile.result, finishedAt: p.compile.finishedAt });
    }
    return reply({ error: 'not found' }, 404);
  };

  Object.assign(fake, {
    // 与真的网络一样：对方中止了就立刻断开
    fetch(req) { return Promise.race([handle(req), wait(Infinity, req.signal)]); },
    addProject, addClient(redirectUris, id = `dcr_${rnd()}`) { clients.set(id, { redirectUris }); return id; },
    // 成员在自己的浏览器里打开授权页，点「允许」或「拒绝」，返回跳回去的地址。userId 是浏览器里登录着 Aldine 的那个人
    async consent(authorizeUrl, userId, decision = 'allow') {
      const u = new URL(authorizeUrl);
      if (`${u.origin}${u.pathname}` !== `${issuer}${P.authorize}`) throw new Error(`不是 Aldine 的授权页：${u.origin}${u.pathname}`);
      const h = { [BROWSER]: '1', cookie: `aldine_session=${login(userId)}`, 'content-type': 'application/json' };
      const c = await fake.fetch(new Request(`${issuer}${P.client}${u.search}`, { headers: h }));
      if (!c.ok) throw new Error(`授权页打不开：${await c.text()}`);
      const r = await fake.fetch(new Request(`${issuer}${P.consent}`, { method: 'POST', headers: h, body: JSON.stringify({ ...Object.fromEntries(u.searchParams), decision, projectIds: null }) }));
      const b = await r.json(); if (!b.redirectTo) throw new Error(`同意没有成功：${JSON.stringify(b)}`);
      return b.redirectTo;
    },
    mintToken: (userId, clientId = 'pat') => mint(userId, clientId, rnd()).access_token,   // 成员自建令牌（只给旧方案的请求头方式用）
    expireAccess(userId) { for (const t of access.values()) if (t.userId === userId) t.exp = 0; },
    revokeAll(userId) { for (const t of [...access.values(), ...refresh.values()]) if (t.userId === userId) t.revoked = true; },
    liveTokens: (userId) => [...access.values()].filter((t) => t.userId === userId && !t.revoked && t.exp > Date.now()).length,
    file: (id, path) => store.get(id)?.files.get(path)?.content, project: (id) => store.get(id),
    calls: (tool, since = 0) => fake.requests.slice(since).filter((r) => r.rpc === 'tools/call' && (!tool || r.tool === tool)),
    openSessions: () => sessions.size,
    secrets: () => [...secrets],                 // 发过的全部会话、授权码、令牌：断言它们没有出现在不该出现的地方
    isWrite: (tool) => WRITES.has(tool),
  });
  for (const p of projects) addProject(p);
  return fake;
}
