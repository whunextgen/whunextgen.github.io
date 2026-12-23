// 把内存里的 PGlite 接成 Postgres 协议的本机端口，让 Worker 的 fetch 入口用它自己的 postgres 驱动连进来（只监听 127.0.0.1）。
// PGlite 只有一个会话：一个连接开了事务就独占，提交或回滚后才轮到别的连接。
// 所以被测代码若在一个事务里等另一个连接的查询，会在这里卡住；真库上那样写也占着连接，应避免。
import net from 'node:net';

export async function serveWire(db) {
  let tail = Promise.resolve();
  const lock = () => { let free; const prev = tail; tail = new Promise((ok) => { free = ok; }); return prev.then(() => free); };
  const msg = (t, body) => { const b = Buffer.alloc(5 + body.length); b.write(t, 0, 'latin1'); b.writeInt32BE(4 + body.length, 1); body.copy(b, 5); return b; };
  const param = (k, v) => msg('S', Buffer.from(`${k}\0${v}\0`));
  const hello = Buffer.concat([msg('R', Buffer.alloc(4)), param('server_version', '17.0'), param('client_encoding', 'UTF8'), param('standard_conforming_strings', 'on'), msg('K', Buffer.alloc(8)), msg('Z', Buffer.from('I'))]);
  // 最后一条是不是 ReadyForQuery，是的话事务状态是什么
  const ready = (o) => { const e = o.length - 6; return e >= 0 && o[e] === 0x5a && o.readInt32BE(e + 1) === 5 ? String.fromCharCode(o[e + 5]) : null; };
  const socks = new Set();
  const server = net.createServer((sock) => {
    socks.add(sock);
    let buf = Buffer.alloc(0), started = false, free = null, pending = [], chain = Promise.resolve(), open = true;
    const run = async (chunk) => {
      free ??= await lock();
      let status = 'I';
      try { const out = Buffer.from(await db.execProtocolRaw(chunk)); status = ready(out); if (!sock.destroyed) sock.write(out); }
      catch (e) { sock.destroy(e); }
      if (status === 'I') { free?.(); free = null; }
    };
    const bye = () => { if (!open) return; open = false; socks.delete(sock); chain = chain.then(async () => { if (free) { await db.exec('rollback').catch(() => null); free(); free = null; } }); };
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (!started) {
          if (buf.length < 8 || buf.length < buf.readInt32BE(0)) return;
          const len = buf.readInt32BE(0), code = buf.readInt32BE(4); buf = buf.subarray(len);
          if (code === 80877103) { sock.write('N'); continue; }
          started = true; sock.write(hello); continue;
        }
        if (buf.length < 5 || buf.length < 1 + buf.readInt32BE(1)) return;
        const len = 1 + buf.readInt32BE(1), one = Buffer.from(buf.subarray(0, len)), t = String.fromCharCode(one[0]); buf = buf.subarray(len);
        if (t === 'X') { sock.end(); return; }
        pending.push(one);
        if (t === 'S' || t === 'Q' || t === 'H') { const chunk = Buffer.concat(pending); pending = []; chain = chain.then(() => run(chunk)); }
      }
    });
    sock.on('close', bye); sock.on('error', bye);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `postgres://postgres@127.0.0.1:${server.address().port}/postgres`,
    // 测试自己直接查库：与外面的连接排队
    async admin(fn) { const free = await lock(); try { return await fn(db); } finally { free(); } },
    close() { for (const s of socks) s.destroy(); server.close(); },
  };
}
