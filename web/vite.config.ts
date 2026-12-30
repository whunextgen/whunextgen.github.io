import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { firstLoad } from './scripts/first-load.mjs';
import { FIN_ROUTES, SHELL } from './src/native/finance/reads';
import { REF_VIEWS } from './src/refdata';

// 版本号只在仓库根的 package.json 里记一处，构建时写进页面
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string;

// 本地开发时把接口请求转给 API 层（地址写在 web/.env.local 的 API_TARGET，不进仓库）
// 路由：src/routes 下的文件路由（TanStack Router），构建时生成 src/routeTree.gen.ts，各路由页面自动分包
export default defineConfig(({ mode }) => {
  const target = loadEnv(mode, process.cwd(), '').API_TARGET;
  const proxy = target ? Object.fromEntries(['/api', '/auth', '/health', '/oidc', '/nas', '/mcp'].map((p) => [p, { target, changeOrigin: true }])) : undefined;
  return {
    plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true, routesDirectory: 'src/routes', generatedRouteTree: 'src/routeTree.gen.ts' }), react(), tailwindcss(), firstLoad({ routes: FIN_ROUTES, shell: SHELL, refs: [...REF_VIEWS] })],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    define: { __APP_VERSION__: JSON.stringify(version) },
    server: { port: 5174, proxy },
  };
});
