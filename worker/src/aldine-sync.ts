// 正则 → Aldine 的同步（研究线 c，迁移 0372）：数据库排队（aldine_op），这里每轮取出来，以研究单元负责人的身份登录 Aldine 办：
//   create_project 按中心模板建项目（以研究单元命名），建成后数据库绑定、再排共享；
//   share_add / share_remove 改项目的分享名单（按邮箱）；
//   comment_add 把研讨会质疑写成批注并指派给负责人；
// 另读回已写的批注：有回复、已解决的告诉数据库（aldine_comment_sync）。
// Aldine 一侧不改：只用它已有的 HTTP 接口。接口路径集中在 ALDINE_API，与 Aldine 的 routes.ts 对不上时只改这里；
// 对不上的（404、405）记为终态失败，数据库通知负责人手动办，并留待办。
import { AldineError, type AldineSession } from './aldine-agent.ts';
import { AldineTimeout } from '../../web/src/aldine-core.ts';

export type SyncRun = (uid: string | null, text: string, params: unknown[]) => Promise<any[]>;
export type Login = <T>(uid: string, fn: (s: AldineSession) => Promise<T>) => Promise<T>;

export const ALDINE_API = {
  createProject: '/api/projects',                                                        // POST {name, template} → {id}
  share: (id: string) => `/api/projects/${id}/share`,                                    // GET → {collaborators, roles}；PUT 同形
  comments: (id: string) => `/api/projects/${id}/comments?branch=main&includeResolved=1`, // GET → [{id, resolved, replies:[{author, body}]}]
  addComment: (id: string) => `/api/projects/${id}/comments`,                            // POST {branch, path, quote, body} → {id}
  assign: (id: string, c: string) => `/api/projects/${id}/comments/${encodeURIComponent(c)}/assign`,   // POST {to}
  project: (id: string) => `/api/projects/${id}`,                                       // GET → {rootFile}
};
// 批注挂在主文件的 \begin{document} 上（质疑卡只记 PDF 页码，对不到行；页码写在正文里）
export const COMMENT_QUOTE = '\\begin{document}';
export const MAX_SHARE = 50;   // Aldine 自己的上限

type Op = { id: number; kind: string; unit_id: string; unit_name: string; aldine: string | null; act_as: string | null; owner_name: string | null;
  user_id: string | null; user_name: string | null; email: string | null; query_id: string | null; body: string | null; payload: Record<string, any> };
type Share = { collaborators?: string[]; roles?: Record<string, string> } & Record<string, unknown>;
type Comment = { id: string; resolved?: boolean; replies?: { author?: string; body?: string }[] };

const errOf = (e: unknown): { msg: string; final: boolean } => {
  if (e instanceof AldineTimeout) return { msg: 'Aldine 暂时没有响应', final: false };
  if (e instanceof AldineError) return { msg: e.message.slice(0, 280), final: e.status === 404 || e.status === 405 || e.status === 403 };
  return { msg: String((e as Error)?.message ?? e).slice(0, 280), final: false };
};

export function shareWith(cur: Share, email: string, add: boolean): Share | null {
  const e = email.toLowerCase();
  const list = (cur.collaborators ?? []).map((c) => (/@/.test(c) ? c.toLowerCase() : c));
  const roles = { ...(cur.roles ?? {}) };
  if (add) {
    if (list.includes(e) && !roles[e]) return null;           // 已有编辑权限
    delete roles[e];
    const next = list.includes(e) ? list : [...list, e];
    if (next.length > MAX_SHARE) throw new AldineError(`分享名单会超过 Aldine 的上限 ${MAX_SHARE} 人`, 409);
    return { ...cur, collaborators: next, roles };
  }
  if (!list.includes(e)) return null;
  delete roles[e];
  return { ...cur, collaborators: list.filter((c) => c !== e), roles };
}

async function doOp(s: AldineSession, o: Op): Promise<Record<string, unknown>> {
  if (o.kind === 'create_project') {
    const r = await s.json<{ id?: string; project?: { id?: string } }>(ALDINE_API.createProject, { method: 'POST', body: { name: o.payload.name ?? o.unit_name, template: o.payload.template } });
    const id = r?.id ?? r?.project?.id;
    if (!id) throw new AldineError('Aldine 没有给出项目编号', 502);
    return { id };
  }
  if (!o.aldine) throw new AldineError('研究单元还没有绑定 Aldine 项目', 409);
  if (o.kind === 'share_add' || o.kind === 'share_remove') {
    if (!o.email) throw new AldineError(`${o.user_name ?? '该成员'}在正则没有登记邮箱，只能在 Aldine 里发共享链接`, 404);
    const cur = await s.json<Share>(ALDINE_API.share(o.aldine));
    const next = shareWith(cur ?? {}, o.email, o.kind === 'share_add');
    if (next) await s.json(ALDINE_API.share(o.aldine), { method: 'PUT', body: next });
    return { changed: !!next };
  }
  if (o.kind === 'comment_add') {
    const p = await s.json<{ rootFile?: string | null }>(ALDINE_API.project(o.aldine)).catch(() => null);
    const c = await s.json<{ id?: string; comment?: { id?: string } }>(ALDINE_API.addComment(o.aldine), { method: 'POST',
      body: { branch: 'main', path: p?.rootFile || 'main.tex', quote: COMMENT_QUOTE, body: o.body ?? '' } });
    const cid = c?.id ?? c?.comment?.id;
    if (!cid) throw new AldineError('Aldine 没有给出批注编号', 502);
    let assigned: string | null = null;
    if (o.owner_name) { try { await s.json(ALDINE_API.assign(o.aldine, cid), { method: 'POST', body: { to: o.owner_name } }); assigned = o.owner_name; } catch { /* 指派不上不影响批注 */ } }
    return { comment_id: cid, assigned };
  }
  throw new AldineError(`不认识的同步：${o.kind}`, 400);
}

// 一轮：按负责人分组，每人登录一次
export async function aldineSync(run: SyncRun, login: Login, limit = 20): Promise<{ done: number; failed: number; polled: number }> {
  const ops = (await run(null, 'select * from public.aldine_op_take($1::int)', [limit])) as Op[];
  let done = 0, failed = 0, polled = 0;
  const by = new Map<string, Op[]>();
  for (const o of ops) { if (!o.act_as) continue; by.set(o.act_as, [...(by.get(o.act_as) ?? []), o]); }
  const report = (o: Op, ok: boolean, result: unknown, err: { msg: string; final: boolean } | null) =>
    run(null, 'select public.aldine_op_done($1::bigint, $2::boolean, $3::jsonb, $4::text, $5::boolean)', [o.id, ok, result == null ? null : JSON.stringify(result), err?.msg ?? null, err?.final ?? false]);
  for (const [uid, list] of by) {
    try {
      await login(uid, async (s) => {
        for (const o of list) {
          try { await report(o, true, await doOp(s, o), null); done++; }
          catch (e) { await report(o, false, null, errOf(e)); failed++; }
        }
      });
    } catch (e) {
      const err = errOf(e);
      for (const o of list) { await report(o, false, null, { msg: `登录 Aldine 没有成功：${err.msg}`, final: false }); failed++; }
    }
  }
  // 读回批注
  const watch = (await run(null, 'select * from public.aldine_comment_watch()', [])) as { query_id: string; aldine: string; comment_id: string; act_as: string }[];
  const groups = new Map<string, typeof watch>();
  for (const w of watch) { const k = `${w.act_as}|${w.aldine}`; groups.set(k, [...(groups.get(k) ?? []), w]); }
  for (const [k, list] of groups) {
    const [uid, aldine] = k.split('|');
    try {
      await login(uid, async (s) => {
        const all = await s.json<Comment[]>(ALDINE_API.comments(aldine));
        const byId = new Map((Array.isArray(all) ? all : []).map((c) => [String(c.id), c]));
        for (const w of list) {
          const c = byId.get(w.comment_id);
          if (!c) continue;
          const last = c.replies?.[c.replies.length - 1];
          await run(null, 'select public.aldine_comment_sync($1::uuid, $2::boolean, $3::int, $4::text, $5::text)', [w.query_id, !!c.resolved, c.replies?.length ?? 0, last?.body ?? null, last?.author ?? null]);
          polled++;
        }
      });
    } catch { /* 下一轮再读 */ }
  }
  return { done, failed, polled };
}
