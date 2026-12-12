import { useState } from 'react';
import { rpc, useViews, type Me, type RuleParam, type TaskType } from '../api';
import { ActionDialog, Loading, can, type Field } from '../ui';
import { t } from '../i18n';
import { DailyCardAdmin } from './System';

// 设置 › 规则参数（0403）：助理轮转、财务人事会议、任务的规则写成参数，在这里看和改（有 rule.param 权限的人能改）；任务类型也在这里定
// 0510：各类起始日期（日常任务、只看签到、阶段稿提醒、联席会议、排期通知、研讨会议程）也在这里；页尾是每日卡片的总开关和预览（中心负责人）
const show = (p: RuleParam) => {
  if (p.kind === 'bool') return p.value === true ? t('开') : t('关');
  if (p.kind === 'date') return typeof p.value === 'string' ? p.value.slice(0, 10) : t('未设');
  if (p.kind === 'time') return typeof p.value === 'string' ? new Date(p.value).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : t('未设');
  return String(p.value ?? '—');
};

export function RuleParamsPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ params: RuleParam[]; types: TaskType[] }>({ params: ['rule_param'], types: ['task_type'] });
  const [act, setAct] = useState<{ title: string; hint?: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);
  if (!data) return <Loading error={error} />;
  const edit = can(me, 'rule.param');
  const groups = [...new Set([...data.params].sort((a, b) => a.sort - b.sort).map((p) => p.grp))];
  const editParam = (p: RuleParam) => setAct({ title: t('修改：{0}', { 0: p.label }), hint: p.note ?? undefined,
    fields: [p.kind === 'bool' ? { name: 'v', label: p.label, type: 'check', value: String(p.value === true) }
      : p.kind === 'date' ? { name: 'v', label: p.label, type: 'date', value: typeof p.value === 'string' ? p.value.slice(0, 10) : '' }
      : p.kind === 'time' ? { name: 'v', label: t('{0}（北京时间，留空表示未设）', { 0: p.label }), required: false, value: typeof p.value === 'string' ? show(p) : '' }
      : { name: 'v', label: p.lo != null && p.hi != null ? t('{0}（{1} 到 {2}）', { 0: p.label, 1: Number(p.lo), 2: Number(p.hi) }) : p.label, type: 'number', value: String(p.value ?? '') }],
    run: (v) => rpc('set_rule_param', { key: p.key, value: p.kind === 'bool' ? v.v === 'true' : p.kind === 'date' ? (v.v || null) : p.kind === 'time' ? (v.v ? new Date(`${v.v.replace(' ', 'T')}+08:00`).toISOString() : null) : Number(v.v) }) });
  const types = [...data.types].sort((a, b) => a.sort - b.sort);
  const editType = (x?: TaskType) => setAct({ title: x ? t('任务类型：{0}', { 0: x.label }) : t('新增任务类型'), hint: t('要领取的，建好后先待领取，可以不指定办理人；要验收的，办完先交指派人验收。'),
    fields: [...(x ? [] : [{ name: 'code', label: t('代码（小写字母、数字、下划线）') } as Field]), { name: 'label', label: t('名称'), value: x?.label ?? '' },
      { name: 'claim', label: t('要领取'), type: 'check', value: String(!!x?.need_claim) }, { name: 'accept', label: t('要验收'), type: 'check', value: String(!!x?.need_accept) },
      { name: 'coin', label: t('默认名义币（发币的规矩定下来之前不发）'), type: 'number', required: false, value: x ? String(Number(x.coin)) : '0' }],
    run: (v) => rpc('set_task_type', { code: x?.code ?? v.code, label: v.label, need_claim: v.claim === 'true', need_accept: v.accept === 'true', coin: v.coin || 0 }) });
  return (
    <div className="wb">
      <h2>{t('规则参数')}</h2>
      <p className="hint">{t('这些规则写成参数，函数和手册都读这里的数。改动留审计记录。')}{edit ? '' : t('由中心负责人调整。')}</p>
      {groups.map((g) => (
        <section className="card" key={g}>
          <h3>{g}</h3>
          <div className="scroll"><table>
            <thead><tr><th style={{ width: '26%' }}>{t('参数')}</th><th style={{ width: '16%' }}>{t('现行')}</th><th>{t('说明')}</th>{edit && <th />}</tr></thead>
            <tbody>{data.params.filter((p) => p.grp === g).sort((a, b) => a.sort - b.sort).map((p) => <tr key={p.key}>
              <td>{p.label}</td><td>{show(p)}</td><td className="wrap"><span className="sub2">{p.note}</span></td>
              {edit && <td className="r"><button className="sm ghost" onClick={() => editParam(p)}>{t('修改')}</button></td>}
            </tr>)}</tbody>
          </table></div>
        </section>
      ))}
      <section className="card">
        <h3>{t('任务类型')} {edit && <button className="ghost sm" style={{ marginLeft: 12 }} onClick={() => editType()}>{t('新增')}</button>}</h3>
        <div className="scroll"><table>
          <thead><tr><th>{t('类型')}</th><th>{t('要领取')}</th><th>{t('要验收')}</th><th className="r">{t('默认名义币')}</th>{edit && <th />}</tr></thead>
          <tbody>{types.map((x) => <tr key={x.code}><td>{x.label}</td><td>{x.need_claim ? t('是') : t('否')}</td><td>{x.need_accept ? t('是') : t('否')}</td><td className="r">{Number(x.coin)}</td>
            {edit && <td className="r"><button className="sm ghost" onClick={() => editType(x)}>{t('修改')}</button></td>}</tr>)}</tbody>
        </table></div>
      </section>
      <DailyCardAdmin me={me} />
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={t('保存')} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </div>
  );
}
