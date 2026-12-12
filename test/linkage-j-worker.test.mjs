// 联动修补第二轮 j 线（0461）：/api/hr/payout 解密收款信息，页面只给后四位，导出给全文。只用虚构数据和随机密钥。
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { hrPrivate } from '../worker/src/hr-private.ts';

const key = randomBytes(32).toString('base64');
const enc = (b) => Buffer.from(b).toString('base64');
const k = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64'), 'AES-GCM', false, ['encrypt']);
const seal = async (v) => { const iv = crypto.getRandomValues(new Uint8Array(12)); const b = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(v)))); return [iv, b.slice(-16), b.slice(0, -16)].map(enc).join('.'); };
const sealed = await seal({ identity: '00000000000000123X', bank: '虚构银行', bank_branch: '虚构支行', bank_number: '6200000000005678' });
const calls = [];
const run = async (uid, sql, params) => { calls.push({ uid, sql, params }); return [{ result: { month: '2026-12-01', pay_type: '虚构劳务', card: '9-XUNI', rows: [{ name: '虚构丙', amount: 100, sealed }, { name: '虚构丁', amount: 50, sealed: null }] } }]; };
const get = async (path) => { const r = await hrPrivate(new Request('https://local.invalid' + path), 'u-test', run, key); return { status: r.status, b: await r.json() }; };

const view = await get('/api/hr/payout?sheet=00000000-0000-0000-0000-000000000001');
assert.equal(view.status, 200);
assert.deepEqual(view.b.rows[0], { name: '虚构丙', amount: 100, identity: '****123X', bank: '虚构银行', bank_number: '****5678' });
assert.ok(!JSON.stringify(view.b).includes('6200000000005678'), '页面只给后四位');
assert.deepEqual(view.b.rows[1], { name: '虚构丁', amount: 50, missing: true });
assert.equal(calls[0].params[1], false, '读取记为查看');
const full = await get('/api/hr/payout?sheet=00000000-0000-0000-0000-000000000001&full=1');
assert.equal(full.b.rows[0].bank_number, '6200000000005678');
assert.equal(full.b.rows[0].identity, '00000000000000123X');
assert.equal(calls[1].params[1], true, '读取记为导出');
const unauth = await hrPrivate(new Request('https://local.invalid/api/hr/payout?sheet=x'), null, run, key);
assert.equal(unauth.status, 401);
console.log('linkage-j-worker: payout masked and full export ok');
