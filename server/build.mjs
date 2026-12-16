// 打成两个文件：dist/server.mjs（服务）、dist/migrate.mjs（迁移）。业务代码（worker/src）、依赖（hono、postgres 等）都在里面，
// 运行时只要 Node、web/dist 和 supabase/migrations
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
await build({
  entryPoints: { server: here('./src/main.ts'), migrate: here('../scripts/migrate.mjs') }, outdir: here('./dist'), outExtension: { '.js': '.mjs' },
  bundle: true, platform: 'node', format: 'esm', target: 'node22', sourcemap: true, legalComments: 'none',
  // worker/src 里 import 的 postgres、@anthropic-ai/sdk 从本目录的 node_modules 找（Docker 里只装 server 的依赖）
  nodePaths: [here('./node_modules')],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
