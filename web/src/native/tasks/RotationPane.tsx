// 任务 › 轮转（0323、0651）：助理的 GitHub 议题计时。本人的账号和议题；管理的人另有待办、名单和各人的议题。
// 数据、权限、接口调用与 pages/Rotation.tsx 相同；时间按北京时间
import { useState } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { t } from '../../i18n';
import { itemLeft } from '../../pages/Rotation';
import { Loading, notify } from '../kit';
import { Group } from '../group';
import { ActHost, type ListAct } from '../list';
import { DataTable } from '../table';
import { Blank, Btn, PaneHead, SectionHead } from '../split';
import { ActRow, Mini } from '../dir';

type Row = Record<string, any>;
const bj = (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const arr = (v: unknown): Row[] => (Array.isArray(v) ? v : typeof v === 'string' ? JSON.parse(v) : []);
const done = (r: Row) => ['ontime', 'late'].includes(r.status);
const GH: Record<string, string> = { confirmed: t('账号已确认'), pending: t('账号待确认'), none: t('未登记账号') };
const rates = (rows: Row[]) => rows.map((p) => `${p.period_start.slice(5, 10)} ${p.rate == null ? '—' : `${Math.round(Number(p.rate) * 100)}%`}（${p.ontime_n}/${p.due_n}）`).join(t('，')) || t('还没有到期的议题');
const Out = ({ href, children }: { href?: string | null; children: React.ReactNode }) => (href ? <a className="hover:underline" href={href} target="_blank" rel="noreferrer">{children}</a> : <>{children}</>);

export function RotationPane({ me }: { me: Me }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ board: Row[]; items: Row[]; acc: Row[]; org: Row[]; pool: Row[]; moves: Row[]; periods: Row[]; post: Row[]; users: Row[] }>({
    board: ['assist_board'], items: ['assist_item'], acc: ['github_account'], org: ['gh_org_todo'], pool: ['feedback_rotation'], periods: ['assist_period'], post: ['assist_post'],
    moves: [director ? 'assist_reassign' : 'feedback_rotation'], users: [director ? 'users' : 'assist_post'] });
  const [act, setAct] = useState<ListAct | null>(null);
  if (!data) return <Loading error={error} />;
  const manager = director || !!me.perms?.includes('people.manage');
  const run = (p: Promise<unknown>) => p.then(() => { notify.ok(t('已办')); reload(); }, notify.err);
  const acc = data.acc.find((a) => a.user_id === me.id), mineOpen = data.items.filter((r) => r.user_id === me.id && !done(r)), mineDone = data.items.filter((r) => r.user_id === me.id && done(r)).sort((a, b) => String(b.due_at).localeCompare(String(a.due_at))).slice(0, 10);
  const periods = data.periods.filter((r) => r.user_id === me.id).sort((a, b) => String(b.period_start).localeCompare(String(a.period_start))).slice(0, 6);
  const pending = manager ? data.acc.filter((a) => !a.confirmed_at && !a.mine) : [], org = manager ? data.org.filter((o) => !o.done_at) : [];
  const moves = director ? data.moves.filter((m) => !m.done_at || m.last_error) : [], on = new Set(data.post.map((r) => r.user_id));
  const setLogin = () => setAct({ title: t('填写 GitHub 账号'), submitLabel: t('保存'), hint: t('只填用户名，不带 @。确认后指派给这个账号的议题计入轮转；写空即删除。'),
    fields: [{ name: 'login', label: t('GitHub 用户名'), value: acc?.login ?? '', required: false }], run: (v) => rpc('set_github_login', { login: v.login ?? '' }) });
  const add = () => setAct({ title: t('加入助理岗名单'), submitLabel: t('加入'), hint: t('加入后正则私信本人；还没有已确认 GitHub 账号的，同时下达登记账号的主线任务，{h} 小时截止。', { h: 48 }),
    fields: [{ name: 'user', label: t('成员'), value: '', options: data.users.filter((u) => u.active && !on.has(u.id)).sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh')).map((u): [string, string] => [u.id, u.name]) },
      { name: 'from', label: t('起始日期'), type: 'date', value: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) }], run: (v) => rpc('assist_post_add', { user: v.user, from: v.from || null }) });
  const remove = (r: Row) => setAct({ title: t('移出助理岗名单：{name}', { name: r.name }), submitLabel: t('移出'), danger: true, hint: t('移出后不再分新的议题；手上还没完成的 {n} 个议题留在本人名下，请逐个改派。', { n: r.open_n }),
    fields: [{ name: 'note', label: t('说明（选填）'), required: false }], run: (v) => rpc('assist_post_remove', { user: r.user_id, note: v.note || null }) });
  const move = (r: Row) => setAct({ title: t('改派议题 #{n}', { n: r.issue }), submitLabel: t('改派'), hint: t('原来的人这一项结束计时，新的人从改派起算。'),
    fields: [{ name: 'user', label: t('改派给'), value: '', options: data.pool.filter((p) => p.user_id !== r.user_id).map((p): [string, string] => [p.user_id, t('{name}（手上 {n} 项）', { name: p.name, n: p.open_n })]) }], run: (v) => rpc('assist_reassign', { issue: r.issue, user: v.user }) });
  const issues = (rows: Row[], label: string, who: boolean) => <DataTable label={label} rows={rows} id={(r) => r.id} initial={['due', 'asc']} cols={[
    { key: 'title', label: t('议题'), main: true, cell: (r) => <Out href={r.url}>#{r.issue} {r.title}</Out>, sort: (r) => r.issue },
    ...(who ? [{ key: 'who', label: t('负责人'), cell: (r: Row) => nameOf(r.user_id), sort: (r: Row) => nameOf(r.user_id) }] : []),
    { key: 'from', label: t('起算'), right: true, wide: true, cell: (r) => bj(r.started_at), sort: (r) => r.started_at },
    { key: 'due', label: t('到期'), right: true, cell: (r) => bj(r.due_at), sort: (r) => r.due_at },
    { key: 'st', label: t('状态'), cell: (r) => <span className="text-foreground">{itemLeft(r)}</span>, sort: (r) => r.status },
    ...(who && director ? [{ key: 'act', label: '', right: true, cell: (r: Row) => <Mini onClick={() => move(r)}>{t('改派')}</Mini> }] : []),
  ]} phoneRow={(r) => <ActRow title={<Out href={r.url}>#{r.issue} {r.title}</Out>} sub={[who && nameOf(r.user_id), t('{0} 到期', { 0: bj(r.due_at) }), itemLeft(r)].filter(Boolean).join(' · ')}>{who && director && <Mini onClick={() => move(r)}>{t('改派')}</Mini>}</ActRow>} />;
  const nameOf = (id: string) => data.board.find((b) => b.user_id === id)?.name ?? data.post.find((b) => b.user_id === id)?.name ?? '—';
  const boardOpen = data.items.filter((r) => !done(r) && data.board.some((b) => b.user_id === r.user_id));

  return <div>
    <PaneHead title={t('轮转')} sub={t('指派后 48 小时内完成，等审查时暂停计时')} actions={<Btn onClick={setLogin}>{acc ? t('改 GitHub 账号') : t('填 GitHub 账号')}</Btn>} />
    <Group><ActRow title={t('GitHub 账号')} value={acc ? `${acc.login} · ${acc.confirmed_at ? t('已确认') : t('待确认')}` : t('未填')} /><ActRow title={t('按期完成率')} sub={rates(periods)} /></Group>
    <SectionHead>{t('我的议题')}</SectionHead>
    {mineOpen.length + mineDone.length === 0 ? <Blank action={<Btn href="#/feedback">{t('看反馈')}</Btn>}>{t('没有指派给你的议题。')}</Blank> : issues([...mineOpen, ...mineDone], t('我的议题'), false)}

    {pending.length > 0 && <><SectionHead>{t('待确认的 GitHub 账号')}</SectionHead><Group>{pending.map((a) => <ActRow key={a.user_id} title={a.name} sub={`${a.login} · ${bj(a.updated_at)}`}>
      <Mini onClick={() => run(rpc('confirm_github_login', { user: a.user_id, ok: true }))}>{t('确认')}</Mini><Mini onClick={() => run(rpc('confirm_github_login', { user: a.user_id, ok: false }))}>{t('退回')}</Mini></ActRow>)}</Group></>}
    {org.length > 0 && <><SectionHead note={t('在 GitHub 组织里办完后点「已办」')}>{t('GitHub 组织')}</SectionHead><Group>{org.map((o) => <ActRow key={o.id} title={`${o.kind === 'invite' ? t('邀请') : t('移出')} ${o.name}`} sub={`${o.login} · ${bj(o.created_at)}`}>
      <Mini onClick={() => run(rpc('gh_org_done', { id: o.id }))}>{t('已办')}</Mini></ActRow>)}</Group></>}
    {moves.length > 0 && <><SectionHead>{t('改派')}</SectionHead><Group>{moves.map((m) => <ActRow key={m.id} title={`#${m.issue} → ${m.name}`} sub={bj(m.created_at)} value={m.done_at ? m.last_error || t('已改好') : m.last_error ? t('还没改成：{e}', { e: m.last_error }) : t('正在改')} />)}</Group></>}

    <SectionHead note={t('{0} 人', { 0: data.post.length })} actions={director && data.post.length > 0 ? <Btn onClick={add}>{t('加入名单')}</Btn> : undefined}>{t('助理岗名单')}</SectionHead>
    {data.post.length === 0 ? <Blank action={director ? <Btn onClick={add}>{t('加入名单')}</Btn> : undefined}>{t('名单上还没有人。')}</Blank>
      : <DataTable label={t('助理岗名单')} rows={data.post} id={(r) => r.id} initial={['name', 'asc']} cols={[
        { key: 'name', label: t('成员'), main: true, cell: (r) => r.name, sort: (r) => r.name }, { key: 'from', label: t('起始'), right: true, cell: (r) => String(r.from_on).slice(0, 10), sort: (r) => r.from_on },
        { key: 'gh', label: t('GitHub 账号'), cell: (r) => `${GH[r.github] ?? r.github}${r.github !== 'confirmed' && r.github_due ? ` · ${t('{0} 截止', { 0: bj(r.github_due) })}` : ''}`, sort: (r) => r.github },
        { key: 'n', label: t('未完成议题'), right: true, cell: (r) => r.open_n, sort: (r) => Number(r.open_n) }, ...(director ? [{ key: 'act', label: '', right: true, cell: (r: Row) => <Mini onClick={() => remove(r)}>{t('移出')}</Mini> }] : []),
      ]} phoneRow={(r) => <ActRow title={r.name} sub={[GH[r.github] ?? r.github, t('{0} 起', { 0: String(r.from_on).slice(0, 10) }), t('未完成 {n} 项', { n: r.open_n })].join(' · ')}>{director && <Mini onClick={() => remove(r)}>{t('移出')}</Mini>}</ActRow>} />}

    {manager && data.board.length > 0 && <><SectionHead>{t('各人的进度')}</SectionHead>
      <Group>{[...data.board].sort((a, b) => Number(b.max_overdue_days) - Number(a.max_overdue_days) || b.open_n - a.open_n).map((b) => <ActRow key={b.user_id} title={b.name}
        sub={<>{[b.login ? `${b.login}${b.confirmed_at ? '' : t('（待确认）')}` : t('未登记 GitHub 账号'), b.next_due && t('最近到期 {d}', { d: bj(b.next_due) }), rates(arr(b.periods))].filter(Boolean).join(' · ')}
          {arr(b.changes_prs).map((p) => <span key={p.number} className="block">{t('等修改后推送：')}<Out href={p.url}>#{p.number} {p.title}</Out></span>)}</>}
        value={Number(b.max_overdue_days) > 0 ? t('最多逾期 {n} 天', { n: Math.ceil(Number(b.max_overdue_days)) }) : t('未完成 {n} 项', { n: b.open_n })}>
        {b.motion?.status === 'open' && <Btn href={`#/decide/${b.motion.id}`}>{t('免岗待决定')}</Btn>}</ActRow>)}</Group>
      {boardOpen.length > 0 && <><SectionHead>{t('未完成的议题')}</SectionHead>{issues(boardOpen, t('未完成的议题'), true)}</>}</>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </div>;
}
