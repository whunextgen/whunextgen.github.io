// 前端页面：web/dist 里的文件原样给；其余路径（前端路由的真实地址）一律给 index.html，由前端路由接手
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.map': 'application/json',
};

export function staticSite(dist: string) {
  const root = path.resolve(dist);
  const index = path.join(root, 'index.html');
  return async (pathname: string, method: string): Promise<Response> => {
    if (method !== 'GET' && method !== 'HEAD') return new Response('not found', { status: 404 });
    let rel: string;
    try { rel = decodeURIComponent(pathname); } catch { return new Response('bad request', { status: 400 }); }
    let file = path.join(root, rel);
    if (!file.startsWith(root + path.sep) && file !== root) return new Response('not found', { status: 404 });
    let st = await stat(file).catch(() => null);
    // 带扩展名却不存在的（旧版本的分包文件等）回 404，不回 index.html，免得浏览器把页面当脚本解析
    if ((!st || !st.isFile()) && /\.[a-z0-9]{1,12}$/i.test(rel) && !rel.endsWith('.html')) return new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    if (!st || !st.isFile()) { file = index; st = await stat(file).catch(() => null); }
    if (!st) return new Response('页面还没有构建（web/dist 为空）', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    // assets/ 下的文件名带内容摘要，可长期缓存；index.html、清单等每次核对
    const cache = rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    const body = method === 'HEAD' ? null : await readFile(file);
    return new Response(body, { headers: { 'content-type': type, 'cache-control': cache, 'content-length': String(st.size), 'x-content-type-options': 'nosniff' } });
  };
}
