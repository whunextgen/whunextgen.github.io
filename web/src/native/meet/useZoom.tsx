// 投屏页里的稿子：一页一页放，能放大、缩小、拖动。看哪一块由外面给（view，见 zoom.ts），自己放大、拖动时经 onView 报出去。
// 拖动用浏览器自己的滚动（手机上有惯性）；放大时先把原来的画面拉大，停下来再按新的大小重画清楚。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Minus as MinusIcon, MoveHorizontal as WidthIcon, RectangleVertical as PageIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { t } from '../../i18n';
import { bindPinch, paint, type PdfDoc } from '../../pdfview';
import { Button } from '../kit';
import { AddIcon } from '../icons';
import { MAX_ZOOM, fitScale, scaleOf, scrollOf, stepZoom, viewAt, wideView, wideZoom, zoomAt, type Size, type View } from './zoom';

export interface Zoom { stage: ReactNode; bar: ReactNode; view: View | undefined; key: (d: 1 | -1 | 0) => void }
// drive：这一页是自己在放大缩小（主持人、自己翻的人）；跟着看的人为 false
export function useZoom({ doc, page, view, drive, onView }: { doc: PdfDoc | null; page: number; view: View | undefined; drive: boolean; onView: (v: View | undefined) => void }): Zoom {
  const [outer, setOuter] = useState<HTMLDivElement | null>(null), roll = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size | null>(null), [pg, setPg] = useState<(Size & { doc: PdfDoc; n: number }) | null>(null), [drawn, setDrawn] = useState<{ doc: PdfDoc; n: number } | null>(null);
  useEffect(() => {
    if (!outer) return;
    const ro = new ResizeObserver(() => setBox(outer.clientWidth && outer.clientHeight ? { w: outer.clientWidth, h: outer.clientHeight } : null));
    ro.observe(outer); return () => ro.disconnect();
  }, [outer]);
  useEffect(() => {
    if (!doc) return;
    let off = false;
    doc.getPage(page).then((p) => { if (off) return; const v = p.getViewport({ scale: 1 }); setPg({ doc, n: page, w: v.width, h: v.height }); }).catch(() => null);
    return () => { off = true; };
  }, [doc, page]);

  const p = pg?.doc === doc ? pg : null, s = box && p ? scaleOf(box, p, view, drive) : 0, z = box && p ? s / fitScale(box, p) : 1;
  // 自己屏幕上实际看到的一块。本来看着页首的，换了窗口大小还从页首看起
  const now = box && p && view ? viewAt(box, p, z, view.x, view.y - view.h / 2 < 0.002 ? 0 : view.y, drive && view.wide) : undefined;
  const cur = useRef<{ box: Size | null; p: Size | null; now: View | undefined }>({ box, p, now }); cur.current = { box, p, now };
  const out = useRef(onView); out.current = onView;
  const panned = useRef<View | undefined>(undefined), touched = useRef(0), waiting = useRef(false), laid = useRef('');   // waiting：报出去了，画面还没跟上
  const emit = (v: View | undefined, pan = false) => { if (!pan) waiting.current = true; panned.current = pan ? v : undefined; cur.current.now = v; out.current(v); };   // 连着滚轮时下一格接着这一格算，不等重画
  const zoomTo = (to: number, ax?: number, ay?: number) => { const c = cur.current; if (!c.box || !c.p) return; const v = zoomAt(c.box, c.p, c.now, to, ax, ay); if (v?.z !== c.now?.z) emit(v); };

  // 换了页、倍数、窗口大小，或跟着的人收到新位置：滚到那里。自己正在拖的不动，免得打断
  useLayoutEffect(() => {
    const el = roll.current; if (!el || !box || !p) return;
    const at = `${s}:${box.w}:${box.h}:${p.n}`, still = laid.current === at; laid.current = at; waiting.current = false;
    if (still && view && view === panned.current) return;
    [el.scrollLeft, el.scrollTop] = scrollOf(p, s, box, now);
  }, [view, s, box, p]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 自己放大着又换了窗口大小（投屏）或纸张大小：看得到的一块变了，报出去让跟着的人也变
  const shape = box && p && `${box.w}:${box.h}:${p.w}:${p.h}`, was = useRef<string | null>(null);
  useEffect(() => {
    const moved = was.current && shape && was.current !== shape; was.current = shape || was.current;
    if (moved && drive && view && now && (Math.abs(now.w - view.w) > 0.002 || Math.abs(now.h - view.h) > 0.002)) emit(now);
  }, [shape]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 只认人动的滚动：滚轮、手指、鼠标拖、键盘之后的（含惯性）；换大小时浏览器自己挪的不算
  const onScroll = () => {
    const el = roll.current, c = cur.current; if (!el || !c.box || !c.p || !c.now || waiting.current || Date.now() - touched.current > 500) return;
    touched.current = Date.now();
    const k = fitScale(c.box, c.p) * c.now.z, v = viewAt(c.box, c.p, c.now.z, (el.scrollLeft + c.box.w / 2) / (c.p.w * k), (el.scrollTop + c.box.h / 2) / (c.p.h * k), c.now.wide);
    if (!v || (Math.abs(v.x - c.now.x) < 1e-3 && Math.abs(v.y - c.now.y) < 1e-3)) return;
    emit(v, true);
  };

  // 双指、按住 Ctrl 或 ⌘ 滚动：以手指、鼠标所在的地方为准
  useEffect(() => {
    const el = roll.current, b = inner.current; if (!el || !b) return;
    return bindPinch(el, b, { get: () => cur.current.now?.z ?? 1, clamp: (v) => Math.min(MAX_ZOOM, Math.max(1, v)), zoom: zoomTo });
  }, [outer]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 放大以后鼠标按住拖
  useEffect(() => {
    const el = roll.current; if (!el) return;
    let from: { x: number; y: number; l: number; t: number } | null = null;
    const touch = () => { touched.current = Date.now(); };
    const down = (e: PointerEvent) => { if (e.pointerType !== 'mouse' || e.button !== 0 || !cur.current.now) return; e.preventDefault(); el.setPointerCapture(e.pointerId); from = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop }; };
    const move = (e: PointerEvent) => { if (!from) return; touch(); el.scrollLeft = from.l - (e.clientX - from.x); el.scrollTop = from.t - (e.clientY - from.y); };
    const up = () => { from = null; };
    const all: [string, (e: any) => void][] = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up], ['wheel', touch], ['touchmove', touch], ['keydown', touch]];
    for (const [k, f] of all) el.addEventListener(k, f, { passive: k !== 'pointerdown' });
    return () => { for (const [k, f] of all) el.removeEventListener(k, f); };
  }, [outer]);

  // 画在另一块画布上，画好再换上：翻页、放大都不闪白
  const w = p ? p.w * s : 0, stale = !p || drawn?.doc !== p.doc || drawn.n !== p.n;
  useEffect(() => {
    if (!p || !s) return;
    let off = false, task: any = null;
    const fresh = stale || !sheet.current?.firstChild;
    const put = (c?: HTMLCanvasElement) => { const el = sheet.current; if (!el) return; for (const x of el.querySelectorAll('canvas')) if (x !== c) { x.width = x.height = 0; } el.replaceChildren(...(c ? [c] : [])); setDrawn({ doc: p.doc, n: p.n }); };
    const tv = setTimeout(async () => {
      const c = document.createElement('canvas');
      try {
        const x = await p.doc.getPage(p.n); if (off) return;
        task = await paint(x, c, w, s, () => !off); await task?.promise; if (off) return;
        c.style.width = c.style.height = '100%'; c.className = 'block'; put(c);
      } catch { if (!off && fresh) put(); }
    }, fresh ? 0 : 150);
    return () => { off = true; clearTimeout(tv); task?.cancel?.(); };
  }, [p, s]);   // eslint-disable-line react-hooks/exhaustive-deps

  const stage = <div ref={setOuter} data-zoom={Math.round(z * 100)} className="relative h-full w-full">
    <div ref={roll} onScroll={onScroll} tabIndex={now ? 0 : undefined} role={now ? 'region' : undefined} aria-label={now ? t('稿子，可以拖动') : undefined}
      className={cn('absolute inset-0 flex touch-pan-x touch-pan-y overflow-auto outline-none [scrollbar-width:none]', now && 'cursor-grab overscroll-contain active:cursor-grabbing')}>
      <div ref={inner} className="m-auto shrink-0"><div ref={sheet} className={cn('bg-white ring-1 ring-sep', stale && 'opacity-35')} style={{ width: w, height: p ? p.h * s : 0 }} /></div>
    </div></div>;
  const flat = !box || !p || wideZoom(box, p) < 1.02;   // 这一页本来就占满宽
  const fit = () => { const c = cur.current; if (c.box && c.p) emit(c.now ? undefined : wideView(c.box, c.p)); };
  const fitLabel = now ? t('适应整页') : t('适应宽度');
  const bar = doc && <div role="group" aria-label={t('放大缩小')} className="flex items-center gap-1 max-md:order-last max-md:col-span-3 max-md:justify-center">
    <Button kind="quiet" size="icon" disabled={!now} onClick={() => zoomTo(stepZoom(z, -1))} title={t('缩小')} aria-label={t('缩小')}><MinusIcon aria-hidden /></Button>
    <span data-stage="" className="min-w-12 text-center text-sub text-muted-foreground tabular-nums">{Math.round(z * 100)}%</span>
    <Button kind="quiet" size="icon" disabled={z > MAX_ZOOM - 0.01} onClick={() => zoomTo(stepZoom(z, 1))} title={t('放大')} aria-label={t('放大')}><AddIcon aria-hidden /></Button>
    <Button kind="quiet" size="icon" disabled={!now && flat} onClick={fit} title={fitLabel} aria-label={fitLabel}>{now ? <PageIcon aria-hidden /> : <WidthIcon aria-hidden />}</Button>
  </div>;
  return { stage, bar, view: now, key: (d) => { if (!doc) return; if (d) zoomTo(stepZoom(cur.current.now?.z ?? 1, d)); else if (cur.current.now) emit(undefined); } };
}
