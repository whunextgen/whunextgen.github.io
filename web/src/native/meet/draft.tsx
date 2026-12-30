// 报告用的是哪天交的稿；会前、彩排时本单元的人把它换成 Aldine 上的最新稿。交稿走研究单元页的同一个对话框，用本人的 Aldine 登录，谁能交由库里决定（snapshot.can_edit）
import { useState } from 'react';
import { useViews, type Me, type Project, type ProjectMember } from '../../api';
import { SnapshotDialog } from '../../aldine';
import { today } from '../../base';
import { t } from '../../i18n';
import { IN_MEETING, periodOf, toldOf, type Pitch, type SnapPdf, type Snapshot } from '../../iterate';
import { bjDay } from '../../schedule';
import { Button, notify } from '../kit';
import type { Material } from './deck';
import { updateState, type Report } from './model';

// 放的是哪一份：报告人另传了幻灯的放幻灯，没传的放阶段稿
export function verText(r: Report, mat?: Material) {
  const at = mat?.uploaded_at ?? r.version_at;
  if (!at) return '';
  const [, mo, d] = bjDay(at).split('-').map(Number);
  return mat?.uploaded_at ? t('{0}月{1}日传的幻灯', { 0: mo, 1: d }) : t('{0}月{1}日交的稿', { 0: mo, 1: d });
}

export function UpdateDraft({ r, mat, me, onDone }: { r: Report; mat?: Material; me: Me; onDone: () => void }) {
  const { data, reload } = useViews<{ s: Snapshot[] }>({ s: ['snapshot', { id: r.snapshot_id }] }, r.snapshot_id), [open, setOpen] = useState(false);
  const s = data?.s[0], st = updateState(s, { me: me.id, period: periodOf(today()), slides: !!mat?.uploaded_at });
  if (!s || !st) return null;
  if (st !== 'ok') return <span className="text-small text-muted-foreground">{st === 'busy' ? IN_MEETING : st === 'slides' ? t('放的是另传的幻灯，换稿子不会换它') : t('这是以前一期的稿，在这里不能更新')}</span>;
  return <><Button size="sm" onClick={() => setOpen(true)}>{t('更新到 Aldine 最新稿')}</Button>
    {open && <Submit unit={s.project_id} cur={s} me={me} onClose={() => setOpen(false)} onDone={() => { reload(); onDone(); notify.ok(t('已换成新稿')); }} />}</>;
}

type Views = { units: Project[]; members: ProjectMember[]; snaps: Snapshot[]; pitches: Pitch[]; spdf: SnapPdf[] };
function Submit({ unit, cur, me, onClose, onDone }: { unit: string; cur: Snapshot; me: Me; onClose: () => void; onDone: () => void }) {
  const f = { project_id: unit }, { data } = useViews<Views>({ units: ['project', { id: unit }], members: ['project_member', f], snaps: ['snapshot', f], pitches: ['snapshot_pitch', f], spdf: ['snapshot_pdf', { snapshot_id: cur.id }] }, unit);
  const u = data?.units[0];
  if (!data || !u) return null;
  const on = data.members.filter((x) => !x.left_on && x.user_id).map((x): [string, string] => [x.user_id!, x.user_name]);
  const roster: [string, string][] = u.owner_id && !on.some(([id]) => id === u.owner_id) ? [[u.owner_id, u.owner_name ?? t('负责人')], ...on] : on;
  return <SnapshotDialog from="aldine" unit={u} cur={cur} told={toldOf(data.pitches, cur)} uploaded={data.spdf.some((x) => x.source === 'upload' && x.ready)} history={data.snaps} roster={roster} me={me} period={periodOf(today())} onClose={onClose} onDone={onDone} />;
}
