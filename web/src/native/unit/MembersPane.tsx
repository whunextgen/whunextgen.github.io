// 成员（0714 起只看）：谁在这个研究单元里、什么身份、哪天加入、名下接口额度和池子份额。
// 成员去哪个研究单元由中心负责人在「人员 › 安排」里定，这里不增减；中心负责人另有一个去安排的按钮。
import type { Me, Project, ProjectMember } from '../../api';
import { Scholar, day, num } from '../../ui';
import { LOCALE, t } from '../../i18n';
import type { UnitShare } from '../../token';
import { NameTitle } from '../personTitle';
import { Legacy } from '@/components/legacy';
import { DataTable } from '../table';
import { Blank, Btn, PaneHead } from '../split';

export function MembersPane({ r, me, all, shares }: { r: Project; me: Me; all: ProjectMember[]; shares: UnitShare[] }) {
  const members = all.filter((m) => m.project_id === r.id && !m.left_on).sort((a, b) => Number(b.user_id === r.owner_id) - Number(a.user_id === r.owner_id) || a.joined_on.localeCompare(b.joined_on)), gone = all.filter((m) => m.project_id === r.id && m.left_on);
  const share = (m: ProjectMember) => shares.find((x) => x.project_id === r.id && x.user_id === m.user_id);
  const role = (m: ProjectMember) => [m.user_id === r.owner_id && t('负责人'), m.rank_label, m.user_id === me.id && t('本人'), !m.linked && t('未登录')].filter(Boolean).join(' · ');
  const part = (m: ProjectMember) => { const s = share(m); return s ? `${num(s.coins).toLocaleString(LOCALE)}${s.share ? ` · ${Math.round(num(s.share) * 100)}%` : ''}` : '—'; };
  const toArrange = r.can_roster && <Btn href="#/people?show=none">{t('去安排')}</Btn>;
  return <div>
    <PaneHead title={t('成员')} actions={members.length > 0 && toArrange ? toArrange : undefined} />
    {members.length === 0 ? <Blank action={toArrange}>{t('名单暂无成员。')}</Blank> : <DataTable label={t('成员')} rows={members} id={(m) => m.id} cols={[
      { key: 'name', label: t('姓名'), main: true, cell: (m) => <span className="inline-flex flex-wrap items-baseline gap-x-2">{m.user_name}<NameTitle userId={m.user_id} /><Legacy><Scholar url={m.scholar_url} /></Legacy></span>, sort: (m) => m.user_name },
      { key: 'role', label: t('身份'), wrap: true, cell: role, sort: (m) => m.rank_label }, { key: 'on', label: t('加入'), wide: true, cell: (m) => <>{day(m.joined_on)}{m.added_by_name && <span className="block text-small">{m.added_by_name}</span>}</>, sort: (m) => m.joined_on },
      { key: 'hold', label: t('接口额度'), wide: true, right: true, cell: (m) => (m.holding > 0 ? t('{n} 条', { n: m.holding }) : '—'), sort: (m) => m.holding },
      { key: 'share', label: t('池子份额'), right: true, cell: part, sort: (m) => num(share(m)?.coins ?? 0) },
    ]} phoneRow={(m) => <div className="flex min-h-12 items-center gap-3 px-3.5 py-2">
      <span className="min-w-0 flex-1"><span className="flex flex-wrap items-baseline gap-x-2">{m.user_name}<NameTitle userId={m.user_id} /><Legacy><Scholar url={m.scholar_url} /></Legacy></span>
        <span className="block text-small text-muted-foreground">{[role(m), t('{0} 加入', { 0: day(m.joined_on) }), share(m) && t('份额 {0}', { 0: part(m) }), m.holding > 0 && t('接口额度 {n} 条', { n: m.holding })].filter(Boolean).join(' · ')}</span></span></div>} />}
    <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('名单里的人可以提交支出申请、申领接口额度。成员由中心负责人安排。')}{gone.length > 0 && <>{t('已移出：')}{gone.map((m) => t('{user_name}（{0}）', { user_name: m.user_name, 0: day(m.left_on) })).join(t('、'))}</>}</p>
  </div>;
}
