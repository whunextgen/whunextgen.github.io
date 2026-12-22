import { useState } from 'react';
import { rpc, useViews, type Me } from './api';
import { ActionDialog, Badge, can, num, type Field } from './ui';
import { t } from './i18n';
import { unitHref } from './unitBasics';

// 停滞暂停、恢复落实到哪一步（0675）：要求发出以后，以平台和集群的回执为准。「API 管理」看 key 上限，「集群管理」看 QOS
type State = 'na' | 'done' | 'wait' | 'stuck' | null;
interface UnitStop { project_id: string; project_code: string; project_name: string; want: 'pause' | 'resume'; since: string;
  key_state: State; key_tries: number; key_max: number; key_op_status: string | null; key_result: string | null; key_applied: string | null; key_at: string | null; key_id_known: boolean; key_off: boolean;
  cluster_state: State; cluster_result: string | null; cluster_attached: number | null; cluster_at: string | null }
const at = (v: string | null) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');

export function UnitStopCard({ me, what, onChange }: { me: Me; what: 'key' | 'cluster'; onChange?: () => void }) {
  const { data, reload } = useViews<{ rows: UnitStop[] }>({ rows: ['unit_stop'] });
  const [act, setAct] = useState<{ title: string; hint: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);
  const key = what === 'key';
  const st = (r: UnitStop) => (key ? r.key_state : r.cluster_state);
  // 已恢复并落实的不再列
  const rows = (data?.rows ?? []).filter((r) => st(r) && st(r) !== 'na' && !(r.want === 'resume' && st(r) === 'done'))
    .sort((a, b) => Number(st(b) === 'stuck') - Number(st(a) === 'stuck') || a.project_code.localeCompare(b.project_code));
  if (rows.length === 0) return null;
  const may = can(me, key ? 'secret.manage' : 'resource.grant') || (!key && can(me, 'cluster.sync'));
  const label = (r: UnitStop): [string, 'ok' | 'warn' | 'bad'] => {
    const s = st(r), pause = r.want === 'pause';
    if (s === 'done') return [key ? t('上限已压下') : t('已撤下'), 'ok'];
    if (s === 'stuck') return [key ? t('没有落实') : t('没有回执'), 'bad'];
    return [pause ? t('已要求暂停，等回执') : t('已要求恢复，等回执'), 'warn'];
  };
  const call = (r: UnitStop, a: 'retry' | 'checked', note: string | null) => rpc('unit_stop_act', { unit: r.project_id, what, act: a, note });
  return (
    <section className="card wide">
      <h3>{t('停滞暂停的落实')} <span className="h3sub">{t('{length} 个研究单元', { length: rows.length })}</span></h3>
      <p className="hint">{key ? t('研究单元停滞后，正则登记调额度单，把 key 的上限压到 0.01；平台报回办成才算落实。没办成的每小时重新登记，重试用完或超时没人办的标「没有落实」并进待办。')
        : t('研究单元停滞后，正则把它的集群名单清空；集群撤下 QOS 并报回执才算落实。超时没有回执的标「没有回执」并进待办。')}</p>
      <div className="scroll"><table>
        <thead><tr><th>{t('研究单元')}</th><th>{t('要求')}</th><th>{t('情况')}</th><th>{t('最近回报')}</th>{may && <th />}</tr></thead>
        <tbody>{rows.map((r) => { const [l, tone] = label(r); const res = key ? r.key_result : r.cluster_result; return (
          <tr key={r.project_id}><td><a href={unitHref(r.project_id)}>{r.project_name}</a><span className="sub2">{r.project_code}</span></td>
            <td>{r.want === 'pause' ? t('暂停') : t('恢复')}<div className="sub2">{at(r.since)}</div></td>
            <td><Badge tone={tone}>{l}</Badge>
              {key && st(r) !== 'done' && r.key_tries > 0 && <div className="sub2">{t('已重试 {0} / {1} 次', { 0: r.key_tries, 1: r.key_max })}</div>}
              {key && st(r) !== 'done' && !r.key_id_known && <div className="sub2">{t('没有登记平台上的 key 编号')}</div>}
              {key && st(r) !== 'done' && r.key_off && <div className="sub2">{t('对账已暂停')}</div>}</td>
            <td className="wrap">{res ?? '—'}{key && r.key_applied != null && <div className="sub2">{t('平台上限 {0}', { 0: num(r.key_applied) })}</div>}
              {!key && r.cluster_attached != null && <div className="sub2">{t('还挂着 {0} 个账号', { 0: r.cluster_attached })}</div>}<div className="sub2">{at(key ? r.key_at : r.cluster_at)}</div></td>
            {may && <td><div className="acts">{st(r) !== 'done' && <>
              {!(key && r.key_off) && <button className="sm ghost" onClick={() => setAct({ title: t('重新要求：{name}', { name: r.project_name }), label: t('重新要求'), fields: [],
                hint: key ? t('重新登记一张调额度单，重试次数从头计。') : t('再响一次集群铃声，让同步程序立即重读名单。'), run: () => call(r, 'retry', null) })}>{t('重新要求')}</button>}
              <button className="sm ghost" onClick={() => setAct({ title: t('已人工核对：{name}', { name: r.project_name }), label: t('保存'),
                hint: key ? t('请先在平台上看过这把 key 的上限。记下后不再重试和提醒。') : t('请先在集群上看过这个 QOS 挂在哪些账号上。记下后不再提醒。'),
                fields: [{ name: 'note', label: key ? t('核对结果（平台上的上限）') : t('核对结果（还挂着哪些账号）') }], run: (v) => call(r, 'checked', v.note) })}>{t('已人工核对')}</button></>}</div></td>}
          </tr>); })}</tbody>
      </table></div>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(() => { reload(); onChange?.(); })} onClose={() => setAct(null)} />}
    </section>
  );
}
