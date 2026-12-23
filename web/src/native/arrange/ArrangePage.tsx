// 人员 › 安排（0714）：成员去哪个研究单元，由中心负责人在这里定。/arrange[/<人员档案编号>]
// 左边是名单，未安排的在前；右边是选中的人：身份、方向、学校、课题、现在的研究单元，可以安排、调走、移出。
// 长期不在岗的单独一段，不算进未安排人数；教师不列。数据只有中心负责人读得到（api.arrange_person、api.arrange_unit）。
import { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews } from '../../api';
import { PERSON, day } from '../../ui';
import { unitHref } from '../../unitBasics';
import { topicHref } from '../../nav';
import { t } from '../../i18n';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Input } from '@/components/ui/input';
import { FormSheet, Loading, notify } from '../kit';
import { Group, GroupNone } from '../group';
import { ActHost, Primary, type ListAct } from '../list';
import { Blank, Btn, Facts, PageScope, PaneHead, SectionHead, SplitView, type PageInfo, type PaneSection } from '../split';

interface InUnit { id: string; code: string; name: string; topic: string | null; owner: boolean; member: boolean; joined_on: string | null; holding: number }
export interface ArrangePerson { id: string; user_id: string | null; name: string; kind: string | null; rank_label: string | null; direction: string | null; school: string | null; away_since: string | null;
  units: InUnit[]; topics: { id: string; code: string; name: string; owner: boolean }[]; wish_unit: string | null }
export interface ArrangeUnit { id: string; code: string; name: string; topic_name: string | null; owner_name: string | null; members: number }
type Pick = { k: 'add'; p: ArrangePerson } | { k: 'move'; p: ArrangePerson; from: InUnit } | { k: 'many' };

export const arrangeHref = (id = '') => `#/arrange${id ? `/${id}` : ''}`;
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'zh');
const hit = (q: string, ...xs: (string | null)[]) => xs.some((x) => x?.toLowerCase().includes(q.trim().toLowerCase()));
const kindOf = (p: ArrangePerson) => [p.rank_label, p.kind && (PERSON[p.kind] ?? t('其他'))].filter(Boolean).join(' · ');

export function NativeArrange({ id }: { id: string }) {
  const { data, error, reload } = useViews<{ people: ArrangePerson[]; units: ArrangeUnit[] }>({ people: ['arrange_person'], units: ['arrange_unit'] });
  const mobile = useIsMobile();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<Pick | null>(null);
  const [act, setAct] = useState<ListAct | null>(null);
  const [page, setPage] = useState<PageInfo | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, [id]);
  const groups = useMemo(() => {
    const all = [...(data?.people ?? [])].sort(byName), here = all.filter((p) => !p.away_since);
    return { none: here.filter((p) => !p.units.length), some: here.filter((p) => p.units.length > 0), away: all.filter((p) => p.away_since) };
  }, [data]);
  const order = [...groups.none, ...groups.some, ...groups.away];
  // 电脑上不带编号的地址显示名单里的第一个人；手机上停在名单
  const cur = id ? order.find((p) => p.id === id) : mobile ? undefined : order[0], atList = mobile && !id;
  useToolbar({ title: mobile && !atList ? page?.title : undefined, back: mobile && !atList ? { label: t('安排'), href: arrangeHref() } : undefined,
    status: !data ? undefined : mobile && !atList ? cur && (cur.units.length ? t('已安排') : t('未安排')) : t('{n} 人未安排', { n: groups.none.length }),
    primary: cur ? <Primary onClick={() => setPick({ k: 'add', p: cur })}>{t('安排到研究单元')}</Primary> : undefined }, [!!data, groups.none.length, cur?.id, cur?.units.length, mobile, atList, page?.title]);
  // 从别处直接打开某个人的地址：名单滚到这个人
  useEffect(() => { if (id && !mobile) document.querySelector('nav a[aria-current="page"][href="' + arrangeHref(id) + '"]')?.scrollIntoView({ block: 'nearest' }); }, [id, !!data, mobile]);
  if (!data) return <Loading error={error} />;
  if (!order.length) return <div className="mx-auto max-w-[880px] pt-4"><Blank action={<Btn href="#/people">{t('看人员档案')}</Btn>}>{t('还没有在岗的人员。')}</Blank></div>;

  const row = (p: ArrangePerson) => ({ key: p.id, label: p.name, href: arrangeHref(p.id),
    sub: [p.rank_label, p.units.length ? p.units.map((u) => u.name).join(t('、')) : t('未安排')].filter(Boolean).join(' · ') });
  const found = (list: ArrangePerson[]) => list.filter((p) => !q.trim() || hit(q, p.name, p.school, p.direction, ...p.units.map((u) => u.name)));
  const [none, some, away] = [found(groups.none), found(groups.some), found(groups.away)];
  const sections: PaneSection[] = [
    { label: t('未安排'), note: t('{n} 人', { n: groups.none.length }), items: none.map(row), empty: q.trim() ? t('没有匹配的人。') : t('都安排好了。'),
      action: groups.none.length > 1 ? <Btn onClick={() => setPick({ k: 'many' })}>{t('一次安排几个人')}</Btn> : undefined },
    { label: t('已安排'), note: t('{n} 人', { n: groups.some.length }), items: some.map(row), empty: q.trim() ? t('没有匹配的人。') : t('还没有人在研究单元里。') },
    ...(groups.away.length ? [{ label: t('长期不在岗'), note: t('{n} 人', { n: groups.away.length }), items: away.map(row), empty: t('没有匹配的人。') }] : []),
  ];
  const done = (msg: string) => { reload(); notify.ok(msg); };
  const out = (p: ArrangePerson, u: InUnit): ListAct => ({ title: t('把{0}移出「{1}」？', { 0: p.name, 1: u.name }), submitLabel: t('移出'), fields: [],
    hint: t('移出后不能再从这个研究单元提交支出申请、申领接口额度，已提交的照常办理。本人会收到通知。'),
    run: () => rpc('remove_project_member', { project_id: u.id, person_id: p.id }).then(() => done(t('已移出'))) });

  return (
    <PageScope value={setPage}>
      <SplitView items={[]} sections={sections} value={atList ? null : cur?.id ?? ''} label={t('人员名单')}
        head={<Input type="search" className="h-9" aria-label={t('搜索人员')} placeholder={t('搜姓名、学校、研究单元')} value={q} onChange={(e) => setQ(e.target.value)} />}>
        {!cur ? <Blank action={<Btn href={arrangeHref()}>{t('回到名单')}</Btn>}>{t('名单里没有这个人，可能已经离开中心，或者是教师。')}</Blank> : <>
          <PaneHead title={cur.name} back={mobile ? { label: t('安排'), href: arrangeHref() } : undefined} />
          <Facts rows={[
            [t('身份'), kindOf(cur)], [t('研究方向'), cur.direction || t('未填')], [t('学校'), cur.school || t('未填')],
            [t('所在课题'), cur.topics.length ? cur.topics.map((x, i) => <span key={x.id}>{i > 0 && t('、')}<a className="hover:text-brand hover:underline" href={topicHref(x.id)}>{x.name}</a>{x.owner && t('（负责人）')}</span>) : t('无')],
            [t('拟加入'), !cur.units.length && cur.wish_unit], [t('长期不在岗'), cur.away_since && t('{0} 起', { 0: day(cur.away_since) })]]} />
          <SectionHead>{t('现在的研究单元')}</SectionHead>
          {cur.units.length === 0 ? <Blank action={<Btn onClick={() => setPick({ k: 'add', p: cur })}>{t('安排到研究单元')}</Btn>}>{t('还没有安排。')}</Blank>
            : <Group>{cur.units.map((u) => <div key={u.id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0">
              <span className="min-w-48 flex-1"><a className="block text-body hover:text-brand hover:underline" href={unitHref(u.id)}>{u.name}</a>
                <span className="block text-small text-muted-foreground">{[u.topic, u.owner && t('负责人'), u.joined_on && t('{0} 加入', { 0: day(u.joined_on) }), u.holding > 0 && t('有 {n} 条接口额度没收回', { n: u.holding })].filter(Boolean).join(' · ')}</span></span>
              {u.member && !u.owner && (u.holding > 0 ? <Btn href={unitHref(u.id, 'resource')}>{t('去收回额度')}</Btn>
                : <span className="flex gap-2"><Btn onClick={() => setPick({ k: 'move', p: cur, from: u })}>{t('调到别的单元')}</Btn><Btn onClick={() => setAct(out(cur, u))}>{t('移出')}</Btn></span>)}
            </div>)}</Group>}
        </>}
      </SplitView>
      {pick && <PickUnit pick={pick} units={data.units} free={groups.none} onClose={() => setPick(null)} onDone={done} />}
      <ActHost act={act} onClose={() => setAct(null)} onDone={() => {}} />
    </PageScope>
  );
}

const Row = ({ on, disabled, title, sub, onClick, multi }: { on: boolean; disabled?: string; title: string; sub: string; onClick: () => void; multi?: boolean }) => (
  <button type="button" role={multi ? 'checkbox' : 'radio'} aria-checked={on} disabled={!!disabled} onClick={onClick}
    className={cn('flex min-h-12 w-full items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 text-left last:border-b-0', disabled ? 'opacity-50' : 'hover:bg-[var(--zz-fill)]')}>
    <span className="min-w-0 flex-1"><span className="block text-body">{title}</span><span className="block text-small text-muted-foreground">{disabled ? `${disabled} · ${sub}` : sub}</span></span>
    <Check aria-hidden className={cn('size-4 shrink-0 text-brand', !on && 'invisible')} />
  </button>
);

// 选研究单元：一行一个，写课题、负责人、现有人数，可以搜；一次安排几个人的先选人
function PickUnit({ pick, units, free, onClose, onDone }: { pick: Pick; units: ArrangeUnit[]; free: ArrangePerson[]; onClose: () => void; onDone: (msg: string) => void }) {
  const [q, setQ] = useState(''), [to, setTo] = useState(''), [who, setWho] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const inUnits = pick.k === 'many' ? [] : pick.p.units, many = pick.k === 'many';
  const shown = [...units].sort((a, b) => a.code.localeCompare(b.code)).filter((u) => !q.trim() || hit(q, u.name, u.code, u.topic_name, u.owner_name));
  const title = many ? t('一次安排几个人') : pick.k === 'move' ? t('把{0}从「{1}」调到', { 0: pick.p.name, 1: pick.from.name }) : t('把{0}安排到', { 0: pick.p.name });
  const run = async () => {
    setBusy(true); setErr('');
    const unit = units.find((u) => u.id === to)!.name;
    try {
      if (pick.k === 'move') await rpc('move_member', { person: pick.p.id, from: pick.from.id, to });
      else await rpc('arrange_members', { unit: to, people: many ? who : [pick.p.id] });
      onClose();
      onDone(many ? t('已把 {n} 人安排到「{0}」', { n: who.length, 0: unit }) : pick.k === 'move' ? t('已调到「{0}」', { 0: unit }) : t('已安排到「{0}」', { 0: unit }));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <FormSheet open onClose={onClose} title={title} description={many ? t('要么都加进去，要么一个都不加。') : undefined} detent="full" onDone={run} doneLabel={pick.k === 'move' ? t('调动') : t('安排')} busy={busy} doneDisabled={!to || (many && !who.length)}>
      <div className="space-y-3 pt-1 pb-2">
        {err && <p role="alert" className="rounded-xl bg-[var(--zz-fill)] px-3.5 py-3 text-sub">{err}</p>}
        {many && <><h3 className="px-1 text-sub font-semibold text-muted-foreground">{who.length ? t('人员，已选 {n} 人', { n: who.length }) : t('人员')}</h3>
          <Group className="max-h-56 overflow-y-auto">{free.map((p) => <Row key={p.id} multi on={who.includes(p.id)} title={p.name} sub={[kindOf(p), p.school].filter(Boolean).join(' · ')}
            onClick={() => setWho((o) => (o.includes(p.id) ? o.filter((x) => x !== p.id) : [...o, p.id]))} />)}</Group>
          <h3 className="px-1 pt-1 text-sub font-semibold text-muted-foreground">{t('研究单元')}</h3></>}
        {units.length === 0 ? <Blank action={<Btn href="#/research/apply/new">{t('申请研究单元')}</Btn>}>{t('还没有进行中的研究单元。')}</Blank> : <>
          <Input type="search" className="h-9" aria-label={t('搜索研究单元')} placeholder={t('搜单元、课题、负责人')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Group role="radiogroup" aria-label={t('研究单元')}>{shown.length === 0 ? <GroupNone>{t('没有匹配的研究单元。')}</GroupNone> : shown.map((u) => (
            <Row key={u.id} on={to === u.id} title={u.name} disabled={inUnits.some((x) => x.id === u.id) ? t('已在这里') : undefined}
              sub={[u.topic_name, u.owner_name, t('{n} 人', { n: u.members })].filter(Boolean).join(' · ')} onClick={() => setTo(u.id)} />))}</Group></>}
      </div>
    </FormSheet>
  );
}
