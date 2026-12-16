// 页面入口（boot.ts 先载入语言词典再载入这里）：TanStack Router（真实路径，文件路由见 routes/）+ TanStack Query（见 api.ts 的 queryClient）
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createRouter } from '@tanstack/react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { routeTree } from '../routeTree.gen';
import { queryClient } from '../api';
import { restorePalette } from '../palettes';
import { installLinks } from './links';
import { applyTheme } from '../lib/theme';
import { applyTextSize } from '../lib/textSize';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
// 新界面样式在前（定下各层的先后），旧页面样式在后（构建时只在 [data-legacy] 里生效，见 scripts/legacy-css.mjs）
import '../index.css';
import '../styles.css';

// 地址参数原样保留（旧页面按 URLSearchParams 读），不转成 JSON
const parseSearch = (s: string) => Object.fromEntries(new URLSearchParams(s.startsWith('?') ? s.slice(1) : s));
const stringifySearch = (o: Record<string, unknown>) => { const q = new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString(); return q ? `?${q}` : ''; };

export const router = createRouter({ routeTree, parseSearch, stringifySearch, defaultPreload: 'intent', scrollRestoration: false });
declare module '@tanstack/react-router' { interface Register { router: typeof router } }

// 试用中的配色（配色投票）在渲染前恢复，避免先闪一下现行配色
restorePalette();
applyTheme();
applyTextSize();
installLinks(router);
createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider></StrictMode>,
);
