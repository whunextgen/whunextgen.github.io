// 从 Aldine 提交阶段稿用到的纯逻辑：哪些提交算本期、提交算谁的、对到研究单元名单上的谁、编译结果能不能用。
// 不引别的模块（界面文字在 aldine.tsx 里按 t() 给），worker 的测试直接引这个文件。
// Aldine（v1.26）的提交记录：GET /api/projects/:id/log?details 每条有 hash、date（ISO）、author（提交人的显示名，
// 本人账号的名字即正则 OIDC 登录时的 name，见 Aldine auth.createAccount）、onBehalfOf（Assistant 代办的提交写着请求人的显示名）、
// coAuthors（同一次自动保存里一起写的人，「Claude (for 某某)」这样写的是代办的）。Aldine 不对外给账号的 OIDC sub，所以只能按显示名对。

export interface AldineCommit { hash: string; date: string; author: string; message?: string; onBehalfOf?: string; client?: string; coAuthors?: string[];
  // 带 details 读时 Aldine 给的改动明细。字段名按常见写法兼容（files / changes，每项 path 与 additions/deletions 或 insertions/deletions；或者 stats 合计），没有的按缺省处理
  files?: unknown; changes?: unknown; stats?: unknown; additions?: unknown; deletions?: unknown; insertions?: unknown }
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
  // 同一人在名单里有两行的（先离开又加回来的）只算一个
  for (const [id, name] of roster) { const k = normName(name); byName.set(k, [...new Set([...(byName.get(k) ?? []), id])]); }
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

// 名单补上各人登录 Aldine 时用过的名字（0370 aldine_people：经正则单点登录时按账号记下）。
// 改了名、用了别名的提交人也按账号对上；同一账号的几行在 matchAuthors 里只算一个
export function withAldineAliases(roster: [string, string][], people: { user_id: string; aldine_names?: string[] | null }[] | null | undefined): [string, string][] {
  if (!people?.length) return roster;
  const ids = new Set(roster.map(([id]) => id));
  const extra = people.filter((p) => ids.has(String(p.user_id))).flatMap((p) => (p.aldine_names ?? []).map((n): [string, string] => [String(p.user_id), String(n)]));
  return [...roster, ...extra];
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

// ---------- 读取超时 ----------
// Aldine 经隧道转发，偶尔十几秒没有应答。一般的读取 15 秒为限；编译的请求另给长一些（编得久的应答可能断，断了改为查状态），总共最多等 5 分钟
export const ALDINE_TIMEOUT_MS = 15_000;
export const COMPILE_POST_MS = 90_000;
export const COMPILE_MAX_MS = 5 * 60_000;
export const PDF_FETCH_MS = 120_000;
export class AldineTimeout extends Error { constructor() { super('aldine-timeout'); this.name = 'AldineTimeout'; } }
// 到时就中止请求并报 AldineTimeout；run 不理会 signal 的也照样按时结束
export async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => { no(new AldineTimeout()); ctl.abort(); }, ms); });
  try { return await Promise.race([run(ctl.signal), late]); } finally { clearTimeout(timer); }
}
// 编译等了多久：一分钟内照常，三分钟内说明编得慢，再久说明最多等到 5 分钟
export const compileWaitStage = (sec: number): 'normal' | 'slow' | 'long' => sec < 60 ? 'normal' : sec < 180 ? 'slow' : 'long';

// ---------- 双周表：上一期的 Aldine 改动 ----------
const count = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null;
// 一次提交改了哪些文件、增删多少行；Aldine 没给行数的记 null
export function commitDiff(c: AldineCommit): { files: string[]; added: number | null; removed: number | null } {
  const list = Array.isArray(c.files) ? c.files : Array.isArray(c.changes) ? c.changes : [];
  const files: string[] = []; let added: number | null = null, removed: number | null = null;
  const add = (a: number | null, r: number | null) => { if (a !== null) added = (added ?? 0) + a; if (r !== null) removed = (removed ?? 0) + r; };
  for (const x of list) {
    if (typeof x === 'string') { if (x.trim()) files.push(x.trim()); continue; }
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const path = [o.path, o.file, o.filename, o.name, o.newPath].find((v) => typeof v === 'string' && v.trim()) as string | undefined;
    if (path) files.push(path.trim());
    add(count(o.additions ?? o.insertions ?? o.added), count(o.deletions ?? o.removed ?? o.deleted));
  }
  if (added === null && removed === null) {
    const st = (c.stats && typeof c.stats === 'object' ? c.stats : c) as Record<string, unknown>;
    add(count(st.additions ?? st.insertions), count(st.deletions));
  }
  return { files: [...new Set(files)], added, removed };
}
// 某段时间内的提交：[from, to)
export function commitsBetween(log: AldineCommit[], fromAt: string, toAt: string): AldineCommit[] {
  const a = Date.parse(fromAt), b = Date.parse(toAt);
  return log.filter((c) => { const d = Date.parse(c.date); return d >= a && d < b; });
}
export type PersonChange = { id: string; name: string; commits: number; files: string[]; added: number | null; removed: number | null };
export type NameCount = { name: string; commits: number };
export type PeriodChanges = { commits: number; people: PersonChange[]; unmatched: NameCount[]; ambiguous: NameCount[]; lines: boolean };
// 上一期每人的提交次数、改动的文件、增删行。一次提交有几个人的（一起写的、Assistant 代办的），每人各记一次，文件和行数也各记一份
export function periodChanges(log: AldineCommit[], fromAt: string, toAt: string, roster: [string, string][], self?: { name: string; id: string } | null): PeriodChanges {
  const commits = commitsBetween(log, fromAt, toAt);
  const by = new Map<string, { commits: number; files: Map<string, number>; added: number | null; removed: number | null }>();
  const un = new Map<string, number>(), amb = new Map<string, number>();
  let lines = false;
  for (const c of commits) {
    const d = commitDiff(c);
    if (d.added !== null || d.removed !== null) lines = true;
    const ids = new Set<string>();
    for (const n of commitPeople(c)) {
      const m = matchAuthors([n], roster, self);
      if (m.ids[0]) ids.add(m.ids[0]);
      else if (m.ambiguous.length) amb.set(n, (amb.get(n) ?? 0) + 1);
      else if (m.unmatched.length) un.set(n, (un.get(n) ?? 0) + 1);
    }
    for (const id of ids) {
      const p = by.get(id) ?? { commits: 0, files: new Map(), added: null, removed: null };
      p.commits++;
      for (const f of d.files) p.files.set(f, (p.files.get(f) ?? 0) + 1);
      if (d.added !== null) p.added = (p.added ?? 0) + d.added;
      if (d.removed !== null) p.removed = (p.removed ?? 0) + d.removed;
      by.set(id, p);
    }
  }
  const order = new Map(roster.map(([id], i) => [id, i]));
  const people = [...by.entries()].map(([id, p]): PersonChange => ({ id, name: roster.find(([x]) => x === id)?.[1] ?? id, commits: p.commits,
    files: [...p.files.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([f]) => f), added: p.added, removed: p.removed }))
    .sort((a, b) => b.commits - a.commits || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const list = (m: Map<string, number>) => [...m.entries()].map(([name, n]) => ({ name, commits: n })).sort((a, b) => b.commits - a.commits);
  return { commits: commits.length, people, unmatched: list(un), ambiguous: list(amb), lines };
}
// 成员分工的初稿：每人一行，总长不超过 max（双周表成员分工 500 字）；放不下的人用 more(n) 收尾，单行太长的截断
export function divisionDraft(people: PersonChange[], line: (p: PersonChange) => string, max: number, more: (n: number) => string): string {
  const cut = (x: string) => [...x].length > max ? [...x].slice(0, max - 1).join('') + '…' : x;
  const lines = people.map((p) => cut(line(p)));
  for (let k = lines.length; k >= 0; k--) {
    const text = (k < lines.length ? [...lines.slice(0, k), more(lines.length - k)] : lines).join('\n');
    if ([...text].length <= max) return text;
  }
  return cut(more(people.length));
}

// ---------- 双周表预填（0621）：正则每天读 Aldine 时记下的提交（带说明）和项目记忆文件 ----------
export type PrefillCommit = { hash: string; at: string; author: string; message: string | null };
export type MemoryFile = { file: string; body: string; read_at: string };
const chars = (s: string) => [...s].length;
const clip = (s: string, max: number) => chars(s) <= max ? s : [...s].slice(0, Math.max(0, max - 1)).join('') + '…';
const bjDate = (iso: string) => { const x = Date.parse(iso); return Number.isFinite(x) ? new Date(x + 8 * 3600e3).toISOString().slice(0, 10) : ''; };
// 记忆文件按条切开：标题行不要；列表项一条一段（续行并进上一条），其余按空行分段
export function memoryBlocks(md: string): string[] {
  const out: string[] = []; let cur: string[] = [];
  const flush = () => { const x = cur.join('\n').trim(); if (x) out.push(x); cur = []; };
  for (const line of String(md ?? '').replace(/\r/g, '').split('\n')) {
    if (/^\s*#/.test(line)) { flush(); continue; }
    if (!line.trim()) { flush(); continue; }
    if (/^\s{0,3}([-*+]|\d+[.)])\s/.test(line)) flush();
    cur.push(line.replace(/\s+$/, ''));
  }
  flush();
  return out;
}
// 取这一轮相关的几条：TASKS.md 有勾选框的只取没勾的（不论日期）；其余带日期（YYYY-MM-DD）的只取 since 以后的；
// 都没有日期的取末尾几条（新的在后）。总长不超过 max，放不下时留后面的
export function memoryExcerpt(md: string, since: string, max: number, openTasks = false): string {
  let xs = memoryBlocks(md);
  if (openTasks && xs.some((x) => /^\s*[-*+]\s*\[[ xX]\]/.test(x))) xs = xs.filter((x) => /^\s*[-*+]\s*\[ \]/.test(x));
  const dated = xs.filter((x) => /\b20\d\d-\d\d-\d\d\b/.test(x));
  if (dated.length && !openTasks) xs = dated.filter((x) => (/\b(20\d\d-\d\d-\d\d)\b/.exec(x)?.[1] ?? '') >= since.slice(0, 10));
  const keep: string[] = [];
  for (let i = xs.length - 1; i >= 0; i--) {
    const next = [xs[i], ...keep].join('\n');
    if (chars(next) > max) { if (!keep.length) keep.push(clip(xs[i], max)); break; }
    keep.unshift(xs[i]);
  }
  return keep.join('\n');
}
export type PrefillLabels = { commits: (from: string, n: number) => string; more: (n: number) => string; file: (f: string) => string };
// 三栏的初稿：已完成的工作与阶段结果 ← 提交清单 + FINDINGS.md、RESULTS.md；本轮改变的判断 ← DECISIONS.md；下一轮安排与预期 ← TASKS.md
export function biweeklyPrefill(commits: PrefillCommit[], memory: MemoryFile[], since: string, max: { done: number; changed: number; next: number }, L: PrefillLabels):
  { done: string; changed: string; next: string; files: string[] } {
  const mem = (f: string) => memory.find((m) => m.file === f)?.body ?? '';
  const parts: string[] = [];
  const findings = ['FINDINGS.md', 'RESULTS.md'].map((f) => [f, memoryExcerpt(mem(f), since, Math.floor(max.done / 3))] as const).filter(([, x]) => x);
  const memLen = findings.reduce((s, [f, x]) => s + chars(L.file(f)) + chars(x) + 2, 0);
  if (commits.length) {
    const room = Math.max(200, max.done - memLen - 4);
    const lines = commits.map((c) => `- ${bjDate(c.at).slice(5)} ${c.author}${c.message ? `：${c.message}` : ''}`);
    const head = L.commits(since.slice(5, 10), commits.length);
    let k = lines.length, text = '';
    for (; k >= 0; k--) { text = [head, ...lines.slice(0, k), ...(k < lines.length ? [L.more(lines.length - k)] : [])].join('\n'); if (chars(text) <= room) break; }
    parts.push(clip(text, room));
  }
  for (const [f, x] of findings) parts.push(`${L.file(f)}\n${x}`);
  const done = clip(parts.join('\n\n'), max.done);
  const changed = memoryExcerpt(mem('DECISIONS.md'), since, max.changed);
  const next = memoryExcerpt(mem('TASKS.md'), since, max.next, true);
  return { done, changed, next, files: memory.map((m) => m.file) };
}
