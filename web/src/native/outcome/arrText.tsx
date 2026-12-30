// 投稿申请的字：类型、走到第几步、日期、要核对的问题。投稿池、申请页、申请表、研究单元页共用同一句话
import { day } from '../../base';
import { t } from '../../i18n';
import { bjAt } from '../../mainTask';
import type { RoundStage } from '../../api';
import type { ArrCycle, ReviewerMode } from '../../arr';
import type { Author } from './applyCore';

export interface Issue { code: string; block: boolean; what?: string[]; who?: string; n?: number; cap?: number; prev?: string; venue?: string; score?: number | null }
export interface ArrReg { id: string; cycle: string; current: boolean; project_id: string | null; unit_code: string | null; unit_name: string | null; contact: string | null; title: string; track: string | null; authors: Author[]; tracked_names: string | null;
  resub: boolean | null; prev_id: string | null; prev_cycle: string | null; prev_score: string | null; prev_none: boolean; prev_mean: string | null; keep_reviewers: boolean | null; keep_ac: boolean | null; issues: Issue[];
  status: 'pending' | 'approved' | 'returned' | 'moved' | 'withdrawn' | 'expired'; suggest_venue: string | null; decide_note: string | null; decided_by_name: string | null; decided_at: string | null;
  submission_id: string | null; submission_title: string | null; created_by_name: string | null; created_at: string; can_edit: boolean; can_decide: boolean; can_assign: boolean; can_link: boolean;
  claim_id: string | null; sponsor_id: string | null; sponsor_name: string | null; sponsor_tracks: string | null;
  declined: { name: string; note: string | null }[] | null; earlier: { user_id: string; name: string } | null; steps: Steps;
  pool_title: string; venue: string; live: boolean; from_id: string | null; from_title: string | null; moved_to: string | null; moved_title: string | null; transfer_pool: string | null; reviewer_mode: ReviewerMode; reviewers: { person_id?: string; user_id?: string; name: string; left?: number }[] | null;
  reviewer: { person_id?: string; name: string; n?: number; cap: number } | null; can_reviewer: boolean;
  stage: RoundStage | null; stage_name: string | null; can_send: boolean }
export type StepState = 'decide' | 'fix' | 'sponsor' | 'number' | 'todo' | 'changed' | 'checking' | 'check_fix' | 'done' | 'closed';
export interface Steps { step: number | null; state: StepState; flow: number[]; number: number | null; link: string | null; can_number: boolean; can_check: boolean; can_judge: boolean;
  check: { status: 'pending' | 'passed' | 'returned'; items: string[]; submitted_by: string | null; submitted_at: string; decided_by: string | null; decided_at: string | null; note: string | null } | null }
export interface Prev { project_id: string; submission_id: string; title: string; cycle: string; status: string; ac_overall: string | null; mean_overall: string | null; keep_reviewers: boolean | null; keep_ac: boolean | null }
export interface Person { id: string; name: string; rank_label: string }

export const ST: Record<ArrReg['status'], string> = { pending: t('待决定'), approved: t('已通过'), returned: t('已退回，待修改'), moved: t('已换会'), withdrawn: t('已撤回'), expired: t('已结束') };
// 走到第几步：谁看都是这一句。没有的步骤不数
export const isAuthor = (m: ReviewerMode) => m === 'author', revName = (m: ReviewerMode) => (isAuthor(m) ? t('互审人') : t('担保人'));
export const stepName = (n: number, m: ReviewerMode) => [t('允许投稿'), isAuthor(m) ? t('填互审人') : t('定担保人'), t('OpenReview 取号'), t('投前检查')][n - 1];
export const STATE: Record<StepState, string> = { decide: t('等中心决定'), fix: t('已退回，待修改'), sponsor: t('等中心分配'), number: t('等申请人填编号'), todo: t('等申请人提交'), changed: t('稿件信息改过，要重新提交'), checking: t('等中心负责人看'), check_fix: t('已退回，改好再提交'), done: t('已通过'), closed: '' };
// 从别的池子转来、还有几项没填的，等的是申请人
export const stateOf = (r: ArrReg) => (r.steps.state === 'decide' && r.issues.some((x) => x.code === 'missing') ? t('等申请人补齐') : r.steps.state === 'sponsor' && isAuthor(r.reviewer_mode) ? t('等申请人填') : STATE[r.steps.state]);
// 互审人是谁；看得到整个池子的人还看得到他一共填了几篇
export const reviewerText = (r: ArrReg) => (!r.reviewer ? null : r.reviewer.n == null ? r.reviewer.name : t('{0} · 共 {1} 篇，最多 {2} 篇', { 0: r.reviewer.name, 1: r.reviewer.n, 2: r.reviewer.cap }));
export const needReviewer = (r: ArrReg) => isAuthor(r.reviewer_mode) && !r.issues.some((x) => x.code === 'none_elig') && r.authors.some((a) => a.eligible);
export const stepLine = (r: ArrReg) => { const s = r.steps; return s.step == null ? (r.moved_title ? t('已转到 {0}', { 0: r.moved_title }) : ST[r.status]) : s.state === 'done' ? (s.flow.length === 4 ? t('四步都已办完') : t('{0} 步都已办完', { 0: s.flow.length })) : t('第 {0} 步 {1}：{2}', { 0: s.flow.indexOf(s.step) + 1, 1: stepName(s.step, r.reviewer_mode), 2: stateOf(r) }); };
// 成员看到的一句：和研究单元页头同一个词；中心以外的投稿没有研究单元，写走到第几步
export const regState = (r: ArrReg) => (!r.project_id ? stepLine(r) : r.stage_name ? t(r.stage_name) : r.status === 'approved' && r.submission_id ? t('已投出') : stepLine(r));
export const stepSub = (r: ArrReg, rest: (string | null | false | undefined)[]) => <><span className="block text-foreground/80">{stepLine(r)}</span>{rest.filter(Boolean).join(' · ')}</>;
export const num = (v: string | number | null | undefined) => (v == null ? '—' : String(Number(v)));
export const ym = (v: string | null | undefined) => (v ?? '').slice(0, 7);
export const at = (id: string) => `/outcome/arr/${id}`, poolAt = (name: string) => `/outcome/arr/p/${encodeURIComponent(name)}`;
export const rule = (c: ArrCycle) => t('不论挂谁的名字，投 {0} 都要先在这里申请，没申请的不能投。', { 0: c.venue });
export const aoe = (v: string) => { const d = new Date(new Date(v).getTime() - 12 * 3600e3).toISOString(); return `${d.slice(5, 10)} ${d.slice(11, 16)}`; };
export const due = (v: string, tz: ArrCycle['tz'], what: string) => (tz === 'AoE' ? t('AoE {0} {1}（北京时间 {2}）', { 0: aoe(v), 1: what, 2: bjAt(v) }) : t('北京时间 {0} {1}', { 0: bjAt(v), 1: what }));
export const arrDue = (c: ArrCycle) => (c.deadline ? due(c.deadline, c.tz, t('截稿')) : t('截稿时间未填'));
export const poolDates = (c: ArrCycle) => <>{c.abstract_at && <>{due(c.abstract_at, c.tz, t('摘要截止'))}{t('，')}</>}{arrDue(c)}{c.closes_on && t('，申请到 {0} 为止', { 0: day(c.closes_on) })}{c.closed && t('，已截止')}</>;
// 列表里一行写得下的：只写北京时间
export const shortDates = (c: ArrCycle) => (!c.deadline ? t('截稿时间未填') : [c.abstract_at && t('摘要 {0}', { 0: bjAt(c.abstract_at) }), t('截稿 {0}', { 0: bjAt(c.deadline) }), c.closed ? t('申请已截止') : c.closes_on && t('申请到 {0}', { 0: day(c.closes_on).slice(5) })].filter(Boolean).join(' · '));
// 能转进去的池子：还能办、没截稿
export const opened = (c: ArrCycle) => c.live && !!c.deadline && new Date(c.deadline).getTime() > Date.now();
// track 这一项各会叫法不同：ICML 是投稿类型，ARR 是方向
export const trackName = (venue: string) => (/^ICML/i.test(venue.trim()) ? t('投稿类型') : t('方向'));
export const MISS: Record<string, string> = { track: t('方向'), resub: t('是不是重投'), eligible: t('作者有没有审稿资格') };

export const needElig = (venue: string) => t('{0} 的投稿要有至少一位合格作者，由这位作者担任互审人', { 0: venue });
export const issueText = (x: Issue): string => {
  switch (x.code) {
    case 'score1': return t('以前的版本主审分是 1 分，按 ARR 规定不能再投');
    case 'score15': return t('上一版（{0}）主审分是 1.5 分，按 ARR 规定下一轮不能重投，要再隔一轮', { 0: x.prev ?? '' });
    case 'no_score': return t('上一轮的主审分还没出，出来以后再核对能不能重投');
    case 'prev_withdrawn': return t('上一轮撤过稿。截稿 48 小时以后才撤的，要隔一轮才能再投，请核对');
    case 'not_resub': return x.score == null ? t('填的是不是重投，但系统里有上一轮（{0}）的投稿。漏写上一版会被直接拒稿，请核对', { 0: x.prev ?? '' }) : t('填的是不是重投，但系统里有上一轮（{0}）的投稿，主审分 {1}。漏写上一版会被直接拒稿，请核对', { 0: x.prev ?? '', 1: num(x.score) });
    case 'cap': return x.n == null ? t('{0}这一轮的篇数已到上限', { 0: x.who ?? '' }) : t('{0}这一轮已通过 {1} 篇，达到上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'cap_tight': return t('{0}这一轮已通过和待决定的共 {1} 篇，超过上限 {2} 篇，要排先后', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'first': return x.n == null ? t('{0}这一轮作为第一作者或共同一作的篇数已到上限', { 0: x.who ?? '' }) : t('{0}这一轮作为第一作者或共同一作已通过 {1} 篇，达到上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'first_tight': return t('{0}这一轮作为第一作者或共同一作的已通过和待决定共 {1} 篇，超过上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'missing': return t('还没填完：{0}', { 0: (x.what ?? []).map((k) => (k === 'track' && x.venue ? trackName(x.venue) : MISS[k] ?? k)).join(t('、')) });
    case 'clash': return t('{0}的审稿资格，和已通过的另一份申请里填的相反，请向本人核对', { 0: x.who ?? '' });
    case 'inelig': return x.n == null ? t('{0}没有审稿资格，这一轮的篇数已到上限', { 0: x.who ?? '' }) : t('{0}没有审稿资格，已通过 {1} 篇，达到上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'inelig_tight': return t('{0}没有审稿资格，已通过和待决定的共 {1} 篇，超过上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'none_elig': return x.block ? needElig(x.venue ?? '') : x.cap ? t('作者都没有审稿资格：不用填互审人，但每位作者最多有 {0} 篇这样的稿子', { 0: x.cap }) : t('作者都没有审稿资格，不用填互审人');
    case 'none': return x.n == null ? t('{0}作者都没有审稿资格的稿子已到上限', { 0: x.who ?? '' }) : t('{0}已有 {1} 篇作者都没有审稿资格的稿子，达到上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'none_tight': return t('{0}有 {1} 篇作者都没有审稿资格的稿子，超过上限 {2} 篇', { 0: x.who ?? '', 1: x.n ?? 0, 2: x.cap ?? 0 });
    case 'serve': return t('{0}署名到 {1} 篇，须担任审稿人', { 0: x.who ?? '', 1: x.n ?? 0 });
    default: return x.code;
  }
};
export const scoreOf = (r: ArrReg) => (!r.resub ? '—' : r.prev_score != null ? num(r.prev_score) : t('还没出'));
export const resubText = (r: ArrReg) => (r.resub == null ? t('还没填') : r.resub ? t('重投，上一轮 {0}', { 0: ym(r.prev_cycle) }) : t('不是重投'));
export const authorText = (r: ArrReg) => r.authors.map((a) => (a.joint ? t('{0}（共同一作）', { 0: a.name }) : a.eligible ? t('{0}（有审稿资格）', { 0: a.name }) : a.name)).join(t('、'));
export const where = (r: ArrReg) => (r.project_id ? r.unit_name ?? '' : t('中心以外'));

