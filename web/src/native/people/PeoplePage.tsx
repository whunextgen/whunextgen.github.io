// 人员 › 名单：/people[?show=none|joining|left|ignored]。一人一行，点一行进他的页；选中几个人后出现「安排到研究单元」。
// 最上面是登录过、还没有档案的账号，办完就没有了。教师在名单里，不算未安排。
// 数据只取一次（people_list 一次给全），搜索、筛选在页面上做；只看得到本人的，直接进本人的页。
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Ellipsis } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews, type Me, type User } from '../../api';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Loading, Segmented, notify } from '../kit';
import { Group, GroupHead } from '../group';
import { ActHost, NavRow, Primary, type ListAct } from '../list';
import { Blank, Btn, MenuButton } from '../split';
import { DataTable, type Col } from '../table';
import { confirmAct, ignoreAct, mergeAct } from './personActs';
import { PickUnit } from './PickUnit';
import { KINDS, Pick1, WORK_MODES, PersonMark, hit, personBody, personFields, personHref, useRead, type PeopleList, type PersonPane, type PersonRow } from './data';

type Show = 'on' | 'none' | 'joining' | 'left' | 'ignored';
const SHOWS: Show[] = ['on', 'none', 'joining', 'left', 'ignored'];
const byName = (a: PersonRow, b: PersonRow) => a.name.localeCompare(b.name, 'zh');
const RANK = ['director', 'pi', 'rising_star', 'researcher', 'assistant', 'intern'];

const Box = ({ on }: { on: boolean }) => <span aria-hidden className={cn('flex size-4.5 items-center justify-center rounded-[5px] border', on ? 'border-brand bg-brand text-white' : 'border-[var(--zz-label-3)]')}>{on && <Check className="size-3.5" />}</span>;

export function NativePeople({ me, query }: { me: Me; query: string }) {
  const params = new URLSearchParams(query), want = params.get('show') as Show;
  const show: Show = SHOWS.includes(want) ? want : 'on';
  const mobile = useIsMobile(), edit = can(me, 'people.manage'), director = me.role === 'director';
  const all = useRead<PeopleList>('people_list', { filter: { status: 'all', limit: 500 } });
  const ign = useRead<PeopleList>('people_list', { filter: { status: 'ignored', limit: 500 } }, show === 'ignored');
  const [q, setQ] = useState(''), [kind, setKind] = useState(''), [mode, setMode] = useState('');
  const [picked, setPicked] = useState<string[]>([]), [picking, setPicking] = useState(false), [placing, setPlacing] = useState(false);
  const [act, setAct] = useState<ListAct | null>(null);
  const data = all.data, n = data?.counts;
  const reload = () => { all.reload(); if (show === 'ignored') ign.reload(); };
  // 只看得到本人的：旧地址里带着要看哪一段（入职、考核、离开）的，进本人那一段
  const self = data?.scope === 'self';
  useEffect(() => { if (self) go(personHref('me', (params.get('pane') ?? '') as PersonPane), true); }, [self]);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = (k: Show) => { setPicked([]); go(`#/people${k === 'on' ? '' : `?show=${k}`}`, true); };

  const add: ListAct = { title: t('登记人员'), submitLabel: t('登记'), hint: t('录用的人由录用自动建档，不用在这里登记。这里登记没有经过招聘的人，或补录早已离开的人。'),
    fields: [...personFields().slice(0, 2), { name: 'status', label: t('状态'), type: 'radio', options: [['active', t('在岗')], ['offroll', t('非编')], ['left', t('已离开（补录）')]], value: 'active' }, ...personFields().slice(2),
      { name: 'left', label: t('离开日期（补录时填）'), type: 'date', value: '', required: false }],
    run: async (v) => { const id = await rpc('save_person_record', personBody(null, v.status, v)); reload(); notify.ok(t('已登记')); go(personHref(String(id))); } };
  useToolbar({ title: t('名单'), status: n ? [t('在岗 {n} 人', { n: n.on }), n.unassigned > 0 && t('{n} 人未安排', { n: n.unassigned })].filter(Boolean).join(' · ') : undefined,
    primary: edit ? <Primary onClick={() => setAct(add)}>{t('登记人员')}</Primary> : undefined }, [n?.on, n?.unassigned, edit]);

  if (!data || self) return <Loading error={all.error} />;
  if (data.scope === 'none') return <div className="mx-auto max-w-[880px] pt-4"><Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('你的账号还没有对应的档案，请联系秘书确认。')}</Blank></div>;

  const base = show === 'ignored' ? ign.data?.rows ?? [] : data.rows.filter((p) => (show === 'on' ? p.status === 'active' || p.status === 'offroll' : show === 'none' ? p.unassigned : show === 'joining' ? p.status === 'onboarding' : p.status === 'left'));
  const rows = base.filter((p) => (!kind || p.kind === kind) && (!mode || p.work_mode === mode) && (!q.trim() || hit(q, p.name, p.no, p.school, p.direction, ...p.units.map((u) => u.name)))).sort(byName);
  const pending = data.rows.filter((p) => p.status === 'pending');
  const can1 = (p: PersonRow) => director && (p.status === 'active' || p.status === 'offroll') && p.kind !== 'teacher';
  const toggle = (id: string) => setPicked((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  const chosen = rows.filter((p) => picked.includes(p.id)), able = rows.filter(can1);
  const free = data.rows.filter((p) => !p.user_id && p.status !== 'pending');
  const units = (p: PersonRow) => (p.units.length ? p.units.map((u) => u.name).join(t('、')) : p.unassigned ? t('未安排') : '');

  const cols: Col<PersonRow>[] = [
    ...(director && able.length ? [{ key: 'pick', label: '', cell: (p: PersonRow) => (can1(p) ? <button type="button" role="checkbox" aria-checked={picked.includes(p.id)} aria-label={t('选中{0}', { 0: p.name })} onClick={() => toggle(p.id)} className="-m-2 flex p-2"><Box on={picked.includes(p.id)} /></button> : null) }] : []),
    { key: 'name', label: t('姓名'), main: true, sort: (p) => p.name, cell: (p) => <span className="font-medium">{p.name}</span> },
    { key: 'rank', label: t('身份'), sort: (p) => (p.rank ? RANK.indexOf(p.rank) : null), cell: (p) => p.rank_label },
    { key: 'kind', label: t('类别'), sort: (p) => p.kind_label, cell: (p) => p.kind_label && t(p.kind_label) },
    { key: 'units', label: t('研究单元'), wrap: true, sort: (p) => units(p), cell: units },
    { key: 'status', label: t('状态'), sort: (p) => p.status_label, cell: (p) => <PersonMark p={p} /> },
    show === 'left' ? { key: 'left', label: t('离开日期'), right: true, sort: (p) => p.left_on, cell: (p) => day(p.left_on) } : { key: 'joined', label: t('加入日期'), right: true, sort: (p) => p.joined_on, cell: (p) => p.joined_on && day(p.joined_on) }];
  const empty: Record<Show, string> = { on: t('还没有在岗的人。'), none: t('都安排好了。'), joining: t('没有待入职的人。'), left: t('还没有离开的人。'), ignored: t('没有忽略过的账号。') };
  const filtered = !!(q.trim() || kind || mode);

  return (
    <div className="mx-auto max-w-[1320px] space-y-4 pt-4 pb-8">
      <Waiting rows={pending} free={free} edit={edit} onAct={setAct} reload={reload} />
      <div className="flex flex-wrap items-center gap-2">
        {show === 'ignored' ? <div className="flex items-center gap-2"><Btn onClick={() => open('on')}>{t('回到名单')}</Btn><span className="text-sub text-muted-foreground">{t('已忽略的登录账号')}</span></div>
          : <Segmented value={show} onChange={open} label={t('按状态看')} className="max-md:w-full" options={[['on', t('在岗 {n}', { n: n?.on ?? 0 })], ['none', t('未安排 {n}', { n: n?.unassigned ?? 0 })], ['joining', t('待入职 {n}', { n: n?.onboarding ?? 0 })], ['left', t('已离开 {n}', { n: n?.left ?? 0 })]]} />}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 max-md:w-full max-md:flex-none">
          <Input type="search" className="h-8 min-w-0 md:max-w-64" aria-label={t('搜索人员')} placeholder={t('搜姓名、学校、研究单元')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Pick1 label={t('类别')} all={t('全部类别')} value={kind} onChange={setKind} options={KINDS} />
          {!mobile && <Pick1 label={t('工作方式')} all={t('线上和线下')} value={mode} onChange={setMode} options={WORK_MODES} />}
          {mobile && able.length > 1 && <Button type="button" variant="secondary" onClick={() => { setPicking(!picking); setPicked([]); }}>{picking ? t('完成') : t('选择')}</Button>}
          {edit && <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" variant="secondary" size="icon" className="size-8 shrink-0" aria-label={t('更多')}><Ellipsis /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-44"><DropdownMenuItem onSelect={() => open('ignored')}>{t('已忽略的账号')}</DropdownMenuItem><DropdownMenuItem onSelect={() => go('#/admin/people')}>{t('网站、ARR、Aldine 事项')}</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}
        </div>
      </div>
      {chosen.length > 0 && <div role="status" className="sticky top-15 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--zz-fill-2)] px-3.5 py-2 text-sub backdrop-blur-xl">
        <b className="mr-auto font-medium">{t('已选 {n} 人', { n: chosen.length })}</b>
        {chosen.length < able.length && <Btn onClick={() => setPicked(able.map((p) => p.id))}>{t('全选 {n} 人', { n: able.length })}</Btn>}
        <Btn onClick={() => setPicked([])}>{t('不选了')}</Btn><Button type="button" onClick={() => setPlacing(true)}>{t('安排到研究单元')}</Button></div>}
      {show === 'ignored' && !ign.data ? <Loading error={ign.error} rows={2} />
        : rows.length === 0 ? <Blank action={filtered ? <Btn onClick={() => { setQ(''); setKind(''); setMode(''); }}>{t('清掉筛选')}</Btn> : show === 'joining' ? <Btn href="#/recruit">{t('看招聘')}</Btn> : show !== 'on' ? <Btn onClick={() => open('on')}>{t('看在岗的人')}</Btn> : edit ? <Btn onClick={() => setAct(add)}>{t('登记人员')}</Btn> : undefined}>{filtered ? t('没有匹配的人。') : empty[show]}</Blank>
        : <DataTable key={show} rows={rows} cols={cols} id={(p) => p.id} href={(p) => personHref(p.id)} label={t('人员名单')}
          phoneRow={(p) => (picking && can1(p)
            ? <button type="button" role="checkbox" aria-checked={picked.includes(p.id)} onClick={() => toggle(p.id)} className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left"><Box on={picked.includes(p.id)} />
              <span className="min-w-0 flex-1"><span className="block text-body font-medium">{p.name}</span><span className="block text-small text-muted-foreground">{units(p)}</span></span></button>
            : <NavRow title={p.name} strong sub={[p.rank_label ?? (p.kind_label && t(p.kind_label)), units(p)].filter(Boolean).join(' · ')} value={p.status === 'active' && !p.leaving && !p.away_since ? undefined : <PersonMark p={p} />} href={personHref(p.id)} />)} />}
      {(data.remaining ?? 0) > 0 && <p className="px-1 text-sub text-muted-foreground">{t('只列出前 {n} 人，还有 {m} 人没有列出。', { n: data.returned, m: data.remaining })}</p>}
      {placing && <PickUnit pick={{ k: 'add', people: chosen }} onClose={() => setPlacing(false)} onDone={(msg) => { setPicked([]); setPicking(false); reload(); notify.ok(msg); }} />}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// 多于三个时先列三个，名单不被挤到下面去
function Few<T>({ title, rows, children }: { title: string; rows: T[]; children: (r: T) => ReactNode }) {
  const [all, setAll] = useState(false), shown = all || rows.length <= 4 ? rows : rows.slice(0, 3);
  return <section aria-label={title}><GroupHead className="mt-0" right={t('{n} 个', { n: rows.length })}>{title}</GroupHead>
    <Group>{shown.map(children)}</Group>
    {rows.length > 4 && <div className="mt-2 px-1"><Btn onClick={() => setAll(!all)}>{all ? t('收起') : t('看全部 {n} 个', { n: rows.length })}</Btn></div>}</section>;
}

// 等人处理的登录账号：登录过、没有档案的，和账号在用但没有档案的（早年的账号）
function Waiting({ rows, free, edit, onAct, reload }: { rows: PersonRow[]; free: PersonRow[]; edit: boolean; onAct: (a: ListAct) => void; reload: () => void }) {
  return <>{rows.length > 0 && <Few title={t('待确认的登录账号')} rows={rows}>{(p) => <div key={p.id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0">
      <span className="min-w-48 flex-1"><a className="block text-body font-medium hover:text-brand" href={personHref(p.id)}>{p.name}</a><span className="block text-small text-muted-foreground">{t('{0} 用飞书登录，没有档案，账号还没启用', { 0: day(p.created_at) })}</span></span>
      {edit && <span className="flex gap-2"><Btn onClick={() => onAct(confirmAct(p))}>{t('确认在岗')}</Btn>
        <MenuButton label={t('其他')} acts={[{ label: t('并入已有档案'), sub: free.length ? t('名单里已经登记过这个人') : t('没有还没对上账号的档案'), disabled: !free.length, onClick: () => onAct(mergeAct(p, free)) }, { label: t('忽略'), sub: t('不是中心的人，账号不启用'), onClick: () => onAct(ignoreAct(p)) }]} /></span>}
    </div>}</Few>}
    {edit && <Orphans free={free} onAct={onAct} reload={reload} />}</>;
}

function Orphans({ free, onAct, reload }: { free: PersonRow[]; onAct: (a: ListAct) => void; reload: () => void }) {
  const { data, reload: again } = useViews<{ users: User[]; people: { user_id: string | null }[] }>({ users: ['users'], people: ['person'] });
  const has = new Set((data?.people ?? []).map((p) => p.user_id)), rows = (data?.users ?? []).filter((u) => u.active && !has.has(u.id));
  if (!rows.length) return null;
  const fill = (u: User): ListAct => ({ title: t('给{0}补档案', { 0: u.name }), submitLabel: t('保存'), hint: t('可以新建一份，也可以选一份已有的档案对上（选了就不用填其余各项）。'),
    fields: [{ name: 'person', label: t('对到已有档案（可不选）'), options: free.map((x) => [x.id, [x.no, x.name].filter(Boolean).join(' ')]), required: false }, ...personFields({ name: u.name, kind: u.kind ?? null })],
    run: async (v) => { const id = v.person || await rpc('save_person_record', personBody(null, 'active', v)); await rpc('link_person', { person: id, user: u.id }); again(); reload(); notify.ok(t('已补上档案')); } });
  return <Few title={t('没有档案的账号')} rows={rows}>{(u) => <div key={u.id} className="flex min-h-12 items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 last:border-b-0"><span className="min-w-0 flex-1"><span className="block text-body font-medium">{u.name}</span><span className="block text-small text-muted-foreground">{t('账号在用，没有建过档案')}</span></span><Btn onClick={() => onAct(fill(u))}>{t('补档案')}</Btn></div>}</Few>;
}
