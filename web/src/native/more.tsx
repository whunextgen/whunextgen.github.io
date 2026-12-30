// 长列表先列 30 条，下面写明列出几条、共几条，点一次再列 30 条。只管显示：排序、搜索、筛选、合计都用全部的行，在切之前做好。
// 用法：const cut = useCut(); const { list, more } = cut(rows, '入库记录')；一页里有几张表、或在循环里都可以各用各的名字。
// 列到第几条按地址和名字记着，点进一条再回来还在那里
import { useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { Button } from '@/components/ui/button';

export const PAGE = 30;
const SHOWN = new Map<string, number>();
export function useCut() {
  const [, bump] = useState(0);
  return <T,>(rows: T[], name: string, page = PAGE): { list: T[]; more: ReactNode } => {
    if (rows.length <= page) return { list: rows, more: null };
    const k = `${location.pathname}${location.search}|${name}`, n = Math.min(SHOWN.get(k) ?? page, rows.length), left = rows.length - n;
    const next = () => { SHOWN.set(k, n + page); bump((x) => x + 1); };
    return { list: rows.slice(0, n), more: (
      <div className="mt-3 flex flex-wrap items-center gap-3 px-1 text-small text-muted-foreground" data-more={name}><span role="status">{left > 0 ? t('列出 {0} 条，共 {1} 条', { 0: n, 1: rows.length }) : t('{0} 条都列出来了', { 0: rows.length })}</span>
        {left > 0 && <Button size="sm" onClick={next}>{t('再显示 {0} 条', { 0: Math.min(page, left) })}</Button>}</div>) };
  };
}
