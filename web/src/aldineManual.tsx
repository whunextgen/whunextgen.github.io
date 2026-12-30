import { useEffect, useState } from 'react';
import { rpc, view } from './api';
import { t } from './i18n';
import { ActHost, Button, Group, ListRow } from './native/kit';

// Aldine 没有接口、要人在 Aldine 上办的事（0480）：研究单元结束时归档、换负责人时转项目所有者、成员离开时作废他的 MCP 令牌。
// 进办理人的待办；在 Aldine 上办完回来点「已办」，不必办的写明原因
export type AldineManualRow = { id: string; kind: 'archive' | 'owner' | 'token'; unit_id: string | null; person_id: string | null; title: string; status: string; can_do: boolean };

export function AldineManual({ unit, kind }: { unit?: string; kind?: AldineManualRow['kind'] }) {
  const [rows, setRows] = useState<AldineManualRow[]>([]);
  const [act, setAct] = useState<{ row: AldineManualRow; done: boolean } | null>(null);
  const load = () => view<AldineManualRow>('aldine_manual', { status: 'pending', ...(unit ? { unit_id: unit } : {}), ...(kind ? { kind } : {}) }).then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, [unit, kind]);
  if (!rows.length) return null;
  return (
    <section className="mb-6">
      <p className="mb-2 px-1 text-small text-muted-foreground">{t('要在 Aldine 上办的事（Aldine 没有接口，正则办不了）：')}</p>
      <Group>{rows.map((r) => <ListRow key={r.id} title={r.title}>
        {r.can_do && <><Button size="sm" onClick={() => setAct({ row: r, done: true })}>{t('已办')}</Button><Button size="sm" kind="quiet" onClick={() => setAct({ row: r, done: false })}>{t('不必办')}</Button></>}</ListRow>)}</Group>
      <ActHost act={act && { title: act.done ? t('已办') : t('不必办'), hint: act.row.title, fields: [{ name: 'note', label: act.done ? t('说明（选填）') : t('原因'), required: !act.done }],
        run: (v) => rpc('aldine_manual_done', { id: act.row.id, done: act.done, note: (v.note ?? '').trim() || null }) }} onClose={() => setAct(null)} onDone={load} />
    </section>
  );
}
