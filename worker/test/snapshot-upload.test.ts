// 阶段稿不是飞书文档的上传 PDF（0293）：提示文字、类型与大小、上传流程（起名、放进本期文件夹、记下、记不下来挪走）、走飞书的一次传和分片传。飞书接口全部用假的
import { parseFeishuDoc, UPLOAD_PDF_HINT, snapshotPdfCheck, isPdfBytes, uploadSnapshotPdf, UploadRefused, driveUpload, tinyPdf, UPLOAD_ALL_MAX, MATERIAL_MAX, type SnapshotUploadDeps } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), name, JSON.stringify(a));

// 提示：不是飞书文档的，请上传 PDF，附 Overleaf 的下载说明；飞书文档照旧解析
const u1 = parseFeishuDoc('https://www.overleaf.com/read/demoreadonly01') as { unsupported?: string };
const u2 = parseFeishuDoc('https://demo.feishu.cn/sheets/SheetToken12') as { unsupported?: string };
ok(u1.unsupported === UPLOAD_PDF_HINT && u2.unsupported === UPLOAD_PDF_HINT && UPLOAD_PDF_HINT.startsWith('不是飞书文档，请上传 PDF') && UPLOAD_PDF_HINT.includes('Download PDF'), '不是飞书文档的提示');
eq(parseFeishuDoc('https://demo.feishu.cn/docx/DemoDocToken123'), { type: 'docx', token: 'DemoDocToken123' }, '飞书文档不受影响');

// 类型与大小：只收 PDF，不超过 50MB（与报告材料一致）
eq([snapshotPdfCheck('稿件.pdf', 1000), snapshotPdfCheck('稿件.PDF', MATERIAL_MAX), snapshotPdfCheck('稿件.pptx', 1000), snapshotPdfCheck('稿件.pdf', MATERIAL_MAX + 1), snapshotPdfCheck('稿件.pdf', 0)],
  [null, null, '阶段稿只收 PDF', 'PDF 不超过 50MB', 'PDF 不超过 50MB'], '类型与大小');
ok(isPdfBytes(tinyPdf('demo')) && !isPdfBytes(new TextEncoder().encode('<html>')), '看文件头认 PDF');

// 上传流程：起名与导出的一样、放进本期的文件夹；记下后设为组织内可阅读
const meta = { can_upload: true, label: '虚构研究单元', title: null, seq: 2, period_start: '2026-11-23' };
const log: string[] = [];
const deps = (o: Partial<SnapshotUploadDeps> = {}): SnapshotUploadDeps => ({
  meta: async () => meta,
  put: async (key, folder, name, b) => { log.push(`put ${key} ${folder} ${name} ${b.byteLength}`); return 'DemoUpTok0001'; },
  save: async (t) => { log.push(`save ${t}`); return 'upload-id-1'; },
  drop: async (t) => { log.push(`drop ${t}`); },
  after: async (t) => { log.push(`share ${t}`); },
  ...o,
});
const pdf = tinyPdf('demo draft');
eq(await uploadSnapshotPdf(deps(), 'draft.pdf', pdf), 'upload-id-1', '返回待用上传的编号');
eq(log, [`put drive_folder:2026-11-23 2026-11-23 起一期 虚构研究单元-第2次阶段稿-稿件.pdf ${pdf.byteLength}`, 'save DemoUpTok0001', 'share DemoUpTok0001'], '本期文件夹、同样起名、记下、设可阅读');
const refused = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof UploadRefused ? `${e.status} ${e.message}` : `other ${(e as Error).message}`; } };
log.length = 0;
eq(await refused(uploadSnapshotPdf(deps({ meta: async () => ({ ...meta, can_upload: false }) }), 'draft.pdf', pdf)), '403 研究单元的阶段稿由负责人和名单里的人上传，本人稿件挂在已立项的课题之下', '不能传的不传');
eq(await refused(uploadSnapshotPdf(deps(), 'draft.pdf', new TextEncoder().encode('not a pdf'))), '400 这不是 PDF 文件，请在 Overleaf 点 Download PDF 下载后上传', '不是 PDF 的不传');
eq(await refused(uploadSnapshotPdf(deps(), 'draft.docx', pdf)), '400 阶段稿只收 PDF', '别的类型不传');
eq(log, [], '不收的不碰飞书');
// 记不下来的（例如数据库报错）：传上去的文件挪走，原样报错
eq(await refused(uploadSnapshotPdf(deps({ save: async () => { throw new Error('数据库报错'); } }), 'draft.pdf', pdf)), 'other 数据库报错', '记不下来原样报错');
ok(log.includes('drop DemoUpTok0001') && !log.some((x) => x.startsWith('share')), '记不下来的挪走，不设可阅读');

// 走飞书：不超过 20MB 一次传（upload_all），更大的分片传，与报告材料复用同一套
const calls: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = String(input).replace('https://open.feishu.cn/open-apis', ''); calls.push(u);
  if (u.endsWith('/drive/v1/files/upload_all')) { const fd = init?.body as FormData; ok(fd.get('parent_node') === 'DemoFolderTok' && (fd.get('file') as File).type === 'application/pdf', '一次传的字段'); return new Response(JSON.stringify({ code: 0, data: { file_token: 'SmallPdfTok1' } })); }
  if (u.endsWith('/drive/v1/files/upload_prepare')) return new Response(JSON.stringify({ code: 0, data: { upload_id: 'up-7', block_size: 4 * 1024 * 1024, block_num: 6 } }));
  if (u.endsWith('/drive/v1/files/upload_part')) return new Response(JSON.stringify({ code: 0 }));
  if (u.endsWith('/drive/v1/files/upload_finish')) return new Response(JSON.stringify({ code: 0, data: { file_token: 'BigPdfTok99' } }));
  return new Response(JSON.stringify({ code: 404, msg: 'unexpected ' + u }));
}) as typeof fetch;
const auth = { authorization: 'Bearer t-demo' };
const viaDrive = (o: Partial<SnapshotUploadDeps> = {}) => deps({ put: (_k, _f, name, b) => driveUpload(auth, 'DemoFolderTok', name, b, 'application/pdf'), save: async (t) => t, ...o });
eq(await uploadSnapshotPdf(viaDrive(), 'draft.pdf', pdf), 'SmallPdfTok1', '小文件一次传');
calls.length = 0;
eq(await uploadSnapshotPdf(viaDrive(), 'draft.pdf', tinyPdf('big draft', UPLOAD_ALL_MAX + 1024 * 1024)), 'BigPdfTok99', '超过 20MB 分片传');
ok(calls[0].endsWith('upload_prepare') && calls.filter((c) => c.endsWith('upload_part')).length === 6 && calls[calls.length - 1].endsWith('upload_finish'), '先准备、六块、最后完成');

console.log(bad ? `${bad} failed` : `snapshot-upload: all passed (${n})`); process.exit(bad ? 1 : 0);
