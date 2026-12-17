// 组内宣传的附件（0638，#359）：云空间里的文件名、下载链接认新类型、宣传材料发到群里（图片、视频、失败的原因）、文件接口的路径。飞书接口全部用假的
import { promoDriveName, promoFilePlan, sendPromoFile, parseFileRef, fileRef, isFileRoute, fileRouteAction, CONTENT_TYPE, PROMO_FOLDER_KEY } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const eq = (a: unknown, b: unknown, name: string) => ok(JSON.stringify(a) === JSON.stringify(b), name, JSON.stringify(a));

// 文件名：第几号、哪一类、原名（去掉不能用的字符），扩展名用核对过的
eq(promoDriveName(12, 'publicity', '虚构海报/横版?.PNG', 'png'), '组内宣传第12号-宣传材料-虚构海报 横版.png', '宣传材料的文件名');
eq(promoDriveName(3, 'writing', '.pdf', 'pdf'), '组内宣传第3号-写作材料-未命名.pdf', '没有名字的');
ok(PROMO_FOLDER_KEY === 'drive_promotion', '云空间文件夹的键与 0638 的 drive_folder_claim 对得上');

// 下载链接认新类型；可执行文件、网页仍不认
eq(parseFileRef(fileRef('DemoFileTok01', 'mp4')), { token: 'DemoFileTok01', kind: 'mp4' }, '视频');
eq(parseFileRef(fileRef('DemoFileTok01', 'jpeg')), { token: 'DemoFileTok01', kind: 'jpeg' }, '图片');
eq(parseFileRef(fileRef('DemoFileTok01', 'docx')), { token: 'DemoFileTok01', kind: 'docx' }, 'Word');
ok(parseFileRef('DemoFileTok01.exe') === null && parseFileRef('DemoFileTok01.html') === null && parseFileRef('DemoFileTok01.svg') === null, '可执行文件、网页、SVG 不认');
ok(['jpg', 'png', 'gif', 'webp', 'mp4', 'mov', 'docx', 'xlsx', 'zip', 'txt', 'md'].every((x) => CONTENT_TYPE[x]), '新类型都有 content-type');

// 发法：图片发 image；MP4 先发 media，不收再发 file
eq(promoFilePlan('PNG'), { upload: 'image' }, '图片');
eq(promoFilePlan('mp4'), { upload: 'file', fileType: 'mp4', msgTypes: ['media', 'file'] }, '视频');

const bytes = new Uint8Array([1, 2, 3]).buffer;
type Call = { path?: string; form?: FormData; type?: string; content?: unknown };
const fake = (up: any, sendResults: any[]) => {
  const calls: Call[] = [];
  const upload = async (path: string, form: FormData) => { calls.push({ path, form }); return up; };
  const send = async (type: string, content: unknown) => { calls.push({ type, content }); return sendResults.shift() ?? { code: 0 }; };
  return { calls, upload, send };
};

// 图片：传 /im/v1/images（消息图片），发 image
let f = fake({ code: 0, data: { image_key: 'img_demo_1' } }, [{ code: 0 }]);
eq(await sendPromoFile({ token: 'DemoFileTok01', ext: 'png', name: '虚构海报.png' }, bytes, f.upload, f.send), null, '图片发出去了');
eq([f.calls[0].path, f.calls[0].form?.get('image_type'), (f.calls[0].form?.get('image') as File)?.type, f.calls[1].type, f.calls[1].content],
  ['/im/v1/images', 'message', 'image/png', 'image', { image_key: 'img_demo_1' }], '图片的上传和消息');

// 视频：传 /im/v1/files（mp4），先发 media
f = fake({ code: 0, data: { file_key: 'file_demo_1' } }, [{ code: 0 }]);
eq(await sendPromoFile({ token: 'DemoFileTok02', ext: 'mp4', name: '虚构短片.mp4' }, bytes, f.upload, f.send), null, '视频发出去了');
eq([f.calls[0].path, f.calls[0].form?.get('file_type'), f.calls[0].form?.get('file_name'), f.calls[1].type, f.calls[1].content],
  ['/im/v1/files', 'mp4', '虚构短片.mp4', 'media', { file_key: 'file_demo_1' }], '视频的上传和消息');

// media 不收的，改发 file
f = fake({ code: 0, data: { file_key: 'file_demo_2' } }, [{ code: 230001, msg: 'invalid media' }, { code: 0 }]);
eq(await sendPromoFile({ token: 'DemoFileTok03', ext: 'mp4', name: '虚构短片.mp4' }, bytes, f.upload, f.send), null, 'media 不收改发 file');
eq(f.calls.slice(1).map((c) => c.type), ['media', 'file'], '先 media 后 file');

// 失败：传不上去、发不出去，都给出原因（带文件名和飞书的返回）
f = fake({ code: 234001, msg: 'image too large' }, []);
const e1 = await sendPromoFile({ token: 'DemoFileTok04', ext: 'jpg', name: '虚构大图.jpg' }, bytes, f.upload, f.send);
ok(/虚构大图\.jpg.*没传上去.*234001/.test(String(e1)) && f.calls.length === 1, '传不上去不发消息', String(e1));
f = fake({ code: 0, data: { file_key: 'file_demo_3' } }, [{ code: 1, msg: 'x' }, { code: 2, msg: 'bot not in chat' }]);
const e2 = await sendPromoFile({ token: 'DemoFileTok05', ext: 'mp4', name: '虚构短片.mp4' }, bytes, f.upload, f.send);
ok(/没发出去.*bot not in chat/.test(String(e2)), '都发不出去的记最后一次的原因', String(e2));
f = fake(null, []);
const e3 = await sendPromoFile({ token: 'DemoFileTok06', ext: 'png', name: '虚构.png' }, bytes, async () => { throw new Error('network down'); }, f.send);
ok(/network down/.test(String(e3)), '上传抛错也有原因', String(e3));

// 文件接口的路径：传、删要可写令牌；取链接只读即可
const id = '00000000-0000-4000-8000-000000000001';
ok(isFileRoute('/api/promotion-file') && isFileRoute(`/api/promotion-file/${id}`) && isFileRoute(`/api/promotion-file/${id}/remove`) && !isFileRoute('/api/promotion-file/x'), '文件接口认这几条路径');
eq([fileRouteAction('POST', '/api/promotion-file'), fileRouteAction('POST', `/api/promotion-file/${id}/remove`), fileRouteAction('GET', `/api/promotion-file/${id}`)],
  ['upload_promotion_file', 'remove_promotion_file', null], '传、删算写操作，取链接不算');

console.log(bad ? `${bad} failed` : `promotion-file: all passed (${n})`); process.exit(bad ? 1 : 0);
