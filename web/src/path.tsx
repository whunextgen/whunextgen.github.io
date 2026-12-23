import { useState } from 'react';
import { rpc, useViews, type Me } from './api';
import { ActionDialog, Badge, Empty, Loading, day, type Field } from './ui';
import { GrowthSections } from './growth';
import { t, tn } from './i18n';

// 成长主线：每人当前身份的主线任务清单（The Path of an Independent Researcher，草案第五十三版）。
// 本人看自己的；有人员查看权限的人和中心负责人看全中心的，并在此确认任务、认定身份。
export interface PathPerson { person_id: string; person_name: string; no: string | null; kind: string | null; user_id: string | null; mine: boolean;
  rank: Rank; rank_label: string; tasks: number; done: number; rank_since: string | null; can_set_rank: boolean }
export interface PathTask { person_id: string; person_name: string; mine: boolean; rank: Rank; rank_label: string; code: string; seq: number; title: string; detail: string | null;
  verify: string; verify_label: string; edition: number; status: 'done' | 'open' | 'waiting'; progress: string | null; done_on: string | null; note: string | null;
  confirmed_by_name: string | null; can_confirm: boolean }
export interface RankChange { id: string; person_id: string; person_name: string; from_label: string; to_label: string; basis: string; decided_by_name: string | null; decided_at: string }
type Rank = 'intern' | 'assistant' | 'researcher' | 'rising_star' | 'pi' | 'director';
interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

export const RANKS: [Rank, string, string][] = [
  ['intern', 'Intern', 'RI'], ['assistant', 'Assistant', 'RA'], ['researcher', 'Researcher', ''],
  ['rising_star', 'Rising Star', ''], ['pi', 'Principal Investigator', 'PI'], ['director', 'Director', ''],
];
const NEXT: Partial<Record<Rank, string>> = { intern: t('RA 考核（小任务）'), assistant: t('Researcher 考核（课题提案）'), researcher: t('Rising Star 考核'), rising_star: t('PI 认定'), pi: t('Director 认定') };
const ST: Record<PathTask['status'], [string, string]> = { done: ['ok', t('已完成')], open: ['warn', t('待完成')], waiting: ['', t('待中台开通')] };

// 六种身份的阶梯，当前一级高亮
function Ladder({ rank }: { rank: Rank }) {
  const at = RANKS.findIndex(([k]) => k === rank);
  return (
    <ol className="path-ladder" aria-label={t('身份')}>
      {RANKS.map(([k, en, ab], i) => <li key={k} className={i < at ? 'past' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
        <b>{en}</b>{ab && <span>{ab}</span>}</li>)}
    </ol>
  );
}

// 一个人的任务清单
function Track({ p, tasks, onAct, council, onAsk }: { p: PathPerson; tasks: PathTask[]; onAct?: (a: Act) => void; council?: { task_code: string; motion_id: string; status: string }[]; onAsk?: (a: Act) => void }) {
  const list = tasks.filter((tv) => tv.person_id === p.person_id).sort((a, b) => a.seq - b.seq);
  const confirmAct = (tv: PathTask): Act => ({ title: t('确认完成：{title}', { title: tv.title }), label: t('确认'),
    hint: t('{person_name} · {rank_label}。认定方：{verify_label}。确认后通知本人；确认错了可以撤销。', { person_name: p.person_name, rank_label: p.rank_label, verify_label: tv.verify_label }),
    fields: [{ name: 'done_on', label: t('完成日期'), type: 'date', value: new Date().toISOString().slice(0, 10) },
      { name: 'note', label: t('说明（选填，如会议日期、纪要或证明）'), type: 'area', required: false }],
    run: (v) => rpc('confirm_path_task', { person: p.person_id, code: tv.code, done_on: v.done_on, note: v.note || null }) });
  const undoAct = (tv: PathTask): Act => ({ title: t('撤销确认：{title}', { title: tv.title }), label: t('撤销'), danger: true, hint: t('撤销后这一条回到待完成，并通知 {person_name}。', { person_name: p.person_name }),
    fields: [], run: () => rpc('undo_path_task', { person: p.person_id, code: tv.code }) });
  if (p.rank === 'director') return <Empty>{t('Director 是这条路的终点，没有更高一级的主线任务。')}</Empty>;
  const all = list.length > 0 && list.every((tv) => tv.status === 'done');
  return (
    <>
      <div className="scroll"><table className="wb-table path-track">
        <thead><tr><th>#</th><th>{t('任务')}</th><th>{t('认定')}</th><th>{t('状态')}</th>{onAct && <th />}</tr></thead>
        <tbody>{list.map((tv) => (
          <tr key={tv.code} className={tv.status === 'done' ? 'done' : ''}>
            <td className="mono">{String(tv.seq).padStart(2, '0')}</td>
            <td className="wrap"><b>{tv.title}</b>{tv.detail && <span className="sub2">{tv.detail}</span>}</td>
            <td>{tv.verify_label}</td>
            <td className="wrap"><Badge tone={ST[tv.status][0]}>{ST[tv.status][1]}</Badge>
              {tv.status === 'done' && tv.done_on && <span className="sub2">{day(tv.done_on)}{tv.confirmed_by_name ? t(' · {confirmed_by_name} 确认', { confirmed_by_name: tv.confirmed_by_name }) : ''}{tv.note ? ` · ${tv.note}` : ''}</span>}
              {tv.status !== 'done' && tv.progress && <span className="sub2">{tv.progress}</span>}
              {tv.status === 'waiting' && <span className="sub2">{t('所需功能上线后由中台自动认定')}</span>}
              {tv.verify === 'council' && tv.status !== 'done' && onAsk && (() => { const c = council?.find((x) => x.task_code === tv.code && !['failed', 'vetoed', 'withdrawn'].includes(x.status));
                return c ? <span className="sub2"><a href={`#/motion/${c.motion_id}`}>{t('联席会议审核中 →')}</a></span>
                  : <span className="sub2"><button className="sm ghost" onClick={() => onAsk({ title: t('提交联席会议审核：{title}', { title: tv.title }), label: t('提交'),
                    hint: t('提交后正则把这一条列入联席会议议程（免附议），不记名表决；决议生效即认定完成。'), fields: [{ name: 'link', label: t('材料链接（稿子、文件等）'), required: false }, { name: 'note', label: t('说明'), type: 'area', required: false }],
                    run: (v) => rpc('request_path_council', { code: tv.code, link: v.link || null, note: v.note || null }) })}>{t('提交联席会议审核')}</button></span>; })()}</td>
            {onAct && <td className="r">{tv.can_confirm && (tv.status === 'done' && tv.done_on
              ? <button className="ghost sm danger" onClick={() => onAct(undoAct(tv))}>{t('撤销')}</button>
              : tv.status === 'open' && <button className="sm" onClick={() => onAct(confirmAct(tv))}>{t('确认完成')}</button>)}</td>}
          </tr>))}</tbody>
      </table></div>
      <p className="hint" style={{ marginTop: 10 }}>{all ? t('本级任务已全部完成，可以在下方「考核」一节申请{0}。', { 0: NEXT[p.rank] ?? t('考核') })
        : t('先完成本级的全部任务，再申请{0}。高一级身份同时拥有低一级的全部权限。', { 0: NEXT[p.rank] ?? t('考核') })}</p>
    </>
  );
}

// 首页「我的待办」里的一节：本人的身份和主线进度
export function PathMine() {
  const { data } = useViews<{ people: PathPerson[] }>({ people: ['path_person'] });
  const p = data?.people.find((x) => x.mine);
  if (!data) return null;
  if (!p) return <Empty>{t('本人的人员档案尚未对应中台账号，请联系人事岗。')}</Empty>;
  return (
    <div className="path-mine">
      <Ladder rank={p.rank} />
      <p>{tn('当前身份 {0}{1} ·', { 0: <b>{p.rank_label}</b>, 1: p.rank !== 'director' && <> {t('· 本级主线任务已完成')} <b>{p.done} / {p.tasks}</b></> })} <a href="#/path">{t('查看任务清单 →')}</a></p>
    </div>
  );
}

// 成长主线页
export function PathPage({ me, start }: { me: Me; start?: string }) {
  const { data, error, reload } = useViews<{ people: PathPerson[]; tasks: PathTask[]; changes: RankChange[]; council: { task_code: string; motion_id: string; status: string }[] }>({
    people: ['path_person'], tasks: ['path_tracker'], changes: ['rank_change'], council: ['path_council'] });
  const [act, setAct] = useState<Act | null>(null);
  const [pick, setPick] = useState(start ?? '');
  const [rank, setRank] = useState('');
  if (!data) return <Loading error={error} />;
  const mine = data.people.find((p) => p.mine);
  const others = data.people.filter((p) => !p.mine);
  const seesAll = others.length > 0;
  const sel = data.people.find((p) => p.person_id === pick && !p.mine);
  const rows = others.filter((p) => !rank || p.rank === rank).sort((a, b) => RANKS.findIndex(([k]) => k === b.rank) - RANKS.findIndex(([k]) => k === a.rank)
    || (a.no ? 0 : 1) - (b.no ? 0 : 1) || (a.no ?? '').localeCompare(b.no ?? '', 'en', { numeric: true }) || a.person_name.localeCompare(b.person_name, 'zh'));
  const rankAct = (p: PathPerson): Act => ({ title: t('认定身份：{person_name}', { person_name: p.person_name }), label: t('认定'),
    hint: t('当前为 {rank_label}{0}{1}。身份靠完成任务并通过考核取得，由中心负责人认定；升降都记一条，写明依据，并通知本人。', { rank_label: p.rank_label, 0: p.rank !== 'director' ? t('，本级主线任务已完成 {done} / {tasks}', { done: p.done, tasks: p.tasks }) : '', 1: p.rank !== 'director' && p.done < p.tasks ? t('，尚未全部完成') : '' }),
    fields: [{ name: 'rank', label: t('身份'), options: RANKS.filter(([k]) => k !== p.rank).map(([k, en, ab]) => [k, ab ? t('{en}（{ab}）', { en, ab }) : en]) },
      { name: 'basis', label: t('依据'), type: 'area', value: '' }],
    run: (v) => rpc('set_rank', { person: p.person_id, rank: v.rank, basis: v.basis }) });
  const histOf = (id: string) => data.changes.filter((c) => c.person_id === id).sort((a, b) => b.decided_at.localeCompare(a.decided_at));
  const History = ({ id }: { id: string }) => { const h = histOf(id); return h.length === 0 ? null : (
    <ul className="path-hist">{h.map((c) => <li key={c.id}>{day(c.decided_at)} {tn('{from_label} → {0}{1}。依据：', { from_label: c.from_label, 0: <b>{c.to_label}</b>, 1: c.decided_by_name ? t('，{decided_by_name} 认定', { decided_by_name: c.decided_by_name }) : '' })}{c.basis}</li>)}</ul>); };

  return (
    <div className="wb">
      <div className="top"><h2>{t('成长主线')}</h2></div>
      <p className="lede">{t('每个人加入中心即为独立研究者。身份分 Intern（RI）、Assistant（RA）、Researcher、Rising Star、PI、Director 六种，靠完成本级的全部主线任务并通过考核取得，不看学籍。 每条任务写明由谁认定：中台自动的按记录判定，其余由对应岗位确认。依据《The Path of an Independent Researcher》草案第五十三版。')}</p>

      <section className="wb-sec">
        <h3>{t('本人')} {mine && <span className="h3sub">{mine.person_name} · {mine.rank_label}</span>}</h3>
        {!mine ? <Empty>{t('本人的人员档案尚未对应中台账号，请联系人事岗。')}</Empty> : <>
          <Ladder rank={mine.rank} />
          <Track p={mine} tasks={data.tasks} onAct={data.tasks.some((tv) => tv.mine && tv.can_confirm) ? setAct : undefined} council={data.council} onAsk={setAct} />
          <History id={mine.person_id} />
        </>}
      </section>

      <GrowthSections me={me} rank={mine?.rank ?? null} tasksDone={!!mine && mine.tasks > 0 && mine.done >= mine.tasks} />

      {mine && <PeriodRecords />}

      {seesAll && (
        <section className="wb-sec">
          <h3>{t('全中心')} <span className="h3sub">{others.length} {t('人 · 在岗与非编')}</span></h3>
          <div className="tabs" style={{ marginBottom: 12 }}>
            <button aria-pressed={rank === ''} onClick={() => setRank('')}>{t('全部')}</button>
            {RANKS.map(([k, en, ab]) => { const n = others.filter((p) => p.rank === k).length; return n === 0 ? null :
              <button key={k} aria-pressed={rank === k} onClick={() => setRank(k)}>{ab || en} {n}</button>; })}
          </div>
          {rows.length === 0 ? <Empty>{t('没有符合条件的人员。')}</Empty> : (
            <div className="scroll"><table className="wb-table">
              <thead><tr><th>{t('姓名')}</th><th>{t('身份')}</th><th className="r">{t('本级任务')}</th><th>{t('最近认定')}</th><th /></tr></thead>
              <tbody>{rows.map((p) => (
                <tr key={p.person_id} className={p.person_id === pick ? 'sel' : ''}>
                  <td><b>{p.person_name}</b>{p.no && <span className="sub2">{p.no}</span>}{!p.user_id && <span className="sub2">{t('尚未登录')}</span>}</td>
                  <td>{p.rank_label}</td>
                  <td className="r">{p.rank === 'director' ? '—' : `${p.done} / ${p.tasks}`}</td>
                  <td>{p.rank_since ? day(p.rank_since) : '—'}</td>
                  <td className="r"><div className="acts">
                    <button className="ghost sm" onClick={() => setPick(p.person_id === pick ? '' : p.person_id)}>{p.person_id === pick ? t('收起') : t('任务清单')}</button>
                    {p.can_set_rank && <button className="ghost sm" onClick={() => setAct(rankAct(p))}>{t('认定身份')}</button>}
                  </div></td>
                </tr>))}</tbody>
            </table></div>
          )}
          {sel && <div className="path-sel">
            <h3>{sel.person_name} <span className="h3sub">{sel.rank_label}</span></h3>
            <Ladder rank={sel.rank} />
            <Track p={sel} tasks={data.tasks} onAct={setAct} />
            <History id={sel.person_id} />
          </div>}
        </section>
      )}
      {mine?.can_set_rank && !seesAll && <p className="hint">{t('认定身份在「全中心」一节办理。')}</p>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
      {me.role === 'director' && mine && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => setAct(rankAct(mine))}>{t('认定本人身份')}</button></div>}
    </div>
  );
}

// 各期记录（原个人卡片「各期记录」，0620 搬到这里）：每期讲座、研讨会有没有签到，双周表、阶段稿有没有登记。实心为已签到或已完成
interface PeriodRec { period_start: string; lecture: number | null; seminar: number | null; biweekly: number | null; progress: number | null; snapshot: number }
function PeriodRecords() {
  const { data } = useViews<{ rec: PeriodRec[] }>({ rec: ['period_record'] }, 'path-rec');
  if (!data || data.rec.length === 0) return null;
  const rows = [...data.rec].sort((a, b) => a.period_start.localeCompare(b.period_start));
  return (
    <section className="wb-sec">
      <h3>{t('各期记录')} <span className="h3sub">{t('实心为已签到或已完成')}</span></h3>
      <div className="scroll"><table className="path-rec">
        <thead><tr><th />{rows.map((r) => <th key={r.period_start}>{day(r.period_start).slice(5)}</th>)}</tr></thead>
        <tbody>{([[t('周日讲座'), 'lecture'], [t('主题研讨会'), 'seminar'], ...(rows.some((r) => r.biweekly != null) ? [[t('双周表已登记（2027-01-04 一期起已停）'), 'biweekly']] : []), ...(rows.some((r) => r.progress != null) ? [[t('研究单元有推进'), 'progress']] : []), [t('阶段稿收录'), 'snapshot']] as [string, keyof PeriodRec][]).map(([n, k]) => (
          <tr key={k}><td>{n}</td>{rows.map((r) => { const v = r[k] as number | null; return <td key={r.period_start}><i className={v === 2 ? 'c2' : v === 1 ? 'c1' : v == null ? 'na' : ''} title={v == null ? t('不适用或未登记') : v === 2 ? t('完成') : v === 1 ? t('以前的记录') : t('未完成')} /></td>; })}</tr>))}</tbody>
      </table></div>
    </section>
  );
}
