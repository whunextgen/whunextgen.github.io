import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { ActionDialog, Badge, Empty, Loading } from '../ui';
import { t } from '../i18n';

// 助理轮转（0323）：「中心 › 任务 › 轮转」。指派给助理的 GitHub 议题自指派起 48 小时内完成，PR 等待审查时计时暂停。
// 中心负责人和有人员维护权限（people.manage）的人看全部助理、确认 GitHub 账号；其他人只看到自己。时间一律按北京时间
// 0651：助理岗名单（中心负责人维护）；名单上、账号已确认的人进反馈议题轮转。积压议题时限放宽；中心负责人可把开着的议题改派给轮转池里的人
type Row = Record<string, any>;
const bj = (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const pctOf = (r: number | string | null) => (r == null ? '—' : `${Math.round(Number(r) * 100)}%`);
const md = (d: string) => d.slice(5, 10);
const arr = (v: unknown): Row[] => (Array.isArray(v) ? v : typeof v === 'string' ? JSON.parse(v) : []);
const STATUS: Record<string, [string, string]> = {
  open: [t('计时中'), ''], paused: [t('等待审查，计时暂停'), 'ok'], overdue: [t('已逾期'), 'bad'], ontime: [t('按期完成'), 'ok'], late: [t('逾期完成'), 'warn'],
};
const MOTION: Record<string, string> = { proposed: t('待附议'), seconded: t('待表决'), voting: t('表决中'), passed: t('否决期内'), effective: t('已生效'), failed: t('未通过'), vetoed: t('被否决'), withdrawn: t('已撤回') };

// 一个议题的剩余时间或逾期天数
export function itemLeft(r: Row) {
  if (r.status === 'paused') return t('等待审查，计时暂停');
  if (r.status === 'overdue') return t('已逾期 {n} 天', { n: Math.ceil(Number(r.overdue_days)) });
  if (r.status === 'open') return t('剩 {n} 小时', { n: Math.max(1, Math.ceil(Number(r.hours_left))) });
  return r.status === 'ontime' ? t('按期完成') : t('逾期完成');
}

function Items({ rows, onMove }: { rows: Row[]; onMove?: (r: Row) => void }) {
  if (!rows.length) return <Empty>{t('没有指派的议题')}</Empty>;
  return <table><thead><tr><th>{t('议题')}</th><th>{t('起算')}</th><th>{t('到期')}</th><th>{t('状态')}</th>{onMove && <th />}</tr></thead>
    <tbody>{rows.map((r) => <tr key={r.id}>
      <td>{r.url ? <a href={r.url} target="_blank" rel="noreferrer">#{r.issue}</a> : `#${r.issue}`} {r.title}</td>
      <td>{bj(r.started_at)}</td><td>{bj(r.due_at)}</td>
      <td><Badge tone={STATUS[r.status]?.[1]}>{itemLeft(r)}</Badge></td>
      {onMove && <td className="r">{!['ontime', 'late'].includes(r.status) && <button className="sm ghost" onClick={() => onMove(r)}>{t('改派')}</button>}</td>}</tr>)}</tbody></table>;
}

const GH: Record<string, [string, string]> = { confirmed: [t('账号已确认'), 'ok'], pending: [t('账号待确认'), 'warn'], none: [t('未登记账号'), 'bad'] };

// 助理岗名单：人人看得到谁在岗；中心负责人加人、移出。名单上、GitHub 账号已确认的人进反馈议题轮转；
// 加入时还没有已确认账号的，正则下达主线任务「登记 GitHub 账号，进入议题轮转」，逾期由正则提出免去助理岗位
function AssistRoster({ me, onDone }: { me: Me; onDone: () => void }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ post: Row[]; users: Row[] }>(director ? { post: ['assist_post'], users: ['users'] } : { post: ['assist_post'], users: ['assist_post'] });
  const [add, setAdd] = useState(false);
  const [rm, setRm] = useState<Row | null>(null);
  if (!data) return <Loading error={error} />;
  const done = () => { reload(); onDone(); };
  const rows = [...data.post].sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh'));
  const on = new Set(rows.map((r) => r.user_id));
  const people = director ? data.users.filter((u) => u.active && !on.has(u.id)).sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh')) : [];
  return <section className="card">
    <h3>{t('助理岗名单')} <span className="h3sub">{rows.length} {t('人')}</span></h3>
    <p className="hint">{t('名单上、GitHub 账号已确认的人进反馈议题轮转。加入名单时还没有已确认账号的，正则下达主线任务「登记 GitHub 账号，进入议题轮转」，自加入起 {h} 小时截止；逾期不计入身份，由正则向联席会议提出免去助理岗位。移出名单即不再分新的议题，手上没完成的由中心负责人改派。', { h: 48 })}</p>
    {rows.length === 0 ? <Empty>{t('名单上还没有人。')}</Empty> : <div className="scroll"><table>
      <thead><tr><th>{t('成员')}</th><th>{t('起始')}</th><th>{t('GitHub 账号')}</th><th className="r">{t('未完成议题')}</th>{director && <th />}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}>
        <td>{r.name}</td><td>{String(r.from_on).slice(0, 10)}</td>
        <td><Badge tone={GH[r.github]?.[1]}>{GH[r.github]?.[0] ?? r.github}</Badge>{r.github !== 'confirmed' && r.github_due ? <span className="sub2">{t('{d} 截止', { d: bj(r.github_due) })}</span> : null}</td>
        <td className="r">{r.open_n}</td>
        {director && <td className="r"><button className="sm ghost" onClick={() => setRm(r)}>{t('移出')}</button></td>}
      </tr>)}</tbody></table></div>}
    {director && <div className="ir-acts"><button className="sm" onClick={() => setAdd(true)}>{t('加入名单')}</button></div>}
    {add && <ActionDialog title={t('加入助理岗名单')} submitLabel={t('加入')}
      hint={t('加入后正则私信本人；还没有已确认 GitHub 账号的，同时下达登记账号的主线任务。')}
      fields={[{ name: 'user', label: t('成员'), value: '', options: people.map((u) => [u.id, u.name] as [string, string]) },
               { name: 'from', label: t('起始日期'), type: 'date', value: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) }]}
      onSubmit={(v) => rpc('assist_post_add', { user: v.user, from: v.from || null }).then(done)} onClose={() => setAdd(false)} />}
    {rm && <ActionDialog title={t('移出助理岗名单：{name}', { name: rm.name })} submitLabel={t('移出')} danger
      hint={t('移出后不再分新的议题；手上还没完成的 {n} 个议题留在本人名下，请在下面逐个改派。', { n: rm.open_n })}
      fields={[{ name: 'note', label: t('说明（选填）'), required: false }]}
      onSubmit={(v) => rpc('assist_post_remove', { user: rm.user_id, note: v.note || null }).then(done)} onClose={() => setRm(null)} />}
  </section>;
}

function Periods({ rows }: { rows: Row[] }) {
  if (!rows.length) return <span className="sub2">{t('还没有到期的议题')}</span>;
  return <>{rows.map((p) => <span key={p.period_start} style={{ marginRight: 12 }}>
    {md(p.period_start)} {t('一期')} <b>{pctOf(p.rate)}</b> <span className="sub2">（{p.ontime_n}/{p.due_n}{p.ended ? '' : t('，未结束')}）</span></span>)}</>;
}

// 本人的 GitHub 账号：填写、修改，等确认
export function GithubLogin({ mine, onDone }: { mine?: Row; onDone: () => void }) {
  const [edit, setEdit] = useState(false);
  return <p>
    {t('GitHub 账号：')}{mine ? <><b>{mine.login}</b> <Badge tone={mine.confirmed_at ? 'ok' : 'warn'}>{mine.confirmed_at ? t('已确认') : t('待确认')}</Badge></> : <span className="sub2">{t('未填写')}</span>}
    {' '}<button className="sm ghost" onClick={() => setEdit(true)}>{mine ? t('修改') : t('填写')}</button>
    {edit && <ActionDialog title={t('填写 GitHub 账号')} submitLabel={t('保存')}
      hint={t('只填自己的 GitHub 用户名（不带 @）。由中心负责人或有人员维护权限的人确认后，本人合并的 PR 可以定档领悬赏（见「任务」一栏），指派给这个账号的议题照常计时；登记账号不会加入助理岗名单。账号只有本人、中心负责人和有人员维护权限的人看得到。写空即删除。')}
      fields={[{ name: 'login', label: t('GitHub 用户名'), value: mine?.login ?? '', required: false }]}
      onSubmit={(v) => rpc('set_github_login', { login: v.login ?? '' }).then(onDone)} onClose={() => setEdit(false)} />}
  </p>;
}

// 本人的轮转：GitHub 账号、本人的议题和各期完成率（轮转一栏顶上，人人都有）
export function AssistMine({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ acc: Row[]; items: Row[]; periods: Row[] }>({ acc: ['github_account'], items: ['assist_item'], periods: ['assist_period'] });
  if (!data) return <Loading error={error} />;
  const items = data.items.filter((r) => r.user_id === me.id).sort((a, b) => String(b.due_at).localeCompare(String(a.due_at)));
  const periods = data.periods.filter((r) => r.user_id === me.id).sort((a, b) => String(b.period_start).localeCompare(String(a.period_start))).slice(0, 6);
  return <section className="card">
    <h3>{t('我的轮转')}</h3>
    <GithubLogin mine={data.acc.find((a) => a.user_id === me.id)} onDone={reload} />
    <p className="hint">{t('指派给你的 GitHub 议题自指派起 48 小时内完成（关联 PR 合并或议题以「完成」关闭）；12 月 16 日以前建的积压议题放宽为 168 小时。PR 开着等审查时计时暂停；审查要求修改后，到下一次推送前照常计时。按期完成得 20 名义币，逾期完成得 10，完成满 7 天没有重新打开才发。')}</p>
    <p>{t('各期按期完成率：')}<Periods rows={periods} /></p>
    <Items rows={items.filter((r) => !['ontime', 'late'].includes(r.status)).concat(items.filter((r) => ['ontime', 'late'].includes(r.status)).slice(0, 10))} />
  </section>;
}

export function RotationPage({ me }: { me: Me }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ board: Row[]; items: Row[]; acc: Row[]; org: Row[]; pool: Row[]; moves: Row[] }>(director
    ? { board: ['assist_board'], items: ['assist_item'], acc: ['github_account'], org: ['gh_org_todo'], pool: ['feedback_rotation'], moves: ['assist_reassign'] }
    : { board: ['assist_board'], items: ['assist_item'], acc: ['github_account'], org: ['gh_org_todo'], pool: ['feedback_rotation'], moves: ['feedback_rotation'] });
  const [err, setErr] = useState<string | null>(null);
  const [move, setMove] = useState<Row | null>(null);
  if (!data) return <Loading error={error} />;
  const manager = director || !!me.perms?.includes('people.manage');
  const moves = director ? data.moves.filter((m) => !m.done_at || m.last_error) : [];
  const go = (p: Promise<unknown>) => { setErr(null); p.then(reload).catch((e) => setErr((e as Error).message)); };
  const pending = data.acc.filter((a) => !a.confirmed_at && !a.mine);
  const board = [...data.board].sort((a, b) => Number(b.max_overdue_days) - Number(a.max_overdue_days) || b.open_n - a.open_n || String(a.name).localeCompare(String(b.name), 'zh'));
  return <div className="wb">
    <h2>{t('轮转')}</h2>
    <p className="hint">{t('助理岗名单上、GitHub 账号已确认的人轮转修反馈议题（不分岗位，手上未完成最少的先轮到），指派给他的 GitHub 议题自指派起 48 小时内完成（12 月 16 日以前建的积压议题 168 小时）；PR 开着等审查时计时暂停，审查要求修改后到下一次推送前照常计时。每两周一期，按到期日落在这一期的议题计按期完成率。最近一个结束的一期按期完成率低于 50%，或有议题逾期超过 3 天的，正则自动向联席会议提出免去助理岗位的议题；表决开始前数据恢复的自动撤回。时间一律按北京时间。')}</p>
    {err && <p className="err">{err}</p>}
    {manager && pending.length > 0 && <section className="wb-sec"><h3>{t('待确认的 GitHub 账号')}</h3>
      {pending.map((a) => <p key={a.user_id}>{a.name} · <b>{a.login}</b> · {bj(a.updated_at)}{' '}
        <button className="sm" onClick={() => go(rpc('confirm_github_login', { user: a.user_id, ok: true }))}>{t('确认')}</button>{' '}
        <button className="sm ghost" onClick={() => go(rpc('confirm_github_login', { user: a.user_id, ok: false }))}>{t('退回')}</button></p>)}
    </section>}
    {manager && data.org.some((o) => !o.done_at) && <section className="wb-sec"><h3>{t('GitHub 组织')}</h3>
      <p className="hint">{t('GitHub 账号确认后，请在 GitHub 组织里发邀请；账号停用（离开）后，请把他移出组织。办完点「已办」。')}</p>
      {data.org.filter((o) => !o.done_at).map((o) => <p key={o.id}>{o.kind === 'invite' ? t('邀请') : t('移出')} · {o.name} · <b>{o.login}</b> · {bj(o.created_at)}{' '}
        <button className="sm" onClick={() => go(rpc('gh_org_done', { id: o.id }))}>{t('已办')}</button></p>)}
    </section>}
    <AssistMine me={me} />
    <AssistRoster me={me} onDone={reload} />
    {moves.length > 0 && <section className="wb-sec"><h3>{t('改派')}</h3>
      {moves.map((m) => <p key={m.id}>#{m.issue} → {m.name} · {bj(m.created_at)} · {m.done_at ? (m.last_error ? m.last_error : t('已在 GitHub 上改好')) : m.last_error ? t('GitHub 上还没改成：{e}', { e: m.last_error }) : t('正在 GitHub 上改指派')}</p>)}
    </section>}
    {manager && (board.length === 0 ? <Empty>{t('还没有助理登记 GitHub 账号')}</Empty> : board.map((b) => {
      const items = data.items.filter((r) => r.user_id === b.user_id && !['ontime', 'late'].includes(r.status));
      const prs = arr(b.changes_prs);
      return <section key={b.user_id} className="wb-sec">
        <h3>{b.name} <span className="sub2">{b.login ? `${b.login}${b.confirmed_at ? '' : t('（待确认）')}` : t('未登记 GitHub 账号')}</span>
          {Number(b.max_overdue_days) > 0 && <> <Badge tone="bad">{t('最多逾期 {n} 天', { n: Math.ceil(Number(b.max_overdue_days)) })}</Badge></>}
          {b.motion && <> <a href={`#/motion/${b.motion.id}`}><Badge tone="warn">{t('第 {seq} 号议题 · {s}', { seq: b.motion.seq, s: MOTION[b.motion.status] ?? b.motion.status })}</Badge></a></>}</h3>
        <p className="sub2">{t('未完成 {n} 项', { n: b.open_n })}{b.next_due ? ` · ${t('最近到期 {d}', { d: bj(b.next_due) })}` : ''}</p>
        <p>{t('最近几期：')}<Periods rows={arr(b.periods)} /></p>
        {items.length > 0 && <Items rows={items} onMove={director ? setMove : undefined} />}
        {prs.length > 0 && <p>{t('要求修改、等推送的 PR：')}{prs.map((p) => <a key={p.number} href={p.url ?? undefined} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>#{p.number} {p.title}</a>)}</p>}
      </section>;
    }))}
    {move && <ActionDialog title={t('改派议题 #{n}', { n: move.issue })} submitLabel={t('改派')}
      hint={t('只能改派给轮转池里的人。正则在 GitHub 上把指派换成他：原来的人这一项结束计时，新的人从改派起算；转成这个议题的反馈负责人随之改。')}
      fields={[{ name: 'user', label: t('改派给'), value: '', options: data.pool.filter((p) => p.user_id !== move.user_id).map((p) => [p.user_id, t('{name}（手上 {n} 项）', { name: p.name, n: p.open_n })] as [string, string]) }]}
      onSubmit={(v) => rpc('assist_reassign', { issue: move.issue, user: v.user }).then(reload)} onClose={() => setMove(null)} />}
  </div>;
}
