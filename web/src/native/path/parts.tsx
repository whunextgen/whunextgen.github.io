// 成长主线的两段（12-23 定）：平时要求（每两周）和晋升成果。成长主线页和「我的」共用。口径全在库里：api.path_routine、api.path_ready。
import { day } from '../../ui';
import { t } from '../../i18n';
import { CheckCircle } from '../kit';
import { Group, GroupNone, GroupRow } from '../group';

export interface Routine { person_id: string; mine: boolean; period_start: string; period_end: string; current: boolean; seminar_ok: boolean | null; lecture_ok: boolean | null; question_ok: boolean | null; unit_ok: boolean | null; done: boolean }
export interface Ready { person_id: string; mine: boolean; kind: 'ra' | 'researcher' | 'rising_star' | 'pi'; kind_label: string; periods_need: number; missing: string[]; can_apply: boolean; open_id: string | null }

export const md = (d: string) => day(d).slice(5);
export const span = (r: Routine) => t('{0} 至 {1}', { 0: md(r.period_start), 1: md(r.period_end) });
export const newest = (rows: Routine[]) => [...rows].sort((a, b) => b.period_start.localeCompare(a.period_start));
export const itemsOf = (r: Routine): [string, boolean | null][] => {
  const out: [string, boolean | null][] = [[t('参加研讨会'), r.seminar_ok], [t('参加讲座'), r.lecture_ok], [t('提出质疑或提问'), r.question_ok]];
  if (r.unit_ok != null) out.push([t('稿件修订和研讨会汇报'), r.unit_ok]);
  return out;
};
export const lacks = (r: Routine) => itemsOf(r).filter(([, v]) => v === false).map(([n]) => n);

// 本期：一行一项，勾选圈只表示做没做到
export function RoutineNow({ r }: { r?: Routine }) {
  if (!r) return <Group><GroupNone>{t('这一级没有每两周的要求。')}</GroupNone></Group>;
  return <Group>{itemsOf(r).map(([label, v]) => <GroupRow key={label}>
    {v == null ? <span aria-hidden className="size-5 shrink-0" /> : <CheckCircle checked={v} label={label} />}
    <span className="min-w-0 flex-1">{label}</span>
    <span className="shrink-0 text-sub text-muted-foreground">{v == null ? t('本期还没有开') : v ? t('已做到') : t('还没有')}</span>
  </GroupRow>)}</Group>;
}
