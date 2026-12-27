// 参考数据（12-14，减轻数据库负担）：选人名单、报销类型、科目、规则参数这类变得慢、人人都能看的数据，
// 按数据版本整包取一次（/api/ref），存在浏览器的 IndexedDB 里；之后只核对版本号，版本没变不再取。
// 只放所有登录的人看到的都一样的视图（视图里只有 app_role() is not null 一个条件），见接口层 REF_VIEWS。退出时清掉。
// 本窗口有写操作后下次读取先到服务器核对版本；别处改的，最多晚 REF_CHECK_MS 看到（接口层另有 20 秒的版本缓存）。
export const REF_VIEWS = ['people_pick', 'person_pick', 'expense_type', 'subject', 'token_param', 'guide_param', 'task_type', 'coin_task_rule', 'perm', 'tier_token'] as const;
const REF = new Set<string>(REF_VIEWS);
export const isRef = (v: string) => REF.has(v);
const REF_CHECK_MS = 120_000;

type Bundle = { version: string; data: Record<string, unknown[]> };
let bundle: Bundle | null = null;
let checkedAt = 0;          // 上次和服务器核对版本的时间；0 表示这次打开页面还没核对过
let mustAsk = false;        // 本窗口写过：下次读取让接口层到库里读版本号
let off = false;            // 接口层还没有 /api/ref（或出错）：这次打开页面不再用参考数据包，照常读视图
let pending: Promise<Bundle | null> | null = null;
let stored: Promise<Bundle | null> | null = null;

// ---------- IndexedDB：一个库一张表，只存一条 ----------
const DB = 'fp-ref', STORE = 'kv', KEY = 'bundle';
function idb(): Promise<IDBDatabase | null> {
  return new Promise((ok) => {
    try {
      if (typeof indexedDB === 'undefined') return ok(null);
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(null);
    } catch { ok(null); }
  });
}
async function idbGet(): Promise<Bundle | null> {
  const db = await idb(); if (!db) return null;
  return new Promise((ok) => {
    try {
      const r = db.transaction(STORE).objectStore(STORE).get(KEY);
      r.onsuccess = () => { const v = r.result as Bundle | undefined; ok(v && typeof v.version === 'string' && v.data ? v : null); db.close(); };
      r.onerror = () => { ok(null); db.close(); };
    } catch { ok(null); db.close(); }
  });
}
// 版本号另在 localStorage 记一份：index.html 里提前取时要带上（scripts/first-load.mjs）
const VER = 'fp_ref_ver';
const markVer = (v: string | null) => { try { if (v) localStorage.setItem(VER, v); else localStorage.removeItem(VER); } catch { /* 存不了就算了 */ } };
async function idbPut(b: Bundle) {
  const db = await idb(); if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(b, KEY);
    tx.oncomplete = () => { markVer(b.version); db.close(); };
    tx.onerror = () => db.close();
  } catch { db.close(); }
}

// 到服务器核对：have 是手上的版本号，相同的服务器只回 same，不回数据
type Early = (path: string) => Promise<Response> | null;
async function check(early: Early): Promise<Bundle | null> {
  stored ??= idbGet();
  const have = bundle ?? await stored;
  const q = new URLSearchParams();
  if (have) q.set('have', have.version);
  if (mustAsk) q.set('fresh', '1');
  mustAsk = false;
  if (have) markVer(have.version);
  const path = `/api/ref?${q}`;
  const r = await (early(path)?.catch(() => null) ?? null) ?? await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
  if (!r.ok) throw new Error(String(r.status));
  const b = await r.json() as { version: string | number; same?: boolean; data?: Record<string, unknown[]> };
  checkedAt = Date.now();
  if (b.same && have) { bundle = have; return have; }
  if (!b.data) throw new Error('no data');
  bundle = { version: String(b.version), data: b.data };
  void idbPut(bundle);
  return bundle;
}

// 读一张参考视图：版本核对过且没过期的直接用；接口层不支持时改走 fallback（原来的读法）
export async function refRows(name: string, fallback: () => Promise<unknown>, early: Early = () => null): Promise<unknown> {
  if (off) return fallback();
  if (!bundle || mustAsk || Date.now() - checkedAt > REF_CHECK_MS) {
    pending ??= check(early).finally(() => { pending = null; });
    try { await pending; } catch { off = true; return fallback(); }
  }
  const rows = bundle?.data[name];
  return Array.isArray(rows) ? rows : fallback();
}
// 本窗口写过：下次读取先核对版本
export function refStale() { mustAsk = true; }
// 退出：内存和浏览器里存的都清掉
export function refClear() { markVer(null); bundle = null; checkedAt = 0; stored = Promise.resolve(null); try { if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase(DB); } catch { /* 删不掉就算了 */ } }
