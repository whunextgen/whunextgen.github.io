// 组内宣传的附件（0786）：上传、下载、发群。飞书接口是假的，只用虚构数据
import { fileRoutes, tokenFileRoutes, isFileRoute, promoFileCheck, sendPromotionFile, DRIVE_PROMO_KEY, type FileDeps, type DriveOps } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const ID = '11111111-2222-3333-4444-555555555555', MB = 1048576;

ok(promoFileCheck('send', '海报.PNG', 10 * MB) === null && /10 MB/.test(promoFileCheck('send', '海报.png', 10 * MB + 1)!), '图片 10 MB');
ok(promoFileCheck('send', 'a.mp4', 30 * MB) === null && /30 MB/.test(promoFileCheck('send', 'a.mp4', 30 * MB + 1)!), '视频 30 MB');
ok(!!promoFileCheck('send', 'a.svg', 1) && !!promoFileCheck('send', 'a.html', 1) && !!promoFileCheck('x', 'a.png', 1) && !!promoFileCheck('send', 'a.png', 0), '别的不收');

// ---------- 上传、下载 ----------
const log: string[] = [];
const drive: DriveOps = { put: async (key, folder, name, b) => { log.push(`put ${key} ${folder} ${name} ${b.byteLength}`); return 'DemoTok0001'; }, retire: async () => null, share: async (t) => { log.push(`share ${t}`); }, later: async (p) => { await p; } };
const run = async (uid: string | null, sql: string, p: unknown[]) => { log.push(`${sql.match(/public\.(\w+)/)![1]} ${uid} ${JSON.stringify(p)}`);
  if (sql.includes('promotion_file_save')) return [{ id: ID }];
  if (sql.includes('promotion_file_get')) return uid === 'u1' ? [{ file_token: 'DemoTok0001', name: '参考 资料.pdf' }] : [];
  return []; };
const deps = { run, drive, secret: 's', download: async () => new TextEncoder().encode('demo').buffer, serve: async () => new Response('') } as unknown as FileDeps;
const call = (method: string, path: string, body?: BodyInit, uid = 'u1', page = true) => { const u = new URL('https://example.test' + path); return fileRoutes(new Request(u, { method, body }), u, deps, uid, {}, page); };
{ const r = await call('POST', `/api/promotion-file?kind=draft&name=${encodeURIComponent('参考 资料.pdf')}`, 'demo');
  ok(r?.status === 200 && (await r.json() as any).result.id === ID && log[0].startsWith(`put ${DRIVE_PROMO_KEY} 正则宣传附件 `) && log[0].endsWith('写作材料-参考 资料.pdf 4') && log[1] === 'share DemoTok0001', '上传进单独的文件夹，关掉链接分享', log.join('|')); }
log.length = 0;
ok((await call('POST', '/api/promotion-file?kind=send&name=x.exe', 'demo'))?.status === 400 && (await call('POST', '/api/promotion-file?kind=send&name=x.png', 'demo', 'u1', false))?.status === 403 && log.length === 0, '不收的、别的网站来的，不进云空间');
{ const r = await call('GET', `/api/promotion-file/${ID}`);
  ok(r?.status === 200 && r.headers.get('content-disposition')!.startsWith('attachment;') && r.headers.get('x-content-type-options') === 'nosniff' && await r.text() === 'demo', '按附件下载'); }
ok((await call('GET', `/api/promotion-file/${ID}`, undefined, 'u2'))?.status === 404, '看不到的人取不到');
ok(isFileRoute('/api/promotion-file') && isFileRoute(`/api/promotion-file/${ID}`), '访问令牌也能传');
{ const u = new URL('https://example.test/api/promotion-file?kind=send&name=x.png');
  const r = await tokenFileRoutes(new Request(u, { method: 'POST', body: 'demo' }), u, deps, { user_id: 'u1', can_write: false, scope: 'full' } as any, {}); ok(r.status === 403, '只读令牌不能传'); }

// ---------- 发群 ----------
const file: Record<string, any> = { png: { name: '海报.png', ext: 'png' }, mp4: { name: '片段.mp4', ext: 'mp4' }, pdf: { name: '海报.pdf', ext: 'pdf' } };
const calls: { path: string; init: any }[] = []; let fail: string | null = null, dl = 0;
const send = (k: string, none = false) => sendPromotionFile({ bearer: 'demo', download: async () => { dl++; return new Uint8Array(8).buffer; },
  run: async (uid, _sql, p) => { ok(uid === null && p[0] === '77' && p[1] === ID, '按队列编号和附件编号取'); return none ? [] : [{ file_token: 'DemoTok0001', ...file[k] }]; },
  feishu: async (path, init) => { calls.push({ path, init }); if (fail && path.startsWith(fail)) return { code: 999, msg: '虚构失败' };
    return path === '/im/v1/images' ? { code: 0, data: { image_key: 'img_demo' } } : path === '/im/v1/files' ? { code: 0, data: { file_key: 'file_demo' } } : { code: 0, data: { message_id: 'om_demo' } }; } }, '77', ID, 'demo-chat');
const msg = () => JSON.parse(calls.at(-1)!.init.body);
{ const r = await send('png');
  ok(r.err === null && r.message_id === 'om_demo' && calls[0].path === '/im/v1/images' && calls[0].init.body.get('image_type') === 'message' && msg().msg_type === 'image' && msg().content === '{"image_key":"img_demo"}' && msg().receive_id === 'demo-chat', '图片按图片消息', JSON.stringify(msg())); }
const u1 = msg().uuid; calls.length = 0;
{ const r = await send('mp4'); const fd = calls[0].init.body;
  ok(r.err === null && calls[0].path === '/im/v1/files' && fd.get('file_type') === 'stream' && fd.get('file_name') === '片段.mp4' && msg().msg_type === 'file' && msg().content === '{"file_key":"file_demo"}', '视频按文件消息'); }
ok(msg().uuid === u1 && u1.length <= 50, '同一条重试带同样的 uuid，飞书去重'); calls.length = 0;
await send('pdf'); ok(calls[0].init.body.get('file_type') === 'pdf', 'PDF'); calls.length = 0;
fail = '/im/v1/files'; { const r = await send('mp4'); ok(/没传上去.*999/.test(r.err!) && calls.length === 1, '没传上去不发消息，记原因', String(r.err)); }
fail = '/im/v1/messages'; { const r = await send('png'); ok(/没发出去.*999/.test(r.err!), '没发出去记原因', String(r.err)); }
fail = null; calls.length = 0; dl = 0; { const r = await send('png', true); ok(!!r.err && !calls.length && !dl, '不是宣传材料的不取、不发'); }
console.log(bad ? `promotion-file: ${bad}/${n} failed` : `promotion-file: all passed (${n})`);
if (bad) process.exit(1);
