// 人员 › 名单：/people[?show=none|joining|left|ignored]。一人一行，点一行进他的页；选中几个人后出现「安排到研究单元」。
// 登录过还没有档案的账号、没填全的人，名单上方只写一行，点「处理」进 /people?show=accounts（AccountsPage）。老师在名单里，不算未安排。
// 数据只取一次（people_list 一次给全），搜索、筛选在页面上做，看完一个人回来筛选还在；只看得到本人的，直接进本人的页。
import { useEffect, useState } from 'react';
import { rpc, type Me } from '../../api';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loading, Segmented, notify } from '../kit';
import { ActHost, Primary, type ListAct } from '../list';
import { Blank, Btn } from '../split';
import { DataTable, PickBar, type Col } from '../table';
import { AccountsLine, NativeAccounts } from './AccountsPage';
import { addPerson, newFields } from './personActs';
import { PickUnit } from './PickUnit';
import { FilterButton, PickedLine, matches } from './Filter';
import { ALL_PEOPLE } from './reads';
import { CAMPUS, ROLES, hit, modeLine, nameOf, personHref, useRead, type PeopleList, type PersonPane, type PersonRow } from './data';

type Show = 'on' | 'none' | 'joining' | 'left' | 'ignored';
const SHOWS: Show[] = ['on', 'none', 'joining', 'left', 'ignored'];
const zh = new Intl.Collator('zh'), byName = (a: PersonRow, b: PersonRow) => zh.compare(a.name, b.name);
const RANK = ['director', 'pi', 'rising_star', 'researcher', 'assistant', 'intern'];

let kept: string[] = [];   // 选中的筛选条件：换分段、进个人页都会重新装载这一页，记在这里

export function NativePeople({ me, query }: { me: Me; query: string }) {
  const params = new URLSearchParams(query), want = params.get('show') as Show;
  const show: Show = SHOWS.includes(want) ? want : 'on';
  const mobile = useIsMobile(), edit = can(me, 'people.manage'), director = me.role === 'director';
  const all = useRead<PeopleList>('people_list', ALL_PEOPLE);
  const ign = useRead<PeopleList>('people_list', { filter: { status: 'ignored', limit: 500 } }, show === 'ignored');
  const onNow = show !== 'left' && show !== 'ignored';
  const [q, setQ] = useState(''), [picks, setPicks0] = useState(kept);
  const [picked, setPicked] = useState<Set<string>>(new Set()), [picking, setPicking] = useState(false), [placing, setPlacing] = useState(false);
  const [act, setAct] = useState<ListAct | null>(null);
  const data = all.data, n = data?.counts;
  const reload = () => { all.reload(); if (show === 'ignored') ign.reload(); };
  // 只看得到本人的：旧地址里带着要看哪一段（入职、考核、离开）的，进本人那一段
  const self = data?.scope === 'self';
  useEffect(() => { if (self) go(personHref('me', (params.get('pane') ?? '') as PersonPane), true); }, [self]);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = (k: Show) => { setPicked(new Set()); go(`#/people${k === 'on' ? '' : `?show=${k}`}`, true); };
  const setPicks = (f: string[]) => { kept = f; setPicks0(f); setPicked(new Set()); };

  const add: ListAct = { title: t('登记人员'), submitLabel: t('登记'), hint: t('录用的人由录用自动建档，不用在这里登记。这里登记没有经过招聘的人，或补录早已离开的人。'),
    fields: newFields(), run: async (v) => { const id = await addPerson(v); reload(); notify.ok(t('已登记')); go(personHref(id)); } };
  // 名单出来以后，趁空把「一个人」那一页的代码取好
  const ready = !!data;
  useEffect(() => { if (ready) { const h = setTimeout(() => { import('./PersonPage').catch(() => {}); }, 300); return () => clearTimeout(h); } }, [ready]);
  const accounts = want as string === 'accounts' && edit;
  useToolbar(accounts ? { title: t('待处理'), back: { label: t('名单'), href: '#/people' } } : { title: t('名单'), status: n ? [t('在岗 {n} 人', { n: n.on }), n.unassigned > 0 && t('{n} 人未安排', { n: n.unassigned })].filter(Boolean).join(' · ') : undefined,
    primary: edit ? <Primary onClick={() => setAct(add)}>{t('登记人员')}</Primary> : undefined }, [n?.on, n?.unassigned, edit, accounts]);

  if (data && accounts) return <NativeAccounts rows={data.rows} reload={reload} />;
  if (!data || self) return <Loading error={all.error} />;
  if (data.scope === 'none') return <div className="mx-auto max-w-[880px] pt-4"><Blank action={<Btn href="#/">{t('回首页')}</Btn>}>{t('你的账号还没有对应的档案，请联系秘书确认。')}</Blank></div>;

  const base = show === 'ignored' ? ign.data?.rows ?? [] : data.rows.filter((p) => (show === 'on' ? p.status === 'active' || p.status === 'offroll' : show === 'none' ? p.unassigned : show === 'joining' ? p.status === 'onboarding' : p.status === 'left'));
  const rows = base.filter((p) => (!onNow || matches(p, picks)) && (!q.trim() || hit(q, p.name, p.no, p.org ?? p.school, p.dept, p.city, p.direction, ...p.units.map((u) => u.name)))).sort(byName);
  const can1 = (p: PersonRow) => director && (p.status === 'active' || p.status === 'offroll') && p.role !== 'teacher';
  const chosen = rows.filter((p) => picked.has(p.id)), able = rows.filter(can1), ableIds = new Set(able.map((p) => p.id));
  const units = (p: PersonRow) => (p.units.length ? p.units.map((u) => u.name).join(t('、')) : p.unassigned ? t('未安排') : '');
  // 名单里只占一行：第一个的名字，多于一个的写共几个
  const unitCell = (p: PersonRow) => (p.units.length === 0 ? units(p) : <span className="flex" title={units(p)}><span className="line-clamp-1 break-all">{p.units[0].name}</span>{p.units.length > 1 && <span className="shrink-0 pl-1">{t('等 {n} 个', { n: p.units.length })}</span>}</span>);

  // 在岗是常态，不写；非编、长期不在岗、正在办离开的，姓名旁边写小字
  const notes = (p: PersonRow) => (p.status === 'left' || p.status === 'ignored' ? '' : [p.status === 'offroll' && t('非编'), p.away_since && t('长期不在岗'), p.leaving && t('离开办理中')].filter(Boolean).join(' · '));
  const name = (p: PersonRow) => <span className="flex flex-wrap items-baseline gap-x-2"><span className="font-medium">{p.name}</span>{notes(p) && <span className="text-small whitespace-nowrap text-muted-foreground">{notes(p)}</span>}</span>;
  const cols: Col<PersonRow>[] = [
    { key: 'name', label: t('姓名'), main: true, sort: (p) => p.name, cell: name },
    { key: 'rank', label: t('级别'), sort: (p) => (p.rank ? RANK.indexOf(p.rank) : null), cell: (p) => p.rank_label },
    ...(onNow ? [{ key: 'role', label: t('学校身份'), sort: (p) => ROLES.findIndex(([k]) => k === p.role) + 1 || null, cell: (p) => nameOf(ROLES, p.role) }, { key: 'campus', label: t('校内外'), sort: (p) => p.campus, cell: (p) => nameOf(CAMPUS, p.campus) },
      { key: 'mode', label: t('参与方式'), sort: (p) => modeLine(p), cell: (p) => modeLine(p) }] satisfies Col<PersonRow>[] : []),
    { key: 'units', label: t('研究单元'), wrap: true, sort: (p) => units(p), cell: unitCell },
    show === 'left' ? { key: 'left', label: t('离开日期'), right: true, sort: (p) => p.left_on, cell: (p) => day(p.left_on) } : { key: 'joined', label: t('加入日期'), right: true, sort: (p) => p.joined_on, cell: (p) => p.joined_on && day(p.joined_on) }];
  const empty: Record<Show, string> = { on: t('还没有在岗的人。'), none: t('都安排好了。'), joining: t('没有待入职的人。'), left: t('还没有离开的人。'), ignored: t('没有忽略过的账号。') };
  const chips = onNow ? picks : [], filtered = !!(q.trim() || chips.length);

  return (
    <div className="mx-auto max-w-[1320px] space-y-4 pt-4 pb-8">
      {edit && show !== 'ignored' && <AccountsLine rows={data.rows} />}
      {chosen.length > 0 ? <PickBar n={chosen.length} onClear={() => setPicked(new Set())}><Button type="button" onClick={() => setPlacing(true)}>{t('安排到研究单元')}</Button></PickBar> : <div className="flex flex-wrap items-center gap-2">
        {show === 'ignored' ? <div className="flex items-center gap-2"><Btn onClick={() => open('on')}>{t('回到名单')}</Btn><span className="text-sub text-muted-foreground">{t('已忽略的登录账号')}</span></div>
          : <Segmented value={show} onChange={open} label={t('按状态看')} className="max-md:w-full" options={[['on', t('在岗 {n}', { n: n?.on ?? 0 })], ['none', t('未安排 {n}', { n: n?.unassigned ?? 0 })], ['joining', t('待入职 {n}', { n: n?.onboarding ?? 0 })], ['left', t('已离开 {n}', { n: n?.left ?? 0 })]]} />}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 max-md:w-full max-md:flex-none">
          <Input type="search" className="h-8 min-w-0 md:max-w-64" aria-label={t('搜索人员')} placeholder={t('搜姓名、学校、研究单元')} value={q} onChange={(e) => setQ(e.target.value)} />
          {onNow && <FilterButton on={picks} set={setPicks} count={rows.length} />}
          {mobile && able.length > 1 && <Button type="button" variant="secondary" onClick={() => { setPicking(!picking); setPicked(new Set()); }}>{picking ? t('完成') : t('选择')}</Button>}
        </div>
      </div>}
      <PickedLine on={chips} set={setPicks} count={rows.length} />
      {show === 'ignored' && !ign.data ? <Loading error={ign.error} rows={2} />
        : rows.length === 0 ? <Blank action={filtered ? <Btn onClick={() => { setQ(''); setPicks([]); }}>{t('清掉筛选')}</Btn> : show === 'joining' ? <Btn href="#/recruit">{t('看招聘')}</Btn> : show !== 'on' ? <Btn onClick={() => open('on')}>{t('看在岗的人')}</Btn> : edit ? <Btn onClick={() => setAct(add)}>{t('登记人员')}</Btn> : undefined}>{filtered ? t('没有匹配的人。') : empty[show]}</Blank>
        : <DataTable key={show} rows={rows} cols={cols} id={(p) => p.id} href={(p) => personHref(p.id)} label={t('人员名单')}
          pick={director && able.length > 0 ? { on: picked, set: setPicked, can: (k) => ableIds.has(k), name: (k) => rows.find((p) => p.id === k)?.name ?? '', phone: picking } : undefined}
          phone={(p) => ({ title: name(p), sub: <><span className="block">{[p.rank_label, ...(onNow ? [nameOf(ROLES, p.role), nameOf(CAMPUS, p.campus), modeLine(p)] : [])].filter(Boolean).join(' · ')}</span>{p.units.length > 0 && <span className="block">{unitCell(p)}</span>}</> })} />}
      {(data.remaining ?? 0) > 0 && <p className="px-1 text-sub text-muted-foreground">{t('只列出前 {n} 人，还有 {m} 人没有列出。', { n: data.returned, m: data.remaining })}</p>}
      {edit && show === 'on' && !filtered && <a href="#/people?show=ignored" className="inline-block px-1 text-sub text-muted-foreground hover:text-foreground">{t('已忽略的登录账号')}</a>}
      {placing && <PickUnit pick={{ k: 'add', people: chosen }} onClose={() => setPlacing(false)} onDone={(msg) => { setPicked(new Set()); setPicking(false); reload(); notify.ok(msg); }} />}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}
