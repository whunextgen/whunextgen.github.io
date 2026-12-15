// 浅色 / 深色 / 跟随系统。默认浅色（朱红 · 冷白）；本人在右上角菜单里选，只存在这台浏览器上
import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark' | 'system';
const KEY = 'zz-theme';
const dark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;

export function getTheme(): Theme {
  try { const v = localStorage.getItem(KEY); return v === 'dark' || v === 'system' ? v : 'light'; } catch { return 'light'; }
}
export const resolved = (th: Theme) => (th === 'system' ? (dark() ? 'dark' : 'light') : th);
export function applyTheme(th: Theme = getTheme()) {
  const d = resolved(th) === 'dark';
  document.documentElement.classList.toggle('dark', d);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', d ? '#111317' : '#c8372d');
}
export function setTheme(th: Theme) {
  try { if (th === 'light') localStorage.removeItem(KEY); else localStorage.setItem(KEY, th); } catch { /* 无痕模式 */ }
  applyTheme(th);
  window.dispatchEvent(new Event('zz-theme'));
}
export function useTheme() {
  const [th, setTh] = useState<Theme>(getTheme);
  useEffect(() => {
    const f = () => setTh(getTheme());
    const m = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    const sys = () => { if (getTheme() === 'system') applyTheme('system'); f(); };
    addEventListener('zz-theme', f); m?.addEventListener('change', sys);
    return () => { removeEventListener('zz-theme', f); m?.removeEventListener('change', sys); };
  }, []);
  return { theme: th, resolvedTheme: resolved(th), setTheme };
}
