// 人员 › 名单：/people[?show=none|joining|left|ignored]。一人一行，点一行进他的页；选中几个人后出现「安排到研究单元」。
// 登录过还没有档案的账号，名单上方只写一行「N 个账号待处理」，点「处理」进 /people?show=accounts（AccountsPage）。教师在名单里，不算未安排。
// 数据只取一次（people_list 一次给全），搜索、筛选在页面上做；只看得到本人的，直接进本人的页。
import { useEffect, useState } from 'react';
import { Ellipsis } from 'lucide-react';
import { rpc, type Me } from '../../api';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Loading, Segmented, notify } from '../kit';
import { ActHost, Primary, type ListAct } from '../list';
import { Blank, Btn } from '../split';
import { DataTable, PickBar, type Col } from '../table';
import { AccountsLine, NativeAccounts } from './AccountsPage';
import { PickUnit } from './PickUnit';
import { KINDS, Pick1, WORK_MODES, PersonMark, hit, personBody, personFields, personHref, useRead, type PeopleList, type PersonPane, type PersonRow } from './data';

type Show = 'on' | 'none' | 'joining' | 'left' | 'ignored';
const SHOWS: Show[] = ['on', 'none', 'joining', 'left', 'ignored'];
const byName = (a: PersonRow, b: PersonRow) => a.name.localeCompare(b.name, 'zh');
const RANK = ['director', 'pi', 'rising_star', 'researcher', 'assistant', 'intern'];

export function NativePeople({ me, query }: { me: Me; query: string }) {
  const params = new URLSearchParams(query), want = params.get('show') as Show;
  const show: Show = SHOWS.includes(want) ? want : 'on';
  const mobile = useIsMobile(), edit = can(me, 'people.manage'), director = me.role === 'director';
  const all = useRead<PeopleList>('people_list', { filter: { status: 'all', limit: 500 } });
  const ign = useRead<PeopleList>('people_list', { filter: { status: 'ignored', limit: 500 } }, show === 'ignored');
  const [q, setQ] = useState(''), [kind, setKind] = useState(''), [mode, setMode] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set()), [picking, setPicking] = useState(false), [placing, setPlacing] = useState(false);
  const [act, setAct] = useState<ListAct | null>(null);
  const data = all.data, n = data?.counts;
  const reload = () => { all.reload(); if (show === 'ignored') ign.reload(); };
  // 只看得到本人的：旧地址里带着要看哪一段（入职、考核、离开）的，进本人那一段
  const self = data?.scope === 'self';
  useEffect(() => { if (self) go(personHref('me', (params.get('pane') ?? '') as PersonPane), true); }, [self]);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = (k: Show) => { setPicked(new Set()); go(`#/people${k === 'on' ? '' : `?show=${k}`}`, true); };

  const add: ListAct = { title: t('登记人员'), submitLabel: t('登记'), hint: t('录用的人由录用自动建档，不用在这里登记。这里登记没有经过招聘的人，或补录早已离开的人。'),
    fields: [...personFields().slice(0, 2), { name: 'status', label: t('状态'), type: 'radio', options: [['active', t('在岗')], ['offroll', t('非编')], ['left', t('已离开（补录）')]], value: 'active' }, ...personFields().slice(2),
      { name: 'left', label: t('离开日期（补录时填）'), type: 'date', value: '', required: false }],
    run: async (v) => { const id = await rpc('save_person_record', personBody(null, v.status, v)); reload(); notify.ok(t('已登记')); go(personHref(String(id))); } };
  const accounts = want as string === 'accounts' && edit;
  useToolbar(accounts ? { title: t('待处理的账号'), back: { label: t('名单'), href: '#/people' } } : { title: t('名单'), status: n ? [t('在岗 {n} 人', { n: n.on }), n.unassigned > 0 && t('{n} 人未安排', { n: n.unassigned })].filter(Boolean).join(' · ') : undefined,
    primary: edit ? <Primary onClick={() => setAct(add)}>{t('登记人员')}</Primary> : undefined }, [n?.on, n?.unassigned, edit, accounts]);

  if (data && accounts) return <NativeAccounts rows={data.rows} reload={reload} />;
  if (!data || self) return <Loading error={all.error} />;
  if (data.scope === 'none') return <div className="mx-auto max-w-[880px] pt-4"><Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('你的账号还没有对应的档案，请联系秘书确认。')}</Blank></div>;

  const base = show === 'ignored' ? ign.data?.rows ?? [] : data.rows.filter((p) => (show === 'on' ? p.status === 'active' || p.status === 'offroll' : show === 'none' ? p.unassigned : show === 'joining' ? p.status === 'onboarding' : p.status === 'left'));
  const rows = base.filter((p) => (!kind || p.kind === kind) && (!mode || p.work_mode === mode) && (!q.trim() || hit(q, p.name, p.no, p.school, p.direction, ...p.units.map((u) => u.name)))).sort(byName);
  const can1 = (p: PersonRow) => director && (p.status === 'active' || p.status === 'offroll') && p.kind !== 'teacher';
  const chosen = rows.filter((p) => picked.has(p.id)), able = rows.filter(can1), ableIds = new Set(able.map((p) => p.id));
  const units = (p: PersonRow) => (p.units.length ? p.units.map((u) => u.name).join(t('、')) : p.unassigned ? t('未安排') : '');

  const cols: Col<PersonRow>[] = [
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
      {edit && show !== 'ignored' && <AccountsLine rows={data.rows} />}
      {chosen.length > 0 ? <PickBar n={chosen.length} onClear={() => setPicked(new Set())}><Button type="button" onClick={() => setPlacing(true)}>{t('安排到研究单元')}</Button></PickBar> : <div className="flex flex-wrap items-center gap-2">
        {show === 'ignored' ? <div className="flex items-center gap-2"><Btn onClick={() => open('on')}>{t('回到名单')}</Btn><span className="text-sub text-muted-foreground">{t('已忽略的登录账号')}</span></div>
          : <Segmented value={show} onChange={open} label={t('按状态看')} className="max-md:w-full" options={[['on', t('在岗 {n}', { n: n?.on ?? 0 })], ['none', t('未安排 {n}', { n: n?.unassigned ?? 0 })], ['joining', t('待入职 {n}', { n: n?.onboarding ?? 0 })], ['left', t('已离开 {n}', { n: n?.left ?? 0 })]]} />}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 max-md:w-full max-md:flex-none">
          <Input type="search" className="h-8 min-w-0 md:max-w-64" aria-label={t('搜索人员')} placeholder={t('搜姓名、学校、研究单元')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Pick1 label={t('类别')} all={t('全部类别')} value={kind} onChange={setKind} options={KINDS} />
          {!mobile && <Pick1 label={t('工作方式')} all={t('线上和线下')} value={mode} onChange={setMode} options={WORK_MODES} />}
          {mobile && able.length > 1 && <Button type="button" variant="secondary" onClick={() => { setPicking(!picking); setPicked(new Set()); }}>{picking ? t('完成') : t('选择')}</Button>}
          {edit && <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" variant="secondary" size="icon" className="size-8 shrink-0" aria-label={t('更多')}><Ellipsis /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-44"><DropdownMenuItem onSelect={() => open('ignored')}>{t('已忽略的账号')}</DropdownMenuItem><DropdownMenuItem onSelect={() => go('#/admin/people')}>{t('网站、ARR、Aldine 事项')}</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}
        </div>
      </div>}
      {show === 'ignored' && !ign.data ? <Loading error={ign.error} rows={2} />
        : rows.length === 0 ? <Blank action={filtered ? <Btn onClick={() => { setQ(''); setKind(''); setMode(''); }}>{t('清掉筛选')}</Btn> : show === 'joining' ? <Btn href="#/recruit">{t('看招聘')}</Btn> : show !== 'on' ? <Btn onClick={() => open('on')}>{t('看在岗的人')}</Btn> : edit ? <Btn onClick={() => setAct(add)}>{t('登记人员')}</Btn> : undefined}>{filtered ? t('没有匹配的人。') : empty[show]}</Blank>
        : <DataTable key={show} rows={rows} cols={cols} id={(p) => p.id} href={(p) => personHref(p.id)} label={t('人员名单')}
          pick={director && able.length > 0 ? { on: picked, set: setPicked, can: (k) => ableIds.has(k), name: (k) => rows.find((p) => p.id === k)?.name ?? '', phone: picking } : undefined}
          phone={(p) => ({ title: <span className="font-medium">{p.name}</span>, sub: [p.rank_label ?? (p.kind_label && t(p.kind_label)), units(p)].filter(Boolean).join(' · '), value: p.status === 'active' && !p.leaving && !p.away_since ? undefined : <PersonMark p={p} /> })} />}
      {(data.remaining ?? 0) > 0 && <p className="px-1 text-sub text-muted-foreground">{t('只列出前 {n} 人，还有 {m} 人没有列出。', { n: data.returned, m: data.remaining })}</p>}
      {placing && <PickUnit pick={{ k: 'add', people: chosen }} onClose={() => setPlacing(false)} onDone={(msg) => { setPicked(new Set()); setPicking(false); reload(); notify.ok(msg); }} />}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}
