// 人员 › 待处理：/people?show=accounts。登录过、还没有档案的账号，和账号在用但没有档案的（早年的账号）。名单上方只写一行，点「处理」到这里办。
// 没填全的人在名单的「没填的」里就地填。
import { useState } from 'react';
import { rpc, useViews, type User } from '../../api';
import { day } from '../../ui';
import { t } from '../../i18n';
import { Loading, notify } from '../kit';
import { Group, GroupHead } from '../group';
import { ActHost, type ListAct } from '../list';
import { Blank, Btn, MenuButton } from '../split';
import { addPerson, confirmAct, ignoreAct, mergeAct, newFields } from './personActs';
import { personHref, type PersonRow } from './data';

function useAccounts(rows: PersonRow[]) {
  const { data, error, reload } = useViews<{ users: User[]; people: { user_id: string | null }[] }>({ users: ['users'], people: ['person'] });
  const has = new Set((data?.people ?? []).map((p) => p.user_id));
  return { error, reload, pending: rows.filter((p) => p.status === 'pending'), bare: data && (data.users ?? []).filter((u) => u.active && !has.has(u.id)) };
}

export function AccountsLine({ rows }: { rows: PersonRow[] }) {
  const { pending, bare } = useAccounts(rows), n = pending.length + (bare?.length ?? 0);
  if (!bare || !n) return null;
  return <div className="flex items-center gap-3 rounded-xl bg-[var(--zz-fill)] py-1 pr-1.5 pl-3.5 text-sub"><span className="flex-1">{t('{n} 个账号待处理', { n })}</span><Btn href="#/people?show=accounts">{t('处理')}</Btn></div>;
}

const row = 'flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0';
export function NativeAccounts({ rows, reload: reload0 }: { rows: PersonRow[]; reload: () => void }) {
  const { pending, bare, error, reload: again } = useAccounts(rows);
  const [act, setAct] = useState<ListAct | null>(null);
  const free = rows.filter((p) => !p.user_id && p.status !== 'pending');
  if (!bare) return <Loading error={error} />;
  const fill = (u: User): ListAct => ({ title: t('给{0}补档案', { 0: u.name }), submitLabel: t('保存'), hint: t('可以新建一份，也可以选一份已有的档案对上（选了就不用填其余各项）。'),
    fields: [{ name: 'person', label: t('对到已有档案（可不选）'), options: free.map((x) => [x.id, [x.no, x.name].filter(Boolean).join(' ')]), required: false }, ...newFields({ name: u.name, role: ['teacher', 'postdoc', 'phd', 'master'].includes(u.kind ?? '') ? u.kind! : undefined }, false)],
    run: async (v) => { const id = v.person || await addPerson(v); await rpc('link_person', { person: id, user: u.id }); notify.ok(t('已补上档案')); } });
  return <div className="mx-auto max-w-[880px] space-y-5 pt-4 pb-8">
    <div className="max-md:hidden"><Btn href="#/people">{t('回到名单')}</Btn></div>
    {pending.length + bare.length === 0 && <Blank action={<Btn href="#/people">{t('回到名单')}</Btn>}>{t('没有待处理的。')}</Blank>}
    {pending.length > 0 && <section aria-label={t('待确认的登录账号')}><GroupHead className="mt-0" right={t('{n} 个', { n: pending.length })}>{t('待确认的登录账号')}</GroupHead><Group>{pending.map((p) => <div key={p.id} className={row}>
      <span className="min-w-48 flex-1"><a className="block text-body font-medium hover:text-brand" href={personHref(p.id)}>{p.name}</a><span className="block text-small text-muted-foreground">{t('{0} 用飞书登录，没有档案，账号还没启用', { 0: day(p.created_at) })}</span></span>
      <span className="flex gap-2"><Btn onClick={() => setAct(confirmAct(p))}>{t('确认在岗')}</Btn>
        <MenuButton label={t('其他')} acts={[{ label: t('并入已有档案'), sub: free.length ? t('名单里已经登记过这个人') : t('没有还没对上账号的档案'), disabled: !free.length, onClick: () => setAct(mergeAct(p, free)) }, { label: t('忽略'), sub: t('不是中心的人，账号不启用'), onClick: () => setAct(ignoreAct(p)) }]} /></span></div>)}</Group></section>}
    {bare.length > 0 && <section aria-label={t('没有档案的账号')}><GroupHead className="mt-0" right={t('{n} 个', { n: bare.length })}>{t('没有档案的账号')}</GroupHead><Group>{bare.map((u) => <div key={u.id} className={row}>
      <span className="min-w-0 flex-1"><span className="block text-body font-medium">{u.name}</span><span className="block text-small text-muted-foreground">{t('账号在用，没有建过档案')}</span></span><Btn onClick={() => setAct(fill(u))}>{t('补档案')}</Btn></div>)}</Group></section>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => { again(); reload0(); }} />
  </div>;
}
