// 首页和「我的」用到的几块（原生页面）：签到与自建会议的表单、当日三项的登记表单、本回合日历。
// 数据、接口和文字与改版前的 pages/HomeMore.tsx、live.tsx SignIn 相同。时间一律按北京时间。
import { go as navTo } from '../../bridge';
import type { ReactNode } from 'react';
import { cn } from 'cn';
import { rpc } from '../../api';
import { day, num, today } from '../../ui';
import type { Query } from '../../iterate';
import { SnapshotOpen } from '../../pdfview';
import { bjTime } from '../../schedule';
import { meetingName, type Meeting } from '../../live';
import type { CalMark, TodayMine } from '../../pages/HomeMore';
import { t, tn, LOCALE } from '../../i18n';
import type { Field } from '../kit';

export interface Act { label: string; title: string; hint?: ReactNode; fields: Field[]; ghost?: boolean; ok?: boolean; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
export const n1 = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const addDays = (d: string, k: number) => new Date(Date.parse(`${day(d)}T00:00:00Z`) + k * 864e5).toISOString().slice(0, 10);

// ---------- 签到、自建会议（首页工具栏的主操作和分组按钮；与 live.tsx 的 SignIn 相同） ----------
export const signInAct = (open: Meeting[], todo: Meeting[]): Act => ({ title: todo.length ? t('签到：{0}', { 0: todo.map(meetingName).join(t('、')) }) : t('签到'), label: t('签到'),
  hint: open.length ? t('签到码在会上共享屏幕的第一页（开会的人共享的正则会议现场页）。正在开的会：{0}。', { 0: open.map(meetingName).join(t('、')) }) : t('现在没有正在开的会。'), fields: [{ name: 'code', label: t('四位签到码') }],
  run: (v) => rpc('check_in', { code: v.code }) });
export const selfMeetAct = (): Act => ({ title: t('自建会议'), label: t('开会'), hint: t('自己组织的会也可以在正则上开：有签到码，可以挂飞书或 Zoom 会议自动签到，散会后挂纪要。自建会议只作记录，不计入日常任务。'),
  fields: [{ name: 'title', label: t('题目') }], run: async (v) => { const id = await rpc('open_meeting', { kind: 'other', seminar: null, title: v.title }); navTo(`#/live/${id}`); } });

// ---------- 本回合日历：十四天一条，开始、半程、阶段稿，加上排了的会 ----------
export function RoundStrip({ per, marks }: { per: string; marks: CalMark[] }) {
  const now = today();
  const left = Math.max(0, Math.round((Date.parse(`${addDays(per, 13)}T00:00:00Z`) - Date.parse(`${now}T00:00:00Z`)) / 864e5) + 1);
  const cells = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(per, i), w = new Date(`${d}T00:00:00Z`).getUTCDay();
    const own = i === 0 ? t('开始') : i === 7 ? t('半程') : i === 13 ? t('阶段稿') : '';
    const meets = [...new Set(marks.filter((x) => day(x.held_on) === d).sort((a, b) => (a.starts_at ?? '').localeCompare(b.starts_at ?? '')).map((x) => x.starts_at ? `${x.label} ${bjTime(x.starts_at)}` : x.label))];
    return { d, w, own, meets, past: d < now, me: d === now };
  });
  return (
    <section aria-label={t('本回合日历')} className="rounded-xl bg-card px-3.5 py-3 ring-1 ring-[var(--zz-sep)]">
      <div className="mb-2.5 flex items-baseline gap-2.5">
        <b className="text-[15px] font-semibold">{t('本回合')}</b>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">{day(per).slice(5)} — {addDays(per, 13).slice(5)}</span>
        <em className="ml-auto text-xs font-semibold not-italic text-brand">{t('还剩 {0} 天', { 0: left })}</em>
      </div>
      <ol className="grid grid-cols-7 gap-1 md:gap-1.5">
        {cells.map((c) => (
          <li key={c.d} aria-current={c.me ? 'date' : undefined}
            className={cn('flex min-h-14 min-w-0 flex-col rounded-lg px-1.5 py-1 text-left md:min-h-20 md:px-2 md:py-1.5',
              c.me ? 'bg-foreground text-background' : 'bg-muted', c.past && !c.me && 'opacity-55', (c.own || c.meets.length > 0) && !c.me && 'ring-1 ring-border')}>
            <small className={cn('text-[11px] whitespace-nowrap', c.me ? 'text-background/70' : 'text-muted-foreground')}>{WEEK[c.w]}</small>
            <b className="text-body font-semibold leading-tight tabular-nums md:text-lg">{c.d.slice(8)}</b>
            {c.own && <em className={cn('text-[11px] whitespace-nowrap not-italic', c.me ? 'text-background' : 'text-brand')}>{c.own}</em>}
            {c.meets.length > 0 && <><i aria-hidden className="mt-auto size-1.5 rounded-full bg-current md:hidden" />{c.meets.map((m) => <em key={m} className="hidden text-[11px] leading-snug not-italic md:line-clamp-2">{m}</em>)}</>}
          </li>
        ))}
      </ol>
      {cells.some((c) => c.meets.length > 0 && !c.past) && <ul className="mt-2.5 space-y-1 text-small text-muted-foreground md:hidden">{cells.filter((c) => c.meets.length > 0 && !c.past).map((c) => <li key={c.d}>{c.d.slice(5)} {WEEK[c.w]} · {c.meets.join(t('、'))}</li>)}</ul>}
    </section>
  );
}

// ---------- 当日三项：修订、推进登记表单和审阅提交意见（首页「今天」勾一项就是打开这一项） ----------
// 推进：当日修订时选上队里抽到的那条质疑即算推进，所以和修订是同一张表
export function revisionAct(td: TodayMine | undefined, units: { id: string; name: string }[], queries: Query[], push = false): Act {
  const myQ = queries.filter((q) => q.status === 'open' && q.in_team);
  return { label: t('登记'), title: push ? t('登记推进') : t('登记当日修订'), hint: t('当日第一次修订稿件后登记，记入贞。修订的是哪个研究单元的稿子；推进了队里的某条质疑的，一并选上。'),
    fields: [{ name: 'project', label: t('研究单元'), options: [...units.map((u): [string, string] => [u.id, u.name]), ...myQ.filter((q) => !units.some((u) => u.id === q.project_id)).map((q): [string, string] => [q.project_id, q.project_name])].filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i), value: td?.pick_query_project ?? units[0]?.id ?? '' },
      { name: 'query', label: t('推进的质疑'), options: myQ.map((q): [string, string] => [q.id, `${q.project_name} · ${q.axis_label}：${q.body.slice(0, 30)}`]), required: false, value: td?.pick_query ?? '' },
      { name: 'note', label: t('改了什么'), required: false }],
    run: (v) => rpc('log_revision', { project: v.project, query: v.query || null, note: v.note || null }) };
}
export function reviewActOf(td: TodayMine): Act {
  return { label: t('提交意见'), title: t('审阅：{0} 第 {1} 次阶段稿', { 0: td?.pick_snapshot_project_name ?? '', 1: td?.pick_snapshot_seq ?? '' }),
    hint: <>{tn('打开 {0}，读其中一节并提交意见。负责人采纳的意见记入「利」，可在下一次研讨会上作为质疑提出。', { 0: td?.pick_snapshot ? <SnapshotOpen key="s" className="text-brand underline underline-offset-2" snap={{ id: td.pick_snapshot, link: td.pick_snapshot_link ?? '#', title: td.pick_snapshot_project_name, seq: td.pick_snapshot_seq ?? undefined }} label={t('阶段稿')} /> : t('阶段稿') })}</>,
    fields: [{ name: 'body', label: t('意见'), type: 'area' }], run: (v) => rpc('submit_review', { snapshot: td?.pick_snapshot, body: v.body }) };
}

// ---------- 研究单元任务：设定投稿目标（首页「等你」里的「设定投稿目标」一行） ----------
export const targetAct = (unit: string, name: string, venue: string | null, due: string | null): Act => ({ label: t('保存'), title: t('设定投稿目标：{0}', { 0: name }),
  hint: t('目标会议写简称和年份，如 ACL 2027；投稿截止日按北京时间。两项都填了即算设定，改目标不再另发名义币。截止日之前登记了投稿的另发按期投稿的名义币；过了截止日没投的只记一次未按期，不扣名义币。'),
  fields: [{ name: 'venue', label: t('目标会议'), value: venue ?? '' }, { name: 'due', label: t('投稿截止日'), type: 'date', value: due ? day(due) : '' }],
  run: async (v) => {
    if ((v.venue ?? '').trim() !== (venue ?? '')) await rpc('set_unit_basic', { unit, field: 'target_venue', value: (v.venue ?? '').trim() || null });
    if ((v.due ?? '') !== (due ? day(due) : '')) await rpc('set_unit_basic', { unit, field: 'target_due', value: v.due || null });
  } });
