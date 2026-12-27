// 财务人事会议（/finmeet）：左边是各场会（下一场在最上面），右边是选中那一场的议程和能办的事；交办事项是一张表。一场会的地址是 /finmeet/<编号>。
// 数据、谁能提交、谁能记、谁能开会与 finmeet.tsx 相同，表单也用那里的
import { useState } from 'react';
import { useRoute } from '@/app/Shell';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { rpc, useViews, type Me, type PeoplePick } from '../../api';
import { go } from '../../bridge';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { ITEM_ST, ST, assignAct, itemUpdateAct, submitAct, type FinItem, type FinParts, type FinSession, type FinTopic } from '../../finmeet';
import { OpenMeeting } from '../../live';
import type { Act } from '../../pages/Caps';
import { FinanceSeries, bjAt } from '../../schedule';
import { ActDialog, Loading } from '../kit';
import { Group, GroupRow } from '../group';
import { Blank, Btn, SectionHead } from '../split';
import { DataTable } from '../table';
import { PAGE } from '../more';
import { FinTabs, ListGroup, ListRow, ObjTitle, PrimaryBtn, Split, State, TableBar, pickCls, useFinBar, useKeep } from './kit';
import { Wide } from '../bits';

const HOME = '#/finmeet';
export function NativeFinMeet({ me, id }: { me: Me; id: string }) {
  const tab = new URLSearchParams(useRoute().split('?')[1] ?? '').get('f') === 'items' ? 'items' : 'meet';
  return <FinTabs tabs={[['meet', t('会议')], ['items', t('交办')]]} value={tab} onChange={(k) => go(k === 'items' ? `${HOME}?f=items` : HOME, true)} label={t('财务人事会议')}><Body me={me} id={id} tab={tab} /></FinTabs>;
}

function Body({ me, id, tab }: { me: Me; id: string; tab: string }) {
  const { data, error, reload } = useViews<{ ss: FinSession[]; items: FinItem[]; topics: FinTopic[]; roster: { user_id: string; name: string; post: string }[]; people: PeoplePick[] }>(
    { ss: ['finmeet'], items: ['finmeet_item'], topics: ['finmeet_topic'], roster: ['finmeet_roster'], people: ['people_pick'] });
  const mobile = useIsMobile();
  const [act, setAct] = useState<Act | null>(null), [err, setErr] = useState(''), [kw, setKw] = useKeep('finmeet.kw', ''), [st, setSt] = useKeep('finmeet.st', '');
  const ss = [...(data?.ss ?? [])].sort((a, b) => (a.starts_at ?? a.held_on).localeCompare(b.starts_at ?? b.held_on));
  const next = ss.find((s) => s.status === 'open') ?? ss.find((s) => s.status === 'scheduled'), past = ss.filter((s) => s !== next && s.status !== 'scheduled').reverse();
  const cur = [next, ...past].find((s) => s?.id === id) ?? (mobile ? undefined : next ?? past[0]);
  const doing = data?.items.filter((x) => x.status === 'open').length ?? 0;
  useFinBar({ status: tab === 'items' ? t('进行中 {0} 项', { 0: doing }) : undefined, primary: tab === 'meet' && cur && cur === next && cur.can_submit ? <PrimaryBtn onClick={() => setAct(submitAct(cur))}>{t('提交事项')}</PrimaryBtn> : undefined }, [data, tab, cur?.id]);
  if (!data) return <Loading error={error} />;
  const q = kw.trim().toLowerCase(), stOf = (x: FinItem) => ITEM_ST[x.state][1];
  const items = data.items.filter((x) => (!st || stOf(x) === st) && (!q || `${x.title} ${x.owner_name ?? ''}`.toLowerCase().includes(q))).sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const withdraw = (x: string) => { setErr(''); rpc('finmeet_withdraw', { topic: x }).then(reload).catch((e) => setErr((e as Error).message)); };
  const dialog = act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />;
  if (tab === 'items') return <Wide>{data.items.length > 0 && <TableBar search={{ value: kw, onChange: setKw, label: t('搜事项、负责人') }}><select className={pickCls} aria-label={t('按状态筛选')} value={st} onChange={(e) => setSt(e.target.value)}><option value="">{t('全部状态')}</option>{[...new Set(data.items.map(stOf))].map((x) => <option key={x}>{x}</option>)}</select></TableBar>}{items.length === 0 && data.items.length > 0 ? <Blank action={<Btn onClick={() => { setKw(''); setSt(''); }}>{t('清除筛选')}</Btn>}>{t('没有符合条件的交办事项。')}</Blank> : items.length === 0 ? <Blank action={<Btn href={HOME}>{t('看会议')}</Btn>}>{t('还没有交办事项。')}</Blank> : <DataTable page={PAGE} label={t('交办事项')} rows={items} id={(x) => x.id} cols={[
    { key: 'title', label: t('事项'), main: true, wrap: true, cell: (x) => <a href={`#/tasks/${x.id}`} className="hover:text-brand">{x.title}</a>, sort: (x) => x.title }, { key: 'who', label: t('负责人'), cell: (x) => x.owner_name ?? '—', sort: (x) => x.owner_name },
    { key: 'on', label: t('交办'), wide: true, cell: (x) => day(x.session_on), sort: (x) => x.session_on }, { key: 'due', label: t('完成日期'), cell: (x) => day(x.due_date), sort: (x) => x.due_date }, { key: 'st', label: t('状态'), cell: (x) => <State tone={x.state === 'overdue' ? 'alert' : x.state === 'done' ? 'done' : x.state === 'open' ? 'doing' : 'off'}>{ITEM_ST[x.state][1]}</State>, sort: (x) => x.state },
    { key: 'pro', label: t('进度'), wrap: true, wide: true, cell: (x) => note(x), sort: note }, { key: 'go', label: '', right: true, cell: (x) => x.can_update && <Btn onClick={() => setAct(itemUpdateAct(x))}>{t('更新')}</Btn> },
  ]} phoneRow={(x) => <div className="flex min-h-14 items-center gap-3 px-3.5 py-2.5"><span className="min-w-0 flex-1"><a href={`#/tasks/${x.id}`} className="block text-body">{x.title}</a><span className="mt-0.5 block text-small text-muted-foreground">{[x.owner_name, day(x.due_date), ITEM_ST[x.state][1], note(x)].filter(Boolean).join(' · ')}</span></span>{x.can_update && <Btn onClick={() => setAct(itemUpdateAct(x))}>{t('更新')}</Btn>}</div>} />}{dialog}</Wide>;
  const row = (s: FinSession) => <ListRow key={s.id} title={bjAt(s.starts_at, s.held_on)} value={ST[s.status][1]} selected={s === cur} href={`${HOME}/${s.id}`} />;
  const rule = <div className="px-2.5 pt-2 text-small text-muted-foreground"><p className="mb-2">{t('参会')}：{data.roster.map((r) => t('{name}（{post}）', { name: r.name, post: r.post })).join(t('、'))}</p><Legacy className="fin-series"><FinanceSeries canRun={me.role === 'director' || can(me, 'budget.evaluate')} /></Legacy></div>;
  return (
    <>
      <Split open={!!cur} list={<>{next && <ListGroup title={next.status === 'open' ? t('正在开') : t('下一场')}>{row(next)}</ListGroup>}{!next && <p className="px-2.5 py-3 text-sub text-muted-foreground">{t('往后还没有排期。')}</p>}{past.length > 0 && <ListGroup title={t('以前的会')} right={past.length}>{past.map(row)}</ListGroup>}{rule}</>}
        detail={cur ? <Meeting s={cur} main={cur === next} mine={data.topics.filter((x) => x.session_id === cur.id && !x.withdrawn_at && x.mine && x.can_withdraw)} withdraw={withdraw} onAssign={() => setAct(assignAct(cur, data.people))} err={err} /> : <Blank>{t('还没有排期。设好排期规则后，会按规则排出。')}</Blank>} />
      {dialog}
    </>
  );
}
const note = (x: FinItem) => (x.status === 'done' ? x.close_note ?? x.progress ?? '' : x.progress ?? '');

function Meeting({ s, main, mine, withdraw, onAssign, err }: { s: FinSession; main: boolean; mine: FinTopic[]; withdraw: (id: string) => void; onAssign: () => void; err: string }) {
  return <>
    <ObjTitle title={bjAt(s.starts_at, s.held_on)} back={{ label: t('财务人事会议'), href: HOME }}
      sub={[ST[s.status][1], main && s.status === 'scheduled' && (s.can_submit ? t('会前提交 {0}（北京时间）截止。', { 0: bjAt(s.submit_until) }) : t('会前提交已截止，事项请在会上提出。'))].filter(Boolean).join(' · ')}
      actions={<>{s.event_id && <Btn href={`#/live/${s.event_id}`}>{t('会议现场')}</Btn>}{s.meet_url && <a href={s.meet_url} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-full bg-[var(--zz-fill)] px-3.5 text-sub font-medium">{t('视频会议')}</a>}
        {s.can_record && <Btn onClick={onAssign}>{t('记交办事项')}</Btn>}{main && s.can_run && s.status === 'scheduled' && <Legacy><OpenMeeting kind="finance" label={t('开会')} /></Legacy>}</>} />
    {err && <p role="alert" className="mb-3 rounded-xl bg-[var(--zz-fill)] px-3.5 py-3 text-sub">{err}</p>}
    {mine.length > 0 && <><SectionHead>{t('本人提交')}</SectionHead><Group>{mine.map((x) => <GroupRow key={x.id} className="gap-3"><span className="min-w-0 flex-1">{x.title}</span><Btn onClick={() => withdraw(x.id)}>{t('撤回')}</Btn></GroupRow>)}</Group></>}
    {s.agenda_parts ? <Agenda p={s.agenda_parts} /> : <Blank>{t('这场会已取消。')}</Blank>}
  </>;
}

// 议程四部分，逐条编号
function Agenda({ p }: { p: FinParts }) {
  const parts: [string, FinParts['review'], string][] = [[t('上次分工的执行情况'), p.review, t('上次没有分工')], [t('财务'), p.finance, t('无')], [t('人事'), p.hr, t('无')], [t('决策与分工'), p.decide, t('暂无待决定的事项；参会人可在开会前 24 小时以前提交')]];
  return <>{parts.map(([h, rows, none], i) => <section key={h}><SectionHead note={i === 0 ? `${t('数据：')}${p.window}` : undefined}>{h}</SectionHead>
    <Group>{rows.length === 0 ? <GroupRow className="text-muted-foreground">{none}</GroupRow> : rows.map((x, j) => <GroupRow key={j} className="items-start gap-3 py-2.5"><span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">{j + 1}</span><span className="min-w-0 flex-1">{x.line}</span></GroupRow>)}</Group></section>)}</>;
}
