// 人员 › 招聘：/recruit[?show=interview|deciding|hired|closed]，一张申请人的表，按状态分段；/recruit/calendar 是面试日历；/recruit/check 是要核对的。
// 只推荐过人的看到自己推荐的；面试官看到自己那几场（/recruit/mine），办理用原来的面试组件。
import { useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews, type Me } from '../../api';
import { can, day } from '../../ui';
import { LOCALE, t } from '../../i18n';
import { go } from '../../bridge';
import type { HrNav } from '../../nav';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Legacy } from '@/components/legacy';
import { InterviewCalendar } from '../../pages/hr/InterviewCalendar';
import { Recruit } from '../../pages/hr/Recruit';
import { Loading, Segmented, notify } from '../kit';
import { Group } from '../group';
import { ActHost, NavRow, Primary, type ListAct } from '../list';
import { Blank, Btn } from '../split';
import { DataTable, type Col } from '../table';
import { inviteAct, recommendAct, type Tpl, type TplDefault } from './candActs';
import { APPLY_KINDS, Mark, Pick1, candBody, candFields, candHref, hit, personHref, useRead, type CandList, type CandRow } from './data';

type Show = 'new' | 'interview' | 'deciding' | 'hired' | 'closed';
const SHOWS: [Show, string][] = [['new', t('待处理')], ['interview', t('面试')], ['deciding', t('待决定')], ['hired', t('已录用')], ['closed', t('没有录用')]];
const of = (s: Show, c: CandRow) => (s === 'closed' ? c.status === 'reject' || c.status === 'withdrawn' : c.status === s);
export const when = (v: string | null | undefined) => (v ? new Date(v).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
export const ADVICE: Record<string, string> = { interview: t('建议面试'), decline: t('建议不面试'), uncertain: t('信息不足') };
export interface Talent { id: string; state: string; kind: string | null; category: string | null; revision: number; email: string | null; application_id: string | null; application_revision: number | null; mail_id: string | null; profile: Record<string, unknown> | null; completed_at: string | null }

const View = ({ value, check }: { value: 'list' | 'calendar'; check?: number }) => <><Segmented value={value} onChange={(v) => go(v === 'list' ? candHref() : '#/recruit/calendar', true)} label={t('看法')} options={[['list', t('名单')], ['calendar', t('日历')]]} />{!!check && <Btn href="#/recruit/check">{t('{n} 条要核对', { n: check })}</Btn>}</>;

export function NativeRecruit({ me, hrNav, view, query }: { me: Me; hrNav: HrNav; view: '' | 'calendar' | 'check' | 'mine'; query: string }) {
  const { data, error, reload } = useRead<CandList>('candidate_list', { filter: { status: 'all', limit: 500 } });
  if (!data) return <Loading error={error} />;
  if (view === 'calendar') return hrNav.calendar || data.scope === 'all' ? <Calendar list={data.scope === 'all'} /> : <None />;
  if (view === 'check') return <Checks />;
  if (view === 'mine') return <Mine me={me} />;
  if (data.scope !== 'all') return <Own data={data} reload={reload} mine={hrNav.recruit} />;
  return <List me={me} data={data} query={query} reload={reload} />;
}
const None = () => { useToolbar({ title: t('招聘') }); return <div className="mx-auto max-w-[880px] pt-4"><Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('你的账号看不到面试日历。')}</Blank></div>; };

// 不管招聘的成员：推荐新人，看自己推荐过的人和结果；当面试官的，从这里进自己的面试
function Own({ data, reload, mine }: { data: CandList; reload: () => void; mine: boolean }) {
  const units = useViews<{ rows: { id: string; name: string; layer: string; active: boolean }[] }>({ rows: ['project'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const open = () => setAct(recommendAct((units.data?.rows ?? []).filter((u) => u.layer === 'paper' && u.active).map((u): [string, string] => [u.id, u.name]).sort((a, b) => a[1].localeCompare(b[1], 'zh'))));
  useToolbar({ title: t('推荐新人'), primary: <Primary onClick={open}>{t('推荐新人')}</Primary> }, [!!units.data]);
  return <div className="mx-auto max-w-[880px] space-y-3 pt-4 pb-8">
    <p className="px-1 text-sub text-muted-foreground">{t('这里只有你推荐的人。')}</p>
    {data.rows.length === 0 ? <Blank action={<Btn onClick={open}>{t('推荐新人')}</Btn>}>{t('你还没有推荐过人。')}</Blank>
      : <Group>{data.rows.map((c) => <NavRow key={c.id} strong title={c.name} sub={[t(c.apply_kind), c.origin].filter(Boolean).join(' · ')} value={<Mark kind="candidate" status={c.status}>{t(c.status_label)}</Mark>} href={candHref(c.id)} />)}</Group>}
    {mine && <Btn href="#/recruit/mine">{t('看我的面试')}</Btn>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </div>;
}

function Calendar({ list }: { list: boolean }) {
  useToolbar({ title: t('面试日历') }, []);
  return <div className="mx-auto max-w-[1320px] space-y-3 pt-4 pb-8"><div className="flex items-center gap-2">{list ? <View value="calendar" /> : <Btn href="#/recruit/mine">{t('我的面试')}</Btn>}</div><Legacy className="in-tab"><InterviewCalendar /></Legacy></div>;
}
function Mine({ me }: { me: Me }) {
  useToolbar({ title: t('我的面试'), back: { label: t('首页'), href: '#/' } }, []);
  return <div className="mx-auto max-w-[1000px] pt-4 pb-8"><Legacy className="in-tab"><Recruit me={me} /></Legacy></div>;
}
interface CheckRow { kind: string; title: string; detail: string; obj_kind: string; obj_id: string }
function Checks() {
  const { data, error } = useViews<{ rows: CheckRow[] }>({ rows: ['people_check'] });
  useToolbar({ title: t('要核对的'), back: { label: t('招聘'), href: candHref() } }, []);
  if (!data) return <Loading error={error} />;
  const groups = [...new Set(data.rows.map((r) => r.title))];
  return <div className="mx-auto max-w-[880px] space-y-5 pt-4 pb-8"><p className="px-1 text-sub text-muted-foreground">{t('合并旧资料时拿不准、没有替人猜的。点进去改好资料或做个决定，这里就没有了。')}</p>
    {groups.length === 0 ? <Blank action={<Btn href={candHref()}>{t('回到招聘')}</Btn>}>{t('没有要核对的。')}</Blank>
      : groups.map((g) => <section key={g}><h2 className="mb-1.5 px-1 text-sub font-semibold text-muted-foreground">{t(g)}</h2><Group>{data.rows.filter((r) => r.title === g).map((r) => <NavRow key={r.obj_id + r.detail} title={r.detail} href={r.obj_kind === 'person' ? personHref(r.obj_id) : candHref(r.obj_id)} />)}</Group></section>)}</div>;
}

function List({ me, data, query, reload }: { me: Me; data: CandList; query: string; reload: () => void }) {
  const mobile = useIsMobile(), n = data.counts!, edit = can(me, 'recruit.manage'), hr = can(me, 'hr.manage');
  const want = new URLSearchParams(query).get('show') as Show;
  const show: Show = SHOWS.some(([k]) => k === want) ? want : 'new';
  const [q, setQ] = useState(''), [kind, setKind] = useState(''), [picked, setPicked] = useState<string[]>([]);
  const [act, setAct] = useState<ListAct | null>(null);
  const extra = useViews<{ talents: Talent[]; tpl: Tpl[]; def: TplDefault[]; check: CheckRow[] }>({ talents: ['hr_talent'], tpl: ['hr_template'], def: ['hr_invitation_default'], check: ['people_check'] });
  const open = (k: Show) => { setPicked([]); go(`#/recruit${k === 'new' ? '' : `?show=${k}`}`, true); };
  const rows = data.rows.filter((c) => of(show, c) && (!kind || c.apply_kind === kind) && (!q.trim() || hit(q, c.name, c.origin, c.direction, c.source)))
    .sort((x, y) => (show === 'new' ? Number(!!y.recommendation) - Number(!!x.recommendation) : 0));   // 筛选过、有建议的在前
  const add: ListAct = { title: t('登记申请人'), submitLabel: t('登记'), hint: t('简历文件放在飞书或其他云文档，这里填链接。'), fields: candFields(), run: async (v) => { const id = await rpc('save_candidate', candBody(null, v)); reload(); notify.ok(t('已登记')); go(candHref(String(id))); } };
  useToolbar({ title: t('招聘'), status: [n.new > 0 && t('{n} 人待处理', { n: n.new }), n.deciding > 0 && t('{n} 人待决定', { n: n.deciding })].filter(Boolean).join(' · ') || t('没有等着办的'), primary: edit ? <Primary onClick={() => setAct(add)}>{t('登记申请人')}</Primary> : undefined }, [n.new, n.deciding, edit]);
  // 能一起发邀约的：已开始筛选、还没发过
  const talents = new Map((extra.data?.talents ?? []).map((x) => [x.id, x]));
  const ready = (c: CandRow) => hr && c.status === 'new' && talents.get(c.id)?.state === 'screening';
  const able = show === 'new' ? rows.filter(ready) : [], chosen = able.filter((c) => picked.includes(c.id));
  const toggle = (id: string) => setPicked((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  const state = (c: CandRow) => (c.interview && c.status === 'interview' ? [t(c.interview.label), when(c.interview.at)].filter(Boolean).join(' · ') : c.status === 'new' && c.recommendation ? ADVICE[c.recommendation] : c.status === 'hired' ? c.join_kind_label && t(c.join_kind_label) : '');
  const cols: Col<CandRow>[] = [
    ...(able.length ? [{ key: 'pick', label: '', cell: (c: CandRow) => (ready(c) ? <button type="button" role="checkbox" aria-checked={picked.includes(c.id)} aria-label={t('选中{0}', { 0: c.name })} onClick={() => toggle(c.id)} className="-m-2 flex p-2"><span aria-hidden className={cn('flex size-4.5 items-center justify-center rounded-[5px] border', picked.includes(c.id) ? 'border-brand bg-brand text-white' : 'border-[var(--zz-label-3)]')}>{picked.includes(c.id) && <Check className="size-3.5" />}</span></button> : null) }] : []),
    { key: 'name', label: t('姓名'), main: true, sort: (c) => c.name, cell: (c) => <span className="font-medium">{c.name}</span> },
    { key: 'kind', label: t('申请类别'), sort: (c) => c.apply_kind, cell: (c) => t(c.apply_kind) },
    { key: 'origin', label: t('学校'), wrap: true, sort: (c) => c.origin, cell: (c) => c.origin && <span className="line-clamp-1">{c.origin}</span> },
    { key: 'direction', label: t('研究方向'), wrap: true, wide: true, sort: (c) => c.direction, cell: (c) => c.direction && <span className="line-clamp-1">{c.direction}</span> },
    { key: 'status', label: t('状态'), sort: (c) => state(c) || c.status_label, cell: (c) => <Mark kind="candidate" status={c.status}>{state(c) || t(c.status_label)}</Mark> },
    show === 'hired' || show === 'closed' ? { key: 'decided', label: t('决定日期'), right: true, sort: (c) => c.decided_at, cell: (c) => c.decided_at && day(c.decided_at) } : { key: 'entered', label: t('登记日期'), right: true, sort: (c) => c.entered_on, cell: (c) => day(c.entered_on) }];
  const filtered = !!(q.trim() || kind);
  const empty: Record<Show, string> = { new: t('没有待处理的申请人。'), interview: t('没有在面试的人。'), deciding: t('没有等决定的人。'), hired: t('还没有录用过人。'), closed: t('没有不录用或放弃的人。') };
  return (
    <div className="mx-auto max-w-[1320px] space-y-4 pt-4 pb-8">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={show} onChange={open} label={t('按状态看')} className="max-md:w-full" options={SHOWS.map(([k, l]) => [k, mobile ? l : `${l} ${n[k]}`])} />
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 max-md:w-full max-md:flex-none max-md:flex-wrap">
          <Input type="search" className="h-8 min-w-0 max-md:flex-1 md:max-w-64" aria-label={t('搜索申请人')} placeholder={t('搜姓名、学校、方向')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Pick1 label={t('申请类别')} all={t('全部类别')} value={kind} onChange={setKind} options={APPLY_KINDS.filter((k) => data.rows.some((c) => c.apply_kind === k)).map((k) => [k, t(k)])} />
          <View value="list" check={extra.data?.check.length} />
        </div>
      </div>
      {chosen.length > 0 && <div role="status" className="sticky top-15 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--zz-fill-2)] px-3.5 py-2 text-sub backdrop-blur-xl"><b className="mr-auto font-medium">{t('已选 {n} 人', { n: chosen.length })}</b>
        {chosen.length < able.length && <Btn onClick={() => setPicked(able.map((c) => c.id))}>{t('全选 {n} 人', { n: able.length })}</Btn>}<Btn onClick={() => setPicked([])}>{t('不选了')}</Btn>
        <Button type="button" onClick={() => setAct(inviteAct(chosen.map((c) => ({ ...talents.get(c.id)!, name: c.name })), extra.data!.tpl, extra.data!.def, () => { setPicked([]); extra.reload(); }))}>{t('发面试邀约')}</Button></div>}
      {rows.length === 0 ? <Blank action={filtered ? <Btn onClick={() => { setQ(''); setKind(''); }}>{t('清掉筛选')}</Btn> : edit && show === 'new' ? <Btn onClick={() => setAct(add)}>{t('登记申请人')}</Btn> : <Btn onClick={() => open('new')}>{t('看待处理的')}</Btn>}>{filtered ? t('没有匹配的申请人。') : empty[show]}</Blank>
        : <DataTable key={show} rows={rows} cols={cols} id={(c) => c.id} href={(c) => candHref(c.id)} label={t('申请人')} phone={(c) => ({ title: <b className="font-medium">{c.name}</b>, sub: [t(c.apply_kind), c.origin].filter(Boolean).join(' · '), value: state(c) || undefined })} />}
      {(data.remaining ?? 0) > 0 && <p className="px-1 text-sub text-muted-foreground">{t('只列出前 {n} 人，还有 {m} 人没有列出。', { n: data.returned, m: data.remaining })}</p>}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}
