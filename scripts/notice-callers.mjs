// 核对、重新生成「通知逐处标级别」的登记表（supabase/migrations/*_notice_callers.sql 里 $m$ 之间的那些行）。
//   node scripts/notice-callers.mjs                      只核对：别的迁移加减过通知、删过函数的，逐处列出来，退出码 1
//   node scripts/notice-callers.mjs --write [--base 提交]  改写登记表：没变的函数不动；变了的按原文对上，沿用原来的级别；
//                                                        删掉的函数去掉；新出现的写「?」，照打印出来的原文填 L、I、A、U 或「.」（不是通知），再核对一遍
// --base 是登记表还对得上的那个提交，默认 HEAD（合并还没提交时，正好是合并以前的自己这一边）。没填的「?」迁移会直接报错，不会漏过去。
// 做法：把其他迁移（编号在后面的也算）先跑完，再跑空登记表的这一份，取函数的现行定义来数。不连任何线上库。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const DIR = 'supabase/migrations/', args = process.argv.slice(2), write = args.includes('--write'), base = args.includes('--base') ? args[args.indexOf('--base') + 1] : 'HEAD';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const now = { list: () => readdirSync(DIR), read: (f) => readFileSync(DIR + f, 'utf8') };
const old = { list: () => git('ls-tree', '--name-only', base, DIR).trim().split('\n').map((f) => f.slice(DIR.length)), read: (f) => git('show', `${base}:${DIR}${f}`) };
const TABLE = /(\$m\$\n)([\s\S]*?)(\n\$m\$)/;

async function load(src) {
  const files = src.list().filter((f) => f.endsWith('.sql')).sort(), callers = files.find((f) => f.endsWith('_notice_callers.sql'));
  if (!callers) throw new Error('没有 _notice_callers.sql');
  const text = src.read(callers), db = new PGlite();
  for (const f of files) if (f !== callers) await db.exec(src.read(f));
  await db.exec(text.replace(TABLE, '$1$3')).catch((e) => { console.error(`${callers} 跑不通：${e.message}`); process.exit(2); });
  const nm = text.match(/nm constant text := '([^']+)'/)[1], pat = new RegExp(`(perform\\s+(?:public\\.)?(${nm})\\s*\\()|(jsonb_build_object\\s*\\(\\s*(?='text'))`, 'gi');
  const fns = new Map();
  for (const { proname, d } of (await db.query("select proname, pg_get_functiondef(oid) d from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f' and coalesce(proargnames[1], '') <> 'p_level'")).rows) {
    const def = d.replace(/\/\*lv\*\/.*?\/\*lv\*\//g, ''), sites = [...def.matchAll(pat)].map((m) => call(def, m.index, m.index + m[0].length));
    const queue = /insert into (public\.)?feishu_outbox/i.test(def) && !/'level'/.test(def);
    fns.set(proname, { sites, sends: new RegExp(`perform\\s+(public\\.)?(${nm})\\s*\\((?!\\s*'[a-z]+:)`, 'i').test(def) || queue });
  }
  await db.close();
  const rows = text.match(TABLE)[2].split('\n').map((x) => x.trim()).filter(Boolean).map((x) => x.split(/\s+/)).map(([sys, fn, ...lv]) => ({ sys, fn, lv }));
  return { callers, text, fns, rows, nm };
}
// 从调用开始到配对的右括号
function call(d, from, i) {
  let depth = 1, q = false;
  for (; i < d.length && depth; i++) { const c = d[i]; if (c === "'") q = !q; else if (!q && c === '(') depth++; else if (!q && c === ')') depth--; }
  return d.slice(from, i).replace(/\s+/g, ' ');
}
// 最长公共子序列：原文一样的沿用级别
function carry(a, lv, b) {
  const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = new Array(b.length).fill('?');
  for (let i = 0, j = 0; i < a.length && j < b.length;) if (a[i] === b[j]) out[j++] = lv[i++]; else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  return out;
}

// 本来就不标的：发送这一层自己（和 test/notice-level.test.mjs 里的 own 一致）
const OWN = new Set(['notice', 'notify_group', 'notice_send', 'notice_digest_tick', 'outbox_card_close', 'promotion_enqueue', 'edit_promotion_notice', 'paper_post_edit_card', 'session_refresh_agenda', 'session_refresh_cards', 'session_live_queue', 'session_tell']);
const cur = await load(now), names = new Set([...cur.nm.split('|'), ...OWN]), known = new Set(cur.rows.map((r) => r.fn));
const gone = cur.rows.filter((r) => !cur.fns.has(r.fn)), off = cur.rows.filter((r) => cur.fns.has(r.fn) && (cur.fns.get(r.fn).sites.length !== r.lv.length || r.lv.some((x) => !/^(\.|[LIAU](\/[LIAU]:\S+)?)$/.test(x))));
const fresh = [...cur.fns].filter(([fn, f]) => f.sends && !known.has(fn) && !names.has(fn)).map(([fn]) => ({ sys: '?', fn, lv: [] }));
let rows = cur.rows;
if (write && gone.length + off.length + fresh.length) {
  const was = off.length ? await load(old) : null, before = new Map((was?.rows ?? []).map((r) => [r.fn, r]));
  const redo = new Set(off);
  rows = [...cur.rows.filter((r) => cur.fns.has(r.fn)).map((r) => redo.has(r) ? { ...r, lv: carry(was.fns.get(r.fn)?.sites ?? [], before.get(r.fn)?.lv ?? [], cur.fns.get(r.fn).sites) } : r), ...fresh.map((r) => ({ ...r, lv: cur.fns.get(r.fn).sites.map(() => '?') }))]
    .filter((r) => r.lv.length);
  writeFileSync(DIR + cur.callers, cur.text.replace(TABLE, (_, a, __, c) => a + rows.map((r) => [r.sys, r.fn, ...r.lv].join(' ')).join('\n') + c));
}
for (const r of gone) console.log(`函数没有了：${r.fn}`);
for (const r of [...off, ...fresh]) {
  const now_ = rows.find((x) => x.fn === r.fn) ?? r, sites = cur.fns.get(r.fn).sites;
  console.log(`${known.has(r.fn) ? '处数或级别不对' : '没有登记'}：${r.fn}（登记 ${r.lv.length} 处，现在 ${sites.length} 处）`);
  sites.forEach((s, i) => console.log(`  ${i + 1}  ${now_.lv[i] ?? '?'}  ${s.slice(0, 200)}`));
}
const left = write ? rows.filter((r) => r.sys === '?' || r.lv.includes('?')).length : gone.length + off.length + fresh.length;
console.log(left ? `${cur.callers}：还有 ${left} 个函数要处理${write ? '（把「?」填上，再跑一次核对）' : ''}` : `${cur.callers}：${rows.length} 个函数，${rows.reduce((a, r) => a + r.lv.filter((x) => x !== '.').length, 0)} 处通知，都对得上`);
process.exit(left ? 1 : 0);
