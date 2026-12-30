// 人员 › 名单：/people[?show=none|missing|joining|left|ignored]。一人一行，点姓名进这个人的页；能改的格子点一下就地改（edit.tsx），选中几个人后点「改」一起改。
// 「没填的」只列缺项的人，换成要填的几列，一格一格往下填。登录过还没有档案的账号，名单上方只写一行，点「处理」进 /people?show=accounts（AccountsPage）。老师在名单里，不算未安排。
// 数据只取一次（people_list 一次给全），搜索、筛选在页面上做，看完一个人回来筛选还在；只看得到本人的，直接进本人的页。
import { useEffect, useRef, useState } from 'react';
import { type Me } from '../../api';
import { can, day } from '../../base';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { AccountsLine, NativeAccounts } from './AccountsPage';
import { addPerson, newFields } from './personActs';
import { UnitAct, BatchButton, Cell, EDITS, EditHost, ResultLine, targetOf, textOf, type EditResult, type Open } from './edit';
import { FilterButton, PickedLine, matches } from './Filter';
import { ALL_PEOPLE } from './reads';
import { joinedIn, onRoll } from '../overview/PeopleHome';
import { CAMPUS, ROLES, byTopic, hit, modeLine, nameOf, personHref, studies, useRead, type PeopleList, type PersonPane, type PersonRow } from './data';
import { type Act, ActHost, Button, type Col, DataTable, Empty, Loading, notify, PickBar, SearchBox, Segmented, Page } from '../kit';

type Show = 'on' | 'none' | 'missing' | 'joining' | 'left' | 'ignored';
const SHOWS: Show[] = ['on', 'none', 'missing', 'joining', 'left', 'ignored'];
const zh = new Intl.Collator('zh'), byName = (a: PersonRow, b: PersonRow) => zh.compare(a.name, b.name);
const MODE_GAP = ['线上线下', '城市', '全职兼职'];
const RANK = ['director', 'pi', 'rising_star', 'researcher', 'assistant', 'intern', 'admin_6', 'admin_7', 'admin_8', 'admin_9', 'admin_10'];

type By = '' | 'topic';
let keptBy: By = '';   // 一人一行还是按课题，同样记着
let kept: string[] = [];   // 选中的筛选条件：换分段、进个人页都会重新装载这一页，记在这里

export function NativePeople({ me, query }: { me: Me; query: string }) {
  const params = new URLSearchParams(query), want = params.get('show') as Show;
  const show: Show = SHOWS.includes(want) ? want : 'on';
  // 从人事总览点进来的：?joined=2026-12 这个月加入的，?rank=assistant 这一级的。只看这些人，和总览上的数一样多
  const joined = /^\d{4}-\d{2}$/.test(params.get('joined') ?? '') ? params.get('joined')! : '', rank = joined ? '' : params.get('rank') ?? '', only = !!(joined || rank);
  const mobile = useIsMobile(), edit = can(me, 'people.manage'), director = me.role === 'director';
  const all = useRead<PeopleList>('people_list', ALL_PEOPLE);
  const ign = useRead<PeopleList>('people_list', { filter: { status: 'ignored', limit: 500 } }, show === 'ignored');
  const onNow = show !== 'left' && show !== 'ignored';
  const [q, setQ] = useState(''), [picks, setPicks0] = useState(kept);
  const [by, setBy0] = useState(keptBy), setBy = (v: By) => { keptBy = v; setBy0(v); };
  const [picked, setPicked] = useState<Set<string>>(new Set()), [picking, setPicking] = useState(false);
  const [cell, setCell] = useState<Open | null>(null), [result, setResult] = useState<EditResult | null>(null);
  // 「没填的」里填好的人先不收走，换一段再回来才收，不然填着填着行就跳了
  const stay = useRef(new Set<string>());
  useEffect(() => { stay.current = new Set(); }, [show]);
  const [act, setAct] = useState<Act | null>(null);
  const data = all.data, n = data?.counts;
  const reload = () => { all.reload(); if (show === 'ignored') ign.reload(); };
  // 只看得到本人的：旧地址里带着要看哪一段（入职、考核、离开）的，进本人那一段
  const self = data?.scope === 'self';
  useEffect(() => { if (self) go(personHref('me', (params.get('pane') ?? '') as PersonPane), true); }, [self]);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = (k: Show) => { setPicked(new Set()); setResult(null); go(`#/people${k === 'on' ? '' : `?show=${k}`}`, true); };
  const setPicks = (f: string[]) => { kept = f; setPicks0(f); setPicked(new Set()); };

  const add: Act = { title: t('登记人员'), submitLabel: t('登记'), hint: t('录用的人由录用自动建档，不用在这里登记。这里登记没有经过招聘的人，或补录早已离开的人。'),
    fields: newFields(), run: async (v) => { const id = await addPerson(v); reload(); notify.ok(t('已登记')); go(personHref(id)); } };
  // 名单出来以后，趁空把「一个人」那一页的代码取好
  const ready = !!data;
  useEffect(() => { if (ready) { const h = setTimeout(() => { import('./PersonPage').catch(() => {}); }, 300); return () => clearTimeout(h); } }, [ready]);
  const accounts = want as string === 'accounts' && edit;
  useToolbar(accounts ? { title: t('待处理'), back: { label: t('名单'), href: '#/people' } } : { title: t('名单'), status: n ? [t('在岗 {n} 人', { n: n.on }), n.unassigned > 0 && t('{n} 人未安排', { n: n.unassigned })].filter(Boolean).join(' · ') : undefined,
    primary: edit ? <Button main onClick={() => setAct(add)}>{t('登记人员')}</Button> : undefined }, [n?.on, n?.unassigned, edit, accounts]);

  if (data && accounts) return <NativeAccounts rows={data.rows} reload={reload} />;
  if (!data || self) return <Loading error={all.error} />;
  if (data.scope === 'none') return <Page><Empty action={<Button href="#/">{t('回首页')}</Button>}>{t('你的账号还没有对应的档案，请联系秘书确认。')}</Empty></Page>;

  const lacks = (p: PersonRow) => { if (p.missing?.length) stay.current.add(p.id); return stay.current.has(p.id); };
  const base = show === 'ignored' ? ign.data?.rows ?? [] : data.rows.filter((p) => (joined ? joinedIn(p, joined) : rank ? onRoll(p) && (rank === 'none' ? !p.rank : p.rank === rank) : show === 'on' ? p.status === 'active' || p.status === 'offroll' : show === 'none' ? p.unassigned : show === 'missing' ? lacks(p) : show === 'joining' ? p.status === 'onboarding' : p.status === 'left'));
  const rows = base.filter((p) => (!onNow || only || matches(p, picks)) && (!q.trim() || hit(q, p.name, p.no, p.org ?? p.school, p.dept, p.mentor, p.city, p.direction, ...p.units.flatMap((u) => [u.name, u.topic])))).sort(byName);
  const can1 = (p: PersonRow) => edit && (p.status === 'active' || p.status === 'offroll');
  const chosen = rows.filter((p) => picked.has(p.id)), able = rows.filter(can1), ableIds = new Set(able.map((p) => p.id));
  const units = (p: PersonRow) => (p.units.length ? p.units.map((u) => u.name).join(t('、')) : p.unassigned ? t('未安排') : '');
  // 名单里只占一行：第一个的名字，多于一个的写共几个
  const unitCell = (p: PersonRow) => (p.units.length === 0 ? units(p) : <span className="flex" title={units(p)}><span className="line-clamp-1 break-all">{p.units[0].name}</span>{p.units.length > 1 && <span className="shrink-0 pl-1">{t('等 {n} 个', { n: p.units.length })}</span>}</span>);

  // 按课题看时标题已经写了是哪个单元，这一列只写他同时还在的别的单元
  const also = (p: PersonRow, g?: string) => p.units.filter((u) => u.id !== g).map((u) => u.name).join(t('、'));
  const topical = onNow && by === 'topic';

  // 在岗是常态，不写；非编、长期不在岗、正在办离开的，姓名旁边写小字
  const notes = (p: PersonRow) => (p.status === 'left' || p.status === 'ignored' ? '' : [p.status === 'offroll' && t('非编'), p.away_since && t('长期不在岗'), p.leaving && t('离开办理中')].filter(Boolean).join(' · '));
  const name = (p: PersonRow) => <span className="flex flex-wrap items-baseline gap-x-2"><span className="font-medium">{p.name}</span>{notes(p) && <span className="text-small whitespace-nowrap text-muted-foreground">{notes(p)}</span>}</span>;
  // 能改的格子：在岗的人才换学校身份这几样，待入职的从到岗那天起记；级别和研究单元只有中心负责人能改
  const box = (k: string, p: PersonRow, face?: React.ReactNode, at_?: string) => {
    const e = EDITS[k], post = p.status === 'active' || p.status === 'offroll', may = edit && (!e.director || director) && (post || (k === 'joined' && p.status !== 'ignored') || (k === 'rank' && p.status === 'onboarding')) && !(k === 'units' && p.role === 'teacher');
    const text = face ?? textOf(k, p);
    if (!may) return text;
    const gap = k === 'mode' && textOf(k, p) ? (p.missing ?? []).filter((x) => MODE_GAP.includes(x)).map((x) => t(x)).join(t('、')) : '';
    return <Cell col={k} text={k === 'units' && !p.units.length && !p.unassigned ? '' : text} note={gap && show === 'missing' ? t('缺{0}', { 0: gap }) : undefined} label={t('改{0}的{1}', { 0: p.name, 1: e.label })} on={cell?.edit.key === k && cell.people[0].id === p.id && cell.people[0].at === at_} onOpen={(at) => setCell({ edit: e, people: [{ ...targetOf(p), at: at_ }], at })} />;
  };
  const cols: Col<PersonRow>[] = [
    { key: 'name', label: t('姓名'), main: true, sort: (p) => p.name, cell: name },
    ...(show === 'missing' ? [] : [{ key: 'rank', label: t('级别'), sort: (p: PersonRow) => (p.rank ? RANK.indexOf(p.rank) : null), cell: (p: PersonRow) => box('rank', p) }]),
    ...(onNow ? [{ key: 'role', label: t('学校身份'), sort: (p) => ROLES.findIndex(([k]) => k === p.role) + 1 || null, cell: (p) => box('role', p) },
      ...(topical || show === 'missing' ? [] : [{ key: 'year', label: t('入学年份'), sort: (p: PersonRow) => p.enroll_year, cell: (p: PersonRow) => (studies(p) ? box('year', p) : '') }]),
      ...(topical ? [] : [{ key: 'org', label: t('单位'), wrap: true, sort: (p: PersonRow) => p.org, cell: (p: PersonRow) => box('org', p) }]), { key: 'mentor', label: t('导师'), wrap: true, sort: (p) => p.mentor, cell: (p) => box('mentor', p) },
      { key: 'mode', label: t('参与方式'), sort: (p) => modeLine(p), cell: (p) => box('mode', p) }] satisfies Col<PersonRow>[] : []),
    ...(topical ? [{ key: 'report', label: t('汇报给'), sort: (p: PersonRow) => p.report_to?.name, cell: (p: PersonRow, g?: string) => box('report', p, undefined, g) }] : []),
    ...(show === 'missing' ? [] : [{ key: 'units', label: topical ? t('也在') : t('研究单元'), wrap: true, sort: (p: PersonRow) => units(p), cell: (p: PersonRow, g?: string) => box('units', p, topical && p.units.length ? <span className="line-clamp-1 break-all" title={also(p, g)}>{also(p, g) || '—'}</span> : unitCell(p), g) }]),
    ...(topical ? [] : [show === 'left' ? { key: 'left', label: t('离开日期'), right: true, sort: (p: PersonRow) => p.left_on, cell: (p: PersonRow) => day(p.left_on) } : { key: 'joined', label: t('加入日期'), right: true, sort: (p: PersonRow) => p.joined_on, cell: (p: PersonRow) => box('joined', p) }])];
  const empty: Record<Show, string> = { on: t('还没有在岗的人。'), none: t('都安排好了。'), missing: t('都填全了。'), joining: t('没有待入职的人。'), left: t('还没有离开的人。'), ignored: t('没有忽略过的账号。') };
  const chips = onNow && !only ? picks : [], filtered = !!(q.trim() || chips.length);

  return (
    <Page wide className="space-y-4">
      {edit && show !== 'ignored' && <AccountsLine rows={data.rows} />}
      {chosen.length > 0 ? <PickBar n={chosen.length} onClear={() => setPicked(new Set())}><BatchButton people={chosen.map(targetOf)} director={director} onDone={(r) => { setPicked(new Set()); setPicking(false); setResult(r); }} /></PickBar> : <div className="flex flex-wrap items-center gap-2">
        {only ? <div className="flex items-center gap-2"><Button onClick={() => open('on')}>{t('看全部名单')}</Button><span className="text-sub text-muted-foreground">{joined ? t('{0} 年 {1} 月加入的 {2} 人', { 0: joined.slice(0, 4), 1: Number(joined.slice(5)), 2: rows.length }) : t('{0} {1} 人', { 0: rank === 'none' ? t('没填级别') : rows[0]?.rank_label ?? '', 1: rows.length })}</span></div> : show === 'ignored' ? <div className="flex items-center gap-2"><Button onClick={() => open('on')}>{t('回到名单')}</Button><span className="text-sub text-muted-foreground">{t('已忽略的登录账号')}</span></div>
          : <Segmented value={show} onChange={open} label={t('按状态看')} className="max-md:w-full" options={[['on', t('在岗 {n}', { n: n?.on ?? 0 })], ['none', t('未安排 {n}', { n: n?.unassigned ?? 0 })], ...(edit && (n?.missing || show === 'missing') ? [['missing', t('没填的 {n}', { n: n?.missing ?? 0 })] as [Show, string]] : []), ['joining', t('待入职 {n}', { n: n?.onboarding ?? 0 })], ['left', t('已离开 {n}', { n: n?.left ?? 0 })]]} />}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 max-md:w-full max-md:flex-none max-md:flex-wrap">
          <SearchBox className="h-8 max-md:w-full md:w-64" label={t('搜索人员')} placeholder={t('搜姓名、学校、导师、课题')} value={q} onChange={setQ} />
          {onNow && <Segmented value={by} onChange={setBy} label={t('怎么列')} className="shrink-0 max-md:w-auto max-md:shrink max-md:flex-1" options={[['', t('按人')], ['topic', t('按课题')]]} />}
          {onNow && !only && <FilterButton on={picks} set={setPicks} count={rows.length} />}
          {mobile && able.length > 1 && <Button onClick={() => { setPicking(!picking); setPicked(new Set()); }}>{picking ? t('完成') : t('选择')}</Button>}
        </div>
      </div>}
      {result && <ResultLine r={result} onClose={() => setResult(null)} />}
      <PickedLine on={chips} set={setPicks} count={rows.length} />
      {show === 'ignored' && !ign.data ? <Loading error={ign.error} rows={2} />
        : rows.length === 0 ? <Empty action={filtered ? <Button onClick={() => { setQ(''); setPicks([]); }}>{t('清掉筛选')}</Button> : show === 'joining' ? <Button href="#/recruit">{t('看招聘')}</Button> : show !== 'on' ? <Button onClick={() => open('on')}>{t('看在岗的人')}</Button> : edit ? <Button onClick={() => setAct(add)}>{t('登记人员')}</Button> : undefined}>{filtered ? t('没有匹配的人。') : empty[show]}</Empty>
        : <DataTable key={show + by} groups={topical ? byTopic(rows).map((g) => ({ ...g, act: director && g.unit ? <><UnitAct unit={g.unit} what="owner" /><UnitAct unit={g.unit} what="topic" /></> : undefined })) : undefined} rows={rows} cols={cols} id={(p) => p.id} href={(p) => personHref(p.id)} label={t('人员名单')}
          pick={edit && able.length > 0 ? { on: picked, set: setPicked, can: (k) => ableIds.has(k), name: (k) => rows.find((p) => p.id === k)?.name ?? '', phone: picking } : undefined}
          phone={(p, g) => ({ title: name(p), sub: <><span className="block">{[p.rank_label, ...(onNow ? [nameOf(ROLES, p.role), p.enroll_year && t('{0} 级', { 0: p.enroll_year }), nameOf(CAMPUS, p.campus), modeLine(p)] : [])].filter(Boolean).join(' · ')}</span>{topical ? <>{p.report_to && <span className="block">{t('汇报给{0}', { 0: p.report_to.name })}</span>}{also(p, g) && <span className="block">{t('也在：{0}', { 0: also(p, g) })}</span>}</> : p.units.length > 0 && <span className="block">{unitCell(p)}</span>}</> })} />}
      {(data.remaining ?? 0) > 0 && <p className="px-1 text-sub text-muted-foreground">{t('只列出前 {n} 人，还有 {m} 人没有列出。', { n: data.returned, m: data.remaining })}</p>}
      {edit && show === 'on' && !filtered && <a href="#/people?show=ignored" className="inline-block px-1 text-sub text-muted-foreground hover:text-foreground">{t('已忽略的登录账号')}</a>}
      <EditHost open={cell} onClose={() => setCell(null)} />
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </Page>
  );
}
