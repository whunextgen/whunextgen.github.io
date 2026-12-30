import type { ReactNode } from 'react';
import { useViews, type Me } from './api';
import { can } from './base';
import { Button, Card, Empty, Foot, Group, ListRow, Loading, PageHeader, SectionHead, Stats } from './native/kit';
import { NextIcon, OpenIcon } from './native/icons';
import type { NavGroup } from './nav';
import { t } from './i18n';

// 系统总览（#/s-system）：反馈、智能体接入。中心、研究、人事、财务的总览在 native/overview 和 native/finance/Overview。
// 页尾由 GroupPages 列出本组全部页的入口（边栏上的项和只在这里列的页），按权限显示。

export function GroupPages({ group }: { group: NavGroup }) {
  const pages = [...group.pages, ...group.more].filter(([to]) => to !== group.home);
  if (pages.length === 0) return null;
  return (
    <section className="mt-8" aria-label={t('本组的页')}>
      <SectionHead note={t('「{label}」一组的全部页面；边栏上没有的也从这里进', { label: group.label })}>{t('本组的页')}</SectionHead>
      <div className="flex flex-wrap gap-2">{pages.map(([to, label]) => <Button key={to} href={`#${to}`}>{label}</Button>)}</div>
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
        ...(seesPeople ? [{ label: t('待人事确认的档案'), value: pending, sub: t('已用飞书登录、还没有档案') }] : []),
        { label: canReply ? t('待我回复的反馈') : t('我提的反馈，还没有回复'), value: open.length, sub: t('我提的反馈共 {n} 条', { n: all.filter((r) => r.mine).length }) }]} />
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
