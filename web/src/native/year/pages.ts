// 年终报告的数据和分屏（写法见 docs/year-report.md）。一屏一个对象，按顺序：封面、本人的各屏、中心的一年、研究地图、信。
// 没有内容的屏不出现，数是 0 的一项不列。本人那一份写明 lang: 'en' 的，屏名和中心的部分用英文，没有英文版的用中文
import { t } from '../../i18n';
import { YEAR_EN } from './words';

export interface Item { n: string | number; u?: string; t: string }
export type Screen =
  | { k: 'came' | 'wrote' | 'did'; items?: Item[]; text?: string | null; foot?: string | null }
  | { k: 'projects'; title?: string | null; n: number | string; u?: string; groups?: { t: string; xs?: string[]; strong?: boolean }[]; foot?: string | null }
  | { k: 'question'; title?: string | null; big?: string[]; ps?: string[] }
  | { k: 'dates'; rows?: [string, string][] }
  | { k: 'mates'; names?: string[]; text?: string | null };
export interface Mine { name?: string; lang?: 'zh' | 'en'; joined?: string | null; joined_in?: 'feishu' | 'center'; day?: number | null; screens?: Screen[]; mine?: string[] }
export interface MapData { title?: string[]; groups?: { t: string; q?: string; xs?: [string, number][] }[]; next?: string[] }
interface CenterPart { items?: Item[]; map?: MapData }
export type CenterData = CenterPart & { en?: CenterPart };
export type Para = string | { h: string };
interface LetterPart { ps?: Para[]; name?: string; date?: string }
export type Letter = LetterPart & { sign?: string; en?: LetterPart };

// api.year_report_entry、api.year_report、api.year_report_admin 的行。open 为否的只有中心负责人自己有：还没有开放，是预览
export interface EntryRow { year: number; open: boolean; agreed: boolean }
export interface ReportRow { year: number; name: string; data: Mine; center: CenterData; letter: Letter | null; letter_ready: boolean; open: boolean }
export interface AdminRow { year: number; opened_at: string | null; closes_on: string | null; has_letter: boolean; letter_ready: boolean; reports: number; agreed: number }

export type PageData =
  | { kind: 'cover'; year: number; name: string; joined: string | null; feishu: boolean; day: number | null }
  | { kind: 'items'; items: Item[]; text?: string | null }
  | { kind: 'projects'; n: string; u?: string; groups: { t: string; xs: string[]; strong: boolean }[] }
  | { kind: 'question'; big: string[]; ps: string[] }
  | { kind: 'dates'; rows: [string, string][] }
  | { kind: 'mates'; names: string[] }
  | { kind: 'map'; heads: string[]; groups: { t: string; q?: string; xs: { t: string; n: number; mine: boolean }[] }[]; next: string[]; mine: boolean }
  | { kind: 'letter'; ps: Para[]; sign: string | null; name: string; date: string };
export type YearPage = PageData & { key: string; title: string; foot?: string | null };

/** 屏名这一类固定的字：本人那一份是英文的用英文，否则跟界面语言。占位照原样留着 */
export const word = (en: boolean, key: string) => (en ? YEAR_EN[key] ?? key : t(key));
const put = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => v[k] ?? m);

const some = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';
const zero = (n: unknown) => n == null || /^\s*(0+(\.0+)?)?\s*$/.test(String(n));
const items = (xs?: Item[]) => (xs ?? []).filter((x) => !zero(x.n));
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const TITLE = { came: '你来过', wrote: '你写过', did: '你还做过', projects: '你的项目', question: '你在想的问题', dates: '你的几个日子', mates: '和你一起做研究的人' } as const;

function page(s: Screen): (PageData & { foot?: string | null }) | null {
  switch (s.k) {
    case 'came': case 'wrote': case 'did': { const xs = items(s.items); return xs.length || some(s.text) ? { kind: 'items', items: xs, text: s.text, foot: s.foot } : null; }
    case 'projects': return zero(s.n) ? null : { kind: 'projects', n: String(s.n), u: s.u, groups: (s.groups ?? []).map((g) => ({ t: g.t, xs: g.xs ?? [], strong: !!g.strong })), foot: s.foot };
    case 'question': { const big = (s.big ?? []).filter(some), ps = (s.ps ?? []).filter(some); return big.length || ps.length ? { kind: 'question', big, ps } : null; }
    case 'dates': return s.rows?.length ? { kind: 'dates', rows: s.rows } : null;
    case 'mates': return s.names?.length ? { kind: 'mates', names: s.names, foot: s.text } : null;
    default: return null;   // 库里有、页面还不认得的一种：不显示，不出错
  }
}

export function yearPages(r: ReportRow): YearPage[] {
  const d = r.data, en = d.lang === 'en', w = (k: string) => word(en, k);
  const out: YearPage[] = [{ key: 'cover', title: w('年终报告'), kind: 'cover', year: r.year, name: d.name || r.name, joined: d.joined ?? null, feishu: d.joined_in !== 'center', day: d.day ?? null }];
  (d.screens ?? []).forEach((s, i) => { const p = page(s); if (p) out.push({ ...p, key: `${s.k}-${i}`, title: ((s.k === 'question' || s.k === 'projects') && s.title) || w(TITLE[s.k]) }); });

  const c = r.center ?? {}, all = items((en && c.en?.items) || c.items);
  if (all.length) out.push({ key: 'center', title: w('同一年里的中心'), kind: 'items', items: all });
  const zh = c.map, map = (en && c.en?.map) || zh;
  if (map?.groups?.length) {
    // mine 写中文名、英文名都认
    const mine = new Set(d.mine ?? []), named = (i: number, j: number, name: string) => mine.has(name) || mine.has(zh?.groups?.[i]?.xs?.[j]?.[0] ?? name);
    const groups = map.groups.map((g, i) => ({ t: g.t, q: g.q, xs: (g.xs ?? []).map(([name, n], j) => ({ t: name, n, mine: named(i, j, name) })) }));
    out.push({ key: 'map', title: w('我们在研究什么'), kind: 'map', heads: (map.title ?? []).filter(some), groups, next: (map.next ?? []).filter(some), mine: groups.some((g) => g.xs.some((x) => x.mine)) });
  }
  const l = r.letter, part = en && l?.en?.ps?.length ? l.en : l;
  if (l && part?.ps?.length) {
    const name = part.name || l.name || '';
    out.push({ key: 'letter', title: name ? put(w('{0}的信'), { 0: name }) : w('一封信'), kind: 'letter', ps: part.ps, sign: l.sign && PNG.test(l.sign) ? l.sign : null, name, date: part.date || l.date || '' });
  }
  return out;
}

/** 2025-03-09 → 2025 年 3 月 9 日；英文写 March 9, 2025 */
export function longDate(en: boolean, d: string) {
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return put(word(en, '{y} 年 {m} 月 {d} 日'), { y: String(y), m: String(m), d: String(day), mon: new Date(Date.UTC(2000, m - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }) });
}

/** 滚轮一次只翻一屏：惯性没停的时候不接着翻；要从这一屏的头或尾开始滚才翻。返回 1、-1 或 0 */
const REST = 180, HOLD = 600;   // 停多久算一次停下；翻过一屏后至少隔多久
export interface Wheel { at: number; flip: number; from: boolean; size: number }
export function wheelStep(s: Wheel, dy: number, edge: boolean, now: number): number {
  const size = Math.abs(dy), again = size > s.size * 2 && size > 30 && now - s.flip > HOLD;   // 惯性没停又用力划了一下，也算新的一次
  if (now - s.at > REST || again) s.from = edge;
  s.at = now; s.size = size;
  if (!s.from || !edge || size < 4 || now - s.flip < HOLD) return 0;
  s.flip = now; s.from = false;
  return Math.sign(dy);
}
