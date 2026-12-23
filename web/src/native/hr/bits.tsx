// 人事几页共用：表单动作（与 pages/hr/shared 的 useActions 同一口径，表单换成原生的）、审批两行。
import { useState } from 'react';
import type { Me } from '../../api';
import { can, type Field } from '../../ui';
import { t } from '../../i18n';
import { call, f, type Row } from '../../pages/hr/shared';
import { ActDialog } from '../kit';
import type { SheetAct } from '../list';

export interface HrAct { title: string; hint?: string; fields: Field[]; label?: string; run: (v: Record<string, string>) => Promise<unknown> }
export function useHrAct(reload: () => void) {
  const [act, setAct] = useState<HrAct | null>(null);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => { try { setError(''); await fn(); reload(); } catch (e) { setError((e as Error).message); } };
  const dialog = act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />;
  return { setAct, run, dialog, error: error ? <p role="alert" className="my-3 rounded-xl bg-[var(--zz-fill)] px-3.5 py-3 text-sub">{error}</p> : null };
}
export type HrActs = ReturnType<typeof useHrAct>;

// 等本人审批的：批准、拒绝、退回补充（与 pages/hr/shared 的 ApprovalButtons 同一条件）
export function approvalActs(items: Row[], objectId: string, me: Me, a: HrActs): SheetAct[] {
  return items.filter((x) => x.object_id === objectId && (x.approver_id === me.id || (can(me, 'hr.manage') && x.object_kind === 'application' && x.stage === 'first')) && x.state === 'pending')
    .flatMap((x) => ([['approved', t('批准')], ['rejected', t('拒绝')], ['returned', t('退回补充')]] as const).filter(([d]) => x.approver_id === me.id || d === 'approved').map(([decision, text]) => ({ label: text,
      onClick: () => a.setAct({ title: `${text} · ${x.stage === 'first' ? t('进入二面') : x.stage === 'acceptance' ? t('最终接收') : t('人事事项')}`, fields: [f('note', t('备注（选填）'), { type: 'area', required: false })],
        run: (v) => call('approval', x.id, 'decide', { decision, note: v.note }, x.revision) }) })));
}
