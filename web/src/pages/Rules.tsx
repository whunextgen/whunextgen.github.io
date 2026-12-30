import { useMemo, useState, type FormEvent } from 'react';
import { saveEdit } from '../finedit';
import { rpc, useViews, type CardPick, type ExpenseType, type Me, type Rule, type Ruling } from '../api';
import { can, VERDICT, day, today } from '../base';
import { ActDialog, Button, Chip, Empty, Fold, Foot, FormSheet, Group, Input, Labeled, ListRow, Loading, Note, SelectBox, Status, toneOf } from '../native/kit';
import { useFinBar } from '../native/finance/kit';
import { AddIcon } from '../native/icons';
import { Pane, PlainTable, type PlainCol } from '../native/pane';
import { t, tn } from '../i18n';

const PATH_OPTS: [string, string][] = [['直采', t('直采')], ['集采', t('集采')], ['分散采购', t('分散采购')]];

function NewRuling({ cards, types, onDone, onClose }: { cards: CardPick[]; types: ExpenseType[]; onDone: () => void; onClose: () => void }) {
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
    <FormSheet open wide onClose={onClose} title={t('新增答复记录')} description={t('每次咨询财务处或发规办后记录一条。同一经费卡同一类支出，前后答复相反的标为有争议。')} form="new-ruling" doneLabel={t('保存')} busy={busy}>
      <form id="new-ruling" className="space-y-4" onSubmit={submit}>
        {error && <Note tone="bad">{error}</Note>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Labeled label={t('经费卡')} id="nr-card"><SelectBox id="nr-card" required value={v.card_id} onChange={(x) => set({ card_id: x })} blank={t('请选择')} options={cards.map((c): [string, string] => [c.id, c.name])} /></Labeled>
          <Labeled label={t('支出类型')} id="nr-type"><SelectBox id="nr-type" required value={v.expense_type_id} onChange={(x) => set({ expense_type_id: x })} blank={t('请选择')} options={types.map((x): [string, string] => [x.id, x.name])} /></Labeled>
          <Labeled label={t('答复')} id="nr-verdict"><SelectBox id="nr-verdict" required value={v.verdict} onChange={(x) => set({ verdict: x })} blank={t('请选择')} options={[['yes', t('可报销')], ['conditional', t('有条件报销')], ['no', t('不可报销')]]} /></Labeled>
          <Labeled label={t('答复日期')} id="nr-on"><Input id="nr-on" required type="date" max={today()} value={v.ruled_on} onChange={(e) => set({ ruled_on: e.target.value })} /></Labeled>
          <Labeled label={t('答复人或部门')} id="nr-by"><Input id="nr-by" required maxLength={100} value={v.ruled_by} onChange={(e) => set({ ruled_by: e.target.value })} /></Labeled>
          <Labeled label={t('条件或说明')} id="nr-note" optional={v.verdict === 'yes'}><Input id="nr-note" required={v.verdict !== 'yes'} maxLength={500} value={v.note} onChange={(e) => set({ note: e.target.value })} /></Labeled>
        </div>
      </form>
    </FormSheet>
  );
}

export function Rules({ me }: { me: Me }) {
  const staff = can(me, 'rule.manage');
  const { data, error, reload } = useViews<{ rules: Rule[]; rulings: Ruling[]; cards: CardPick[]; types: ExpenseType[] }>({
    rules: ['rule'], rulings: ['ruling'], cards: ['card_pick'], types: ['expense_type'],
  });
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState('');
  const [limits, setLimits] = useState(false);
  const [edit, setEdit] = useState<ExpenseType | 'new' | null>(null);
  const by = useMemo(() => new Map((data?.rules ?? []).map((r) => [`${r.card_id}|${r.expense_type_id}`, r])), [data]);
  useFinBar({ primary: staff && data ? <Button main onClick={() => setAdding(true)}><AddIcon aria-hidden />{t('新增答复记录')}</Button> : undefined }, [staff, !data]);
  if (!data) return <Loading error={error} />;
  const cards = data.cards.filter((c) => c.status === 'active').sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const types = [...data.types].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const cardName = new Map(data.cards.map((c) => [c.id, c.name]));
  const typeName = new Map(data.types.map((tv) => [tv.id, tv.name]));
  const history = data.rulings.filter((r) => !pick || r.card_id === pick).sort((a, b) => b.ruled_on.localeCompare(a.ruled_on));

  const ruled = cards.filter((c) => types.some((x) => by.has(`${c.id}|${x.id}`))), rtypes = types.filter((x) => cards.some((c) => by.has(`${c.id}|${x.id}`)));
  const verdict = (x: string) => { const v = VERDICT[x] ?? [x, '']; return <Status tone={toneOf(v[1])}>{v[0]}</Status>; };
  const path = (x: ExpenseType) => (x.required_path ? <span className="mt-1 block text-small text-muted-foreground">{t('须采用{0}', { 0: t(x.required_path) })}</span> : null);
  const limitCols: PlainCol<ExpenseType>[] = [{ label: t('支出类型'), cell: (x) => <>{x.name}{path(x)}</> },
    ...ruled.map((c): PlainCol<ExpenseType> => ({ label: c.name, cell: (x) => { const r = by.get(`${c.id}|${x.id}`); return r && <>{verdict(r.verdict)}{r.note && <span className="mt-1 block text-small text-muted-foreground">{r.note}</span>}</>; } }))];
  return (
    <>
      {adding && <NewRuling cards={cards} types={types} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}

      {/* 经费卡的报销科目和金额由财务岗在经费卡上设置，支出由财务岗核对、分配到卡（#173）：这里不再逐卡逐类列举，只留明确的限制和学校退单 */}
      <Pane title={t('报销限制')} note={t('明确不能列支、有条件或学校退过单的')}>
        {ruled.length === 0 ? <Empty>{t('暂无明确的报销限制。')}</Empty>
          : <><Group><Fold title={tn('按经费卡查看（{length} 张卡、{0} 类支出有答复）', { length: ruled.length, 0: rtypes.length })} open={limits} onToggle={() => setLimits(!limits)} /></Group>
            {limits && <div className="mt-3"><PlainTable label={t('报销限制')} rows={rtypes} id={(x) => x.id} cols={limitCols} /></div>}</>}
        <Foot>{t('经费卡的报销科目和金额在各经费卡上设置，支出由财务岗核对、分配到经费卡时把关。没有记录的支出类型可以正常提交；这里只记明确答复过的情况：不能列支的拦截，学校退过单的标为有争议，改挂经费卡时不能改到这类卡上。')}</Foot>
      </Pane>

      {staff && <Pane title={t('支出类型')} actions={<Button onClick={() => setEdit('new')}>{t('新增类型')}</Button>}>
        <Group>{types.map((x) => <ListRow key={x.id} title={x.name} sub={[x.required_path, x.finance_only && t('仅财务岗')].filter(Boolean).join(' · ') || undefined}><Button size="sm" onClick={() => setEdit(x)}>{t('修改')}</Button></ListRow>)}</Group>
        <Foot>{t('提交支出申请时须选择类型，规则按类型记录。类型仅可新增和修改，不可删除。')}</Foot>
      </Pane>}
      {edit && <ActDialog title={edit === 'new' ? t('新增支出类型') : t('修改支出类型')} submitLabel={t('保存')}
        hint={edit === 'new' ? t('例如：电脑、差旅、会议、劳务、云服务。') : t('更名将同步变更已有答复和申请中显示的名称。')}
        fields={[{ name: 'name', label: t('名称'), value: edit === 'new' ? '' : edit.name },
          { name: 'required_path', label: t('须采用的采购路径（无要求的留空）'), required: false, options: PATH_OPTS, value: edit === 'new' ? '' : edit.required_path ?? '' },
          { name: 'finance_only', label: t('仅由财务岗办理（如 API 充值：课题不提交，使用额度走资源申领）'), type: 'check', value: edit !== 'new' && edit.finance_only ? 'true' : 'false' }]}
        onSubmit={async (v) => {
          if (edit === 'new') { const tid = await rpc('save_expense_type', { id: null, name: v.name, required_path: v.required_path || null }); await rpc('set_type_finance_only', { id: tid, on: v.finance_only === 'true' }); }
          else await saveEdit('expense_type', edit.id, { name: edit.name, required_path: edit.required_path, finance_only: String(!!edit.finance_only) }, v);
          reload(); }}
        onClose={() => setEdit(null)} />}

      <Pane title={t('答复记录')}>
        <div className="mb-3 flex flex-wrap gap-2">
          <Chip on={pick === ''} onClick={() => setPick('')}>{t('全部')} {data.rulings.length}</Chip>
          {cards.map((c) => <Chip key={c.id} on={pick === c.id} onClick={() => setPick(c.id)}>{c.name} {data.rulings.filter((r) => r.card_id === c.id).length}</Chip>)}
        </div>
        {history.length === 0 ? <Empty>{t('暂无答复记录。')}</Empty> : <PlainTable label={t('答复记录')} rows={history} id={(r) => r.id} cols={[
          { label: t('经费卡'), cell: (r) => cardName.get(r.card_id) ?? '—' }, { label: t('支出类型'), cell: (r) => typeName.get(r.expense_type_id) ?? '—' }, { label: t('答复'), nw: true, cell: (r) => verdict(r.verdict) },
          { label: t('日期'), nw: true, cell: (r) => day(r.ruled_on) }, { label: t('答复人'), cell: (r) => r.ruled_by ?? '—' },
          { label: t('说明'), cell: (r) => (r.note || r.source?.startsWith('request:')) && <>{r.note}{r.source?.startsWith('request:') && <span className="mt-1 block text-small text-muted-foreground">{t('来自学校退单')}</span>}</> }]} />}
      </Pane>
    </>
  );
}
