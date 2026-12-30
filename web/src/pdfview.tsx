import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LayoutGrid as ThumbsIcon, Minus as MinusIcon, MoveHorizontal as WidthIcon, RectangleVertical as PageIcon, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button, Input } from './native/kit';
import type { ButtonProps } from '@/components/ui/button';
import { AddIcon, BackIcon, CloseIcon, DownloadIcon, FullIcon, NextIcon, OpenIcon, SortDownIcon, SortUpIcon } from './native/icons';
import { getResult } from './api';
import { ALDINE_BASE, aldineProjectOfLink, aldineProjectPath } from './aldine-core';
import { t } from './i18n';

// 看稿组件：阶段稿的 PDF（以及以后别的 PDF）在正则里直接看。pdf.js 按需加载（与会议幻灯共用一份）。
// 放大缩小、适应宽度或整页、翻页跳页、缩略图、文本搜索、手机双指缩放、全屏放映（方向键、PageUp/PageDown、空格翻页，翻页笔可用）。
// 有 Aldine 项目权限的人另有「在 Aldine 中打开」。

// ---------- pdf.js ----------
export type PdfDoc = { numPages: number; getPage: (n: number) => Promise<any> };
let lib: Promise<any> | null = null;
export const pdfjs = () => lib ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  .then(([m, w]) => { m.GlobalWorkerOptions.workerSrc = w.default; return m; }).catch((e) => { lib = null; throw e; });   // 没下完的下次重下
// 整份取（接口层按文件缓存；也接得住分段，但整份取请求最少）
export const openPdf = async (url: string): Promise<PdfDoc> => (await pdfjs()).getDocument({ url, disableRange: true, disableStream: true }).promise as Promise<PdfDoc>;

// 画布不超过约 1600 万像素（iPhone 上更大的画不出来）
const MAX_PIXELS = 16e6;
// 同一块画布上一次的绘制要等它（包括被取消的）收尾，才能再画，否则 pdf.js 拒绝在同一画布上同时画
const pending = new WeakMap<HTMLCanvasElement, Promise<unknown>>();
export async function paint(page: any, canvas: HTMLCanvasElement, cssW: number, scale: number, alive: () => boolean = () => true) {
  await pending.get(canvas);
  if (!alive()) return null;
  const v1 = page.getViewport({ scale: 1 });
  let dpr = window.devicePixelRatio || 1;
  const cssH = cssW * v1.height / v1.width;
  if (cssW * cssH * dpr * dpr > MAX_PIXELS) dpr = Math.sqrt(MAX_PIXELS / (cssW * cssH));
  const vp = page.getViewport({ scale: scale * dpr });
  canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
  canvas.style.width = `${Math.floor(cssW)}px`; canvas.style.height = `${Math.floor(cssH)}px`;
  const task = page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp });
  pending.set(canvas, task.promise.catch(() => null));
  return task;
}

// 一页按所在区域的大小整页显示（全屏放映用）
export function FitPage({ doc, page, className }: { doc: PdfDoc; page: number; className?: string }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight])); ro.observe(el); return () => ro.disconnect(); }, []);
  useEffect(() => {
    let task: any = null, off = false;
    (async () => {
      if (!size[0] || !size[1] || !cv.current) return;
      const pg = await doc.getPage(Math.min(Math.max(1, page), doc.numPages)); if (off) return;
      const v1 = pg.getViewport({ scale: 1 });
      const scale = Math.min(size[0] / v1.width, size[1] / v1.height);
      task = await paint(pg, cv.current!, v1.width * scale, scale, () => !off);
      await task?.promise.catch(() => null);
    })();
    return () => { off = true; task?.cancel?.(); };
  }, [doc, page, size]);
  return <div ref={box} className={className ?? 'flex size-full items-center justify-center'}><canvas ref={cv} /></div>;
}

// ---------- 文本搜索：每页的文字拼起来，命中的位置换算回文字块，在页上画出高亮 ----------
type Item = { str: string; transform: number[]; width: number; hasEOL?: boolean };
type Rect = { x: number; y: number; w: number; h: number };
type PageText = { text: string; spans: { start: number; end: number; item: Item }[] };
const mul = (m: number[], n: number[]) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export function pageText(items: unknown[]): PageText {
  let text = ''; const spans: PageText['spans'] = [];
  for (const it of items as Item[]) {
    if (typeof it?.str !== 'string') continue;
    const start = text.length; text += it.str; spans.push({ start, end: text.length, item: it });
    if (it.hasEOL) text += ' ';
  }
  return { text, spans };
}
// 命中的每一处换成页上的方框（按 1 倍大小，CSS 像素）；tf 是这一页 1 倍时的视口变换
export function findRects(pt: PageText, query: string, tf: number[]): Rect[][] {
  const q = query.trim().toLowerCase(); if (!q) return [];
  const hay = pt.text.toLowerCase(), out: Rect[][] = [];
  for (let i = hay.indexOf(q); i >= 0; i = hay.indexOf(q, i + q.length)) {
    const end = i + q.length, rects: Rect[] = [];
    for (const s of pt.spans) {
      if (s.end <= i || s.start >= end || !s.item.str.length) continue;
      const m = mul(tf, s.item.transform), fh = Math.hypot(m[2], m[3]) || 10, len = s.item.str.length;
      const a = Math.max(i, s.start) - s.start, b = Math.min(end, s.end) - s.start;
      rects.push({ x: m[4] + s.item.width * a / len, y: m[5] - fh, w: Math.max(2, s.item.width * (b - a) / len), h: fh * 1.15 });
    }
    if (rects.length) out.push(rects);
  }
  return out;
}

type Size = { w: number; h: number; tf: number[] };
type Hit = { page: number; rects: Rect[] };
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const clampScale = (s: number) => Math.min(5, Math.max(0.25, s));

// 一页：进入视野才画；放大缩小后重画
function PageView({ doc, n, size, scale, root, hits, cur, setRef }: { doc: PdfDoc; n: number; size: Size; scale: number; root: HTMLElement | null; hits: Hit[]; cur: Hit | null; setRef: (el: HTMLDivElement | null) => void }) {
  const box = useRef<HTMLDivElement | null>(null), cv = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current; if (!el || !root) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setSeen(true); }, { root, rootMargin: '150% 0px' });
    io.observe(el); return () => io.disconnect();
  }, [root]);
  useEffect(() => {
    if (!seen || !cv.current) return;
    let task: any = null, off = false;
    const tv = setTimeout(async () => {
      const pg = await doc.getPage(n); if (off) return;
      task = await paint(pg, cv.current!, size.w * scale, scale, () => !off);
      await task?.promise.catch(() => null);
    }, 60);
    return () => { off = true; clearTimeout(tv); task?.cancel?.(); };
  }, [doc, n, seen, scale, size.w]);
  return <div className="relative shrink-0 bg-white shadow-md" data-page={n} ref={(el) => { box.current = el; setRef(el); }} style={{ width: size.w * scale, height: size.h * scale }}>
    <canvas ref={cv} className="block" />
    {hits.map((h, i) => h.rects.map((r, j) => <i key={`${i}-${j}`} className={cn('pointer-events-none absolute rounded-xs mix-blend-multiply', h === cur ? 'bg-[rgb(255_120_0/.55)]' : 'bg-[rgb(255_196_0/.38)]')} style={{ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale }} />))}
  </div>;
}

function Thumb({ doc, n, size, on, root, onClick }: { doc: PdfDoc; n: number; size: Size; on: boolean; root: HTMLElement | null; onClick: () => void }) {
  const box = useRef<HTMLButtonElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const W = 112;
  useEffect(() => { const el = box.current; if (!el || !root) return; const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setSeen(true); }, { root, rootMargin: '100% 0px' }); io.observe(el); return () => io.disconnect(); }, [root]);
  useEffect(() => {
    if (!seen || !cv.current) return;
    let task: any = null, off = false;
    (async () => { const pg = await doc.getPage(n); if (off) return; task = await paint(pg, cv.current!, W, W / size.w, () => !off); await task?.promise.catch(() => null); })();
    return () => { off = true; task?.cancel?.(); };
  }, [doc, n, seen, size.w]);
  // 只滚缩略图栏，不带动外面的页面
  useEffect(() => { const el = box.current; if (!on || !el || !root) return;
    const top = el.offsetTop, bot = top + el.offsetHeight;
    if (top < root.scrollTop) root.scrollTop = top - 8; else if (bot > root.scrollTop + root.clientHeight) root.scrollTop = bot - root.clientHeight + 8; }, [on, root]);
  return <Button kind="bare" ref={box} className={cn('flex h-auto shrink-0 flex-col items-center gap-1 rounded-md border-2 border-transparent p-1', on && 'border-foreground')} onClick={onClick} aria-label={t('第 {n} 页', { n })} aria-current={on ? 'page' : undefined}>
    <span className="block bg-white shadow-sm" style={{ width: W, height: W * size.h / size.w }}><canvas ref={cv} className="block" /></span><span className="text-small text-muted-foreground">{n}</span></Button>;
}

// 双指缩放、按住 Ctrl 或 ⌘ 滚动缩放（看稿和投屏页共用）。手势进行时只把 box 做 CSS 缩放，松手才报新的大小；ax、ay 是手指或鼠标在 el 里的位置。
// 电脑上的 Safari 触控板双指捏合不发滚轮事件，另接它的 gesture 事件
export function bindPinch(el: HTMLElement, box: HTMLElement, o: { get: () => number; clamp: (s: number) => number; zoom: (s: number, ax: number, ay: number) => void }) {
  let d0 = 0, s0 = 1, ratio = 1, at: [number, number] = [0, 0];
  const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  const spot = (x: number, y: number): [number, number] => { const r = el.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  const begin = (x: number, y: number) => { s0 = o.get(); ratio = 1; at = spot(x, y); const r = box.getBoundingClientRect(); box.style.transformOrigin = `${x - r.left}px ${y - r.top}px`; };
  const grow = (k: number) => { ratio = o.clamp(s0 * k) / s0; box.style.transform = `scale(${ratio})`; };
  const done = () => { box.style.transform = ''; if (Math.abs(ratio - 1) > 0.02) o.zoom(s0 * ratio, ...at); };
  const start = (e: TouchEvent) => { if (e.touches.length === 2) { d0 = dist(e); begin((e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2); } };
  const move = (e: TouchEvent) => { if (e.touches.length === 2 && d0) { e.preventDefault(); grow(dist(e) / d0); } };
  const end = (e: TouchEvent) => { if (d0 && e.touches.length < 2) { d0 = 0; done(); } };
  // 鼠标滚轮一格是 100，触控板捏合一次只有几：每次最多算 25，不会一格就放大几倍
  const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); o.zoom(o.clamp(o.get() * Math.exp(-Math.max(-25, Math.min(25, e.deltaY)) * 0.01)), ...spot(e.clientX, e.clientY)); };
  const gs = (e: any) => { e.preventDefault(); if (!d0) begin(e.clientX, e.clientY); }, gc = (e: any) => { e.preventDefault(); if (!d0) grow(e.scale); }, ge = (e: any) => { e.preventDefault(); if (!d0) done(); };
  const all: [string, (e: any) => void][] = [['touchstart', start], ['touchmove', move], ['touchend', end], ['touchcancel', end], ['wheel', wheel],
    ...('ongesturestart' in window && !navigator.maxTouchPoints ? [['gesturestart', gs], ['gesturechange', gc], ['gestureend', ge]] as [string, (e: any) => void][] : [])];
  for (const [k, f] of all) el.addEventListener(k, f, { passive: k === 'touchstart' });
  return () => { for (const [k, f] of all) el.removeEventListener(k, f); };
}

// ---------- 看稿 ----------
export function PdfViewer({ doc, title, aldineProject, downloadUrl, startPage = 1, plain }: { doc: PdfDoc; title?: string; aldineProject?: string | null; downloadUrl?: string | null; startPage?: number; plain?: boolean }) {
  const box = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement | null>(null), inner = useRef<HTMLDivElement>(null), showRef = useRef<HTMLDivElement>(null), searchBox = useRef<HTMLInputElement>(null);
  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  const [sizes, setSizes] = useState<Size[] | null>(null);
  const [scale, setScale] = useState(1);
  const [fit, setFit] = useState<'width' | 'page' | null>('width');
  const [page, setPage] = useState(startPage);
  const [jump, setJump] = useState('');
  const [thumbs, setThumbs] = useState(() => !plain && window.innerWidth >= 900);
  const [show, setShow] = useState(false);
  const [q, setQ] = useState(''), [hits, setHits] = useState<Hit[] | null>(null), [hitAt, setHitAt] = useState(0), [searching, setSearching] = useState(false);
  const texts = useRef<Map<number, PageText>>(new Map());
  const [canAldine, setCanAldine] = useState(false);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [sideEl, setSideEl] = useState<HTMLDivElement | null>(null);
  // 引用回调要稳定：每次渲染换一个新的，React 会先传 null 再传元素，跟着 setState 就会一直重渲染
  const mainRef = useCallback((el: HTMLDivElement | null) => { scroller.current = el; setRootEl(el); }, []);
  const N = doc.numPages;

  // 每页的大小（1 倍）
  useEffect(() => {
    let off = false;
    (async () => {
      const out: Size[] = [];
      for (let i = 1; i <= N; i++) { const pg = await doc.getPage(i); const v = pg.getViewport({ scale: 1 }); out.push({ w: v.width, h: v.height, tf: v.transform }); }
      if (!off) setSizes(out);
    })().catch(() => null);
    return () => { off = true; };
  }, [doc, N]);
  // 有 Aldine 项目权限的人（凭本人的 Aldine 登录读得到这个项目）才显示「在 Aldine 中打开」
  useEffect(() => {
    if (!aldineProject) return;
    let off = false;
    fetch(`${ALDINE_BASE}/api/projects/${aldineProject}`, { credentials: 'same-origin', redirect: 'manual' }).then((r) => { if (!off) setCanAldine(r.ok); }).catch(() => null);
    return () => { off = true; };
  }, [aldineProject]);

  // 适应宽度、整页：随窗口大小重算
  const fitScale = useCallback((how: 'width' | 'page', at = page) => {
    const el = scroller.current; if (!el || !sizes) return 1;
    const s = sizes[Math.min(N, Math.max(1, at)) - 1], wmax = Math.max(...sizes.map((x) => x.w));
    const W = el.clientWidth - 24, H = el.clientHeight - 24;
    return clampScale(how === 'width' ? W / wmax : Math.min(W / s.w, H / s.h));
  }, [sizes, N, page]);
  useEffect(() => {
    const el = scroller.current; if (!el || !fit) return;
    const re = () => setScale(fitScale(fit));
    re(); const ro = new ResizeObserver(re); ro.observe(el); return () => ro.disconnect();
  }, [fit, fitScale, thumbs]);

  // 放大缩小时保持看的位置：记下当前页和页内的位置，换了大小以后滚回去
  const anchor = useRef<{ page: number; frac: number } | null>(null);
  const keepPlace = () => {
    const el = scroller.current, pe = pageEls.current[page - 1]; if (!el || !pe) return;
    anchor.current = { page, frac: (el.scrollTop - pe.offsetTop) / pe.offsetHeight };
  };
  useLayoutEffect(() => {
    const a = anchor.current, el = scroller.current; anchor.current = null;
    if (!a || !el) return;
    const pe = pageEls.current[a.page - 1]; if (pe) el.scrollTop = pe.offsetTop + a.frac * pe.offsetHeight;
  }, [scale]);
  const zoomTo = (s: number) => { keepPlace(); setFit(null); setScale(clampScale(s)); };
  const zoomStep = (d: 1 | -1) => zoomTo(d > 0 ? ZOOMS.find((z) => z > scale + 1e-3) ?? 5 : [...ZOOMS].reverse().find((z) => z < scale - 1e-3) ?? 0.25);
  // 整页：当前页从页首开始，整页落在视野里
  const fitTo = (how: 'width' | 'page') => { keepPlace(); if (how === 'page' && anchor.current) anchor.current.frac = -8 / (pageEls.current[page - 1]?.offsetHeight || 1e9); setFit(how); setScale(fitScale(how)); };

  // 跳页
  const goPage = useCallback((n: number, smooth = false) => {
    const k = Math.min(N, Math.max(1, Math.round(n))); const el = scroller.current, pe = pageEls.current[k - 1];
    if (el && pe) el.scrollTo({ top: pe.offsetTop - 8, behavior: smooth ? 'smooth' : 'auto' });
    setPage(k);
  }, [N]);
  // 打开即到指定的那一页
  const started = useRef(false);
  useEffect(() => { if (sizes && !started.current) { started.current = true; if (startPage > 1) requestAnimationFrame(() => goPage(startPage)); } }, [sizes, startPage, goPage]);
  // 当前页：视野中线所在的那一页
  const onScroll = () => {
    const el = scroller.current; if (!el) return;
    const mid = el.scrollTop + el.clientHeight / 3;
    let k = 1; for (let i = 0; i < pageEls.current.length; i++) { const pe = pageEls.current[i]; if (pe && pe.offsetTop <= mid) k = i + 1; }
    if (k !== page) setPage(k);
  };

  // 手机双指缩放：手势进行时只做 CSS 缩放，松手再按新的大小重画；电脑上按住 Ctrl（触控板双指捏合）滚动缩放
  useEffect(() => {
    const el = scroller.current, box = inner.current; if (!el || !box) return;
    return bindPinch(el, box, { get: () => scaleRef.current, clamp: clampScale, zoom: (v) => zoomRef.current(v) });
  }, [sizes]);
  const scaleRef = useRef(scale); scaleRef.current = scale;
  const zoomRef = useRef(zoomTo); zoomRef.current = zoomTo;

  // 搜索：逐页取文字（取过的留着），列出所有命中，回车到下一处
  const search = async (query: string) => {
    if (!sizes) return;
    const qq = query.trim(); if (!qq) { setHits(null); return; }
    setSearching(true);
    const out: Hit[] = [];
    for (let i = 1; i <= N; i++) {
      let pt = texts.current.get(i);
      if (!pt) { const pg = await doc.getPage(i); pt = pageText((await pg.getTextContent()).items); texts.current.set(i, pt); }
      for (const rects of findRects(pt, qq, sizes[i - 1].tf)) out.push({ page: i, rects });
    }
    setSearching(false); setHits(out);
    const k = Math.max(0, out.findIndex((h) => h.page >= page)); setHitAt(k);
    if (out[k]) showHit(out[k]);
  };
  const lastQ = useRef('');
  const showHit = (h: Hit) => {
    const el = scroller.current, pe = pageEls.current[h.page - 1]; if (!el || !pe) return;
    const r = h.rects[0]; el.scrollTo({ top: pe.offsetTop + r.y * scaleRef.current - el.clientHeight / 3 });
    setPage(h.page);
  };
  const stepHit = (d: 1 | -1) => {
    if (!hits || lastQ.current !== q) { lastQ.current = q; search(q); return; }
    if (!hits.length) return;
    const k = (hitAt + d + hits.length) % hits.length; setHitAt(k); showHit(hits[k]);
  };

  // 全屏放映：只留稿件。方向键、PageUp/PageDown、空格、回车翻页（翻页笔发的就是这些键）；点左边三分之一往回翻，其余往后
  const present = () => { setShow(true); requestAnimationFrame(() => showRef.current?.requestFullscreen?.().catch(() => null)); };
  useEffect(() => {
    if (!show) return;
    const off = () => { if (!document.fullscreenElement) setShow(false); };
    document.addEventListener('fullscreenchange', off); return () => document.removeEventListener('fullscreenchange', off);
  }, [show]);
  const endShow = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => null); setShow(false); };
  // 退出放映后回到放映到的那一页（等全屏退出、版面复原后再滚）
  const shown = useRef(false);
  useEffect(() => { if (show) { shown.current = true; return; } if (!shown.current) return; const k = page; const id = setTimeout(() => goPage(k), 120); return () => clearTimeout(id); }, [show]);   // eslint-disable-line react-hooks/exhaustive-deps

  // 键盘：放映时翻页；平时 ←/→ 翻页，Ctrl/⌘+F 搜索
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement;
      const done = () => { e.preventDefault(); e.stopPropagation(); };
      if (show) {
        if (['ArrowRight', 'ArrowDown', 'PageDown', 'Enter', 'n', 'N'].includes(e.key) || (e.key === ' ' && !e.shiftKey)) { done(); setPage((p) => Math.min(N, p + 1)); }
        else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P'].includes(e.key) || (e.key === ' ' && e.shiftKey)) { done(); setPage((p) => Math.max(1, p - 1)); }
        else if (e.key === 'Home') { done(); setPage(1); }
        else if (e.key === 'End') { done(); setPage(N); }
        else if (e.key === 'Escape') { done(); endShow(); }
        return;
      }
      // 嵌在页面里的，焦点在看稿区域里才接管键盘；弹出的看稿窗口一直接管
      if (!box.current?.closest('dialog') && !box.current?.contains(document.activeElement)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { done(); searchBox.current?.focus(); searchBox.current?.select(); return; }
      if (tg.closest('input,textarea,select')) return;
      if (e.key === 'ArrowRight') { done(); goPage(page + 1); }
      else if (e.key === 'ArrowLeft') { done(); goPage(page - 1); }
    };
    window.addEventListener('keydown', h, true); return () => window.removeEventListener('keydown', h, true);
  });

  const cur = hits && hits.length ? hits[hitAt] : null;
  const hitsBy = useMemo(() => { const m = new Map<number, Hit[]>(); for (const h of hits ?? []) m.set(h.page, [...(m.get(h.page) ?? []), h]); return m; }, [hits]);
  const grp = 'inline-flex items-center gap-1 max-md:contents', num = 'min-w-12 text-center text-small text-muted-foreground tabular-nums', press = 'aria-pressed:bg-foreground aria-pressed:text-background';
  return <div data-pdf-viewer="" className="flex h-full min-h-0 flex-1 flex-col bg-[#e9e9e5] text-foreground" ref={box}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-sep bg-card px-3 py-2 text-sub max-md:gap-1 max-md:px-2 md:in-[dialog]:pr-12" role="toolbar" aria-label={t('看稿')}>
      {title && <b className="max-w-[28ch] truncate font-semibold max-md:hidden max-md:in-[dialog]:block max-md:in-[dialog]:w-full max-md:in-[dialog]:max-w-none max-md:in-[dialog]:py-3 max-md:in-[dialog]:pr-12" title={title}>{title}</b>}
      <Tool icon={ThumbsIcon} label={t('缩略图')} className={press} aria-pressed={thumbs} onClick={() => setThumbs(!thumbs)} />
      <span className={grp}>
        <Button size="icon" kind="quiet" onClick={() => goPage(page - 1)} disabled={page <= 1} aria-label={t('上一页')}><BackIcon aria-hidden /></Button>
        <form onSubmit={(e) => { e.preventDefault(); const k = Number(jump); if (k) goPage(k); setJump(''); }} className="inline-flex items-center gap-1">
          <Input className="h-8 w-12 px-1 text-center tabular-nums max-md:h-11" value={jump} onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))} placeholder={String(page)} inputMode="numeric" aria-label={t('跳到第几页')} /><span className="text-small whitespace-nowrap text-muted-foreground tabular-nums">/ {N}</span>
        </form>
        <Button size="icon" kind="quiet" onClick={() => goPage(page + 1)} disabled={page >= N} aria-label={t('下一页')}><NextIcon aria-hidden /></Button>
      </span>
      <span className={grp}>
        <Button size="icon" kind="quiet" onClick={() => zoomStep(-1)} aria-label={t('缩小')}><MinusIcon aria-hidden /></Button>
        <span className={cn(num, 'max-md:hidden')}>{Math.round(scale * 100)}%</span>
        <Button size="icon" kind="quiet" onClick={() => zoomStep(1)} aria-label={t('放大')}><AddIcon aria-hidden /></Button>
        <Tool icon={WidthIcon} label={t('适应宽度')} className={press} aria-pressed={fit === 'width'} onClick={() => fitTo('width')} />
        <Tool icon={PageIcon} label={t('整页')} className={press} aria-pressed={fit === 'page'} onClick={() => fitTo('page')} />
      </span>
      <form className={'inline-flex items-center gap-1 max-md:min-w-24 max-md:flex-1'} onSubmit={(e) => { e.preventDefault(); stepHit(1); }}>
        <Input ref={searchBox} type="search" className="h-8 w-48 max-md:h-11 max-md:w-full max-md:min-w-20" value={q} onChange={(e) => { setQ(e.target.value); setHits(null); }} placeholder={t('搜索稿件里的文字')} aria-label={t('搜索稿件里的文字')}
          onKeyDown={(e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); stepHit(-1); } }} />
        {hits && <span className={num}>{hits.length ? `${hitAt + 1} / ${hits.length}` : t('没找到')}</span>}
        {searching && <span className={num}>{t('正在找…')}</span>}
        {hits && hits.length > 1 && <><Button size="icon" kind="quiet" onClick={() => stepHit(-1)} aria-label={t('上一处')}><SortUpIcon aria-hidden /></Button><Button size="icon" kind="quiet" onClick={() => stepHit(1)} aria-label={t('下一处')}><SortDownIcon aria-hidden /></Button></>}
      </form>
      <span className="ml-auto inline-flex flex-wrap items-center gap-2 max-md:contents">
        <Tool icon={FullIcon} wide label={t('全屏放映')} onClick={present} />
        {canAldine && aldineProject && <Tool icon={OpenIcon} wide label={t('在 Aldine 中打开')} href={aldineProjectPath(aldineProject)} target="_blank" />}
        {downloadUrl && <Tool icon={DownloadIcon} wide label={t('下载')} href={downloadUrl} download={`${title ?? 'draft'}.pdf`} />}
      </span>
    </div>
    <div className="flex min-h-0 flex-1">
      {thumbs && sizes && <div className="relative flex w-36 shrink-0 flex-col items-center gap-3 overflow-auto border-r border-sep bg-surface px-2 py-3" ref={setSideEl} aria-label={t('缩略图')}>
        {sizes.map((s, i) => <Thumb key={i} doc={doc} n={i + 1} size={s} on={page === i + 1} root={sideEl} onClick={() => goPage(i + 1)} />)}
      </div>}
      <div className="relative min-w-0 flex-1 touch-pan-x touch-pan-y overflow-auto outline-none" ref={mainRef} onScroll={onScroll} tabIndex={0}>
        {!sizes ? <p className={WAIT}>{t('正在打开稿件…')}</p> : <div className="flex w-max min-w-full flex-col items-center gap-3 p-3" ref={inner}>
          {sizes.map((s, i) => <PageView key={i} doc={doc} n={i + 1} size={s} scale={scale} root={rootEl} hits={hitsBy.get(i + 1) ?? []} cur={cur} setRef={(el) => { pageEls.current[i] = el; }} />)}
        </div>}
      </div>
    </div>
    {show && <div className="fixed inset-0 z-50 flex cursor-pointer items-center justify-center bg-black" ref={showRef} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setPage((p) => e.clientX - r.left < r.width / 3 ? Math.max(1, p - 1) : Math.min(N, p + 1)); }}>
      <FitPage doc={doc} page={page} className="flex h-screen w-screen items-center justify-center" />
      <span className="absolute right-4 bottom-3 text-small text-white/50 tabular-nums">{page} / {N}</span>
      <Button size="sm" className="absolute top-3 right-3 opacity-25 hover:opacity-100 focus-visible:opacity-100" onClick={(e) => { e.stopPropagation(); endShow(); }}>{t('退出放映')}</Button>
    </div>}
  </div>;
}
// 工具条上的一个按钮：电脑上写字（wide 的连图标），手机上只有图标，一两排放得下
function Tool({ icon: I, label, wide, className, ...p }: { icon: LucideIcon; label: string; wide?: boolean } & ButtonProps) {
  return <Button size="sm" aria-label={label} title={label} className={cn('max-md:w-11 max-md:px-0', className)} {...p}><I aria-hidden className={cn(!wide && 'md:hidden')} /><span className="max-md:hidden">{label}</span></Button>;
}
const WAIT = 'p-6 text-sub text-muted-foreground';

// 直接放在页面里的一份（研究单元页）：电脑上是看稿组件；手机上只放第一页，点开全屏看，不挡着页面上下滑。doc 还没有的先占住位置
export function InlinePdf({ doc, title, downloadUrl }: { doc: PdfDoc | null; title?: string; downloadUrl?: string | null }) {
  const phone = useIsMobile(), [open, setOpen] = useState(false), [ratio, setRatio] = useState(210 / 297);
  useEffect(() => { let off = false; if (phone) doc?.getPage(1).then((p) => { const v = p.getViewport({ scale: 1 }); if (!off) setRatio(v.width / v.height); }).catch(() => null); return () => { off = true; }; }, [doc, phone]);
  const box = 'overflow-hidden rounded-xl bg-card ring-1 ring-sep';
  if (!phone) return <div className={cn('h-[min(82vh,1100px)]', box)}>{doc ? <PdfViewer doc={doc} title={title} downloadUrl={downloadUrl} plain /> : <p className={WAIT}>{t('正在打开稿件…')}</p>}</div>;
  if (!doc) return <div className={box} style={{ aspectRatio: ratio }}><p className={WAIT}>{t('正在打开稿件…')}</p></div>;
  return <>
    <Button kind="bare" className={cn('block h-auto w-full', box, 'bg-white')} style={{ aspectRatio: ratio }} onClick={() => setOpen(true)} aria-label={t('全屏看稿')}><FitPage doc={doc} page={1} /></Button>
    <p className="mt-2 px-1 text-small text-muted-foreground">{t('共 {n} 页，点第一页全屏看。', { n: doc.numPages })}</p>
    {open && <ViewerDialog onClose={() => setOpen(false)}><PdfViewer doc={doc} title={title} downloadUrl={downloadUrl} plain /></ViewerDialog>}
  </>;
}

// ---------- 阶段稿：从 Aldine 交的看 PDF，贴链接的照旧打开链接 ----------
const docs = new Map<string, Promise<{ doc: PdfDoc; url: string } | null>>();
// id 可以是阶段稿，也可以是一份报告（取报告当时的稿子，0787）；ver 是交稿时间，改过稿的重新取
function loadSnapshotPdf(id: string, ver = ''): Promise<{ doc: PdfDoc; url: string } | null> {
  const k = `${id}:${ver}`;
  if (!docs.has(k)) docs.set(k, (async () => {
    const r = await getResult<{ url: string } | null>(`/api/snapshot-pdf/${id}`);
    if (!r?.url) { docs.delete(k); return null; }   // 还没导出的不留着，下次再取
    return { doc: await openPdf(r.url), url: r.url };
  })().catch((e) => { docs.delete(k); throw e; }));
  return docs.get(k)!;
}
// 是否用看稿组件看：从 Aldine 交的（记了 Aldine 项目，或链接是 Aldine 项目的地址）
export const viewsInZhengze = (s: { link?: string | null; aldine_project?: string | null }) => !!(s.aldine_project || aldineProjectOfLink(s.link));

export function SnapshotViewer({ id, ver, title, aldineProject, link, startPage, inline, framed }: { id: string; ver?: string; title?: string; aldineProject?: string | null; link?: string | null; startPage?: number; inline?: boolean; framed?: boolean }) {
  const [st, setSt] = useState<{ doc: PdfDoc; url: string } | null | 'loading' | { error: string }>('loading');
  useEffect(() => { let off = false; setSt('loading'); loadSnapshotPdf(id, ver).then((x) => !off && setSt(x), (e) => !off && setSt({ error: (e as Error).message })); return () => { off = true; }; }, [id, ver]);
  const proj = aldineProject ?? aldineProjectOfLink(link);
  if (st === 'loading') return framed ? <InlinePdf doc={null} /> : <p className={inline ? 'text-sub text-muted-foreground' : WAIT}>{t('正在打开稿件…')}</p>;
  if (st === null || 'error' in st) return <div className={inline || framed ? 'text-sub text-muted-foreground' : WAIT}>
    <p>{st === null ? t('这份阶段稿没有存下 PDF。') : t('打不开这份阶段稿的 PDF：{0}', { 0: st.error })}</p>
    {link && <Button size="sm" className="mt-3" href={link}><OpenIcon aria-hidden />{t('打开稿件')}</Button>}</div>;
  if (framed) return <InlinePdf doc={st.doc} title={title} downloadUrl={st.url} />;
  return <PdfViewer doc={st.doc} title={title} aldineProject={proj} downloadUrl={st.url} startPage={startPage} />;
}

// 弹出的看稿窗口（铺满屏幕；会议幻灯投屏时也盖得住）
export function ViewerDialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  // 放在 body 下；关闭事件不往外传（React 的事件沿组件树冒泡，套在别的对话框里时不能把外面那个也关掉）
  return createPortal(<dialog ref={ref} className="fixed inset-0 m-0 h-screen max-h-none w-screen max-w-none flex-col overflow-hidden border-0 bg-[#e9e9e5] p-0 open:flex" onClose={(e) => { e.stopPropagation(); onClose(); }} onCancel={(e) => { e.stopPropagation(); if (document.fullscreenElement) e.preventDefault(); }}
    onClick={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}>
    <Button kind="quiet" size="icon" className="absolute top-2 right-3 z-2" onClick={() => ref.current?.close()} aria-label={t('关闭')}><CloseIcon aria-hidden /></Button>
    {children}
  </dialog>, document.body);
}

// 「看稿」：从 Aldine 交的阶段稿在正则里看，贴链接的照旧打开链接
export function SnapshotOpen({ snap, label, className, startPage }: { snap: { id: string; link: string; aldine_project?: string | null; title?: string | null; seq?: number }; label?: ReactNode; className?: string; startPage?: number }) {
  const [open, setOpen] = useState(false);
  const text = label ?? t('打开稿件');
  if (!viewsInZhengze(snap)) return <a className={className} href={snap.link} target="_blank" rel="noreferrer">{text}</a>;
  return <>
    <a className={className} href={`#/snapshot/${snap.id}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}>{text}</a>
    {open && <ViewerDialog onClose={() => setOpen(false)}><SnapshotViewer id={snap.id} title={snap.title ?? (snap.seq ? t('第 {seq} 次阶段稿', { seq: snap.seq }) : undefined)} aldineProject={snap.aldine_project} link={snap.link} startPage={startPage} /></ViewerDialog>}
  </>;
}
