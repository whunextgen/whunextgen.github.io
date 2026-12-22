// 研究单元申请的附件（0679）：类型按文件名认、核对文件头，先问数据库能不能传再碰云空间，放进单独的文件夹（不在全员可读的里面），记不下的删掉，链接是本站签名链接不带云空间编号；
// 交阶段稿时读到的 Aldine 提交当场记下（0676），记不下不影响交稿
import { fileRoutes, isFileRoute, unitFileKind, unitFileBytesOk, parseFileRef, fileRef, recordAldineCommits, RPC, VIEWS, tinyPdf } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, more = '') => { n++; if (!c) { bad++; console.log('FAIL', name, more); } };
const U = '11111111-1111-4111-8111-111111111111', F = '22222222-2222-4222-8222-222222222222', A = '33333333-3333-4333-8333-333333333333';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]), JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]);
ok(unitFileKind('a.PDF') === 'pdf' && unitFileKind('a.jpeg') === 'jpg' && unitFileKind('a.png') === 'png' && unitFileKind('a.svg') === null && unitFileKind('png') === null, '类型');
ok(unitFileBytesOk('png', PNG) && unitFileBytesOk('jpg', JPG) && unitFileBytesOk('pdf', tinyPdf('demo')) && !unitFileBytesOk('png', JPG) && !unitFileBytesOk('jpg', PNG), '文件头');
ok(parseFileRef(fileRef('DemoTok00001', 'png'))?.kind === 'png' && parseFileRef('DemoTok00001.svg') === null, '签名里的类型');
ok(isFileRoute(`/api/unit-file/${U}`) && !isFileRoute('/api/unit-file/x'), '路由');

const log: string[] = [];
let refuse = '', saveFail = false;
const deps: any = {
  secret: 'demo-secret-demo-secret', serve: async () => new Response(''),
  drive: { put: async (k: string, _f: string, name: string, _b: Uint8Array, type: string) => { log.push(`put ${k} ${name} ${type}`); return 'DemoTok00001'; }, share: async () => { log.push('share'); }, drop: async () => { log.push('drop'); }, later: async (p: Promise<unknown>) => { await p; } },
  run: async (_u: string, sql: string) => {
    if (sql.includes('unit_file_check')) { if (refuse) throw new Error(refuse); return [{ label: 'DEMO-01' }]; }
    if (sql.includes('unit_file_save')) { if (saveFail) throw new Error('存不下'); return [{ id: F }]; }
    if (sql.includes('unit_file_get')) return refuse ? [] : [{ file_token: 'DemoTok00001', name: '虚构图.png', kind: 'png' }];
    return [];
  },
};
const url = (s: string) => new URL(`https://demo.example.com${s}`);
const post = (name: string, body: Uint8Array, page = true) => { const u = url(`/api/unit-file/${U}?name=${encodeURIComponent(name)}`); return fileRoutes(new Request(u, { method: 'POST', body: body as any }), u, deps, A, {}, page); };
let r = (await post('虚构图.png', PNG))!;
ok(r.status === 200 && (await r.json() as any).result.id === F && log.join('|') === 'put drive_apply DEMO-01-立项申请-虚构图.png image/png|share', '上传', log.join('|'));
log.length = 0;
ok((await post('x.png', PNG, false))!.status === 403 && (await post('x.svg', PNG))!.status === 400 && (await post('x.png', JPG))!.status === 400 && log.length === 0, '来源、类型、内容不对的不碰云空间');
refuse = '附件由申请人在研究单元成立以前上传';
ok(/申请人/.test(await post('x.png', PNG).then(() => '', (e) => e.message)) && log.length === 0, '没资格传的不碰云空间');
refuse = ''; saveFail = true;
ok(/存不下/.test(await post('x.png', PNG).then(() => '', (e) => e.message)) && log.includes('drop') && !log.includes('share'), '记不下的删掉');
const g = url(`/api/unit-file/${F}`);
r = (await fileRoutes(new Request(g), g, deps, A, {}, true))!; const got = (await r.json() as any).result;
ok(got.url.startsWith('/api/file?t=') && got.name === '虚构图.png' && !('file_token' in got), '给本站签名链接', JSON.stringify(got));
refuse = 'x'; r = (await fileRoutes(new Request(g), g, deps, A, {}, true))!;
ok((await r.json() as any).result === null, '无权看的给空');

// 交稿时记提交
const calls: unknown[][] = [];
await recordAldineCommits(async (u, _s, p) => { calls.push([u, ...p]); return []; }, U, 'demoproj01', [{ hash: 'a'.repeat(40), date: '2026-12-22T01:00:00Z', author: '智能体', onBehalfOf: '虚构甲', message: '改引言\n细节' } as any]);
ok(calls[0][0] === null && calls[0][2] === 'demoproj01' && JSON.stringify(JSON.parse(String(calls[0][3]))[0]) === JSON.stringify({ hash: 'a'.repeat(40), date: '2026-12-22T01:00:00Z', author: '虚构甲', message: '改引言' }), '以系统身份记，代办的记请求人', JSON.stringify(calls));
await recordAldineCommits(async () => { calls.push([]); return []; }, U, 'demoproj01', null); ok(calls.length === 1, '没读到的不记');
await recordAldineCommits(async () => { throw new Error('x'); }, U, 'demoproj01', [{ hash: 'a' } as any]); ok(true, '记不下不报错');

// 白名单
ok(VIEWS.has('unit_stop') && VIEWS.has('unit_apply_file') && RPC.finish_unit_key_op.map((x) => x[0]).join() === 'id,ok,note,applied' && RPC.ack_cluster_quota.map((x) => x[0]).join() === 'project,hours,ok,note,attached' && !!RPC.unit_stop_act && !!RPC.unit_file_delete && !('unit_file_get' in RPC) && !('unit_file_save' in RPC), '接口白名单；取文件编号的函数不在里面');
console.log(bad ? `${bad} failed` : `unit-file: all passed (${n})`); process.exit(bad ? 1 : 0);
