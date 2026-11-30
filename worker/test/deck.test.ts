// 会议幻灯（0266）：存储位置、报告材料类型、快照链接解析、读不到的判断、模型建议归类的解析、下载链接签名
import { storageObjectUrl, materialKind, materialPath, convertToPdfLater, parseFeishuDoc, exportPermDenied, parseAxisSuggestions, fileSign, fileVerify, verify, MATERIAL_MAX, STORAGE_BUCKET } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), name, JSON.stringify(a));
eq(storageObjectUrl('https://demo.supabase.co', 'material/abc/报告 1.pdf'), `https://demo.supabase.co/storage/v1/object/${STORAGE_BUCKET}/material/abc/${encodeURIComponent('报告 1.pdf')}`, '存储地址逐段编码');
eq([materialKind('报告.PDF'), materialKind('a.pptx'), materialKind('a.ppt'), materialKind('a.key'), materialKind('a.docx')], ['pdf', 'pptx', 'ppt', null, null], '报告材料只收 PDF、PPT、PPTX');
ok(/^material\/p1\/r1\.pdf$/.test(materialPath('p1', 'pdf', 'r1')) && MATERIAL_MAX === 52428800, '存放位置、50MB');
ok(convertToPdfLater('pptx') && !convertToPdfLater('pdf'), 'PPT 留给以后转换');
eq(parseFeishuDoc('https://demo.feishu.cn/docx/DemoDocToken123?from=x'), { type: 'docx', token: 'DemoDocToken123' }, '新版文档');
eq(parseFeishuDoc('https://demo.feishu.cn/wiki/WikiNodeToken9'), { type: 'wiki', token: 'WikiNodeToken9' }, '知识库页面');
eq(parseFeishuDoc('https://demo.feishu.cn/docs/OldDocToken77'), { type: 'doc', token: 'OldDocToken77' }, '旧版文档');
ok('unsupported' in (parseFeishuDoc('https://demo.feishu.cn/sheets/SheetToken12') as any) && 'unsupported' in (parseFeishuDoc('https://example.com/a.pdf') as any), '表格、外部链接不导出');
ok(exportPermDenied({ code: 1069902, msg: 'no permission' }) && exportPermDenied({ code: 0, data: { result: { job_status: 110 } } }) && !exportPermDenied({ code: -1, msg: 'fetch failed' }), '读不到的判断');
eq(parseAxisSuggestions('好的：{"items":[{"id":"a","axis":"li"},{"id":"b","axis":"xx"},{"id":"z","axis":"ju"}]}', ['a', 'b']), [{ id: 'a', axis: 'li' }], '建议归类只收已知编号和四问');
eq(parseAxisSuggestions('不是 JSON', ['a']), [], '解析不出的不改');
const t = await fileSign('demo-secret', 'material/p1/r1.pdf', 1_000_000);
ok(await fileVerify('demo-secret', t, 1_000_000 + 299_000) === 'material/p1/r1.pdf' && await fileVerify('demo-secret', t, 1_000_000 + 301_000) === null && await verify('demo-secret', 'uid', t, 1_000_000) === null, '下载链接五分钟有效，只认文件');
console.log(bad ? `${bad} failed` : `deck: all passed (${n})`); process.exit(bad ? 1 : 0);
