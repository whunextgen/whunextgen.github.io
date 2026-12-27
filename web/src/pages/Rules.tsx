import { useMemo, useState, type FormEvent } from 'react';
import { saveEdit } from '../finedit';
import { rpc, useViews, type CardPick, type ExpenseType, type Me, type Rule, type Ruling } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, VERDICT, day, today } from '../ui';
import { t, tn } from '../i18n';

const PATH_OPTS: [string, string][] = [['直采', t('直采')], ['集采', t('集采')], ['分散采购', t('分散采购')]];

function NewRuling({ cards, types, onDone }: { cards: CardPick[]; types: ExpenseType[]; onDone: () => void }) {
  const [v, setV] = useState({ card_id: '', expense_type_id: '', ruled_on: today(), ruled_by: '', verdict: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await rpc('add_ruling', { ...v, source: '人工记录' }); onDone(); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <form className="card" onSubmit={submit}>
      <h3>{t('新增答复记录')}</h3>
      <p className="hint">{t('每次咨询财务处或发规办后记录一条。同一经费卡同一类支出，前后答复相反的标为有争议。')}</p>
      <div className="grid">
        <label className="field"><span>{t('经费卡')}</span>
          <select required value={v.card_id} onChange={(e) => set({ card_id: e.target.value })}>
            <option value="">{t('请选择')}</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        <label className="field"><span>{t('支出类型')}</span>
          <select required value={v.expense_type_id} onChange={(e) => set({ expense_type_id: e.target.value })}>
            <option value="">{t('请选择')}</option>{types.map((tv) => <option key={tv.id} value={tv.id}>{tv.name}</option>)}
          </select></label>
        <label className="field"><span>{t('答复')}</span>
          <select required value={v.verdict} onChange={(e) => set({ verdict: e.target.value })}>
            <option value="">{t('请选择')}</option><option value="yes">{t('可报销')}</option><option value="conditional">{t('有条件报销')}</option><option value="no">{t('不可报销')}</option>
          </select></label>
        <label className="field"><span>{t('答复日期')}</span><input required type="date" max={today()} value={v.ruled_on} onChange={(e) => set({ ruled_on: e.target.value })} /></label>
        <label className="field"><span>{t('答复人或部门')}</span><input required maxLength={100} value={v.ruled_by} onChange={(e) => set({ ruled_by: e.target.value })} /></label>
        <label className="field"><span>{t('条件或说明')}{v.verdict === 'yes' ? t('（选填）') : ''}</span>
          <input required={v.verdict !== 'yes'} maxLength={500} value={v.note} onChange={(e) => set({ note: e.target.value })} /></label>
      </div>
      {error && <div className="msg bad" role="alert">{error}</div>}
      <div className="actions"><button type="submit" disabled={busy}>{busy ? t('保存中…') : t('保存')}</button></div>
    </form>
  );
}

export function Rules({ me }: { me: Me }) {
  const staff = can(me, 'rule.manage');
  const { data, error, reload } = useViews<{ rules: Rule[]; rulings: Ruling[]; cards: CardPick[]; types: ExpenseType[] }>({
    rules: ['rule'], rulings: ['ruling'], cards: ['card_pick'], types: ['expense_type'],
  });
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState('');
  const [edit, setEdit] = useState<ExpenseType | 'new' | null>(null);
  const by = useMemo(() => new Map((data?.rules ?? []).map((r) => [`${r.card_id}|${r.expense_type_id}`, r])), [data]);
  if (!data) return <Loading error={error} />;
  const cards = data.cards.filter((c) => c.status === 'active').sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const types = [...data.types].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const cardName = new Map(data.cards.map((c) => [c.id, c.name]));
  const typeName = new Map(data.types.map((tv) => [tv.id, tv.name]));
  const history = data.rulings.filter((r) => !pick || r.card_id === pick).sort((a, b) => b.ruled_on.localeCompare(a.ruled_on));

  return (
    <>
      <div className="top"><h2>{t('采购与报销要求')}</h2>
        {staff && <button onClick={() => setAdding(!adding)} className={adding ? 'ghost' : ''}>{adding ? t('收起') : t('新增答复记录')}</button>}</div>
      {adding && <NewRuling cards={cards} types={types} onDone={() => { setAdding(false); reload(); }} />}

      {/* 经费卡的报销科目和金额由财务岗在经费卡上设置，支出由财务岗核对、分配到卡（#173）：这里不再逐卡逐类列举，只留明确的限制和学校退单 */}
      <section className="card">
        <h3>{t('报销限制')} <span className="h3sub">{t('明确不能列支、有条件或学校退过单的')}</span></h3>
        <p className="hint">{t('经费卡的报销科目和金额在各经费卡上设置，支出由财务岗核对、分配到经费卡时把关。没有记录的支出类型可以正常提交；这里只记明确答复过的情况：不能列支的拦截，学校退过单的标为有争议，改挂经费卡时不能改到这类卡上。')}</p>
        {(() => { const ruled = cards.filter((c) => types.some((tv) => by.has(`${c.id}|${tv.id}`))); const rtypes = types.filter((tv) => cards.some((c) => by.has(`${c.id}|${tv.id}`)));
          return ruled.length === 0 ? <Empty>{t('暂无明确的报销限制。')}</Empty> : (
          <details><summary>{tn('按经费卡查看（{length} 张卡、{0} 类支出有答复）', { length: ruled.length, 0: rtypes.length })}</summary>
          <div className="scroll"><table className="matrix">
            <thead><tr><th>{t('支出类型')}</th>{ruled.map((c) => <th key={c.id}>{c.name}</th>)}</tr></thead>
            <tbody>{rtypes.map((tv) => (
              <tr key={tv.id}><th scope="row">{tv.name}{tv.required_path && <div className="sub2">{t('须采用{0}', { 0: t(tv.required_path) })}</div>}</th>
                {ruled.map((c) => { const r = by.get(`${c.id}|${tv.id}`); const v = r && VERDICT[r.verdict]; return (
                  <td key={c.id} title={r?.note ?? undefined}>{v ? <Badge tone={v[1]}>{v[0]}</Badge> : <span className="none">—</span>}
                    {r?.note && <div className="sub2 wrap">{r.note}</div>}</td>); })}</tr>
            ))}</tbody>
          </table></div></details>); })()}
      </section>

      {staff && (
        <section className="card">
          <h3>{t('支出类型')}</h3>
          <p className="hint">{t('提交支出申请时须选择类型，规则按类型记录。类型仅可新增和修改，不可删除。')}</p>
          <div className="tabs">
            {types.map((tv) => <button key={tv.id} className="sm ghost" onClick={() => setEdit(tv)} title={t('修改')}>{tv.name}{tv.required_path ? ` · ${tv.required_path}` : ''}{tv.finance_only ? t(' · 仅财务岗') : ''}</button>)}
            <button className="sm" aria-pressed="true" onClick={() => setEdit('new')}>{t('新增类型')}</button>
          </div>
        </section>
      )}
      {edit && <ActionDialog title={edit === 'new' ? t('新增支出类型') : t('修改支出类型')} submitLabel={t('保存')}
        hint={edit === 'new' ? t('例如：电脑、差旅、会议、劳务、云服务。') : t('更名将同步变更已有答复和申请中显示的名称。')}
        fields={[{ name: 'name', label: t('名称'), value: edit === 'new' ? '' : edit.name },
          { name: 'required_path', label: t('须采用的采购路径（无要求的留空）'), required: false, options: PATH_OPTS, value: edit === 'new' ? '' : edit.required_path ?? '' },
          { name: 'finance_only', label: t('仅由财务岗办理（如 API 充值：课题不提交，使用额度走资源申领）'), type: 'check', value: edit !== 'new' && edit.finance_only ? 'true' : 'false' }]}
        onSubmit={async (v) => {
          if (edit === 'new') { const tid = await rpc('save_expense_type', { id: null, name: v.name, required_path: v.required_path || null }); await rpc('set_type_finance_only', { id: tid, on: v.finance_only === 'true' }); }
          else await saveEdit('expense_type', edit.id, { name: edit.name, required_path: edit.required_path, finance_only: String(!!edit.finance_only) }, v);
          reload(); }}
        onClose={() => setEdit(null)} />}

      <section className="card">
        <h3>{t('答复记录')}</h3>
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button className="sm" aria-pressed={pick === ''} onClick={() => setPick('')}>{t('全部')} {data.rulings.length}</button>
          {cards.map((c) => <button key={c.id} className="sm" aria-pressed={pick === c.id} onClick={() => setPick(c.id)}>
            {c.name} {data.rulings.filter((r) => r.card_id === c.id).length}</button>)}
        </div>
        {history.length === 0 ? <Empty>{t('暂无答复记录。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('日期')}</th><th>{t('经费卡')}</th><th>{t('支出类型')}</th><th>{t('答复')}</th><th>{t('答复人')}</th><th>{t('说明')}</th></tr></thead>
            <tbody>{history.map((r) => { const v = VERDICT[r.verdict] ?? [r.verdict, '']; return (
              <tr key={r.id}><td>{day(r.ruled_on)}</td><td>{cardName.get(r.card_id) ?? '—'}</td><td>{typeName.get(r.expense_type_id) ?? '—'}</td>
                <td><Badge tone={v[1]}>{v[0]}</Badge></td><td>{r.ruled_by ?? '—'}</td>
                <td className="wrap">{r.note}{r.source?.startsWith('request:') && <div className="sub2">{t('来自学校退单')}</div>}</td></tr>); })}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
