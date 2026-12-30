// 选研究单元：一行一个，写课题、负责人、现有人数，可以搜。安排一位、一次安排几位、调到别的单元都用这一个（原「安排」页的选单元）
import { useState } from 'react';
import { rpc, useViews } from '../../api';
import { t } from '../../i18n';
import { hit, type InUnit } from './data';
import { Button, Empty, FormSheet, Loading, Note, SearchBox, Option, OptionList } from '../kit';

export interface ArrangeUnit { id: string; code: string; name: string; topic_name: string | null; owner_name: string | null; members: number }
interface Who { id: string; name: string; units: InUnit[] }
export type Pick = { k: 'add'; people: Who[] } | { k: 'move'; people: [Who]; from: InUnit };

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
        {err && <Note tone="bad">{err}</Note>}
        {!data ? <Loading error={error} rows={2} /> : units.length === 0 ? <Empty action={<Button href="#/research/apply/new">{t('申请研究单元')}</Button>}>{t('还没有进行中的研究单元。')}</Empty> : <>
          <SearchBox label={t('搜索研究单元')} placeholder={t('搜单元、课题、负责人')} value={q} onChange={setQ} />
          <OptionList role="radiogroup" aria-label={t('研究单元')} className="max-h-none">{shown.length === 0 ? <Empty plain>{t('没有匹配的研究单元。')}</Empty> : shown.map((u) => { const off = one?.units.some((x) => x.id === u.id) ? t('已在这里') : undefined, on = to === u.id; return <Option key={u.id} role="radio" aria-checked={on} aria-pressed={undefined} on={on} disabled={!!off} sub={[off, [u.topic_name, u.owner_name, t('{n} 人', { n: u.members })].filter(Boolean).join(' · ')].filter(Boolean).join(' · ')} onClick={() => setTo(u.id)}>{u.name}</Option>; })}</OptionList></>}
      </div>
    </FormSheet>
  );
}
