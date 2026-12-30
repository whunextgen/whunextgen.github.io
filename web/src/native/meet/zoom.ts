// 投屏页放大缩小的算法（只有数，不碰页面）。z 是相对整页的倍数（1 就是整页），x、y 是看的地方的中心、w、h 是看得到多大一块，都按这一页的宽高算 0 到 1。
// 翻页的人按 z 放，换了窗口大小倍数不变；跟着看的人屏幕不一样大，按「看得到同一块」放：那一块整个放得下的最大倍数，不会比翻页的人少看到边上的字。
export interface View { z: number; x: number; y: number; w: number; h: number; wide?: boolean }   // wide：适应宽度，换了窗口大小照样占满宽
export interface Size { w: number; h: number }

export const MAX_ZOOM = 5;
const STEPS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;   // 写进位置里的数不拖一长串小数

export const fitScale = (box: Size, page: Size) => Math.min(box.w / page.w, box.h / page.h);
export const wideZoom = (box: Size, page: Size) => clamp(box.w / page.w / fitScale(box, page), 1, MAX_ZOOM);
// 画多大：drive 是自己在放大缩小的人；其余是跟着看的
export function scaleOf(box: Size, page: Size, v: View | undefined, drive: boolean) {
  const fit = fitScale(box, page);
  if (!v) return fit;
  if (drive) return fit * (v.wide ? wideZoom(box, page) : clamp(v.z, 1, MAX_ZOOM));
  return clamp(Math.min(box.w / (page.w * v.w), box.h / (page.h * v.h)), fit, fit * MAX_ZOOM);
}
// 放到 z 倍、中心在 (x, y) 时实际看到的一块；整页就是没有放大
export function viewAt(box: Size, page: Size, z: number, x: number, y: number, wide = false): View | undefined {
  const s = fitScale(box, page) * clamp(z, 1, MAX_ZOOM);
  if (z <= 1.005) return undefined;
  const w = Math.min(1, box.w / (page.w * s)), h = Math.min(1, box.h / (page.h * s));
  return { z: r5(clamp(z, 1, MAX_ZOOM)), x: r5(clamp(x, w / 2, 1 - w / 2)), y: r5(clamp(y, h / 2, 1 - h / 2)), w: r5(w), h: r5(h), ...(wide && { wide: true }) };
}
// 以窗口里的一点（ax、ay，从左上角算的像素）为准放大缩小：这一点下面的字不动
export function zoomAt(box: Size, page: Size, v: View | undefined, z: number, ax = box.w / 2, ay = box.h / 2) {
  const fit = fitScale(box, page), s0 = fit * (v?.z ?? 1), s1 = fit * clamp(z, 1, MAX_ZOOM), dx = ax - box.w / 2, dy = ay - box.h / 2;
  const at = (c: number, d: number, side: number) => clamp(c + d / (side * s0), 0, 1) - d / (side * s1);
  return viewAt(box, page, z, at(v?.x ?? 0.5, dx, page.w), at(v?.y ?? 0.5, dy, page.h));
}
// 适应宽度：从这一页的开头看起
export const wideView = (box: Size, page: Size) => viewAt(box, page, wideZoom(box, page), 0.5, 0, true);
// 同一份里翻到另一页：倍数和左右不变，从页首看起
export const topOf = (v: View | undefined): View | undefined => v && { ...v, y: r5(v.h / 2) };
export const stepZoom = (z: number, d: 1 | -1) => (d > 0 ? STEPS.find((s) => s > z + 0.01) ?? MAX_ZOOM : [...STEPS].reverse().find((s) => s < z - 0.01) ?? 1);
export const scrollOf = (page: Size, s: number, box: Size, v: View | undefined): [number, number] => v ? [Math.max(0, v.x * page.w * s - box.w / 2), Math.max(0, v.y * page.h * s - box.h / 2)] : [0, 0];
// 库里读到的：没有的、数不对的当整页
export function cleanView(v: unknown): View | undefined {
  const o = v as View | null, in01 = (n: unknown) => typeof n === 'number' && n >= 0 && n <= 1;
  if (!o || typeof o !== 'object' || typeof o.z !== 'number' || !(o.z > 1) || ![o.x, o.y, o.w, o.h].every(in01) || !o.w || !o.h) return undefined;
  return { z: Math.min(MAX_ZOOM, o.z), x: o.x, y: o.y, w: o.w, h: o.h, ...(o.wide === true && { wide: true }) };
}
