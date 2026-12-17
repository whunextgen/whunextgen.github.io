// WebSocket 升级（Aldine 编辑器的实时连接，/nas/aldine/… 下）：Node 的 HTTP 处理不管升级请求，这里接住后原样接到 NAS 本机的 Aldine。
// 在 Cloudflare 上时 Worker 的 fetch 天然透传 WebSocket；搬到 NAS（12-15）后少了这一段，编辑器一直停在 Connecting。
// 规矩与 HTTP 那条路一样：先认来源（转发口令或内网地址），再要正则登录；正则自己的 Cookie（fp_ 开头）不带给 Aldine。
import net from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { resolveOrigin } from './origin.ts';

export type WsOpts = {
  aldine?: string;                                   // Aldine 的本机地址，如 http://127.0.0.1:8090；没有就不接
  proxySecret?: string; lanOrigins: string[];
  allowed: (req: Request) => Promise<boolean>;       // 是否登录了正则
};

const deny = (socket: Duplex, code: number, text: string) => {
  socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
};

// 转给 Aldine 的请求头：去掉转发口令和正则的 Cookie，Host 换成成员看到的地址（Aldine 按它校验来源）
export function wsHeaders(raw: IncomingMessage['rawHeaders'], host: string): string {
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    const k = raw[i], v = raw[i + 1], lk = k.toLowerCase();
    if (lk === 'x-zhengze-proxy' || lk === 'host' || lk.startsWith('x-forwarded-')) continue;
    if (lk === 'cookie') {
      const rest = v.split(';').map((c) => c.trim()).filter((c) => c && !c.startsWith('fp_'));
      if (rest.length) out.push(`Cookie: ${rest.join('; ')}`);
      continue;
    }
    if (/[\r\n]/.test(k) || /[\r\n]/.test(v)) continue;
    out.push(`${k}: ${v}`);
  }
  out.unshift(`Host: ${host}`);
  return out.join('\r\n');
}

export function wsUpgrade(opts: WsOpts) {
  const target = opts.aldine && opts.aldine !== 'off' ? new URL(opts.aldine) : null;
  return async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    try {
      const path = req.url ?? '/';
      if (!target || !(path === '/nas/aldine' || path.startsWith('/nas/aldine/'))) return deny(socket, 404, 'Not Found');
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v); else if (Array.isArray(v)) headers.set(k, v.join(', '));
      const probe = new Request(`http://${req.headers.host ?? 'localhost'}${path}`, { headers });
      const o = resolveOrigin(probe, { proxySecret: opts.proxySecret, lanOrigins: opts.lanOrigins });
      if (!o) return deny(socket, 421, 'Misdirected Request');
      if (!(await opts.allowed(probe))) return deny(socket, 401, 'Unauthorized');
      const host = new URL(o.origin).host;
      const up = net.connect(Number(target.port) || 80, target.hostname, () => {
        up.write(`${req.method ?? 'GET'} ${path} HTTP/1.1\r\n${wsHeaders(req.rawHeaders, host)}\r\n\r\n`);
        if (head?.length) up.write(head);
        up.pipe(socket); socket.pipe(up);
      });
      up.on('error', () => { if (!socket.destroyed) deny(socket, 502, 'Bad Gateway'); });
      socket.on('close', () => up.destroy());
      up.on('close', () => socket.destroy());
    } catch (e) {
      console.error('ws', (e as Error)?.message);
      if (!socket.destroyed) deny(socket, 500, 'Internal Server Error');
    }
  };
}
