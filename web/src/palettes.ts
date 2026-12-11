import { t } from './i18n';
// 配色方案（#49 配色投票）。code 与数据库 palette_option 对应。
// root：全站的颜色变量；card：「我的待办」卡片自己的一套（.ir）。现行方案（CURRENT）不覆盖任何变量。
// 2026-12-04 投票截止，「朱红 · 冷白」得票最多，已写进 styles.css 成为全站配色；原来的「赤陶」改为显式的一套，仍可试用对照。
export type Palette = { code: string; name: string; root: Record<string, string>; card: Record<string, string>; side?: Record<string, string> };

// 四套都以红色为主色（与红底的「正」字标志一致），区别在底色、按钮、侧栏和字体
const RED = '#c8372d', RED_HOVER = '#a92c24';
const cool = { '--brand': RED, '--brand-soft': '#fbeceb', '--bg': '#f5f6f8', '--paper': '#ffffff', '--raise': '#f8f9fb', '--ink': '#14161b', '--mute': '#565c66', '--faint': '#565c66',
  '--line': '#e3e5ea', '--track': '#e9ebef', '--btn': RED, '--btn-hover': RED_HOVER };
const coolCard = { '--i-bg': '#ffffff', '--i-ink': '#14161b', '--i-mut': '#565c66', '--i-line': '#d5d8de', '--i-soft': '#f1f2f5', '--i-red': RED, '--i-paper': '#fafbfc', '--i-serif': 'var(--sans)' };
export const CURRENT = 'vermilion';
export const PALETTES: Palette[] = [
  { code: 'ochre', name: t('赤陶 · 原配色'),
    root: { '--brand': '#bc442b', '--brand-soft': '#fbefeb', '--bg': '#f3f3f0', '--paper': '#ffffff', '--raise': '#f8f8f6', '--ink': '#16171a', '--mute': '#6a6e75', '--faint': '#6a6e75',
      '--line': '#e6e6e2', '--track': '#ebebe7', '--btn': '#16171a', '--btn-hover': '#bc442b' },
    card: { '--i-bg': '#f1ece2', '--i-ink': '#17130f', '--i-mut': '#635b50', '--i-line': '#17130f', '--i-soft': '#e4dccd', '--i-red': '#c2351b', '--i-paper': '#f8f4ec',
      '--i-serif': '"Songti SC","Noto Serif SC","Source Han Serif SC",serif' } },
  { code: 'vermilion', name: t('朱红 · 冷白 · 现行'), root: {}, card: {} },
  { code: 'inkside', name: t('朱红 · 墨侧栏'), root: cool, card: coolCard,
    side: { '--paper': '#17191e', '--raise': '#22252b', '--ink': '#f2f3f5', '--mute': '#a9aeb7', '--faint': '#a9aeb7', '--nav-ink': '#d9dce1', '--line': '#2b2e35', '--brand': '#ff7a6b', '--brand-soft': '#3a1f1c' } },
  { code: 'night', name: t('朱红 · 深色'),
    root: { '--brand': '#ff6b5b', '--brand-soft': '#3a1f1c', '--bg': '#111317', '--paper': '#181a1f', '--raise': '#1e2127', '--ink': '#eceef2', '--mute': '#a3a9b3', '--faint': '#a3a9b3',
      '--line': '#2a2d34', '--track': '#262930', '--btn': RED, '--btn-hover': '#d9483d', '--ok': '#4cc38a', '--warn': '#e0b04a', '--bad': '#ff7b72',
      '--nav-ink': '#cfd3da', '--shadow': '0 1px 2px rgba(0,0,0,.3)', '--lift': '0 10px 28px rgba(0,0,0,.45)', 'color-scheme': 'dark' },
    card: { '--i-bg': '#15171c', '--i-ink': '#eceef2', '--i-mut': '#a3a9b3', '--i-line': '#3a3e47', '--i-soft': '#20232a', '--i-red': '#ff6b5b', '--i-paper': '#191c21', '--i-serif': 'var(--sans)' } },
];

const KEY = 'zz-palette-try';
const css = (p: Palette) => `:root{${Object.entries(p.root).map(([k, v]) => `${k}:${v}`).join(';')}}\n.ir{${Object.entries(p.card).map(([k, v]) => `${k}:${v}`).join(';')}}\n` + `.brand>i{background:${RED}}\n` + (p.side ? `.sb{${Object.entries(p.side).map(([k, v]) => `${k}:${v}`).join(';')};background:var(--paper);color:var(--ink)}\n` : '') +
  (p.code === 'night' ? 'body{background:var(--bg);color:var(--ink)}\ninput,select,textarea{background:var(--raise);color:var(--ink);border-color:var(--line)}\n' : '');

// 试用：只改本人这台浏览器的显示，不影响别人；刷新后保留，直到点「恢复现行配色」
export function tryPalette(code: string | null) {
  const p = PALETTES.find((x) => x.code === code);
  let el = document.getElementById('palette-try') as HTMLStyleElement | null;
  if (!p || p.code === CURRENT) { el?.remove(); try { localStorage.removeItem(KEY); } catch { /* 无痕模式 */ } window.dispatchEvent(new Event('palette-try')); return; }
  if (!el) { el = document.createElement('style'); el.id = 'palette-try'; document.head.appendChild(el); }
  el.textContent = css(p);
  try { localStorage.setItem(KEY, p.code); } catch { /* 无痕模式 */ }
  window.dispatchEvent(new Event('palette-try'));
}
export function triedPalette(): Palette | null {
  try { const c = localStorage.getItem(KEY); return PALETTES.find((x) => x.code === c && x.code !== CURRENT) ?? null; } catch { return null; }
}
// 页面加载时恢复试用中的配色
export function restorePalette() { const p = triedPalette(); if (p) tryPalette(p.code); }

// 全站配色（0542）：中心负责人在「设置 › 投票结果」采用配色投票的结果后，所有人按这一套显示；本人试用的仍优先
export function applySitePalette(code: string | null | undefined) {
  const p = PALETTES.find((x) => x.code === code);
  let el = document.getElementById('palette-site') as HTMLStyleElement | null;
  if (!p || p.code === CURRENT) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('style'); el.id = 'palette-site';
    const tried = document.getElementById('palette-try');
    if (tried) document.head.insertBefore(el, tried); else document.head.appendChild(el);
  }
  el.textContent = css(p);
}
