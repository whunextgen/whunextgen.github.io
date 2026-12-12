// OIDC 身份提供方：内存数据库里应用全部迁移，走一遍 授权 → 换令牌 → 用户信息，并用 JWKS 公钥验身份令牌。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { oidc, sign, OIDC_ISSUER, OIDC_CLIENTS, type Run } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const db = new PGlite(); const mig = new URL('../../supabase/migrations/', import.meta.url);
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(new URL(f, mig), 'utf8'));
// verified_email：飞书登录时带来的企业邮箱（0333），与账号邮箱一致才算已验证
const add = async (name: string, email: string | null, active = true, verified = email) => ((await db.query(`insert into app_user (name, email, active, feishu_open_id, verified_email) values ($1, $2, $3, $4, $5) returning id`,
  [name, email, active, `test_${name}`, verified])).rows[0] as any).id as string;
const uid = await add('测试成员', 'member@example.test'), noMail = await add('无邮箱成员', null), off = await add('停用成员', 'off@example.test', false);
const preset = await add('预登记成员', 'preset@example.test', true, null);
await db.exec(`set role app_api`);
const run: Run = async (u, text, params) => { await db.query(`select set_config('app.uid', $1, false)`, [u ?? '']); return (await db.query(text, params as any[])).rows as any[]; };

const S = 'test-session-secret';
const B = 'https://clain-finance.pages.dev';
const REDIRECT = OIDC_CLIENTS.aldine.redirectUris[0];
const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as ArrayBuffer).toString('base64url');
const enc = new TextEncoder();
const challengeOf = async (v: string) => b64u(await crypto.subtle.digest('SHA-256', enc.encode(v)));
const VERIFIER = 'v'.repeat(20) + '-verifier-0123456789abcdef';
const get = (path: string, session?: string, now?: number) => oidc(new Request(`${B}${path}`), S, run, session, now);
const authorize = async (session: string | undefined, p: Record<string, string> = {}, now?: number) => {
  const q = new URLSearchParams({ response_type: 'code', client_id: 'aldine', redirect_uri: REDIRECT, scope: 'openid email profile',
    state: 'st-1', nonce: 'nonce-1', code_challenge: await challengeOf(VERIFIER), code_challenge_method: 'S256', ...p });
  return get(`/oidc/authorize?${q}`, session, now);
};
const token = (p: Record<string, string>, now?: number) => oidc(new Request(`${B}/oidc/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'aldine', redirect_uri: REDIRECT, code_verifier: VERIFIER, ...p }) }), S, run, undefined, now);
const codeOf = (r: Response) => new URL(r.headers.get('location')!).searchParams.get('code')!;

// 发现文档
const disc = (await (await get('/oidc/.well-known/openid-configuration')).json()) as any;
ok(disc.issuer === `${B}/oidc` && disc.issuer === OIDC_ISSUER, 'issuer');
for (const k of ['authorization', 'token', 'userinfo']) ok(disc[`${k}_endpoint`] === `${B}/oidc/${k === 'authorization' ? 'authorize' : k}`, `${k} 地址`);
ok(disc.jwks_uri === `${B}/oidc/jwks`, 'jwks 地址');
ok(JSON.stringify(disc.id_token_signing_alg_values_supported) === '["EdDSA"]', '只用 EdDSA');
ok(JSON.stringify(disc.code_challenge_methods_supported) === '["S256"]' && JSON.stringify(disc.token_endpoint_auth_methods_supported) === '["none"]', 'PKCE、公开客户端');
ok(disc.authorization_response_iss_parameter_supported === true, '声明回调带 iss');

// JWKS
const jwks = (await (await get('/oidc/jwks')).json()) as any;
const jwk = jwks.keys?.[0];
ok(jwks.keys?.length === 1 && jwk.kty === 'OKP' && jwk.crv === 'Ed25519' && jwk.alg === 'EdDSA' && /^[\w-]{43}$/.test(jwk.x) && /^[\w-]{16}$/.test(jwk.kid) && !('d' in jwk), '公钥形状，不带私钥');
const jwk2 = (await (await get('/oidc/jwks')).json()) as any;
ok(jwk2.keys[0].x === jwk.x, '同一密钥派生结果稳定');
const other = (await (await oidc(new Request(`${B}/oidc/jwks`), 'another-secret', run, undefined)).json()) as any;
ok(other.keys[0].x !== jwk.x, '换了 SESSION_SECRET 密钥也不同');

// 授权：未登录去飞书登录；登录了发授权码，带回 state 和 iss
const session = await sign(S, 'uid', uid, 600);
let r = await authorize(undefined);
ok(r.status === 302 && r.headers.get('location') === '/auth/feishu/login', '未登录去登录');
r = await authorize(undefined, { prompt: 'none' });
ok(new URL(r.headers.get('location')!).searchParams.get('error') === 'login_required', 'prompt=none 未登录');
r = await authorize(session);
const loc = new URL(r.headers.get('location')!);
ok(r.status === 302 && loc.origin + loc.pathname === REDIRECT && loc.searchParams.get('state') === 'st-1' && loc.searchParams.get('iss') === OIDC_ISSUER && !!loc.searchParams.get('code'), '发授权码并带回 state、iss');
ok((await authorize(await sign(S, 'uid', off, 600))).headers.get('location') === '/auth/feishu/login', '停用账号的会话作废，不发授权码');
// 回调地址或客户端不对：不跳转
for (const [p, name] of [[{ redirect_uri: REDIRECT + 'x' }, '回调地址不完全一致'], [{ redirect_uri: 'https://evil.example/cb' }, '外站回调'], [{ client_id: 'nobody' }, '未登记的客户端']] as const) {
  const x = await authorize(session, p);
  ok(x.status === 400 && !x.headers.get('location'), `${name}：不跳转`);
}
for (const [p, err] of [[{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge: '' }, 'invalid_request'], [{ scope: 'email' }, 'invalid_scope'], [{ response_type: 'token' }, 'unsupported_response_type']] as const) {
  const x = await authorize(session, p);
  ok(new URL(x.headers.get('location')!).searchParams.get('error') === err, `${JSON.stringify(p)} → ${err}`);
}

// 换令牌
const code = codeOf(r);
let t = await token({ code });
const tok = (await t.json()) as any;
ok(t.status === 200 && tok.token_type === 'Bearer' && tok.expires_in === 300 && typeof tok.id_token === 'string' && typeof tok.access_token === 'string', '换到令牌');
const [h64, p64, s64] = tok.id_token.split('.');
const head = JSON.parse(Buffer.from(h64, 'base64url').toString()), claims = JSON.parse(Buffer.from(p64, 'base64url').toString());
ok(head.alg === 'EdDSA' && head.kid === jwk.kid, '头部 alg、kid 与 JWKS 一致');
const pub = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: jwk.x }, { name: 'Ed25519' }, false, ['verify']);
ok(await crypto.subtle.verify({ name: 'Ed25519' }, pub, Buffer.from(s64, 'base64url'), enc.encode(`${h64}.${p64}`)), 'JWKS 公钥验签通过');
ok(!(await crypto.subtle.verify({ name: 'Ed25519' }, pub, Buffer.from(s64, 'base64url'), enc.encode(`${h64}.${p64}x`))), '改过的令牌验不过');
const now = Math.floor(Date.now() / 1000);
ok(claims.iss === OIDC_ISSUER && claims.aud === 'aldine' && claims.sub === uid && claims.nonce === 'nonce-1', 'iss、aud、sub、nonce');
ok(Math.abs(claims.iat - now) <= 2 && claims.exp - claims.iat === 300, 'iat 当下、exp 五分钟');
ok(claims.name === '测试成员' && claims.email === 'member@example.test' && claims.email_verified === true, '姓名、邮箱（已验证）');
ok(t.headers.get('cache-control') === 'no-store', '令牌不缓存');

// 用户信息
const info = (bearer: string) => oidc(new Request(`${B}/oidc/userinfo`, { headers: { authorization: `Bearer ${bearer}` } }), S, run, undefined);
const ui = (await (await info(tok.access_token)).json()) as any;
ok(ui.sub === uid && ui.name === '测试成员' && ui.email === 'member@example.test' && ui.email_verified === true, '用户信息');
ok((await info(session)).status === 401, '会话凭据不能当访问令牌');
ok((await info(tok.access_token + 'x')).status === 401, '伪造的访问令牌');

// 没有邮箱的成员：不带 email 和 email_verified
const c2 = codeOf(await authorize(await sign(S, 'uid', noMail, 600)));
const tok2 = (await (await token({ code: c2 })).json()) as any;
const cl2 = JSON.parse(Buffer.from(tok2.id_token.split('.')[1], 'base64url').toString());
ok(cl2.sub === noMail && cl2.name === '无邮箱成员' && !('email' in cl2) && !('email_verified' in cl2), '无邮箱不带 email');

// 邮箱没经飞书企业邮箱核对过的：email_verified 为 false
const c4 = codeOf(await authorize(await sign(S, 'uid', preset, 600)));
const cl4 = JSON.parse(Buffer.from(((await (await token({ code: c4 })).json()) as any).id_token.split('.')[1], 'base64url').toString());
ok(cl4.email === 'preset@example.test' && cl4.email_verified === false, '未核对的邮箱 email_verified 为 false');

// 拒绝：PKCE 不符、回调地址不符、客户端不符、过期、伪造
const err = async (x: Response) => ({ status: x.status, ...((await x.json()) as any) });
let used = await err(await token({ code }));
ok(used.status === 400 && used.error === 'invalid_grant', '授权码只能用一次');
let e = await err(await token({ code, code_verifier: 'w'.repeat(43) }));
ok(e.status === 400 && e.error === 'invalid_grant', 'PKCE 不符');
e = await err(await token({ code, code_verifier: '' }));
ok(e.error === 'invalid_grant', '没有 code_verifier');
e = await err(await token({ code, redirect_uri: REDIRECT + 'x' }));
ok(e.error === 'invalid_grant', '换令牌时回调地址不符');
e = await err(await token({ code, client_id: 'nobody' }));
ok(e.error === 'invalid_client', '未登记的客户端');
e = await err(await token({ code }, Date.now() + 61_000));
ok(e.error === 'invalid_grant', '授权码 60 秒后过期');
const forged = await sign('wrong-secret', 'oidc_code', code.split('.')[1], 60);
e = await err(await token({ code: forged }));
ok(e.error === 'invalid_grant', '别的密钥签的授权码');
const [k, v, x, mac] = code.split('.');
const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(v, 'base64url').toString()), u: noMail })).toString('base64url');
e = await err(await token({ code: [k, tampered, x, mac].join('.') }));
ok(e.error === 'invalid_grant', '改了内容的授权码');
e = await err(await token({ code: await sign(S, 'uid', uid, 60) }));
ok(e.error === 'invalid_grant', '会话凭据不能当授权码');
e = await err(await token({ code, grant_type: 'refresh_token' }));
ok(e.error === 'unsupported_grant_type', '只支持授权码');
// 登录版本号：会话里带版本号；改角色（版本号加一）后旧会话、旧授权码、旧访问令牌都作废
const s2 = await sign(S, 'uid', `${uid}:1`, 600);
ok((await authorize(s2)).status === 302 && !!codeOf(await authorize(s2)), '带版本号的会话照常授权');
const c5 = codeOf(await authorize(s2));
const tok5 = (await (await token({ code: c5 })).json()) as any;
const c6 = codeOf(await authorize(s2));
await db.exec(`reset role`); await db.query(`update app_user set role = 'finance' where id = $1`, [uid]); await db.exec(`set role app_api`);
ok((await authorize(s2)).status === 302 && (await authorize(s2)).headers.get('location') === '/auth/feishu/login', '版本号变了：旧会话要重新登录');
ok((await err(await token({ code: c6 }))).error === 'invalid_grant', '版本号变了：旧授权码换不到令牌');
ok((await info(tok5.access_token)).status === 401, '版本号变了：旧访问令牌拿不到用户信息');
ok((await authorize(await sign(S, 'uid', `${uid}:2`, 600))).status === 302, '新版本号的会话可以');
// 账号在授权后被停用：换不到令牌
const c3 = codeOf(await authorize(await sign(S, 'uid', `${uid}:2`, 600)));
await db.exec(`reset role`); await db.query(`update app_user set active = false where id = $1`, [uid]); await db.exec(`set role app_api`);
e = await err(await token({ code: c3 }));
ok(e.error === 'invalid_grant', '授权后停用的账号换不到令牌');
ok((await info(tok.access_token)).status === 401, '停用后用户信息也拿不到');

console.log(bad ? `oidc: ${bad}/${n} failed` : `oidc: all ${n} passed`); process.exit(bad ? 1 : 0);
