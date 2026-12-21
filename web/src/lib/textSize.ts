// 文字大小四档（1 小、2 标准、3 大、4 特大）：缩放新界面的根字号（index.css 的 html[data-text]）。默认 2；本人在头像菜单里调，只存在这台浏览器上
import { useEffect, useState } from 'react';

export type TextSize = 1 | 2 | 3 | 4;
export const TEXT_SIZES: TextSize[] = [1, 2, 3, 4];
const KEY = 'zz-text';

export function getTextSize(): TextSize {
  try { const v = Number(localStorage.getItem(KEY)); return v === 1 || v === 3 || v === 4 ? v : 2; } catch { return 2; }
}
export function applyTextSize(v: TextSize = getTextSize()) {
  if (v === 2) document.documentElement.removeAttribute('data-text');
  else document.documentElement.setAttribute('data-text', String(v));
}
export function setTextSize(v: TextSize) {
  try { if (v === 2) localStorage.removeItem(KEY); else localStorage.setItem(KEY, String(v)); } catch { /* 无痕模式 */ }
  applyTextSize(v);
  window.dispatchEvent(new Event('zz-text'));
}
export function useTextSize() {
  const [v, setV] = useState<TextSize>(getTextSize);
  useEffect(() => { const f = () => setV(getTextSize()); addEventListener('zz-text', f); return () => removeEventListener('zz-text', f); }, []);
  return { textSize: v, setTextSize };
}
