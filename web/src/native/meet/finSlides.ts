// 财务人事会的幻灯：把议程（api.finmeet 的 agenda_parts）分成一页一个主题，翻页和图用的数都在这里算。行里的 n 是那句话里已经写出来的数（0788）
import type { FinParts, FinSession, Line } from '../../finmeet';
import { bjDate } from '../../bjdate';
import { t } from '../../i18n';
import type { Pos } from './model';

export type Nums = Record<string, number | null | undefined>;
export interface Row extends Omit<Line, 'kind'> { key?: string; kind?: string; year?: number; n?: (Nums & { list?: { name: string; on: string; left: number | null }[] }) | null }
export interface Slide { key: string; title: string; page: number; pages: number; rows: Row[]; all: Row[] }
type Part = 'review' | 'finance' | 'hr' | 'decide';
export const EACH = 8;   // 上次分工、决策与分工：一页列这么多条
const TOPICS: [string, string, Part, string[] | null][] = [
  ['review', t('上次分工的执行情况'), 'review', null],
  ['budget', t('年度预算'), 'finance', ['budget', 'issue']],
  ['account', t('公账收支'), 'finance', ['account', 'sync']],
  ['request', t('支出申请与备用金'), 'finance', ['pending', 'committed', 'at_school', 'returned', 'petty']],
  ['cards', t('经费卡'), 'finance', ['cards', 'expiry', 'settle']],
  ['wait', t('预算待批与资源申领'), 'finance', ['budget_wait', 'resource']],
  ['pay', t('工资、API 与代币'), 'finance', ['salary', 'api']],
  ['people', t('人员变动'), 'hr', ['join', 'exit', 'labor', 'recruit']],
  ['hr', t('人事办理'), 'hr', ['hr_approval', 'hr_reminder', 'review', 'parallel', 'assist']],
  ['decide', t('决策与分工'), 'decide', null],
];
// 议程以后多出来的、上面没列的行，放进那一部分的最后一页，不漏掉
export function finSlides(p: FinParts): Slide[] {
  return TOPICS.flatMap(([k, title, part, keys]) => {
    const mine = (x: Row) => !keys || keys.includes(x.key ?? ''), known = (x: Row) => TOPICS.some((o) => o[2] === part && (!o[3] || o[3].includes(x.key ?? '')));
    const last = [...TOPICS].reverse().find((o) => o[2] === part)![0] === k, all = (p[part] as Row[]).filter((x) => mine(x) || (last && !known(x)));
    const pages = keys ? 1 : Math.max(1, Math.ceil(all.length / EACH));
    return Array.from({ length: pages }, (_, i) => ({ key: `fin:${k}`, title, page: i + 1, pages, rows: keys ? all : all.slice(i * EACH, (i + 1) * EACH), all }));
  });
}
// 停在第几页：0 是签到页。会中条数变少、那一页没有了的，停在这个主题的最后一页
export function finAt(xs: Slide[], pos: Pos): number {
  const same = xs.map((x, i) => [x, i] as const).filter(([x]) => x.key === pos.key);
  return same.length ? same[Math.min(Math.max(1, pos.page ?? 1), same.length) - 1][1] + 1 : 0;
}
export const finPos = (xs: Slide[], i: number): Pos => (i <= 0 || !xs[i - 1] ? { key: 'signin' } : { key: xs[i - 1].key, page: xs[i - 1].page });

export const numsOf = (rows: Row[], key: string): Nums => rows.find((x) => x.key === key)?.n ?? {};
export interface BarRow { label: string; value: number; note?: string }
// 是 0 的不画（文字里写着），剩下不到两条的不成图
const some = (xs: BarRow[]) => { const on = xs.filter((x) => x.value > 0); return on.length > 1 ? on : []; };
export function finBars(slide: Slide): BarRow[] {
  const n = (k: string) => numsOf(slide.all, k), of = (label: string, v: number | null | undefined): BarRow => ({ label, value: Number(v ?? 0) });
  const sum = (label: string, k: string): BarRow => ({ label, value: Number(n(k).sum ?? 0), note: t('{0} 笔', { 0: Number(n(k).n ?? 0) }) });
  switch (slide.key) {
    case 'fin:request': return some([sum(t('待审批'), 'pending'), sum(t('待付款'), 'committed'), sum(t('待报销'), 'at_school'), sum(t('被退回'), 'returned'), sum(t('备用金未结清'), 'petty')]);
    case 'fin:cards': return some((slide.all.find((x) => x.key === 'expiry')?.n?.list ?? []).slice(0, EACH).map((c) => ({ label: c.name, value: Number(c.left ?? 0), note: t('{0} 截止', { 0: c.on.slice(5, 10) }) })));
    case 'fin:wait': { const b = n('budget_wait'), r = n('resource'); return some([of(t('预算调剂'), b.shift), of(t('上限申请'), b.cap), of(t('驳回行的调整'), b.line), of(t('核定数调整'), b.fixed), of(t('季度复盘'), b.report), of(t('经费卡预算变更'), b.card), of(t('资源待批准'), r.review), of(t('资源待分发'), r.give)]); }
    case 'fin:pay': return some([of(t('API 充值'), n('api').api), of(t('代币兑换'), n('api').coin)]);
    case 'fin:people': { const j = n('join'), e = n('exit'), r = n('recruit'); return some([of(t('新成员'), j.new), of(t('入职未办完'), j.doing), of(t('待确认的新登录'), j.login), of(t('离职在办'), e.leaving), of(t('本月劳务'), n('labor').n), of(t('待排面试'), r.slot), of(t('面试在办'), r.interview)]); }
    case 'fin:hr': { const m = n('hr_reminder'), r = n('review'); return some([of(t('人事审批'), n('hr_approval').n), of(t('14 天内到期'), m.soon), of(t('已过期没办'), m.late), of(t('学期考核'), r.term), of(t('级别考核'), r.level), of(t('加入申请'), r.join), of(t('平行投稿报备'), n('parallel').n)]); }
    default: return [];
  }
}
// 按金额画的页；其余按人数、件数
export const isMoney = (key: string) => ['fin:request', 'fin:cards', 'fin:pay'].includes(key);

// 公账的走势：各场会自己那一期的到账和入账支出，就是当时议程上写的数。只看到这一场为止，最多 8 期
export function finTrend(ss: Pick<FinSession, 'id' | 'held_on' | 'starts_at' | 'event_id' | 'agenda_parts'>[], cur: string) {
  const at = (s: (typeof ss)[number]) => s.starts_at ?? s.held_on, me = ss.find((s) => s.id === cur);
  if (!me) return [];
  return ss.filter((s) => s.agenda_parts && (s.id === cur || (s.event_id && at(s) < at(me)))).sort((a, b) => at(a).localeCompare(at(b))).slice(-8)
    .map((s) => { const n = numsOf(s.agenda_parts!.finance as Row[], 'account'), d = bjDate(at(s)); return { id: s.id, label: `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`, in: Number(n.in ?? 0), out: Number(n.out ?? 0) }; });
}
// 柱顶的短写法：一万以上写「万」（英文写 K）
export const short = (v: number, en = false) => (en ? (v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : String(Math.round(v))) : v >= 10000 ? `${+(v / 10000).toFixed(1)} 万` : String(Math.round(v)));
