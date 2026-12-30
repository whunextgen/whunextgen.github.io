// 稿子本身（1.20.38）：研究单元页「稿子」一栏最上面，直接放绑定的 Aldine 项目里最近一次排出的 PDF，能打开这一页的人都看得到。
// 稿子另外取，不拖慢下面的内容。取不到的放最近交的阶段稿，并说明原因。
import { useEffect, useState } from 'react';
import { getResult, type Project } from '../../api';
import { day } from '../../base';
import { t } from '../../i18n';
import type { Snapshot } from '../../iterate';
import { InlinePdf, openPdf, SnapshotViewer, viewsInZhengze, type PdfDoc } from '../../pdfview';
import { Button, Empty } from '../kit';
import { OpenIcon } from '../icons';
import { behind, canRetry, pickPaper, stampText, type DraftState, type UnitDraft } from './paper';
import { canFollow } from './door';
import { bindAct, type Act } from './parts';

const WHY: Record<Exclude<DraftState, 'ok'>, string> = {
  unbound: t('还没有绑定 Aldine 项目。'), never: t('Aldine 项目还没有排过版。'), failed: t('Aldine 上最近一次排版没有排出 PDF。'), busy: t('Aldine 正在排版。'),
  down: t('Aldine 没有响应。'), large: t('Aldine 上的 PDF 超过 50MB，这里放不下。'), no_access: t('研究单元负责人的账号读不到这个 Aldine 项目。'),
};
const DOWN: UnitDraft = { state: 'down', typeset_at: null, commit_at: null, url: null };
// 最近打开的一份留着：换一栏再回来不重新下载（地址里带版本）
let last: { url: string; doc: Promise<PdfDoc> } | null = null;
const open = (url: string) => {
  if (last?.url !== url) { const doc = openPdf(url); last = { url, doc }; doc.catch(() => { if (last?.doc === doc) last = null; }); }
  return last!.doc;
};
type Got = { draft: UnitDraft; doc: PdfDoc | null };
const fetchDraft = async (unit: string): Promise<Got> => {
  const draft = await getResult<UnitDraft>(`/api/unit-draft/${unit}`);
  return { draft, doc: draft.url ? await open(draft.url) : null };
};

export function UnitPaper({ unit: u, snaps, ready, door, act }: { unit: Project; snaps: Snapshot[]; ready: Set<string>; door: boolean; act: (a: Act) => void }) {
  const bound = u.aldine_main, [got, setGot] = useState<Got | null>(null), [n, setN] = useState(0);
  useEffect(() => {
    if (!bound) return;
    let off = false; setGot(null);
    fetchDraft(u.id).catch((): Got => ({ draft: DOWN, doc: null })).then((x) => { if (!off) setGot(x); });
    return () => { off = true; };
  }, [u.id, bound, n]);
  const draft = got?.draft, state: DraftState | null = !bound ? 'unbound' : draft?.state ?? null;
  const p = pickPaper(state, snaps, (s) => viewsInZhengze(s) || ready.has(s.id));
  const retry = canRetry(state) ? <Button size="sm" onClick={() => setN(n + 1)}>{t('重试')}</Button> : undefined;
  if (p.from === 'none') return <Empty action={retry ?? (!bound && u.can_manage_unit && u.unit_status !== 'ended' ? <Button onClick={() => act(bindAct(u))}>{t('绑定 Aldine')}</Button> : undefined)}>
    {WHY[state as keyof typeof WHY]}{t('也没有交过阶段稿。')}</Empty>;
  const shut = p.from === 'link' && !canFollow(p.snap.link, door);
  const line = shut ? WHY[state as keyof typeof WHY] : 'snap' in p ? <>{WHY[state as keyof typeof WHY]}{t('下面是第 {seq} 次阶段稿，{0} 交。', { seq: p.snap.seq, 0: day(p.snap.submitted_at) })}</>
    : p.from === 'wait' ? t('正在从 Aldine 取稿…')
    : <>{draft!.typeset_at ? t('来自 Aldine，{0} 排版。', { 0: stampText(draft!.typeset_at) }) : t('来自 Aldine，排版时间不详。')}
      {behind(draft!) && t('之后又有提交（{0}），重新排版后才更新。', { 0: stampText(draft!.commit_at!).slice(5) })}</>;
  return <section aria-label={t('稿件')} aria-busy={p.from === 'wait'}>
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 px-1 text-sub text-muted-foreground"><p role="status">{line}</p>{retry}</div>
    {shut ? null : p.from === 'link' ? <Button href={p.snap.link}>{t('打开原稿')}<OpenIcon aria-hidden /></Button>
      : p.from === 'snapshot' ? <SnapshotViewer key={p.snap.id} id={p.snap.id} ver={p.snap.submitted_at} title={u.name} framed />
        : <InlinePdf doc={got?.doc ?? null} title={u.name} downloadUrl={draft?.url} />}
  </section>;
}
