// 旧组件里的表在手机上改成一行一叠（12-23）：第一格是名称，其余各格带上列名往下排，不用横着拖。电脑上仍是表。
// 列名从表头取，写在每格的 data-l 上（算进 rowspan、colspan）；样式在 index.css 的 .zz-stack
import { useEffect, useRef, type ReactNode } from 'react';

function label(table: HTMLTableElement) {
  const heads: string[] = [];
  const walk = (rows: Iterable<HTMLTableRowElement>, each: (cell: HTMLTableCellElement, col: number) => void) => {
    const busy: number[] = [];   // 每列还被上面的格子占着几行
    for (const tr of rows) {
      let col = 0;
      for (const cell of tr.cells) {
        while (busy[col] > 0) col++;
        each(cell, col);
        for (let i = 0; i < cell.colSpan; i++) busy[col + i] = cell.rowSpan;
        col += cell.colSpan;
      }
      for (let i = 0; i < busy.length; i++) if (busy[i] > 0) busy[i]--;
    }
  };
  if (table.tHead) walk(table.tHead.rows, (c, i) => { const s = c.textContent?.trim() ?? ''; for (let k = 0; k < c.colSpan; k++) if (s) heads[i + k] = s; });
  const set = (cell: HTMLTableCellElement, col: number) => {
    const s = cell.textContent?.trim() ?? '';
    if (cell.colSpan === 1 && heads[col]) cell.dataset.l = heads[col]; else delete cell.dataset.l;
    if ((s === '' || s === '—') && !cell.querySelector('button,input,select,a,svg,i,[role]')) cell.dataset.none = ''; else delete cell.dataset.none;
    if (cell.colSpan === 1 && s.length > 5 && /[\u4e00-\u9fff]{4}/.test(s) && !cell.classList.contains('r')) cell.dataset.w = ''; else delete cell.dataset.w;   // 电脑上留够宽度，字不竖着排
  };
  for (const body of table.tBodies) walk(body.rows, set);
  if (table.tFoot) walk(table.tFoot.rows, set);
}

export function StackTables({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 放得下的表照原样；只有横向放不下的才标 data-tight，格内换行、收窄控件
    const fit = () => el.querySelectorAll<HTMLElement>('.scroll').forEach((x) => { delete x.dataset.tight; if (x.scrollWidth > x.clientWidth + 1) x.dataset.tight = ''; });
    const run = () => { el.querySelectorAll('table').forEach(label); fit(); };
    run();
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit(); } });
    ro.observe(el);
    const ob = new MutationObserver(run);   // 只看增删和文字，改 data-* 不会再触发
    ob.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { ob.disconnect(); ro.disconnect(); };
  }, []);
  return <div ref={ref} className="zz-stack">{children}</div>;
}
