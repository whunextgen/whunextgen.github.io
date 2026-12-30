import type { ReactNode } from 'react';
import { useViews, type Me, type Task } from './api';
import { can, day, today } from './base';
import { Button, Card, Empty, Foot, Group, ListRow, Loading, PageHeader, SectionHead, Stats, Status, toneOf } from './native/kit';
import { NextIcon, OpenIcon } from './native/icons';
import { bjAt, bjDay, type Session } from './schedule';
import { taskDue } from './pages/Tasks';
import type { NavGroup } from './nav';
import { t, tn } from './i18n';

// 纵览页：边栏每组的标题点进来的页。中心、系统两组的纵览在这里；我的、研究、财务、人事的纵览是各自原有的汇总页。
// 每个纵览页的页尾由 GroupPages 列出本组全部页的入口（边栏上的项和只在这里列的页），按权限显示。

export function GroupPages({ group }: { group: NavGroup }) {
  const pages = [...group.pages, ...group.more].filter(([to]) => to !== group.home);
  if (pages.length === 0) return null;
  return (
    <section className="mt-8" aria-label={t('本组的页')}>
      <SectionHead note={t('「{label}」一组的全部页面；边栏上没有的也从这里进', { label: group.label })}>{t('本组的页')}</SectionHead>
      <Group>{pages.map(([to, label]) => <ListRow key={to} title={label} href={`#${to}`} />)}</Group>
    </section>
  );
}

const Box = ({ title, href, go, children }: { title: string; href: string; go: string; children: ReactNode }) => (
  <section className="min-w-0">
    <SectionHead>{title}</SectionHead>
    {children}
    <Button size="sm" kind="quiet" className="mt-2 text-brand" href={href}>{go}<NextIcon aria-hidden className="size-4" /></Button>
  </section>
);

// 本周（北京时间周一到周日）
const weekOf = (d: string) => {
  const x = new Date(`${d}T00:00:00Z`), mon = new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * 864e5);
  return [mon.toISOString().slice(0, 10), new Date(mon.getTime() + 6 * 864e5).toISOString().slice(0, 10)];
};
const SESSION_KIND: Record<Session['kind'], string> = { council: t('联席会议'), seminar: t('研讨会'), lecture: t('周日讲座'), finance: t('财务人事会议'), training: t('训练课程') };
const REVIEW: Record<string, string> = { open: t('审阅中'), voting: t('待中心负责人决定'), leave_pending: t('待中心负责人决定'), done: t('已办结') };
interface Review { term: string; status: string; mine: boolean }
interface Admission { status: string }

// ---------- 中心纵览：本周的会、在办的任务、考核进度 ----------
export function CenterOverview(_: { me: Me }) {
  const { data, error } = useViews<{ ss: Session[]; tasks: Task[]; rev: Review[]; adm: Admission[] }>(
    { ss: ['meeting_session'], tasks: ['task', { status: 'open' }], rev: ['term_review'], adm: ['admission'] });
  if (!data) return <Loading error={error} />;
  const now = today(), [mon, sun] = weekOf(now);
  const when = (s: Session) => (s.starts_at ? bjDay(s.starts_at) : s.held_on.slice(0, 10));
  const week = data.ss.filter((s) => s.status !== 'cancelled' && when(s) >= mon && when(s) <= sun)
    .sort((a, b) => (a.starts_at ?? a.held_on).localeCompare(b.starts_at ?? b.held_on));
  const next = week.find((s) => s.status === 'scheduled' || s.status === 'open');
  const tasks = [...data.tasks].sort((a, b) => Number(b.mine) - Number(a.mine) || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const mine = tasks.filter((x) => x.mine), late = tasks.filter((x) => taskDue(x, now)[1] === 'bad');
  const term = data.rev.map((r) => r.term).sort().pop();
  const rev = data.rev.filter((r) => r.term === term);
  const done = rev.filter((r) => r.status === 'done').length;
  const admOpen = data.adm.filter((a) => ['pending', 'voting', 'recommended'].includes(a.status)).length;
  return (
    <div>
      <PageHeader title={t('中心纵览')} description={t('本周的会、在办的任务、学期考核。点各块下方的链接进入对应的页。')} />
      <Stats className="mb-6" items={[
        { label: t('本周的会'), value: t('{n} 场', { n: week.length }), sub: next ? `${bjAt(next.starts_at, next.held_on)} · ${SESSION_KIND[next.kind]}` : t('本周没有待开的会') },
        { label: t('在办的任务'), value: <span className={late.length ? 'text-bad' : undefined}>{t('{n} 件', { n: tasks.length })}</span>, sub: t('指派给本人 {0} 件 · 逾期 {1} 件', { 0: mine.length, 1: late.length }) },
        { label: t('考核进度'), value: rev.length ? `${done} / ${rev.length}` : '—', sub: term ? t('{term} 学期已办结 · 加入申请在办 {0} 份', { term, 0: admOpen }) : t('加入申请在办 {0} 份', { 0: admOpen }) }]} />
      <div className="grid gap-8 lg:grid-cols-2">
        <Box title={t('本周的会')} href="#/iterate" go={t('迭代')}>
          {week.length === 0 ? <Empty>{tn('本周（{0} 至 {1}）没有排期的会。', { 0: day(mon), 1: day(sun) })}</Empty> : <Group>{week.map((s) => <ListRow key={s.id} title={s.kind === 'seminar' ? s.seminar_name ?? s.label : SESSION_KIND[s.kind]} sub={<>{bjAt(s.starts_at, s.held_on)}{s.theme && ` · ${s.theme}`}</>}
            value={s.status === 'done' ? <Status tone="done">{t('已开')}</Status> : undefined}>{s.status === 'open' && s.event_id ? <Button size="sm" href={`#/live/${s.event_id}`}>{t('进入现场')}</Button> : null}</ListRow>)}</Group>}
          <Foot>{tn('研讨会和讲座的排期在「{0}」。', { 0: <a href="#/iterate">{t('迭代')}</a> })}</Foot>
        </Box>
        <Box title={t('在办的任务')} href="#/tasks" go={t('任务')}>
          {tasks.length === 0 ? <Empty>{t('没有在办的任务。')}</Empty> : <Group>{tasks.slice(0, 6).map((x) => { const [txt, tone] = taskDue(x, now); return <ListRow key={x.id} href={`#/tasks/${x.id}`} title={x.title}
            sub={<>{x.mine ? t('办理人：本人') : t('办理人：{0}', { 0: x.assignee_name ?? '—' })}{x.steps > 0 ? ` · ${x.steps_done} / ${x.steps}` : ''}</>} value={<Status tone={toneOf(tone)}>{txt}</Status>} />; })}</Group>}
          {tasks.length > 6 && <Foot>{t('另有 {n} 件，在任务页查看。', { n: tasks.length - 6 })}</Foot>}
        </Box>
        <Box title={t('考核进度')} href="#/members" go={t('考核')}>
          {rev.length === 0 ? <Empty>{t('本学期还没有发起考核，或本人看不到。')}</Empty> : <Group>
            {Object.entries(REVIEW).map(([k, label]) => { const n = rev.filter((r) => r.status === k).length; return n > 0 && <ListRow key={k} title={label} value={t('{n} 人', { n })} />; })}
            {rev.some((r) => r.mine) && <ListRow title={t('本人')} value={REVIEW[rev.find((r) => r.mine)!.status] ?? ''} />}</Group>}
          {admOpen > 0 && <Foot>{t('加入申请在办 {0} 份。', { 0: admOpen })}</Foot>}
        </Box>
      </div>
    </div>
  );
}

interface Feedback { id: string; seq: number; body: string; mine: boolean; can_reply: boolean; status: string; issue_url: string | null; replies?: { status: string }[] | string | null }
const replyCount = (v: Feedback['replies']) => { const xs = Array.isArray(v) ? v : typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return []; } })() : []; return (xs as { status: string }[]).filter((x) => x.status !== 'failed').length; };

// ---------- 系统纵览：待人事确认的档案、未处理的反馈、智能体接入 ----------
export function SystemOverview({ me }: { me: Me }) {
  const seesPeople = can(me, 'read.people');
  // 人员档案只有看得到档案的人才取
  const spec = (seesPeople ? { fb: ['feedback'], people: ['person'] } : { fb: ['feedback'] }) as { fb: [string]; people: [string] };
  const { data, error } = useViews<{ fb: Feedback[]; people: { status: string }[] }>(spec, String(seesPeople));
  if (!data) return <Loading error={error} />;
  const all = [...data.fb].sort((a, b) => b.seq - a.seq);
  const canReply = all.some((r) => r.can_reply);
  // 未处理：分给本人处理、还没回复的；不负责反馈的，看本人提的、还没有回复的
  const open = all.filter((r) => (canReply ? r.can_reply : r.mine) && r.status !== 'closed' && replyCount(r.replies) === 0);
  const pending = seesPeople ? (data.people ?? []).filter((p) => p.status === 'pending').length : 0;
  return (
    <div>
      <PageHeader title={t('系统纵览')} description={t('人员档案、设置、智能体接入和反馈。')} />
      <Stats className="mb-6" items={[
        ...(seesPeople ? [{ label: t('待人事确认的档案'), value: <span className={pending ? 'text-warn' : undefined}>{pending}</span>, sub: t('已用飞书登录、还没有档案') }] : []),
        { label: canReply ? t('待我回复的反馈') : t('我提的反馈，还没有回复'), value: <span className={open.length && canReply ? 'text-warn' : undefined}>{open.length}</span>, sub: t('我提的反馈共 {n} 条', { n: all.filter((r) => r.mine).length }) }]} />
      <div className="grid gap-8 lg:grid-cols-2">
        {seesPeople && <Box title={t('人员档案')} href="#/people" go={t('人员档案')}>
          {pending === 0 ? <Empty>{t('没有待人事确认的档案。')}</Empty> : <Card className="text-body">{t('{n} 人已用飞书登录、还没有对应的人员档案，账号尚未启用，须在人员档案页确认在岗或并入已有档案。', { n: pending })}</Card>}
        </Box>}
        <Box title={canReply ? t('未处理的反馈') : t('我的反馈')} href="#/feedback" go={t('反馈')}>
          {open.length === 0 ? <Empty>{canReply ? t('没有待回复的反馈。') : t('本人提的反馈都已有回复，或还没有提过。')}</Empty> : <Group>{open.slice(0, 6).map((r) => <ListRow key={r.id} title={r.body.slice(0, 40) + (r.body.length > 40 ? '…' : '')} sub={t('第 {seq} 号', { seq: r.seq })}>{r.issue_url ? <Button size="sm" href={r.issue_url}>{t('议题')}<OpenIcon aria-hidden className="size-4" /></Button> : null}</ListRow>)}</Group>}
          {open.length > 6 && <Foot>{t('另有 {n} 条，在反馈页查看。', { n: open.length - 6 })}</Foot>}
        </Box>
        <Box title={t('智能体接入')} href="#/agent" go={t('智能体接入')}>
          <Card className="text-body">{t('给本人的智能体建一个访问令牌，它就能以本人的身份查数据、办事项；权限和业务检查照常生效，经令牌做的每一次操作都留记录。令牌、接口地址和接口文档都在智能体接入页。')}</Card>
        </Box>
      </div>
    </div>
  );
}
