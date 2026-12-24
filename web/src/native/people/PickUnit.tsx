// 选研究单元：一行一个，写课题、负责人、现有人数，可以搜。安排一位、一次安排几位、调到别的单元都用这一个（原「安排」页的选单元）
import { useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews } from '../../api';
import { t } from '../../i18n';
import { Input } from '@/components/ui/input';
import { FormSheet, Loading } from '../kit';
import { Group, GroupNone } from '../group';
import { Blank, Btn } from '../split';
import { hit, type InUnit } from './data';

export interface ArrangeUnit { id: string; code: string; name: string; topic_name: string | null; owner_name: string | null; members: number }
interface Who { id: string; name: string; units: InUnit[] }
export type Pick = { k: 'add'; people: Who[] } | { k: 'move'; people: [Who]; from: InUnit };

const Row = ({ on, disabled, title, sub, onClick }: { on: boolean; disabled?: string; title: string; sub: string; onClick: () => void }) => (
  <button type="button" role="radio" aria-checked={on} disabled={!!disabled} onClick={onClick}
    className={cn('flex min-h-12 w-full items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2 text-left last:border-b-0', disabled ? 'opacity-50' : 'hover:bg-[var(--zz-fill)]')}>
    <span className="min-w-0 flex-1"><span className="block text-body">{title}</span><span className="block text-small text-muted-foreground">{disabled ? `${disabled} · ${sub}` : sub}</span></span>
    <Check aria-hidden className={cn('size-4 shrink-0 text-brand', !on && 'invisible')} />
  </button>
);

export function PickUnit({ pick, onClose, onDone }: { pick: Pick; onClose: () => void; onDone: (msg: string) => void }) {
  const { data, error } = useViews<{ units: ArrangeUnit[] }>({ units: ['arrange_unit'] });
  const [q, setQ] = useState(''), [to, setTo] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const one = pick.people.length === 1 ? pick.people[0] : null, units = data?.units ?? [];
  const shown = [...units].sort((a, b) => a.code.localeCompare(b.code)).filter((u) => !q.trim() || hit(q, u.name, u.code, u.topic_name, u.owner_name));
  const title = pick.k === 'move' ? t('把{0}从「{1}」调到', { 0: one!.name, 1: pick.from.name }) : one ? t('把{0}安排到', { 0: one.name }) : t('把 {n} 人安排到', { n: pick.people.length });
  const run = async () => {
    setBusy(true); setErr('');
    const unit = units.find((u) => u.id === to)!.name;
    try {
      if (pick.k === 'move') await rpc('move_member', { person: one!.id, from: pick.from.id, to });
      else await rpc('arrange_members', { unit: to, people: pick.people.map((p) => p.id) });
      onClose();
      onDone(pick.k === 'move' ? t('已调到「{0}」', { 0: unit }) : one ? t('已安排到「{0}」', { 0: unit }) : t('已把 {n} 人安排到「{0}」', { n: pick.people.length, 0: unit }));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <FormSheet open onClose={onClose} title={title} description={one ? undefined : t('{0}。要么都加进去，要么一个都不加。', { 0: pick.people.map((p) => p.name).join(t('、')) })} detent="full" onDone={run} doneLabel={pick.k === 'move' ? t('调动') : t('安排')} busy={busy} doneDisabled={!to}>
      <div className="space-y-3 pt-1 pb-2">
        {err && <p role="alert" className="rounded-xl bg-[var(--zz-fill)] px-3.5 py-3 text-sub">{err}</p>}
        {!data ? <Loading error={error} rows={2} /> : units.length === 0 ? <Blank action={<Btn href="#/research/apply/new">{t('申请研究单元')}</Btn>}>{t('还没有进行中的研究单元。')}</Blank> : <>
          <Input type="search" className="h-9" aria-label={t('搜索研究单元')} placeholder={t('搜单元、课题、负责人')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Group role="radiogroup" aria-label={t('研究单元')}>{shown.length === 0 ? <GroupNone>{t('没有匹配的研究单元。')}</GroupNone> : shown.map((u) => (
            <Row key={u.id} on={to === u.id} title={u.name} disabled={one?.units.some((x) => x.id === u.id) ? t('已在这里') : undefined}
              sub={[u.topic_name, u.owner_name, t('{n} 人', { n: u.members })].filter(Boolean).join(' · ')} onClick={() => setTo(u.id)} />))}</Group></>}
      </div>
    </FormSheet>
  );
}
