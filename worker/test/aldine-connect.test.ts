// 成员的 Aldine 授权（0710）里不好从入口测的几处：换新后存库出错的重试、换新时正好断开、作废没通的排队、解不开的密文留着。只用虚构数据
import { aldineRevokePending, aldineTokenFor, connectFinish, connectStart, AldineNotConnected, type ConnDeps } from '../src/aldine-connect.ts';
import { seal, unseal } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, more = '') => { n++; if (!c) { bad++; console.log('FAIL', name, more); } };
const V = 'fake-vault', SITE = 'https://zhengze.example', U = 'user-1', OWN = `aldine_connection:${U}`;
const tok = (p: string, i: number) => `${p}FAKEFAKEFAKEFAKE${i}`;
console.error = () => {};
function world(opt: { storeFails?: number; dropped?: boolean; revokeDown?: boolean; accessLeft?: number } = {}) {
  let i = 1, storeFails = opt.storeFails ?? 0;
  const seen: string[] = [], sql: { text: string; p: any[] }[] = [], queue: any[] = [], kept: Promise<unknown>[] = [];
  const row: any = { status: 'active', version: 1, client_id: 'client', access_expires_at: new Date(Date.now() + (opt.accessLeft ?? -1000)), refresh_expires_at: new Date(Date.now() + 9e8) };
  const res = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const d: ConnDeps = { site: SITE, seal: (o, p) => seal(V, o, p), unseal: (o, c) => unseal(V, o, c), sleep: async () => {}, later: (p) => { kept.push(p); },
    svc: { fetch: async (req) => {
      const p = new URL(req.url).pathname.replace('/nas/aldine', ''), body = new URLSearchParams(await req.text()); seen.push(p);
      if (p === '/oauth/register') return res({ client_id: 'client' }, 201);
      if (p === '/oauth/token') { i++; return res({ access_token: tok('aldn_', i), refresh_token: tok('aldr_', i), expires_in: 86400 }); }
      if (p === '/oauth/revoke') { if (opt.revokeDown) return res({}, 503); seen.push(`revoked ${body.get('token')}`); return res({}); }
      if (p === '/api/auth/me') return res({ user: { id: 'acct-1' } });
      return res({}, 404);
    } },
    run: async (_u, text, p) => {
      sql.push({ text, p });
      if (text.includes('aldine_connection_get')) return [{ ...row }];
      if (text.includes('aldine_connection_lock') || text.includes('aldine_state_use')) return [{ ok: true }];
      if (text.includes('aldine_connection_refreshed')) {
        if (storeFails-- > 0) throw new Error('db');
        if (opt.dropped) return [{ ok: false }];
        Object.assign(row, { version: 2, access_cipher: p[2], refresh_cipher: p[3], access_expires_at: new Date(p[4] as string) }); return [{ ok: true }];
      }
      if (text.includes('aldine_revoke_add')) { queue.push({ id: queue.length + 1, user_id: p[0], cipher: p[1] }); return []; }
      if (text.includes('aldine_revoke_take')) return queue;
      if (text.includes('aldine_client_get')) return [{ id: null }];
      if (text.includes('aldine_connection_set')) throw new Error('账号已停用');
      return [];
    } };
  const init = async () => { row.access_cipher = await seal(V, OWN, tok('aldn_', 1)); row.refresh_cipher = await seal(V, OWN, tok('aldr_', 1)); };
  return { d, seen, sql, queue, kept, row, init };
}
const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e; } };

{ // 存库前两次出错，第三次存上：不丢，也不作废；整件事交给了 waitUntil
  const w = world({ storeFails: 2 }); await w.init();
  const t = await aldineTokenFor(w.d, U);
  ok(t.token === tok('aldn_', 2) && t.version === 2 && w.row.version === 2, '重试后存上'); ok(w.seen.filter((x) => x === '/oauth/token').length === 1, '只换一次');
  ok(w.kept.length === 1, '交给 waitUntil'); ok(!w.seen.includes('/oauth/revoke'), '没有作废');
}
{ // 一直存不上：新令牌作废，不留在外面
  const w = world({ storeFails: 99 }); await w.init();
  ok(await err(aldineTokenFor(w.d, U)), '报错'); ok(w.seen.includes(`revoked ${tok('aldr_', 2)}`), '存不上的作废');
}
{ // 换新期间断开了：新令牌作废；Aldine 没通的加密排队，不留明文
  const a = world({ dropped: true }); await a.init();
  ok(await err(aldineTokenFor(a.d, U)) instanceof AldineNotConnected && a.seen.includes(`revoked ${tok('aldr_', 2)}`), '断开的不再给');
  const b = world({ dropped: true, revokeDown: true }); await b.init(); await err(aldineTokenFor(b.d, U));
  ok(b.queue.length === 1 && await unseal(V, OWN, b.queue[0].cipher) === tok('aldr_', 2), '没通的加密排队'); ok(!JSON.stringify(b.sql).includes('aldr_FAKE'), '进库的没有明文');
}
{ // 授权回来没存成：作废没通的也排队
  const w = world({ revokeDown: true }), s = await connectStart(w.d, U), state = new URL(s.location).searchParams.get('state')!;
  const e = await err(connectFinish(w.d, U, s.cookie, new URLSearchParams({ state, code: 'c', iss: `${SITE}/nas/aldine` }), async () => 'acct-1'));
  ok(e && w.queue.length === 1 && w.queue[0].user_id === U, '没存成的排进作废');
}
{ // 作废：解不开的、没通的都留着并记原因，办成的才删
  const w = world(); w.queue.push({ id: 1, user_id: U, cipher: await seal('other-key', OWN, tok('aldr_', 7)) }, { id: 2, user_id: U, cipher: await seal(V, OWN, tok('aldr_', 8)) });
  ok(await aldineRevokePending(w.d) === 1, '办成一条');
  const of = (f: string) => w.sql.filter((x) => x.text.includes(f)).map((x) => x.p[0]);
  ok(String(of('aldine_revoke_done')) === '2' && String(of('aldine_revoke_failed')) === '1', '解不开的不当作办完', JSON.stringify([of('aldine_revoke_done'), of('aldine_revoke_failed')]));
}
{ // 换过加密口令：说须重新连接，不删密文
  const w = world({ accessLeft: 9e7 }); w.row.access_cipher = await seal('other-key', OWN, tok('aldn_', 1));
  const e = await err(aldineTokenFor(w.d, U)); ok(e instanceof AldineNotConnected && e.state === 'error' && !w.sql.some((x) => x.text.includes('failed')), '解不开的按失效说');
}
console.log(`aldine-connect: ${n - bad}/${n}`);
if (bad) process.exit(1);
