// 本机演示登录（DEMO_LOGIN=1）：列出库里的启用账号，点一个就以他的身份登录（签发真正的 fp_session）。
// 只为截图和本地核对：只在本机地址（127.0.0.1 / localhost）上响应，NAS 上不要开。连接用 DEMO_DB_URL（能读 app_user 的账号）
import postgres from 'postgres';
import { sign, sessionValue, SESSION_TTL } from '../../worker/src/index.ts';

export function demoLogin(dbUrl: string, secret: string) {
  const sql = postgres(dbUrl, { max: 1, fetch_types: false, prepare: false });
  const page = (body: string) => new Response(`<!doctype html><meta charset="utf-8"><title>演示账号</title><body style="font:14px system-ui;padding:24px">${body}</body>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  return async (req: Request, secure: boolean): Promise<Response | null> => {
    const u = new URL(req.url);
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(u.host)) return null;
    if (u.pathname === '/demo') {
      const rows = await sql`select u.id, u.name, u.role from app_user u where u.active order by u.created_at`;
      return page(`<h2>正则演示环境 · 选择账号</h2><p>全部为虚构数据。</p><ul>${rows.map((r) => `<li><a href="/demo/as/${r.id}">${r.name}</a> · ${r.role}</li>`).join('')}</ul>`);
    }
    const id = u.pathname.match(/^\/demo\/as\/([0-9a-f-]{36})$/)?.[1];
    if (id) {
      const [r] = await sql`select id, session_version from app_user where id = ${id} and active`;
      if (!r) return page('没有这个账号');
      const v = await sign(secret, 'uid', sessionValue(r.id, r.session_version), SESSION_TTL);
      return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': `fp_session=${v}; Path=/; HttpOnly;${secure ? ' Secure;' : ''} SameSite=Lax; Max-Age=${SESSION_TTL}` } });
    }
    return null;
  };
}
