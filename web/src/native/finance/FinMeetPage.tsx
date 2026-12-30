// 财务人事会议（/finmeet）：左边是各场会（下一场在最上面），右边是选中那一场的议程和能办的事；交办事项是一张表。一场会的地址是 /finmeet/<编号>。
// 数据、谁能提交、谁能记、谁能开会与 finmeet.tsx 相同，表单也用那里的
import { useState } from 'react';
import { useRoute } from '@/app/Shell';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { rpc, useViews, type Me, type PeoplePick } from '../../api';
import { go } from '../../bridge';
import { can, day } from '../../base';
import { t } from '../../i18n';
import { ITEM_ST, ST, assignAct, itemUpdateAct, submitAct, type FinItem, type FinParts, type FinSession, type FinTopic } from '../../finmeet';
import { OpenMeeting } from '../../live';
import type { Act } from '../../pages/Caps';
import { FinanceSeries, bjAt } from '../../schedule';
import { ActDialog, Button, DataTable, Empty, Group, GroupRow, Loading, NavGroup, Page, PAGE, SelectBox, ListRow, SectionHead, Status, TableBar } from '../kit';
import { FinTabs, ObjTitle, Split, useFinBar, useKeep } from './kit';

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
  useFinBar({ status: tab === 'items' ? t('进行中 {0} 项', { 0: doing }) : undefined, primary: tab === 'meet' && cur && cur === next && cur.can_submit ? <Button main onClick={() => setAct(submitAct(cur))}>{t('提交事项')}</Button> : undefined }, [data, tab, cur?.id]);
  if (!data) return <Loading error={error} />;
  const q = kw.trim().toLowerCase(), stOf = (x: FinItem) => ITEM_ST[x.state][1];
  const items = data.items.filter((x) => (!st || stOf(x) === st) && (!q || `${x.title} ${x.owner_name ?? ''}`.toLowerCase().includes(q))).sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const withdraw = (x: string) => { setErr(''); rpc('finmeet_withdraw', { topic: x }).then(reload).catch((e) => setErr((e as Error).message)); };
  const dialog = act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />;
  if (tab === 'items') return <Page wide inner>{data.items.length > 0 && <TableBar search={{ value: kw, onChange: setKw, label: t('搜事项、负责人') }}><SelectBox fill label={t('按状态筛选')} value={st} onChange={setSt} blank={t('全部状态')} options={[...new Set(data.items.map(stOf))]} /></TableBar>}{items.length === 0 && data.items.length > 0 ? <Empty action={<Button onClick={() => { setKw(''); setSt(''); }}>{t('清除筛选')}</Button>}>{t('没有符合条件的交办事项。')}</Empty> : items.length === 0 ? <Empty action={<Button href={HOME}>{t('看会议')}</Button>}>{t('还没有交办事项。')}</Empty> : <DataTable page={PAGE} label={t('交办事项')} rows={items} id={(x) => x.id} cols={[
    { key: 'title', label: t('事项'), main: true, wrap: true, cell: (x) => <a href={`#/tasks/${x.id}`} className="hover:text-brand">{x.title}</a>, sort: (x) => x.title }, { key: 'who', label: t('负责人'), cell: (x) => x.owner_name ?? '—', sort: (x) => x.owner_name },
    { key: 'on', label: t('交办'), wide: true, cell: (x) => day(x.session_on), sort: (x) => x.session_on }, { key: 'due', label: t('完成日期'), cell: (x) => day(x.due_date), sort: (x) => x.due_date }, { key: 'st', label: t('状态'), cell: (x) => <Status tone={x.state === 'overdue' ? 'alert' : x.state === 'done' ? 'done' : x.state === 'open' ? 'doing' : 'off'}>{ITEM_ST[x.state][1]}</Status>, sort: (x) => x.state },
    { key: 'pro', label: t('进度'), wrap: true, wide: true, cell: (x) => note(x), sort: note }, { key: 'go', label: '', right: true, cell: (x) => x.can_update && <Button onClick={() => setAct(itemUpdateAct(x))}>{t('更新')}</Button> },
  ]} phoneRow={(x) => <div className="flex min-h-14 items-center gap-3 px-4 py-3"><span className="min-w-0 flex-1"><a href={`#/tasks/${x.id}`} className="block text-body">{x.title}</a><span className="mt-1 block text-small text-muted-foreground">{[x.owner_name, day(x.due_date), ITEM_ST[x.state][1], note(x)].filter(Boolean).join(' · ')}</span></span>{x.can_update && <Button onClick={() => setAct(itemUpdateAct(x))}>{t('更新')}</Button>}</div>} />}{dialog}</Page>;
  const row = (s: FinSession) => <ListRow nav key={s.id} title={bjAt(s.starts_at, s.held_on)} value={ST[s.status][1]} selected={s === cur} href={`${HOME}/${s.id}`} />;
  const rule = <div className="px-3 pt-2 text-small text-muted-foreground"><p className="mb-2">{t('参会')}：{data.roster.map((r) => t('{name}（{post}）', { name: r.name, post: r.post })).join(t('、'))}</p><Legacy className="fin-series"><FinanceSeries canRun={me.role === 'director' || can(me, 'budget.evaluate')} /></Legacy></div>;
  return (
    <>
      <Split open={!!cur} list={<>{next && <NavGroup title={next.status === 'open' ? t('正在开') : t('下一场')}>{row(next)}</NavGroup>}{!next && <p className="px-3 py-3 text-sub text-muted-foreground">{t('往后还没有排期。')}</p>}{past.length > 0 && <NavGroup title={t('以前的会')} note={past.length}>{past.map(row)}</NavGroup>}{rule}</>}
        detail={cur ? <Meeting s={cur} main={cur === next} mine={data.topics.filter((x) => x.session_id === cur.id && !x.withdrawn_at && x.mine && x.can_withdraw)} withdraw={withdraw} onAssign={() => setAct(assignAct(cur, data.people))} err={err} /> : <Empty>{t('还没有排期。设好排期规则后，会按规则排出。')}</Empty>} />
      {dialog}
    </>
  );
}
const note = (x: FinItem) => (x.status === 'done' ? x.close_note ?? x.progress ?? '' : x.progress ?? '');

function Meeting({ s, main, mine, withdraw, onAssign, err }: { s: FinSession; main: boolean; mine: FinTopic[]; withdraw: (id: string) => void; onAssign: () => void; err: string }) {
  return <>
    <ObjTitle title={bjAt(s.starts_at, s.held_on)} back={{ label: t('财务人事会议'), href: HOME }}
      sub={[ST[s.status][1], main && s.status === 'scheduled' && (s.can_submit ? t('会前提交 {0}（北京时间）截止。', { 0: bjAt(s.submit_until) }) : t('会前提交已截止，事项请在会上提出。'))].filter(Boolean).join(' · ')}
      actions={<>{s.event_id && <Button href={`#/meeting/${s.id}`}>{t('会议现场')}</Button>}{s.meet_url && <a href={s.meet_url} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-full bg-fill px-4 text-sub font-medium">{t('视频会议')}</a>}
        {s.can_record && <Button onClick={onAssign}>{t('记交办事项')}</Button>}{main && s.can_run && s.status === 'scheduled' && <Legacy><OpenMeeting kind="finance" label={t('开会')} /></Legacy>}</>} />
    {err && <p role="alert" className="mb-3 rounded-xl bg-fill px-4 py-3 text-sub">{err}</p>}
    {mine.length > 0 && <><SectionHead>{t('本人提交')}</SectionHead><Group>{mine.map((x) => <GroupRow key={x.id} className="gap-3"><span className="min-w-0 flex-1">{x.title}</span><Button onClick={() => withdraw(x.id)}>{t('撤回')}</Button></GroupRow>)}</Group></>}
    {s.agenda_parts ? <Agenda p={s.agenda_parts} /> : <Empty>{t('这场会已取消。')}</Empty>}
  </>;
}

// 议程四部分，逐条编号
function Agenda({ p }: { p: FinParts }) {
  const parts: [string, FinParts['review'], string][] = [[t('上次分工的执行情况'), p.review, t('上次没有分工')], [t('财务'), p.finance, t('无')], [t('人事'), p.hr, t('无')], [t('决策与分工'), p.decide, t('暂无待决定的事项；参会人可在开会前 24 小时以前提交')]];
  return <>{parts.map(([h, rows, none], i) => <section key={h}><SectionHead note={i === 0 ? `${t('数据：')}${p.window}` : undefined}>{h}</SectionHead>
    <Group>{rows.length === 0 ? <GroupRow className="text-muted-foreground">{none}</GroupRow> : rows.map((x, j) => <GroupRow key={j} className="items-start gap-3 py-3"><span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">{j + 1}</span><span className="min-w-0 flex-1">{x.line}</span></GroupRow>)}</Group></section>)}</>;
}
