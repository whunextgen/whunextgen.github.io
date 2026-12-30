// 界面语言：中文（默认）和英文。以中文原文为键查英文词典（i18n-en.ts），查不到的照旧显示中文，可以逐步补。
// 中文界面下 t() 原样返回中文，与改造前逐字一致。
// 语言存在 localStorage；没选过的按浏览器语言判断（zh 开头用中文，否则英文）。切换后整页重新加载，
// 这样模块顶层算好的文字（映射表、选项）也跟着换。数据库返回的文字（报错、状态名、通知）不在这里翻。
import { createElement, Fragment, type ReactNode } from 'react';

export type Lang = 'zh' | 'en';
const KEY = 'fp_lang';

const detect = (): Lang => {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch { /* 存不了就按浏览器语言 */ }
  const nav = typeof navigator !== 'undefined' ? navigator.language || '' : '';
  return /^zh/i.test(nav) ? 'zh' : 'en';
};

// 不在浏览器里（如 node 跑脚本）一律中文
export const lang: Lang = typeof window === 'undefined' ? 'zh' : detect();
if (typeof document !== 'undefined') {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  if (lang === 'en') document.title = 'Zhengze · CLAIN Portal';
}

export const setLang = (l: Lang) => {
  try { localStorage.setItem(KEY, l); } catch { /* 存不了也切，本次有效 */ }
  if (l !== lang) location.reload();
};

// 日期、数字的格式按界面语言；金额仍是人民币
export const LOCALE = lang === 'en' ? 'en-US' : 'zh-CN';

// 英文词典只在英文界面下载（boot.ts 先等它载入，再加载页面代码），中文界面不多下这一份
let EN: Record<string, string> = {};
export const loadLang = async () => { if (lang === 'en') EN = (await import('./i18n-en')).EN; };

type Vars = Record<string, string | number | null | undefined>;
const lookup = (key: string) => (lang === 'en' ? EN[key] ?? key : key);

// 普通文字：t('共 {n} 条', { n })。占位写成 {名字}
export function t(key: string, vars?: Vars): string {
  const s = lookup(key);
  if (!vars) return s;
  return s.replace(/\{([\w$]+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

// 文字中间夹着元素时用：tn('已选 {n} 人，{link}', { n, link: <a …/> })。按段落拼成一个片段
export function tn(key: string, vars: Record<string, ReactNode>): ReactNode {
  const s = lookup(key);
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of s.matchAll(/\{([\w$]+)\}/g)) {
    if (!(m[1] in vars)) continue;
    if (m.index! > last) parts.push(s.slice(last, m.index));
    parts.push(vars[m[1]]);
    last = m.index! + m[0].length;
  }
  if (last < s.length) parts.push(s.slice(last));
  return createElement(Fragment, null, ...parts);
}

// 页头的语言切换
export const useLang = () => ({ lang, setLang });
export function LangSwitch() {
  return createElement('button', {
    type: 'button', className: 'ghost sm', lang: lang === 'en' ? 'zh' : 'en',
    title: lang === 'en' ? '切换到中文' : 'Switch to English',
    onClick: () => setLang(lang === 'en' ? 'zh' : 'en'),
  }, lang === 'en' ? '中文' : 'EN');
}

// 图上的月份：2026-12 写「12 月」，英文写 Dec
export const monthLabel = (m: string) => (lang === 'en' ? new Date(2000, Number(m.slice(5, 7)) - 1, 1).toLocaleString('en', { month: 'short' }) : t('{0} 月', { 0: Number(m.slice(5, 7)) }));
