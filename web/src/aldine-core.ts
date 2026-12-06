// 从 Aldine 提交阶段稿用到的纯逻辑：哪些提交算本期、提交算谁的、对到研究单元名单上的谁、编译结果能不能用。
// 不引别的模块（界面文字在 aldine.tsx 里按 t() 给），worker 的测试直接引这个文件。
// Aldine（v1.26）的提交记录：GET /api/projects/:id/log?details 每条有 hash、date（ISO）、author（提交人的显示名，
// 本人账号的名字即正则 OIDC 登录时的 name，见 Aldine auth.createAccount）、onBehalfOf（Assistant 代办的提交写着请求人的显示名）、
// coAuthors（同一次自动保存里一起写的人，「Claude (for 某某)」这样写的是代办的）。Aldine 不对外给账号的 OIDC sub，所以只能按显示名对。

export interface AldineCommit { hash: string; date: string; author: string; message?: string; onBehalfOf?: string; client?: string; coAuthors?: string[] }
export interface AldineCompile { ok?: boolean; pdf?: string | null; pdfUrl?: string | null; pdfStale?: boolean; pdfTruncated?: boolean; timedOut?: boolean; stopped?: boolean;
  error?: string; errors?: { type?: string; line?: number | null; message?: string; file?: string }[]; pages?: number; quotaExceeded?: boolean }

export const ALDINE_BASE = '/nas/aldine';
export const ALDINE_PROJECT_RE = /^[a-z0-9]{4,20}$/;
export const COMMIT_RE = /^[0-9a-f]{40}$/;
// Aldine 里这个项目的地址（前端路由 /p/:id）
export const aldineProjectPath = (id: string) => `${ALDINE_BASE}/p/${id}`;
// 阶段稿的链接是 Aldine 项目的地址时，认出项目（数据库 aldine_link_project 同一规则）
export function aldineProjectOfLink(link: string | null | undefined): string | null {
  const m = String(link ?? '').match(/\/nas\/aldine\/p\/([a-z0-9]{4,20})\/?$/);
  return m ? m[1] : null;
}
// 一期从北京时间那一天 0 点开始
export const periodStartAt = (period: string) => `${period.slice(0, 10)}T00:00:00+08:00`;

// Assistant 代办的提交，作者固定是这两个名字（Aldine gitops.AGENT_COMMIT_AUTHOR、LEGACY_AGENT_COMMIT_AUTHOR）
export const AGENT_AUTHORS = ['Assistant', 'Claude'];
const SYSTEM_AUTHORS = ['Aldine', ''];
const ASSISTANT_LABEL = /^(.*?) \(for (.+)\)$/;
const isAgent = (name: string) => AGENT_AUTHORS.includes(name.trim());
// 去掉邮箱：「某某 <x@y>」取名字；名字本身是邮箱的取 @ 前面
export const noEmail = (name: string) => { const s = name.replace(/<[^>]*>\s*$/, '').trim(); return s.includes('@') ? s.slice(0, s.indexOf('@')).trim() : s; };

// 自上一份阶段稿以来的提交：log 从新到旧。上一份的版本号在 log 里的，取它之前（更新）的；
// 没有上一份、或者找不到那个版本号（历史被改写、太久远）的，按时间取 at 之后的
export function commitsSince(log: AldineCommit[], since: { hash?: string | null; at: string }): { commits: AldineCommit[]; basis: 'hash' | 'time' } {
  if (since.hash) {
    const i = log.findIndex((c) => c.hash === since.hash);
    if (i >= 0) return { commits: log.slice(0, i), basis: 'hash' };
  }
  const from = Date.parse(since.at);
  return { commits: log.filter((c) => !(Date.parse(c.date) < from)), basis: 'time' };
}

// 一次提交算谁的：本人写的算作者；Assistant 代办的算请求人；一起写的（Co-authored-by）也算，其中「Claude (for 某某)」算某某；Aldine 自己的系统提交不算
export function commitPeople(c: AldineCommit): string[] {
  const out: string[] = [];
  const author = String(c.author ?? '').trim();
  if (isAgent(author)) { for (const x of String(c.onBehalfOf ?? '').split(/,\s+/)) out.push(x); }
  else out.push(author);
  for (const co of c.coAuthors ?? []) {
    const plain = co.replace(/<[^>]*>\s*$/, '').trim();
    const label = ASSISTANT_LABEL.exec(plain);
    if (label) out.push(label[2]);
    else if (!isAgent(plain)) out.push(plain);
  }
  return [...new Set(out.map(noEmail).filter((n) => n && !SYSTEM_AUTHORS.includes(n) && !isAgent(n)))];
}

// 名字对比：全角半角统一、去掉空白、不分大小写
export const normName = (s: string) => noEmail(String(s ?? '')).normalize('NFKC').replace(/\s+/g, '').toLowerCase();

// 对到名单：名字一样的勾上；名单里同名的不猜，和对不上的一起列出来。self 是本人在 Aldine 里的显示名（改过名也认得出本人）
export function matchAuthors(names: string[], roster: [string, string][], self?: { name: string; id: string } | null): { ids: string[]; unmatched: string[]; ambiguous: string[] } {
  const byName = new Map<string, string[]>();
  for (const [id, name] of roster) { const k = normName(name); byName.set(k, [...(byName.get(k) ?? []), id]); }
  const ids = new Set<string>(), unmatched: string[] = [], ambiguous: string[] = [];
  for (const n of names) {
    const k = normName(n);
    if (!k) continue;
    if (self && k === normName(self.name) && roster.some(([id]) => id === self.id)) { ids.add(self.id); continue; }
    const hit = byName.get(k) ?? [];
    if (hit.length === 1) ids.add(hit[0]);
    else if (hit.length > 1) ambiguous.push(n);
    else unmatched.push(n);
  }
  return { ids: [...ids], unmatched: [...new Set(unmatched)], ambiguous: [...new Set(ambiguous)] };
}

// 自上一份以来改过稿的人，对到名单
export function authorsSince(log: AldineCommit[], since: { hash?: string | null; at: string }, roster: [string, string][], self?: { name: string; id: string } | null) {
  const { commits, basis } = commitsSince(log, since);
  const names = [...new Set(commits.flatMap(commitPeople))];
  return { commits: commits.length, basis, names, ...matchAuthors(names, roster, self) };
}

// 上一份阶段稿：本研究单元、本期以前、同一个 Aldine 项目、记了版本号的那一份里最近的
export function previousVersion<S extends { period_start: string; seq: number; aldine_project?: string | null; aldine_commit?: string | null }>(snaps: S[], project: string, period: string): S | null {
  return snaps.filter((s) => s.period_start.slice(0, 10) < period.slice(0, 10) && s.aldine_project === project && !!s.aldine_commit)
    .sort((a, b) => b.seq - a.seq)[0] ?? null;
}

// 编译结果能不能当阶段稿：要这一次编出来的 PDF（不是上一次留下的、也不是编到一半的）
export type CompileOutcome = { kind: 'ok'; pdfUrl: string; pages: number | null; problems: number }
  | { kind: 'failed'; error: string | null; errors: { file: string | null; line: number | null; message: string }[] }
  | { kind: 'stale' } | { kind: 'quota' };
export function compileOutcome(r: AldineCompile | null | undefined, projectId: string): CompileOutcome {
  if (!r) return { kind: 'failed', error: null, errors: [] };
  if (r.quotaExceeded) return { kind: 'quota' };
  const errors = (r.errors ?? []).filter((e) => e.type !== 'warning').map((e) => ({ file: e.file ?? null, line: e.line ?? null, message: String(e.message ?? '').trim() })).filter((e) => e.message);
  const url = r.pdfUrl ?? (r.pdf ? `${ALDINE_BASE}/api/projects/${projectId}/output?branch=main&path=${encodeURIComponent(r.pdf)}` : null);
  if (url && !r.pdfStale && !r.pdfTruncated && !r.timedOut && !r.stopped) return { kind: 'ok', pdfUrl: url, pages: r.pages ?? null, problems: errors.length };
  if (url && r.pdfStale && !r.error && errors.length === 0) return { kind: 'stale' };
  return { kind: 'failed', error: r.error ?? (r.timedOut ? 'timeout' : r.stopped ? 'stopped' : null), errors };
}
// 编译返回的 PDF 地址只认 Aldine 自己的输出接口（防止被引去取别处的东西）
export function safeOutputUrl(url: string, projectId: string): boolean {
  return url.startsWith(`${ALDINE_BASE}/api/projects/${projectId}/output?`);
}
