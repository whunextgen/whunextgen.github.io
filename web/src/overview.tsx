import type { ReactNode } from 'react';
import { useViews, type Me, type Task } from './api';
import { Badge, Empty, Loading, Tile, can, day, today } from './ui';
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
    <section className="wb-sec grp-pages" aria-label={t('本组的页')}>
      <h3>{t('本组的页')} <span className="h3sub">{t('「{label}」一组的全部页面；边栏上没有的也从这里进', { label: group.label })}</span></h3>
      <ul>{pages.map(([to, label]) => <li key={to}><a href={`#${to}`}>{label}</a></li>)}</ul>
    </section>
  );
}

const Box = ({ title, href, go, children }: { title: string; href: string; go: string; children: ReactNode }) => (
  <section className="card ov-box">
    <h3>{title}</h3>
    {children}
    <a className="ov-go" href={href}>{go} →</a>
  </section>
);

// 本周（北京时间周一到周日）
const weekOf = (d: string) => {
  const x = new Date(`${d}T00:00:00Z`), mon = new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * 864e5);
  return [mon.toISOString().slice(0, 10), new Date(mon.getTime() + 6 * 864e5).toISOString().slice(0, 10)];
};
const SESSION_KIND: Record<Session['kind'], string> = { council: t('联席会议'), seminar: t('研讨会'), lecture: t('周日讲座'), finance: t('财务人事会议'), training: t('训练课程') };
const REVIEW: Record<string, string> = { open: t('审阅中'), voting: t('联席会议议程中'), leave_pending: t('待中心负责人决定'), done: t('已办结') };
interface Review { term: string; status: string; mine: boolean }
interface Admission { status: string }
interface Course { code: string; name: string; audience_label: string; sessions: number; last_on: string | null; mine_done: boolean }

// ---------- 中心纵览：本周的会、在办的任务、考核进度、课程 ----------
export function CenterOverview(_: { me: Me }) {
  const { data, error } = useViews<{ ss: Session[]; tasks: Task[]; rev: Review[]; adm: Admission[]; courses: Course[] }>(
    { ss: ['meeting_session'], tasks: ['task', { status: 'open' }], rev: ['term_review'], adm: ['admission'], courses: ['course'] });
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
  const recent = [...data.courses].filter((c) => c.last_on).sort((a, b) => (b.last_on ?? '').localeCompare(a.last_on ?? '')).slice(0, 5);
  const coursesDone = data.courses.filter((c) => c.mine_done).length;
  return (
    <div className="wb">
      <div className="top"><h2>{t('中心纵览')}</h2></div>
      <p className="lede">{t('本周的会、在办的任务、学期考核和课程。点各块下方的链接进入对应的页。')}</p>
      <div className="tiles">
        <Tile k={t('本周的会')} v={t('{n} 场', { n: week.length })} f={next ? `${bjAt(next.starts_at, next.held_on)} · ${SESSION_KIND[next.kind]}` : t('本周没有待开的会')} />
        <Tile k={t('在办的任务')} v={t('{n} 件', { n: tasks.length })} tone={late.length ? 'bad' : undefined} f={t('指派给本人 {0} 件 · 逾期 {1} 件', { 0: mine.length, 1: late.length })} />
        <Tile k={t('考核进度')} v={rev.length ? `${done} / ${rev.length}` : '—'} f={term ? t('{term} 学期已办结 · 加入申请在办 {0} 份', { term, 0: admOpen }) : t('加入申请在办 {0} 份', { 0: admOpen })} />
        <Tile k={t('课程')} v={t('{n} 门', { n: data.courses.length })} f={t('本人已完成 {n} 门', { n: coursesDone })} />
      </div>
      <div className="ov-grid">
        <Box title={t('本周的会')} href="#/council" go={t('联席会议')}>
          {week.length === 0 ? <Empty>{tn('本周（{0} 至 {1}）没有排期的会。', { 0: day(mon), 1: day(sun) })}</Empty> : <ul className="ov-list">{week.map((s) => <li key={s.id}>
            <span>{bjAt(s.starts_at, s.held_on)}</span><b>{s.kind === 'seminar' ? s.seminar_name ?? s.label : SESSION_KIND[s.kind]}</b>{s.theme && <span className="sub2">{s.theme}</span>}
            {s.status === 'open' && s.event_id ? <a className="btn sm" href={`#/live/${s.event_id}`}>{t('进入现场')}</a> : s.status === 'done' ? <Badge tone="ok">{t('已开')}</Badge> : null}</li>)}</ul>}
          <p className="hint">{tn('研讨会和讲座的排期在「{0}」。', { 0: <a href="#/iterate">{t('迭代')}</a> })}</p>
        </Box>
        <Box title={t('在办的任务')} href="#/tasks" go={t('任务')}>
          {tasks.length === 0 ? <Empty>{t('没有在办的任务。')}</Empty> : <ul className="ov-list">{tasks.slice(0, 6).map((x) => { const [txt, tone] = taskDue(x, now); return <li key={x.id}>
            <a href={`#/tasks/${x.id}`}>{x.title}</a><span className="sub2">{x.mine ? t('办理人：本人') : t('办理人：{0}', { 0: x.assignee_name ?? '—' })}{x.steps > 0 ? ` · ${x.steps_done} / ${x.steps}` : ''}</span><Badge tone={tone}>{txt}</Badge></li>; })}</ul>}
          {tasks.length > 6 && <p className="hint">{t('另有 {n} 件，在任务页查看。', { n: tasks.length - 6 })}</p>}
        </Box>
        <Box title={t('考核进度')} href="#/members" go={t('考核')}>
          {rev.length === 0 ? <Empty>{t('本学期还没有发起考核，或本人看不到。')}</Empty> : <ul className="ov-list">
            {Object.entries(REVIEW).map(([k, label]) => { const n = rev.filter((r) => r.status === k).length; return n > 0 && <li key={k}><span>{label}</span><b>{t('{n} 人', { n })}</b></li>; })}
            {rev.some((r) => r.mine) && <li><span>{t('本人')}</span><b>{REVIEW[rev.find((r) => r.mine)!.status] ?? ''}</b></li>}</ul>}
          {admOpen > 0 && <p className="hint">{t('加入申请在办 {0} 份。', { 0: admOpen })}</p>}
        </Box>
        <Box title={t('课程')} href="#/courses" go={t('课程')}>
          {recent.length === 0 ? <Empty>{t('还没有开过课。')}</Empty> : <ul className="ov-list">{recent.map((c) => <li key={c.code}>
            <span className="mono">{c.code}</span><b>{c.name}</b><span className="sub2">{t('{0} · 最近一次 {1}', { 0: c.audience_label, 1: day(c.last_on) })}</span>{c.mine_done && <Badge tone="ok">{t('已完成')}</Badge>}</li>)}</ul>}
        </Box>
      </div>
    </div>
  );
}

interface Feedback { id: string; seq: number; body: string; mine: boolean; can_reply: boolean; issue_url: string | null; replies?: { status: string }[] | string | null }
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
  const open = all.filter((r) => (canReply ? r.can_reply : r.mine) && replyCount(r.replies) === 0);
  const pending = seesPeople ? (data.people ?? []).filter((p) => p.status === 'pending').length : 0;
  return (
    <div className="wb">
      <div className="top"><h2>{t('系统纵览')}</h2></div>
      <p className="lede">{t('人员档案、设置、智能体接入和反馈。')}</p>
      <div className="tiles">
        {seesPeople && <Tile k={t('待人事确认的档案')} v={pending} tone={pending ? 'warn' : undefined} f={t('已用飞书登录、还没有档案')} />}
        <Tile k={canReply ? t('待我回复的反馈') : t('我提的反馈，还没有回复')} v={open.length} tone={open.length && canReply ? 'warn' : undefined} f={t('我提的反馈共 {n} 条', { n: all.filter((r) => r.mine).length })} />
      </div>
      <div className="ov-grid">
        {seesPeople && <Box title={t('人员档案')} href="#/people" go={t('人员档案')}>
          {pending === 0 ? <Empty>{t('没有待人事确认的档案。')}</Empty> : <p>{t('{n} 人已用飞书登录、还没有对应的人员档案，账号尚未启用，须在人员档案页确认在岗或并入已有档案。', { n: pending })}</p>}
        </Box>}
        <Box title={canReply ? t('未处理的反馈') : t('我的反馈')} href="#/feedback" go={t('反馈')}>
          {open.length === 0 ? <Empty>{canReply ? t('没有待回复的反馈。') : t('本人提的反馈都已有回复，或还没有提过。')}</Empty> : <ul className="ov-list">{open.slice(0, 6).map((r) => <li key={r.id}>
            <span>{t('第 {seq} 号', { seq: r.seq })}</span><b>{r.body.slice(0, 40)}{r.body.length > 40 ? '…' : ''}</b>{r.issue_url ? <a href={r.issue_url} target="_blank" rel="noreferrer">{t('议题')}</a> : <span className="sub2">{t('待转议题')}</span>}</li>)}</ul>}
          {open.length > 6 && <p className="hint">{t('另有 {n} 条，在反馈页查看。', { n: open.length - 6 })}</p>}
        </Box>
        <Box title={t('智能体接入')} href="#/agent" go={t('智能体接入')}>
          <p>{t('给本人的智能体建一个访问令牌，它就能以本人的身份查数据、办事项；权限和业务检查照常生效，经令牌做的每一次操作都留记录。令牌、接口地址和接口文档都在智能体接入页。')}</p>
        </Box>
      </div>
    </div>
  );
}
