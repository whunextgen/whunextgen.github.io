// 一起入账时从 Excel 粘贴：认出哪一列是凭证号、金额、日期、摘要，再把每一行对到学校审核中的一张单据。
// 只做对应，不保存：对上的说明是怎么对上的，没对上的写明原因，由人看过再存。本文件不引用别的文件，测试直接读（web/scripts/paste-post.test.mjs）
export interface PostRow { id: string; title: string; amount: number }
export interface PasteLine { no: number; raw: string; voucher: string; amount: string; date: string; title: string }
/** how：amount 金额只对上这一张；title 事项对上；same 金额相同的有几张，按先后对的；order 没有金额，按先后对的 */
export interface PasteHit { id: string; line: PasteLine; how: 'amount' | 'title' | 'same' | 'order' }
export interface PasteMiss { line: PasteLine; why: 'none' | 'many' | 'rest' }

const pad = (v: string) => v.padStart(2, '0');
/** 2026-12-5、2026/12/05、2026.12.5、2026年12月5日、20261205、后面带时刻的，都写成 2026-12-05；不是日期的返回空 */
export function asDate(v: string): string {
  const m = v.trim().match(/^(20\d\d)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/) ?? v.trim().match(/^(20\d\d)(\d\d)(\d\d)$/);
  if (!m) return '';
  const s = `${m[1]}-${pad(m[2])}-${pad(m[3])}`, d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : '';
}
/** 1,234.50、￥1234.5、1234.50元 都写成 1234.50；不是金额的返回空 */
export function asMoney(v: string): string {
  const s = v.replace(/[,，\s¥￥]/g, '').replace(/元$/, '');
  return /^\d{1,12}(\.\d{1,2})?$/.test(s) && Number(s) > 0 ? s : '';
}

type Role = 'voucher' | 'amount' | 'date' | 'title';
const HEAD: [Role, RegExp][] = [['voucher', /凭证/], ['date', /日期|时间/], ['amount', /金额|借方|支出|实付/], ['title', /摘要|事项|说明|内容|名称/]];
const cells = (text: string): string[][] => {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim()), tab = lines.some((l) => l.includes('\t'));
  // 从 Excel 来的用制表符分列；手打的按空格、逗号分，先把千分位的逗号去掉
  return lines.map((l) => (tab ? l.split('\t') : l.trim().replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1').split(/[\s,，;；]+/)).map((c) => c.trim().replace(/^"(.*)"$/, '$1')));
};

export function readPaste(text: string, amounts: number[]): PasteLine[] {
  let rows = cells(text), no = 1;
  if (!rows.length) return [];
  const role = new Map<number, Role>(), taken = (r: Role) => [...role.values()].includes(r);
  // 第一行是列名的，按列名认
  if (rows[0].some((c) => HEAD.some(([, re]) => re.test(c))) && !rows[0].some((c) => asDate(c) || asMoney(c))) {
    rows[0].forEach((c, i) => { const h = HEAD.find(([r, re]) => re.test(c) && !taken(r)); if (h) role.set(i, h[0]); });
    rows = rows.slice(1); no = 2;
  }
  const wide = Math.max(0, ...rows.map((r) => r.length)), even = rows.every((r) => r.length === rows[0].length);
  const has = new Set(amounts.map((x) => Math.round(x * 100))), hits = (xs: string[]) => xs.filter((c) => has.has(Math.round(Number(asMoney(c)) * 100))).length;
  if (even || role.size || text.includes('\t')) {
    const col = (i: number) => rows.map((r) => r[i] ?? '').filter(Boolean), most = (xs: string[], f: (c: string) => unknown) => xs.length > 0 && xs.filter(f).length >= xs.length * 0.8;
    const left = () => Array.from({ length: wide }, (_, i) => i).filter((i) => !role.has(i) && col(i).length > 0);
    if (!taken('date')) { const i = left().find((k) => most(col(k), asDate)); if (i != null) role.set(i, 'date'); }
    if (!taken('amount')) {
      // 纯数字的可能是凭证号：看哪一列的数和单据金额对得上；都对不上的，有小数的才当金额
      const xs = left().filter((k) => most(col(k), asMoney)).map((k) => ({ k, n: hits(col(k)), dot: col(k).some((c) => /\.\d/.test(c)) })).sort((a, b) => b.n - a.n || Number(b.dot) - Number(a.dot));
      const others = left().some((k) => !xs.some((x) => x.k === k) && !most(col(k), (c) => /[\u4e00-\u9fa5]{2}/.test(c)));
      if (xs[0] && (xs[0].n > 0 || xs[0].dot || others)) role.set(xs[0].k, 'amount');
    }
    if (!taken('voucher')) { const i = left().find((k) => most(col(k), (c) => /\d/.test(c) && c.length <= 60 && !/[\u4e00-\u9fa5]{2}/.test(c))); if (i != null) role.set(i, 'voucher'); }
    if (!taken('title')) { const i = left().find((k) => most(col(k), (c) => /[\u4e00-\u9fa5a-z]/i.test(c))); if (i != null) role.set(i, 'title'); }
    const get = (r: string[], want: Role) => { const i = [...role].find(([, x]) => x === want)?.[0]; return i == null ? '' : r[i] ?? ''; };
    return rows.map((r, i) => ({ no: no + i, raw: r.filter(Boolean).join(' '), voucher: get(r, 'voucher').slice(0, 60), amount: asMoney(get(r, 'amount')), date: asDate(get(r, 'date')), title: get(r, 'title') }));
  }
  // 每行列数不一样的，一行一行认
  return rows.map((r, i) => {
    const date = r.find((c) => asDate(c)) ?? '', money = r.filter((c) => c !== date && asMoney(c)), amount = money.find((c) => hits([c])) ?? money.find((c) => /\.\d/.test(c)) ?? (money.length > 1 || r.length > (date ? 2 : 1) ? money[0] : undefined) ?? '';
    const rest = r.filter((c) => c && c !== date && c !== amount), voucher = rest.find((c) => /\d/.test(c)) ?? '';
    return { no: no + i, raw: r.filter(Boolean).join(' '), voucher: voucher.slice(0, 60), amount: asMoney(amount), date: asDate(date), title: rest.filter((c) => c !== voucher).join(' ') };
  });
}

/** 把粘贴的每一行对到单据。rows 按页面上的先后；没有金额的从 from 那一张起按先后对 */
export function matchPaste(lines: PasteLine[], rows: PostRow[], from = 0): { hits: PasteHit[]; misses: PasteMiss[] } {
  const hits: PasteHit[] = [], misses: PasteMiss[] = [], used = new Set<string>();
  const put = (id: string, line: PasteLine, how: PasteHit['how']) => { used.add(id); hits.push({ id, line, how }); };
  const cent = (v: string | number) => Math.round(Number(v) * 100), named = (l: PasteLine, xs: PostRow[]) => (l.title ? xs.filter((r) => r.title === l.title || r.title.includes(l.title) || l.title.includes(r.title)) : []);
  const wait: PasteLine[] = [];
  let next = from;
  for (const l of lines) {
    const free = rows.filter((r) => !used.has(r.id));
    if (!l.amount) {
      const by = named(l, free);
      if (by.length === 1) { put(by[0].id, l, 'title'); continue; }
      if (!l.voucher && !l.date) { misses.push({ line: l, why: 'none' }); continue; }
      while (next < rows.length && used.has(rows[next].id)) next++;
      if (next < rows.length) put(rows[next++].id, l, 'order'); else misses.push({ line: l, why: 'rest' });
      continue;
    }
    const same = rows.filter((r) => cent(r.amount) === cent(l.amount)), by = named(l, same.length ? same : rows).filter((r) => !used.has(r.id));
    if (same.length === 1 && !used.has(same[0].id)) put(same[0].id, l, 'amount');
    else if (by.length === 1) put(by[0].id, l, 'title');
    else wait.push(l);
  }
  // 金额相同的有几张、粘贴里也正好有这么多行的，按先后对；多了少了的留给人选
  for (const l of wait) {
    const free = rows.filter((r) => !used.has(r.id) && cent(r.amount) === cent(l.amount)), n = wait.filter((x) => cent(x.amount) === cent(l.amount) && !hits.some((h) => h.line === x)).length;
    if (free.length > 0 && free.length === n) put(free[0].id, l, 'same'); else misses.push({ line: l, why: free.length ? 'many' : 'none' });
  }
  return { hits, misses };
}
