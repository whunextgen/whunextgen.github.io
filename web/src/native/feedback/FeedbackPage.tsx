// 反馈（12-23 铺开）：左边是反馈、轮转和版本，右边是选中的那一条和来回的回复；轮到自己回复的，主操作是「回复」，其余时候是「提反馈」（原来头像菜单里的同一张表单）。
// 地址 /feedback/<号>、/feedback/all、/feedback/routes、/feedback/releases[/<版本>]。数据、权限和接口调用与 feedback.tsx、pages/FeedbackRoute.tsx、pages/Releases.tsx 相同。
import { useState } from 'react';
import { rpc, useViews, type FeedbackIssueFailed, type Me, type Release } from '../../api';
import { openFeedback } from '../../feedback';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { buttonVariants } from '@/components/ui/button';
import { ActRow, DirPage, Main, Mini, Side, type DirGroup } from '../dir';
import { Group } from '../group';
import { Loading, notify } from '../kit';
import { ActHost, type ListAct } from '../list';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import { DataTable } from '../table';

interface Reply { id: string; body: string; close: boolean; status: 'queued' | 'sent' | 'failed'; tries: number; last_error: string | null; comment_url: string | null; created_at: string; author_role: 'owner' | 'director'; author_name: string | null }
interface Row { id: string; seq: number; body: string; created_at: string; issue_number: number | null; issue_url: string | null; mine: boolean; replies?: Reply[] | string | null;
  page: string | null; page_title: string | null; user_name: string | null; owner_name: string | null; can_reply: boolean; needs_kind?: boolean }
interface Pool { user_id: string; name: string; open_n: number; last_at: string | null; rank: number }

const repliesOf = (v: unknown): Reply[] => { if (Array.isArray(v)) return v as Reply[]; if (typeof v === 'string') { try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; } } return []; };
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');   // 北京时间
const SENT: Record<Reply['status'], string> = { queued: t('待发出'), sent: t('已发到 GitHub'), failed: t('未发出') };
const KIND: [string, string][] = [['fixed', t('已修复')], ['adopted', t('已采纳')], ['wontfix', t('不需要改')], ['duplicate', t('重复')]];
const NOTE: Record<Release['note_status'], string> = { pending: t('更新说明待发'), sent: t('更新说明已发'), skipped: t('不发更新说明') };

export function NativeFeedback({ me, route }: { me: Me; route: string }) {
  const [, , tab = '', item = ''] = route.split('?')[0].split('/'), mobile = useIsMobile();
  const { data, error, reload } = useViews<{ rows: Row[]; pool: Pool[]; failed: FeedbackIssueFailed[]; rel: Release[] }>({ rows: ['feedback'], pool: ['feedback_rotation'], failed: ['feedback_issue_failed'], rel: ['release'] }, 'feedback-page');
  const [act, setAct] = useState<ListAct | null>(null);
  if (!data) return <Loading error={error} rows={5} />;
  const all = [...data.rows].sort((a, b) => b.seq - a.seq), waits = (r: Row) => r.can_reply && !repliesOf(r.replies).some((x) => x.status !== 'failed');
  const todo = all.filter(waits), mine = all.filter((r) => r.mine && !waits(r)), rest = all.filter((r) => !r.mine && !waits(r)), manage = all.some((r) => r.can_reply);
  const state = (r: Row) => { const x = repliesOf(r.replies); return x.some((y) => y.close && y.status !== 'failed') ? t('已关闭') : x.length ? t('已回复') : r.issue_url ? t('已转议题') : t('待转议题'); };
  const row = (r: Row) => ({ key: String(r.seq), label: <span className="line-clamp-2">{r.body}</span>, sub: [r.page_title || r.page, !r.mine && r.user_name, state(r)].filter(Boolean).join(' · '), href: `#/feedback/${r.seq}` });
  const first = todo[0] ?? mine[0] ?? rest[0], cap = 12, over = manage && todo.length + mine.length + rest.length > cap;
  const groups: DirGroup[] = [
    { label: t('待我回复'), note: todo.length > cap && t('{0} 条', { 0: todo.length }), items: todo.slice(0, cap).map(row) }, { label: t('我提的'), items: mine.map(row) }, { label: t('其他反馈'), note: rest.length > 6 && t('{0} 条', { 0: rest.length }), items: rest.slice(0, 6).map(row) },
    { label: t('其他'), items: [...(over || mobile && manage ? [{ key: 'all', label: t('全部反馈'), value: all.length, href: '#/feedback/all' }] : []), { key: 'routes', label: t('轮转'), value: data.failed.length ? t('{0} 条没转成', { 0: data.failed.length }) : undefined, href: '#/feedback/routes' }, { key: 'releases', label: t('版本'), value: data.rel.length ? `v${[...data.rel].sort((a, b) => b.deployed_at.localeCompare(a.deployed_at))[0].version}` : undefined, href: '#/feedback/releases' }] }];
  const one = tab ? all.find((r) => String(r.seq) === tab) : mobile ? undefined : first, wait = !!one && waits(one);

  const reply = (r: Row): ListAct => ({ title: t('回复第 {seq} 号', { seq: r.seq }), submitLabel: t('发出'), hint: [t('提交人会收到私信；GitHub 上署名只写角色。'), !r.issue_number && t('这条反馈还没转成议题，回复先存在正则，转好后发出。')].filter(Boolean).join(''),
    fields: [{ name: 'body', label: t('回复'), type: 'area' }, { name: 'kind', label: t('同时'), options: [['', t('只回复，不关闭')], ...KIND.map(([k, label]): [string, string] => [k, t('关闭：{0}', { 0: label })])], value: 'fixed', required: false }],
    run: (v) => rpc('submit_feedback_reply', { feedback: r.id, body: v.body, close: !!v.kind, kind: v.kind || null }) });
  const setKind = (r: Row): ListAct => ({ title: t('第 {seq} 号的关闭方式', { seq: r.seq }), submitLabel: t('确定'), hint: t('已在 GitHub 以完成关闭，没有关联的合并 PR。'), fields: [{ name: 'kind', label: t('关闭方式'), options: KIND, value: 'fixed' }], run: (v) => rpc('feedback_set_close_kind', { feedback: r.id, kind: v.kind }) });
  const ext = (href: string, label: string) => <a className={buttonVariants({ variant: 'secondary' })} href={href} target="_blank" rel="noreferrer">{label}</a>;
  const ask = <Btn onClick={openFeedback}>{t('提反馈')}</Btn>;

  const pane = (r: Row) => { const list = repliesOf(r.replies);
    return <div key={r.id}>
      <PaneHead title={t('第 {seq} 号', { seq: r.seq })} sub={state(r)} actions={(r.issue_url || (r.can_reply && r.needs_kind) || (r.can_reply && !wait)) && <>{r.can_reply && !wait && <Btn onClick={() => setAct(reply(r))}>{t('再回复')}</Btn>}{r.can_reply && r.needs_kind && <Btn onClick={() => setAct(setKind(r))}>{t('选关闭方式')}</Btn>}{r.issue_url && ext(r.issue_url, t('议题 #{0}', { 0: r.issue_number ?? '' }))}</>} />
      <Facts rows={[[t('反馈'), r.body], [t('页面'), r.page_title || r.page], [t('提交'), `${r.mine ? t('本人') : r.user_name ?? '—'} · ${at(r.created_at)}`], [t('负责'), r.owner_name ?? t('中心负责人')]]} />
      <SectionHead>{t('回复')}</SectionHead>
      {list.length === 0 ? <Blank action={r.can_reply ? <Btn onClick={() => setAct(reply(r))}>{t('回复')}</Btn> : ask}>{t('还没有回复。回复或关闭时，提交人会收到私信。')}</Blank>
        : <Group>{list.map((x) => <ActRow key={x.id} title={<span className="whitespace-pre-wrap">{x.body}</span>} sub={[x.author_name, x.author_role === 'director' ? t('中心负责人') : t('反馈负责人'), at(x.created_at), x.status !== 'sent' && x.last_error && t('已试 {n} 次，最近一次：{err}', { n: x.tries, err: x.last_error })].filter(Boolean).join(' · ')} value={x.close ? t('回复并关闭') : SENT[x.status]}>
          {x.comment_url && ext(x.comment_url, t('查看'))}</ActRow>)}</Group>}
    </div>; };
  const table = <div><PaneHead title={t('全部反馈')} /><DataTable label={t('全部反馈')} rows={all} id={(r) => r.id} href={(r) => `#/feedback/${r.seq}`} initial={['seq', 'desc']} cols={[
    { key: 'seq', label: t('号'), cell: (r) => r.seq, sort: (r) => r.seq }, { key: 'b', label: t('反馈'), main: true, cell: (r) => <span className="line-clamp-2">{r.body}</span>, sort: (r) => r.body }, { key: 'p', label: t('页面'), wide: true, cell: (r) => r.page_title || r.page || '—', sort: (r) => r.page_title },
    { key: 'u', label: t('提交人'), cell: (r) => r.user_name ?? '—', sort: (r) => r.user_name }, { key: 's', label: t('情况'), cell: state, sort: state }, { key: 'd', label: t('时间'), right: true, wide: true, cell: (r) => at(r.created_at), sort: (r) => r.created_at }]} phone={(r) => ({ title: <span className="line-clamp-2">{r.body}</span>, sub: `${r.seq} · ${r.user_name ?? '—'}`, value: state(r) })} /></div>;
  const routes = <div>
    <PaneHead title={t('轮转')} sub={t('新反馈转成议题时，派给手上议题最少的人；一样多的，最近一次指派早的先。')} actions={me.role === 'director' && <Btn href="#/tasks/rotation">{t('改助理岗名单')}</Btn>} />
    {data.pool.length === 0 ? <Blank action={me.role === 'director' ? <Btn href="#/tasks/rotation">{t('看助理岗名单')}</Btn> : ask}>{t('轮转池里还没有人：新的反馈由中心负责人兜底。')}</Blank>
      : <DataTable label={t('轮转池')} rows={data.pool} id={(p) => p.user_id} initial={['r', 'asc']} cols={[{ key: 'r', label: t('顺序'), cell: (p) => p.rank, sort: (p) => p.rank }, { key: 'n', label: t('成员'), main: true, cell: (p) => <>{p.name}{p.rank === 1 && <span className="ml-2 text-sub text-brand">{t('下一位')}</span>}</>, sort: (p) => p.name },
        { key: 'o', label: t('手上的议题'), right: true, cell: (p) => p.open_n, sort: (p) => p.open_n }, { key: 'l', label: t('最近一次指派'), right: true, cell: (p) => at(p.last_at), sort: (p) => p.last_at }]} phone={(p) => ({ title: `${p.rank}  ${p.name}`, sub: t('最近一次指派 {0}', { 0: at(p.last_at) }), value: t('{0} 个议题', { 0: p.open_n }) })} />}
    {data.failed.length > 0 && <><SectionHead note={t('试满 10 次还没建成的')}>{t('没能转成议题的反馈')}</SectionHead>
      <Group>{[...data.failed].sort((a, b) => a.seq - b.seq).map((f) => <ActRow key={f.id} title={<span className="line-clamp-2">{f.body}</span>} sub={[t('第 {seq} 号', { seq: f.seq }), f.user_name, f.page_title || f.page, t('负责：{name}', { name: f.owner_name ?? t('中心负责人') }), f.last_error].filter(Boolean).join(' · ')}>
        {f.can_retry && <Mini onClick={() => rpc('retry_feedback_issue', { id: f.id }).then(() => { notify.ok(t('已重新提交')); reload(); }, notify.err)}>{t('重新提交')}</Mini>}</ActRow>)}</Group></>}
  </div>;

  const rels = [...data.rel].sort((a, b) => b.deployed_at.localeCompare(a.deployed_at)), rel = item ? rels.find((r) => r.version === item) : undefined;
  const send = (r: Release): ListAct => ({ title: t('发更新说明：v{0}', { 0: r.version }), submitLabel: t('发出'), hint: t('分新增、调整、说明三段，逐条编号，只写成员用得到的。由正则发出，一份只发一次。'),
    fields: [{ name: 'target', label: t('发到'), options: [['assist', t('协助群')], ['group', t('全员群')]], value: r.note_target }, { name: 'body', label: t('更新说明'), type: 'area' }], run: (v) => rpc('release_note_send', { version: r.version, body: v.body, target: v.target }) });
  const skip = (r: Release): ListAct => ({ title: t('不发更新说明：v{0}', { 0: r.version }), submitLabel: t('确定不发'), hint: t('只修了成员看不到的问题时可以不发，写明原因。'), fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('release_note_skip', { version: r.version, note: v.note }) });
  const canSend = !!rel && rel.can_manage && rel.note_status === 'pending', none = <Blank action={<Btn href="#/feedback/releases">{t('看全部版本')}</Btn>}>{t('没有这个版本。')}</Blank>;
  const releases = item ? !rel ? none : <div>
    <PaneHead title={`v${rel.version}${rel.codename ? `「${rel.codename}」` : ''}`} sub={NOTE[rel.note_status]} back={{ label: t('版本'), href: '#/feedback/releases' }} actions={canSend && <Btn onClick={() => setAct(skip(rel))}>{t('不发')}</Btn>} />
    <Facts rows={[[t('摘要'), rel.summary], [t('上线'), [at(rel.deployed_at), rel.deployed_by_name, rel.commit_sha?.slice(0, 7)].filter(Boolean).join(' · ')], [t('更新说明'), rel.note_status === 'sent' && rel.note_body], [t('发到'), rel.note_status === 'sent' && `${rel.note_target === 'group' ? t('全员群') : t('协助群')} · ${at(rel.note_at)}`], [t('不发的原因'), rel.note_status === 'skipped' && (rel.note_skip_reason ?? '—')]]} />
    <SectionHead>{t('带上的 PR')}</SectionHead>
    <Group>{rel.pr_list.length === 0 ? <ActRow title={t('这次没有记到合并的 PR。')} /> : rel.pr_list.map((p) => <ActRow key={p.number} title={p.title || `#${p.number}`} sub={`#${p.number}`}>{p.url && ext(p.url, t('查看'))}</ActRow>)}</Group>
  </div> : <div><PaneHead title={t('版本')} />
    {rels.length === 0 ? <Blank action={ask}>{t('还没有登记过版本。')}</Blank> : <DataTable label={t('版本')} rows={rels} id={(r) => r.id} href={(r) => `#/feedback/releases/${r.version}`} initial={['d', 'desc']} cols={[
      { key: 'v', label: t('版本'), main: true, cell: (r) => <>v{r.version}{r.summary && <span className="line-clamp-2 text-small text-muted-foreground">{r.summary}</span>}</>, sort: (r) => r.deployed_at }, { key: 'p', label: 'PR', right: true, cell: (r) => r.pr_list.length, sort: (r) => r.pr_list.length },
      { key: 'n', label: t('更新说明'), cell: (r) => NOTE[r.note_status], sort: (r) => r.note_status }, { key: 'd', label: t('上线'), right: true, cell: (r) => at(r.deployed_at), sort: (r) => r.deployed_at }]} phone={(r) => ({ title: `v${r.version}`, sub: [at(r.deployed_at), r.summary].filter(Boolean).join(' · '), value: NOTE[r.note_status] })} />}</div>;

  const isRow = !['all', 'routes', 'releases'].includes(tab), lead = isRow && wait ? <Main onClick={() => setAct(reply(one!))}>{t('回复')}</Main> : canSend ? <Main onClick={() => setAct(send(rel!))}>{t('发更新说明')}</Main> : null;
  return <>
    <DirPage title={t('反馈')} home="#/feedback" groups={groups} value={tab || null} first={first ? String(first.seq) : 'none'} at={item} deps={[data, tab, item, one?.seq]} status={todo.length ? t('{0} 条待我回复', { 0: todo.length }) : undefined}
      group={lead && !mobile ? <Side onClick={openFeedback}>{t('提反馈')}</Side> : undefined} primary={lead ?? <Main onClick={openFeedback}>{t('提反馈')}</Main>}>
      {(k) => (k === 'all' ? table : k === 'routes' ? routes : k === 'releases' ? releases : one ? pane(one) : <Blank action={ask}>{k === 'none' ? t('还没有反馈。哪一页有问题，在那一页提最清楚。') : t('没有这条反馈，或你看不到它。')}</Blank>)}
    </DirPage>
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </>;
}
