// 经费的规则参数（0350，api.finance_param）：调剂直接生效的比例等，不在页面上写死
import { useEffect, useState } from 'react';
import { view } from './api';

let cached: number | null = null;
// 全年累计不超过年度预算的这个比例的调剂，负责人自己定、直接生效；默认 0.1
export function useShiftRatio(): number {
  const [r, setR] = useState<number>(cached ?? 0.1);
  useEffect(() => {
    if (cached != null) return;
    view<{ shift_free_ratio: string | number }>('finance_param').then((rows) => {
      const v = Number(rows?.[0]?.shift_free_ratio);
      if (Number.isFinite(v) && v >= 0) { cached = v; setR(v); }
    }).catch(() => {});
  }, []);
  return r;
}
export const pctText = (r: number) => `${Math.round(r * 1000) / 10}%`;
