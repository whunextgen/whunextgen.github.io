// 人员 › 招聘：/recruit[?show=interview|deciding|hired|closed]，一张申请人的表，按状态分段；/recruit/calendar 是面试日历；/recruit/check 是要核对的。
// 只推荐过人的看到自己推荐的；面试官看到自己那几场（/recruit/mine）。
import { useState } from 'react';
import { rpc, useViews, type Me } from '../../api';
import { can, day } from '../../ui';
import { LOCALE, t } from '../../i18n';
import { go } from '../../bridge';
import type { HrNav } from '../../nav';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Legacy } from '@/components/legacy';
import { InterviewCalendar } from '../../pages/hr/InterviewCalendar';
import { MyInterviews } from './InterviewWork';
import { Loading, Segmented, notify } from '../kit';
import { Group } from '../group';
import { ActHost, NavRow, Primary, type ListAct } from '../list';
import { Blank, Btn } from '../split';
import { DataTable, PickBar, type Col } from '../table';
import { dropAct, recommendAct } from './candActs';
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
  return <div className="mx-auto max-w-[880px] pt-4 pb-8"><MyInterviews me={me} /></div>;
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

// 登记满多久的；成批清理旧申请人时用
const AGES: [string, string][] = [['30', t('一个月以前')], ['90', t('三个月以前')], ['180', t('半年以前')]];
const ago = (d: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(Date.now() - d * 864e5);
// 没有姓名的、看着不像申请的，带上来信主题
const nameOf = (c: CandRow) => (c.letter == null ? <b className="font-medium">{c.name}</b> : <span><b className={cn('font-medium', c.name === '未填姓名' && 'text-muted-foreground')}>{c.name === '未填姓名' ? t('未填姓名') : c.name}</b><span className="ml-2 text-sub text-muted-foreground">{c.letter || t('没有主题')}</span></span>);

function List({ me, data, query, reload }: { me: Me; data: CandList; query: string; reload: () => void }) {
  const mobile = useIsMobile(), n = data.counts!, edit = can(me, 'recruit.manage'), boss = me.role === 'director';
  const want = new URLSearchParams(query).get('show') as Show;
  const show: Show = SHOWS.some(([k]) => k === want) ? want : 'new';
  const [q, setQ] = useState(''), [kind, setKind] = useState(''), [age, setAge] = useState(''), [picked, setPicked] = useState<Set<string>>(new Set());
  const [act, setAct] = useState<ListAct | null>(null);
  const extra = useViews<{ check: CheckRow[] }>({ check: ['people_check'] });
  const open = (k: Show) => { setPicked(new Set()); go(`#/recruit${k === 'new' ? '' : `?show=${k}`}`, true); };
  const rows = data.rows.filter((c) => of(show, c) && (!kind || c.apply_kind === kind) && (!age || c.entered_on.slice(0, 10) <= ago(Number(age))) && (!q.trim() || hit(q, c.name, c.origin, c.direction, c.source, c.letter)));
  const add: ListAct = { title: t('登记申请人'), submitLabel: t('登记'), hint: t('简历文件放在飞书或其他云文档，这里填链接。'), fields: candFields(), run: async (v) => { const id = await rpc('save_candidate', candBody(null, v)); reload(); notify.ok(t('已登记')); go(candHref(String(id))); } };
  useToolbar({ title: t('招聘'), status: [n.new > 0 && t('{n} 人待处理', { n: n.new }), n.deciding > 0 && t('{n} 人待决定', { n: n.deciding })].filter(Boolean).join(' · ') || t('没有等着办的'), primary: edit ? <Primary onClick={() => setAct(add)}>{t('登记申请人')}</Primary> : undefined }, [n.new, n.deciding, edit]);
  // 成批「不再考虑」只有中心负责人能办
  const able = boss && show === 'new', chosen = able ? rows.filter((c) => picked.has(c.id)) : [];
  const state = (c: CandRow) => (c.interview && c.status === 'interview' ? [t(c.interview.label), when(c.interview.at)].filter(Boolean).join(' · ') : c.held ? t('放着的') : c.status === 'new' && c.recommendation ? ADVICE[c.recommendation] : c.status === 'hired' ? c.join_kind_label && t(c.join_kind_label) : '');
  const cols: Col<CandRow>[] = [
    { key: 'name', label: t('姓名'), main: true, sort: (c) => c.name, cell: (c) => nameOf(c) },
    { key: 'kind', label: t('申请岗位'), sort: (c) => c.apply_kind, cell: (c) => t(c.apply_kind) },
    { key: 'origin', label: t('学校'), wrap: true, sort: (c) => c.origin, cell: (c) => c.origin && <span className="line-clamp-1">{c.origin}</span> },
    { key: 'direction', label: t('研究方向'), wrap: true, wide: true, sort: (c) => c.direction, cell: (c) => c.direction && <span className="line-clamp-1">{c.direction}</span> },
    { key: 'status', label: t('状态'), sort: (c) => state(c) || c.status_label, cell: (c) => <Mark kind="candidate" status={c.status}>{state(c) || t(c.status_label)}</Mark> },
    show === 'hired' || show === 'closed' ? { key: 'decided', label: t('决定日期'), right: true, sort: (c) => c.decided_at, cell: (c) => c.decided_at && day(c.decided_at) } : { key: 'entered', label: t('登记日期'), right: true, sort: (c) => c.entered_on, cell: (c) => day(c.entered_on) }];
  const filtered = !!(q.trim() || kind || age);
  const empty: Record<Show, string> = { new: t('没有待处理的申请人。'), interview: t('没有在面试的人。'), deciding: t('没有等决定的人。'), hired: t('还没有录用过人。'), closed: t('没有不录用或放弃的人。') };
  return (
    <div className="mx-auto max-w-[1320px] space-y-4 pt-4 pb-8">
      {chosen.length > 0 ? <PickBar n={chosen.length} onClear={() => setPicked(new Set())}><Button type="button" onClick={() => setAct(dropAct(chosen.map((c) => c.id), () => setPicked(new Set())))}>{t('不再考虑')}</Button></PickBar> : <div className="flex flex-wrap items-center gap-2">
        <Segmented value={show} onChange={open} label={t('按状态看')} className="max-md:w-full" options={SHOWS.map(([k, l]) => [k, mobile ? l : `${l} ${n[k]}`])} />
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 max-md:w-full max-md:flex-none max-md:flex-wrap">
          <Input type="search" className="h-8 min-w-0 max-md:flex-1 md:max-w-64" aria-label={t('搜索申请人')} placeholder={t('搜姓名、学校、方向')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Pick1 label={t('申请岗位')} all={t('全部岗位')} value={kind} onChange={setKind} options={APPLY_KINDS.filter((k) => data.rows.some((c) => c.apply_kind === k)).map((k) => [k, t(k)])} />
          {show === 'new' && <Pick1 label={t('登记时间')} all={t('全部时间')} value={age} onChange={setAge} options={AGES} />}
          <View value="list" check={extra.data?.check.length} />
        </div>
      </div>}
      {rows.length === 0 ? <Blank action={filtered ? <Btn onClick={() => { setQ(''); setKind(''); setAge(''); }}>{t('清掉筛选')}</Btn> : edit && show === 'new' ? <Btn onClick={() => setAct(add)}>{t('登记申请人')}</Btn> : <Btn onClick={() => open('new')}>{t('看待处理的')}</Btn>}>{filtered ? t('没有匹配的申请人。') : empty[show]}</Blank>
        : <DataTable key={show} rows={rows} cols={cols} id={(c) => c.id} href={(c) => candHref(c.id)} label={t('申请人')} pick={able ? { on: picked, set: setPicked, name: (k) => rows.find((c) => c.id === k)?.name ?? '' } : undefined} phone={(c) => ({ title: nameOf(c), sub: [t(c.apply_kind), c.origin].filter(Boolean).join(' · '), value: state(c) || undefined })} />}
      {(data.remaining ?? 0) > 0 && <p className="px-1 text-sub text-muted-foreground">{t('只列出前 {n} 人，还有 {m} 人没有列出。', { n: data.returned, m: data.remaining })}</p>}
      {show === 'new' && !!n.other_mails && <p className="px-1 text-sub text-muted-foreground">{t('另有 {n} 封来信没有算申请，', { n: n.other_mails })}<a className="text-brand hover:underline" href="#/admin/recruit">{t('在「设置 › 招聘」的邮件库里看')}</a></p>}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}
