// 测试用替身：接口与 @electric-sql/pglite 的 PGlite 一致（query / exec / transaction / close），背后是一台真的 Postgres（TEST_PG_URL）。
// 每 new 一个，就在那台服务器上建一个新库，close() 时删掉。只给 test/pg17/run.mjs 用：npm run test:pg17
import postgres from 'postgres';

const BASE = process.env.TEST_PG_URL;
if (!BASE) throw new Error('请设置 TEST_PG_URL（超级用户连接，如 postgres://postgres@127.0.0.1:5432/postgres）');
let seq = 0;
// 与 PGlite 的默认解析一致：int8 在安全范围内给数字，numeric 给字符串，日期给 Date，json 解析，数组按元素解析
const BIGINT = { to: 20, from: [20], serialize: (x) => x.toString(), parse: (x) => { const b = BigInt(x); return b < BigInt(Number.MIN_SAFE_INTEGER) || b > BigInt(Number.MAX_SAFE_INTEGER) ? b : Number(b); } };
// json 参数：字符串当作已经写好的 JSON 原文（PGlite 的做法），不再套一层引号
const JSONT = { to: 114, from: [114, 3802], serialize: (x) => (typeof x === 'string' ? x : JSON.stringify(x)), parse: (x) => JSON.parse(x) };
const BYTEA = { to: 17, from: [17], serialize: (x) => '\\x' + Buffer.from(x).toString('hex'), parse: (x) => Uint8Array.from(Buffer.from(x.slice(2), 'hex')) };

function shape(r) {
  const fields = (r.columns ?? []).map((c) => ({ name: c.name, dataTypeID: c.type }));
  return { rows: [...r], fields, affectedRows: r.count ?? 0 };
}
const ROLLBACK = Symbol('rollback');

class Tx {
  constructor(sql) { this.sql = sql; }
  async query(text, params = []) { return shape(await this.sql.unsafe(text, params)); }
  // 多条语句走简单协议；结果按语句给数组
  async exec(text) {
    const r = await this.sql.unsafe(text).simple();
    const parts = r.length && Array.isArray(r[0]) && r[0].columns !== undefined ? r : [r];
    return parts.map(shape);
  }
  async rollback() { throw ROLLBACK; }
}

export class PGlite {
  constructor(dataDirOrOpts, maybeOpts) {
    const opts = typeof dataDirOrOpts === 'object' && dataDirOrOpts ? dataDirOrOpts : maybeOpts ?? {};
    if (opts.loadDataDir) throw new Error('替身不支持 loadDataDir');
    this.name = `zz_t_${process.pid}_${Date.now().toString(36)}_${seq++}`;
    const types = { bigint: BIGINT, bytea: BYTEA, json: JSONT };
    for (const [oid, fn] of Object.entries(opts.parsers ?? {}))
      types[`p${oid}`] = { to: Number(oid), from: [Number(oid)], serialize: (x) => (x instanceof Date ? x.toISOString().slice(0, 10) : String(x)), parse: fn };
    this.closed = false;
    this.waitReady = (async () => {
      const admin = postgres(BASE, { max: 1, onnotice: () => {} });
      try { await admin.unsafe(`create database "${this.name}" template template0 encoding 'UTF8'`); } finally { await admin.end(); }
      const u = new URL(BASE); u.pathname = `/${this.name}`;
      // unref_sockets：连接只在有查询时挂住进程（PGlite 在进程内，测试跑完不 close 也会退出；真连接要这样才能退出）
      this.pg = postgres(u.toString(), { max: 1, onnotice: () => {}, types, unref_sockets: true, connection: { TimeZone: 'UTC', DateStyle: 'ISO, MDY', IntervalStyle: 'postgres' } });
      this.tx = new Tx(this.pg);
    })();
  }
  static async create(a, b) { const db = new PGlite(a, b); await db.waitReady; return db; }
  async query(text, params = [], _opts) { await this.waitReady; return this.tx.query(text, params); }
  async exec(text) { await this.waitReady; return this.tx.exec(text); }
  async sql(strings, ...vals) { let t = ''; strings.forEach((s, i) => { t += s + (i < vals.length ? `$${i + 1}` : ''); }); return this.query(t, vals); }
  async transaction(fn) {
    await this.waitReady;
    try { return await this.pg.begin((s) => fn(new Tx(s))); }
    catch (e) { if (e === ROLLBACK) return undefined; throw e; }
  }
  async dumpDataDir() { throw new Error('替身不支持 dumpDataDir（导出演示库请用 PGlite 跑 npm test）'); }
  async close() {
    if (this.closed) return; this.closed = true;
    await this.waitReady.catch(() => null);
    await this.pg?.end({ timeout: 1 }).catch(() => null);
    const admin = postgres(BASE, { max: 1, onnotice: () => {} });
    try { await admin.unsafe(`drop database if exists "${this.name}" with (force)`); } finally { await admin.end(); }
  }
}
export default { PGlite };
