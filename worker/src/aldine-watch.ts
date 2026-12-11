// 每天读一次研究单元绑定的 Aldine 项目（联动修补第二轮 l 线，迁移 0480）。Aldine 一侧不改，只用它已有的接口：
//   GET /api/projects                     负责人看得到的项目（有没有、谁是所有者、本人的权限）
//   GET /api/projects/<id>                清单里没有时再问一次：404、403 算读不到
//   GET /api/projects/<id>/log?branch=main 上次以来 main 上的提交（与交阶段稿、双周表读提交同一个接口）
//   MCP list_comments                     开着的批注（谁被指派、正文里 @ 了谁）
// 以研究单元负责人的身份登录（与 aldine-sync 同一条单点登录），每人登录一次读完他的几个项目；读到的交给数据库：
//   aldine_watch_save 记提交（停滞判断用）、批注待办、所有者；aldine_watch_miss 记读不到（连续几次即解除绑定）。
// 登录不上的这一轮跳过，不算读不到。
import { AldineError, type AldineSession } from './aldine-agent.ts';
import { AldineMcp, type SyncRun, type Login } from './aldine-sync.ts';
import { AldineTimeout, type AldineCommit } from '../../web/src/aldine-core.ts';

type Watch = { unit_id: string; aldine: string; act_as: string; last_hash: string | null; since: string };
type ProjectRow = { id: string; ownerName?: string | null; access?: string | null };
export type WatchComment = { id: string; assignee: string | null; text: string; path: string | null; line: number | null };

const str = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v.trim() : null;
const nameOf = (v: unknown): string | null => str(v) ?? (v && typeof v === 'object' ? str((v as any).name) ?? str((v as any).displayName) : null);

// list_comments 的结果：每条批注的编号、被指派的人（名字）、正文连同回复（找 @）、位置。开着的才回（默认不含已解决的）；万一带了已解决的，跳过
export function parseWatchComments(v: unknown): WatchComment[] {
  const list: any[] = Array.isArray(v) ? v : Array.isArray((v as any)?.comments) ? (v as any).comments : Array.isArray((v as any)?.threads) ? (v as any).threads : [];
  const out: WatchComment[] = [];
  for (const c of list) {
    const id = str(c?.id) ?? str(c?.comment_id) ?? (typeof c?.id === 'number' ? String(c.id) : null);
    if (!id || c?.resolved === true || c?.status === 'resolved' || c?.resolvedAt) continue;
    const replies = Array.isArray(c?.replies) ? c.replies : [];
    const text = [str(c?.body) ?? str(c?.text), ...replies.map((r: any) => str(r?.body) ?? str(r?.text))].filter(Boolean).join('\n').slice(0, 4000);
    const line = Number.isInteger(c?.line) ? c.line : null;
    out.push({ id, assignee: nameOf(c?.assignee) ?? nameOf(c?.assignedTo) ?? nameOf(c?.assigned_to) ?? str(c?.assigneeName), text, path: str(c?.path), line });
  }
  return out;
}

// 上次以来的新提交：碰到上次读到的那一条就停；没有记号的按时间
export function newCommits(log: AldineCommit[], lastHash: string | null, since: string): { hash: string; date: string; author: string }[] {
  const from = Date.parse(since);
  const out: { hash: string; date: string; author: string }[] = [];
  for (const c of Array.isArray(log) ? log : []) {
    if (!c?.hash) continue;
    if (lastHash && c.hash === lastHash) break;
    if (!lastHash && Number.isFinite(from) && Date.parse(c.date) < from) break;
    out.push({ hash: c.hash, date: c.date, author: c.onBehalfOf || c.author });
  }
  return out;
}

const statusOf = (e: unknown) => e instanceof AldineError ? e.status : 0;

async function watchOne(run: SyncRun, s: AldineSession, m: AldineMcp, w: Watch, list: ProjectRow[] | null): Promise<'ok' | 'missing' | 'error'> {
  let p = list?.find((x) => x.id === w.aldine) ?? null;
  if (!p) {
    try { p = await s.json<ProjectRow>(`/api/projects/${w.aldine}`); }
    catch (e) {
      const st = statusOf(e);
      const msg = e instanceof AldineTimeout ? 'Aldine 暂时没有响应' : String((e as Error)?.message ?? e).slice(0, 300);
      const [r] = await run(null, 'select public.aldine_watch_miss($1::uuid, $2::text, $3::int, $4::text) as gone', [w.unit_id, w.aldine, st, msg]);
      return [403, 404, 410].includes(st) || r?.gone ? 'missing' : 'error';
    }
  }
  let commits: ReturnType<typeof newCommits> = [];
  try { commits = newCommits(await s.json<AldineCommit[]>(`/api/projects/${w.aldine}/log?branch=main&limit=250`), w.last_hash, w.since); }
  catch { /* 空项目、读不到提交的：这一轮不记提交 */ }
  let comments: WatchComment[] | null = null;
  try { comments = parseWatchComments(await m.call('list_comments', { project: w.aldine })); }
  catch { /* 读不到批注的不动待办 */ }
  await run(null, 'select public.aldine_watch_save($1::uuid, $2::text, $3::text::jsonb, $4::text::jsonb, $5::text, $6::text)',
    [w.unit_id, w.aldine, JSON.stringify(commits), comments ? JSON.stringify(comments) : null, p?.access ?? null, p?.ownerName ?? null]);
  return 'ok';
}

export async function aldineWatch(run: SyncRun, login: Login): Promise<{ read: number; missing: number; failed: number }> {
  const rows = (await run(null, 'select * from public.aldine_watch_list()', [])) as Watch[];
  const by = new Map<string, Watch[]>();
  for (const w of rows) by.set(w.act_as, [...(by.get(w.act_as) ?? []), w]);
  let read = 0, missing = 0, failed = 0;
  for (const [uid, list] of by) {
    try {
      await login(uid, async (s) => {
        const mine = await s.json<ProjectRow[]>('/api/projects').then((x) => Array.isArray(x) ? x : null).catch(() => null);
        const m = new AldineMcp(s);
        for (const w of list) {
          try { const r = await watchOne(run, s, m, w, mine); if (r === 'ok') read++; else if (r === 'missing') missing++; else failed++; }
          catch { failed++; }
        }
      });
    } catch { failed += list.length; /* 登录不上：下一轮再读，不算读不到 */ }
  }
  return { read, missing, failed };
}
