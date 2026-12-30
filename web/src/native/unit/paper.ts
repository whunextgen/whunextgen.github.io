// 研究单元页的稿子放哪一份：Aldine 上最近排出的在前；取不到的放最近交的阶段稿，说明是哪一种情况。只有判断，不取数
import { bjDate } from '../../bjdate';

// 与接口层 worker/src/unit-draft.ts 的 DraftState 一致
export type DraftState = 'ok' | 'unbound' | 'never' | 'failed' | 'busy' | 'down' | 'large' | 'no_access';
export interface UnitDraft { state: DraftState; typeset_at: string | null; commit_at: string | null; url: string | null }
type Snap = { id: string; seq: number; submitted_at: string };

// 读到的还没回来（null）先等着；有稿放 Aldine 的；否则最近交的一份：正则里看得了的直接放，只有外面链接的给链接；都没有就是空的
export type Paper<S> = { from: 'wait' | 'aldine' | 'none' } | { from: 'snapshot' | 'link'; snap: S };
export function pickPaper<S extends Snap>(state: DraftState | null, snaps: S[], viewable: (s: S) => boolean): Paper<S> {
  if (!state) return { from: 'wait' };
  if (state === 'ok') return { from: 'aldine' };
  const snap = [...snaps].sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at) || b.seq - a.seq)[0];
  return !snap ? { from: 'none' } : { from: viewable(snap) ? 'snapshot' : 'link', snap };
}
// 再点一次可能就有的
export const canRetry = (s: DraftState | null) => s === 'down' || s === 'busy';
// 排版以后又有提交；两个时间缺一个就不说。提交时间只到秒，同一秒的不算
export const behind = (d: Pick<UnitDraft, 'typeset_at' | 'commit_at'>) => !!d.typeset_at && !!d.commit_at && Date.parse(d.commit_at) - Date.parse(d.typeset_at) >= 1000;
// 北京时间，到分
export const stampText = (iso: string) => `${bjDate(iso)} ${new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(11, 16)}`;
