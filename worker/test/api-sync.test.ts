// key 对账（0807）里的纯函数，和换新令牌后存库出错、正好断开的两种情形。整套流程见 test/api-sync.test.mjs。只用虚构数据
import { clean, grToken, limitMove, matchKey, normalizeKey, sameUnit, tailOf, GrError, type ApiDeps, type GrKey } from '../src/api-sync.ts';
import { seal, unseal } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string) => { n++; if (!c) { bad++; console.log('FAIL', name); } };
const key = (o: Partial<GrKey>): GrKey => ({ id: 'k1', name: 'x', tail: 'aaaa', limit: 10, used: 0, period: 'lifetime', ...o });
const who = (o = {}) => ({ project_id: 'p1', key_id: null, tail: 'aaaa', ...o });

// 认 key
ok(matchKey(who({ key_id: 'k2' }), [key({}), key({ id: 'k2', tail: 'bbbb' })], {})?.key.id === 'k2', '有编号的按编号，不看尾号');
ok(matchKey(who(), [key({})], {})?.byTail, '没有编号的按尾号');
ok(!matchKey(who(), [key({}), key({ id: 'k2' })], {}), '平台上两把同尾号的不认');
ok(!matchKey(who(), [key({})], { k1: 'p2' }), '已归别的单元的不认');
ok(matchKey(who(), [key({})], { k1: 'p1' }), '归自己的认');
ok(!matchKey(who(), [key({})], {}, ['aaaa']), '别的单元也是这个尾号的不认');
ok(!matchKey(who({ tail: null }), [key({ tail: null })], {}), '没有尾号的不认');
ok(tailOf('sk-…k0592') === '0592' && tailOf('…') === null, '取尾号');

// 上限
ok(limitMove(key({}), 20, false) === 'put', '低了往上调');
ok(limitMove(key({}), 5, false) === 'keep' && limitMove(key({}), 5, true) === 'put', '高了只有人点过才往下调');
ok(limitMove(key({ limit: null }), 5, false) === 'keep', '不设上限的当作更高');
ok(limitMove(key({ limit: undefined }), 5, true) === 'unknown', '看不到上限的不动');
ok(limitMove(key({ period: 'monthly' }), 10, false) === 'period' && limitMove(key({}), 10, false) === 'same', '按周期重置的不算一样');

// 平台字段
ok(JSON.stringify(normalizeKey({ id: 7, name: 'n', api_key: 'sk-abc***wxyz', max_cost_milli_cents: 1_234_567, total_cost_milli_cents: 50_000, budget_period: 'lifetime' }))
  === JSON.stringify({ id: '7', name: 'n', tail: 'wxyz', limit: 12.35, period: 'lifetime', used: 0.5 }), '毫分折成美元');
ok(normalizeKey({ id: 'a', max_cost_milli_cents: null }).limit === null && normalizeKey({ id: 'a' }).limit === undefined, '没有上限和没给出来分得清');
ok(!clean(`bad sk-${'q'.repeat(40)} tok ${'w'.repeat(40)}`).match(/q{5}|w{5}/), '平台的话里去掉长串');
ok(sameUnit('UNIT-A-1', 'A-1') && sameUnit('unit-A-1-old', 'A-1') && !sameUnit('unit-A-10', 'A-1'), '同一单元的名字');

// 换新令牌
const V = 'fake-vault', OWN = 'api_sync_conn';
async function world(opt: { storeFails?: number; dropped?: boolean }) {
  let fails = opt.storeFails ?? 0, asked = 0; const revoked: string[] = [];
  const row: any = { status: 'active', version: 1, client_id: 'c', access_cipher: await seal(V, OWN, 'accessOLD'), refresh_cipher: await seal(V, OWN, 'refreshOLD'), access_expires_at: new Date(Date.now() - 1000) };
  const d: ApiDeps = { site: 'https://zhengze.example', seal: (o, p) => seal(V, o, p), unseal: (o, c) => unseal(V, o, c), sleep: async () => {},
    fetch: async (url, init) => {
      const p = new URL(url).pathname, b = new URLSearchParams(String(init.body));
      if (p.endsWith('/revoke')) { revoked.push(b.get('token')!); return new Response('{}'); }
      asked++; return new Response(JSON.stringify({ access_token: 'accessNEW', refresh_token: 'refreshNEW', expires_in: 3600 }));
    },
    run: async (_u, text, p) => {
      if (text.includes('_conn_get')) return opt.dropped && asked ? [] : [{ ...row }];
      if (text.includes('_conn_lock')) return [{ ok: true }];
      if (text.includes('_conn_refreshed')) { if (fails-- > 0) throw new Error('db'); if (opt.dropped) return [{ ok: false }]; Object.assign(row, { version: 2, access_cipher: p[1], refresh_cipher: p[2] }); return [{ ok: true }]; }
      return [];
    } };
  return { d, row, revoked, asked: () => asked };
}
{ const w = await world({ storeFails: 2 }), t = await grToken(w.d);
  ok(t.token === 'accessNEW' && w.asked() === 1 && await unseal(V, OWN, w.row.refresh_cipher) === 'refreshNEW', '存库出错再存，不再找平台换'); }
{ const w = await world({ dropped: true }), e = await grToken(w.d).catch((x) => x);
  ok(e instanceof GrError && e.kind === 'auth' && w.revoked.includes('refreshNEW'), '换新时正好断开：新拿到的作废，不再用'); }

console.log(`api-sync：${n - bad}/${n} 通过`);
if (bad) process.exit(1);
