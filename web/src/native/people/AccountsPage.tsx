// 人员 › 待处理：/people?show=accounts。登录过、还没有档案的账号，账号在用但没有档案的（早年的账号），和在岗的人里没填全的（单位、学校身份、参与方式、城市、加入日期）。
// 名单上方只写一行，点「处理」到这里办；没填全只列在这一处，不发提醒，不生成待办。
import { useState } from 'react';
import { rpc, useViews, type User } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { Loading, notify } from '../kit';
import { Group, GroupHead } from '../group';
import { ActHost, type ListAct } from '../list';
import { Blank, Btn, MenuButton } from '../split';
import { DataTable, type Col } from '../table';
import { blankAct, confirmAct, ignoreAct, joinedAct, mergeAct, partAct } from './personActs';
import { PARTS, current, personBody, personFields, personHref, useSpans, type FillPart, type Now, type PersonRow } from './data';

function useAccounts(rows: PersonRow[]) {
  const { data, error, reload } = useViews<{ users: User[]; people: { user_id: string | null }[] }>({ users: ['users'], people: ['person'] });
  const has = new Set((data?.people ?? []).map((p) => p.user_id));
  return { error, reload, pending: rows.filter((p) => p.status === 'pending'), bare: data && (data.users ?? []).filter((u) => u.active && !has.has(u.id)) };
}

type NowOf = Map<string, Now>;
const NEED: [string, FillPart | 'joined', (p: PersonRow, n?: Now) => unknown][] = [[t('单位'), 'school', (_, n) => n?.org], [t('学校身份'), 'school', (_, n) => n?.role], [t('线下线上'), 'mode', (_, n) => n?.mode], [t('全职兼职'), 'mode', (_, n) => n?.load], [t('城市'), 'mode', (_, n) => n?.city], [t('加入日期'), 'joined', (p) => p.joined_on]];
const lacking = (rows: PersonRow[], now: NowOf) => rows.filter((p) => p.status === 'active' || p.status === 'offroll').map((p) => ({ p, need: NEED.filter(([, , has]) => !has(p, now.get(p.id))) })).filter((x) => x.need.length).sort((a, b) => a.p.name.localeCompare(b.p.name, 'zh'));

export function AccountsLine({ rows, now }: { rows: PersonRow[]; now: NowOf }) {
  const { pending, bare } = useAccounts(rows), n = pending.length + (bare?.length ?? 0), m = lacking(rows, now).length;
  if (!bare || !(n + m)) return null;
  return <div className="flex items-center gap-3 rounded-xl bg-[var(--zz-fill)] py-1 pr-1.5 pl-3.5 text-sub"><span className="flex-1">{[n > 0 && t('{n} 个账号待处理', { n }), m > 0 && t('{n} 人资料没填全', { n: m })].filter(Boolean).join(t('，'))}</span><Btn href="#/people?show=accounts">{t('处理')}</Btn></div>;
}

const row = 'flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0';
export function NativeAccounts({ rows, now, reload: reload0 }: { rows: PersonRow[]; now: NowOf; reload: () => void }) {
  const { pending, bare, error, reload: again } = useAccounts(rows);
  const [act, setAct] = useState<ListAct | null>(null);
  const spans = useSpans({}), lack = lacking(rows, now);
  const reload = () => { reload0(); spans.reload(); };
  const free = rows.filter((p) => !p.user_id && p.status !== 'pending');
  if (!bare || !spans.spans) return <Loading error={error ?? spans.error} />;
  const fill = (u: User): ListAct => ({ title: t('给{0}补档案', { 0: u.name }), submitLabel: t('保存'), hint: t('可以新建一份，也可以选一份已有的档案对上（选了就不用填其余各项）。'),
    fields: [{ name: 'person', label: t('对到已有档案（可不选）'), options: free.map((x) => [x.id, [x.no, x.name].filter(Boolean).join(' ')]), required: false }, ...personFields({ name: u.name })],
    run: async (v) => { const id = v.person || await rpc('save_person_record', personBody({ kind: u.kind ?? null }, 'active', v)); await rpc('link_person', { person: id, user: u.id }); notify.ok(t('已补上档案')); } });
  // 一行一个按钮，先填排在前面的那一样；填好后这一行换成下一样
  type Lack = typeof lack[number];
  const fillBtn = ({ p, need }: Lack) => { const part = need[0][1];
    if (part === 'joined') return <Btn onClick={() => setAct(joinedAct(p))}>{t('填加入日期')}</Btn>;
    const had = current(spans.spans!.filter((s) => s.person_id === p.id), part);
    return <Btn onClick={() => setAct(had ? blankAct(p, had) : partAct(p, part))}>{t('填{0}', { 0: PARTS[part] })}</Btn>; };
  const what = (x: Lack) => x.need.map(([label]) => label).join(t('、'));
  const cols: Col<Lack>[] = [{ key: 'name', label: t('姓名'), main: true, sort: (x) => x.p.name, cell: (x) => <span className="font-medium">{x.p.name}</span> }, { key: 'need', label: t('没填的'), wrap: true, sort: (x) => x.need.length, cell: what }, { key: 'do', label: '', cell: fillBtn }];
  return <div className="mx-auto max-w-[880px] space-y-5 pt-4 pb-8">
    <div className="max-md:hidden"><Btn href="#/people">{t('回到名单')}</Btn></div>
    {pending.length + bare.length + lack.length === 0 && <Blank action={<Btn href="#/people">{t('回到名单')}</Btn>}>{t('没有待处理的。')}</Blank>}
    {pending.length > 0 && <section aria-label={t('待确认的登录账号')}><GroupHead className="mt-0" right={t('{n} 个', { n: pending.length })}>{t('待确认的登录账号')}</GroupHead><Group>{pending.map((p) => <div key={p.id} className={row}>
      <span className="min-w-48 flex-1"><a className="block text-body font-medium hover:text-brand" href={personHref(p.id)}>{p.name}</a><span className="block text-small text-muted-foreground">{t('{0} 用飞书登录，没有档案，账号还没启用', { 0: day(p.created_at) })}</span></span>
      <span className="flex gap-2"><Btn onClick={() => setAct(confirmAct(p))}>{t('确认在岗')}</Btn>
        <MenuButton label={t('其他')} acts={[{ label: t('并入已有档案'), sub: free.length ? t('名单里已经登记过这个人') : t('没有还没对上账号的档案'), disabled: !free.length, onClick: () => setAct(mergeAct(p, free)) }, { label: t('忽略'), sub: t('不是中心的人，账号不启用'), onClick: () => setAct(ignoreAct(p)) }]} /></span></div>)}</Group></section>}
    {bare.length > 0 && <section aria-label={t('没有档案的账号')}><GroupHead className="mt-0" right={t('{n} 个', { n: bare.length })}>{t('没有档案的账号')}</GroupHead><Group>{bare.map((u) => <div key={u.id} className={row}>
      <span className="min-w-0 flex-1"><span className="block text-body font-medium">{u.name}</span><span className="block text-small text-muted-foreground">{t('账号在用，没有建过档案')}</span></span><Btn onClick={() => setAct(fill(u))}>{t('补档案')}</Btn></div>)}</Group></section>}
    {lack.length > 0 && <section aria-label={t('没填全的人')}><GroupHead className="mt-0" right={t('{n} 人', { n: lack.length })}>{t('没填全的人')}</GroupHead>
      <DataTable rows={lack} cols={cols} id={(x) => x.p.id} href={(x) => personHref(x.p.id)} label={t('没填全的人')} phoneRow={(x) => <div className="flex min-h-12 items-center gap-3 px-3.5 py-2.5">
        <a className="min-w-0 flex-1" href={personHref(x.p.id)}><span className="block text-body font-medium">{x.p.name}</span><span className="block text-small text-muted-foreground">{what(x)}</span></a>{fillBtn(x)}</div>} /></section>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => { again(); reload(); }} />
  </div>;
}
