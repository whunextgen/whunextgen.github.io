// 「打开 Aldine」给不给（src/native/unit/door.ts）：进不去的不给。只用虚构数据
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const out = await build({ entryPoints: [fileURLToPath(new URL('../src/native/unit/door.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], define: { 'process.env.NODE_ENV': '"production"' } });
const { canEnter, canFollow } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
const says = (r) => async (u) => { says.url = u; if (r instanceof Error) throw r; return r; };
test('Aldine 让进的才给', async () => { assert.equal(await canEnter('abcdefghij', says({ ok: true })), true); assert.match(says.url, /\/api\/projects\/abcdefghij$/); });
test('没有权限、没登录、连不上的都不给', async () => { for (const r of [{ ok: false, status: 403 }, { ok: false, status: 0, type: 'opaqueredirect' }, new TypeError('x')]) assert.equal(await canEnter('abcdefghij', says(r)), false); });
test('编号不对的不去问', async () => { says.url = null; assert.equal(await canEnter('../x', says({ ok: true })), false); assert.equal(says.url, null); });
test('原稿链接：指向 Aldine 的看进不进得去，别处的照给', () => { const a = 'https://x.test/nas/aldine/p/abcdefghij'; assert.equal(canFollow(a, false), false); assert.equal(canFollow(a, true), true); assert.equal(canFollow('https://docs.example/1', false), true); assert.equal(canFollow(null, true), false); });
