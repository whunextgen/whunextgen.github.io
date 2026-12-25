// 前端页面：web/dist 里的文件原样给；其余路径（前端路由的真实地址）一律给 index.html，由前端路由接手
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.map': 'application/json',
};

// assets/ 下的文本文件内容永远不变：第一次要时读一遍、压一遍，压好的留在内存里（全部加起来几 MB），以后直接发。
// 原来每个请求都重新读、重新压，人一多内存和 CPU 都花在这上面
const pack = promisify(gzip), TEXT = /\.(m?js|css|svg|json)$/;
const accepts = (enc: string) => /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/.test(enc);

export function staticSite(dist: string) {
  const packed = new Map<string, Promise<Buffer>>();
  const root = path.resolve(dist);
  const index = path.join(root, 'index.html');
  return async (pathname: string, method: string, encoding = ''): Promise<Response> => {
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
    if (rel.startsWith('/assets/') && TEXT.test(file) && accepts(encoding)) {
      let p = packed.get(file);
      if (!p) { p = readFile(file).then((b) => pack(b)); packed.set(file, p); p.catch(() => packed.delete(file)); }
      const z = await p;
      return new Response(method === 'HEAD' ? null : new Uint8Array(z), { headers: { 'content-type': type, 'cache-control': cache, 'content-encoding': 'gzip', vary: 'Accept-Encoding', 'content-length': String(z.length), 'x-content-type-options': 'nosniff' } });
    }
    const body = method === 'HEAD' ? null : await readFile(file);
    return new Response(body, { headers: { 'content-type': type, 'cache-control': cache, 'content-length': String(st.size), 'x-content-type-options': 'nosniff' } });
  };
}
