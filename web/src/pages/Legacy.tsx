import { Fragment, useState, type ReactNode } from 'react';
import { useViews, type LegacyAdjust, type LegacyLedger, type LegacyMsItem, type LegacyMsSub, type LegacyRecon, type LegacyRecord, type LegacyResReq, type LegacySource } from '../api';
import { money, num } from '../base';
import { Button, DetailPanel, Empty, Foot, Loading, SectionHead, Stats, Status, toneOf } from '../native/kit';
import { Pane, PlainTable } from '../native/pane';
import { t, tn } from '../i18n';

// 旧门户的数据：新系统里有对应位置的已经转成正式数据，其余的原样保留，在这里只读查看。
const bj = (v: string | null) => (v ? new Date(new Date(v).getTime() + 8 * 3600e3).toISOString().slice(0, 10) : '—');
const TONE: Record<string, string> = { 已通过: 'ok', 部分通过: 'ok', 已完成: 'ok', 已分发: 'ok', 待审核: 'warn', 待审批: 'warn', 待验收: 'warn', 已打回: 'bad', 已驳回: 'bad' };
const St = ({ s }: { s: string | null }) => <Status tone={toneOf(TONE[s ?? ''] ?? '')}>{s || '—'}</Status>;
const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-small text-muted-foreground">{children}</span>;
const amt = (v: string | null) => (v == null ? '—' : money(v));

// 旧门户的晨星预算：每次提交的数字都按明细逐行加出来，申报 = 通过 + 待审 + 未通过，和上面对账表里的几行是同一批数
function MsTable({ subs, items }: { subs: LegacyMsSub[]; items: LegacyMsItem[] }) {
  const [open, setOpen] = useState('');
  const sum = (rows: LegacyMsItem[], st?: (s: string) => boolean) => rows.filter((i) => !st || st(i.status)).reduce((s, i) => s + num(i.requested), 0);
  const isOk = (s: string) => s === '已通过', isWait = (s: string) => s === '待审核', isOff = (s: string) => !isOk(s) && !isWait(s);
  const sorted = [...subs].sort((a, b) => (b.submitted_at ?? '').localeCompare(a.submitted_at ?? ''));
  const known = items.filter((i) => subs.some((s) => s.id === i.submission_id));
  const rowsOf = (s: LegacyMsSub) => items.filter((i) => i.submission_id === s.id).sort((a, b) => num(a.row_no) - num(b.row_no) || num(a.serial) - num(b.serial));
  const cur = subs.find((s) => s.id === open), note = (s: LegacyMsSub, rows: LegacyMsItem[]) => { const file = s.total == null ? null : num(s.total);
    return <>{file != null && Math.abs(file - sum(rows)) > 0.005 && <Sub>{tn('预算表合计 {0}，其中 {length} 行进入审核', { 0: money(file), length: rows.length })}</Sub>}{s.comment && <Sub>{s.comment}</Sub>}</>; };
  return (
    <div>
      <SectionHead note={<>{subs.length} {tn('次 · {length} 行明细', { length: known.length })}</>}>{t('晨星预算提交')}</SectionHead>
      <PlainTable label={t('晨星预算提交')} rows={sorted} id={(s) => s.id} foot={[t('合计'), '', '', money(sum(known)), money(sum(known, isOk)), money(sum(known, isWait)), money(sum(known, isOff)), '', '']} cols={[
        { label: t('负责人'), nw: true, cell: (s) => s.leader_name }, { label: t('提交时间'), nw: true, cell: (s) => bj(s.submitted_at) }, { label: t('文件'), cell: (s) => <>{s.file_name || '—'}{note(s, rowsOf(s))}</> },
        { label: t('申报'), r: true, cell: (s) => money(sum(rowsOf(s))) }, { label: t('通过'), r: true, cell: (s) => money(sum(rowsOf(s), isOk)) }, { label: t('待审'), r: true, cell: (s) => money(sum(rowsOf(s), isWait)) }, { label: t('未通过'), r: true, cell: (s) => money(sum(rowsOf(s), isOff)) },
        { label: t('状态'), nw: true, cell: (s) => <St s={s.status} /> }, { label: '', act: true, cell: (s) => <Button size="sm" onClick={() => setOpen(s.id)}>{rowsOf(s).length} {t('行')}</Button> }]} />
      {cur && <DetailPanel title={cur.file_name || cur.leader_name} onClose={() => setOpen('')} facts={[[t('负责人'), cur.leader_name], [t('提交时间'), bj(cur.submitted_at)], [t('状态'), <St s={cur.status} />], [t('申报'), money(sum(rowsOf(cur)))], [t('通过'), money(sum(rowsOf(cur), isOk))], [t('待审'), money(sum(rowsOf(cur), isWait))], [t('未通过'), money(sum(rowsOf(cur), isOff))]]}>
        <PlainTable label={t('明细')} rows={rowsOf(cur)} id={(i) => String(i.id)} cols={[
          { label: t('支出类型'), cell: (i) => <>{i.serial ? `${i.serial} ` : ''}{i.expense_type || '—'}{i.parent_category && <Sub>{i.parent_category}</Sub>}{(i.note || i.comment) && <Sub>{[i.note, i.comment && t('财务意见：{comment}', { comment: i.comment })].filter(Boolean).join(t('；'))}</Sub>}</> },
          { label: t('申报'), r: true, cell: (i) => <>{amt(i.requested)}{i.quantity != null && i.unit_amount != null && <Sub>{`${num(i.quantity)} × ${money(i.unit_amount)}`}</Sub>}</> }, { label: t('状态'), nw: true, cell: (i) => <St s={i.status} /> }]} />
      </DetailPanel>}
    </div>
  );
}

export function LegacyAdjustList({ cardId }: { cardId: string }) {
  const { data } = useViews<{ rows: LegacyAdjust[] }>({ rows: ['legacy_budget_adjust', { card_id: cardId }] }, cardId);
  if (!data || data.rows.length === 0) return null;
  return (
    <Pane title={t('旧门户预算调整记录')}>
      <PlainTable label={t('旧门户预算调整记录')} rows={[...data.rows].sort((a, b) => (a.adjusted_at ?? '').localeCompare(b.adjusted_at ?? ''))} id={(r) => String(r.id)} cols={[
        { label: t('科目'), cell: (r) => r.subject_name }, { label: t('时间'), nw: true, cell: (r) => bj(r.adjusted_at) }, { label: t('调整前'), r: true, cell: (r) => amt(r.previous) }, { label: t('调整后'), r: true, cell: (r) => amt(r.amount) }, { label: t('原因'), cell: (r) => r.reason ?? '—' }]} />
      <Foot>{t('该经费卡在旧门户办理过的预算调整，仅供查阅；现行预算以上方预算表为准。')}</Foot>
    </Pane>
  );
}

function ResReqTable({ reqs }: { reqs: LegacyResReq[] }) {
  return (
    <div>
      <SectionHead note={<>{reqs.length} {t('条 · 接口额度、账号等')}</>}>{t('资源申请')}</SectionHead>
      <PlainTable label={t('资源申请')} rows={[...reqs].sort((a, b) => (b.applied_at ?? '').localeCompare(a.applied_at ?? ''))} id={(r) => String(r.id)} foot={[t('合计'), '', '', '', money(reqs.reduce((s, r) => s + num(r.amount), 0)), '']} cols={[
        { label: t('资源'), cell: (r) => <>{r.resource || '—'}{r.kind && <Sub>{r.kind}</Sub>}</> }, { label: t('申请人'), nw: true, cell: (r) => r.applicant }, { label: t('时间'), nw: true, cell: (r) => bj(r.applied_at) },
        { label: t('用途'), cell: (r) => <>{[r.project, r.purpose].filter(Boolean).join(t('：')) || '—'}{(r.usage || r.period || r.comment) && <Sub>{[r.usage, r.period && t('期限 {period}', { period: r.period }), r.comment].filter(Boolean).join(t('；'))}</Sub>}</> },
        { label: t('金额'), r: true, cell: (r) => amt(r.amount) }, { label: t('状态'), nw: true, cell: (r) => <St s={r.status} /> }]} />
    </div>
  );
}

function LedgerTable({ ledger }: { ledger: LegacyLedger[] }) {
  const tot = (k: 'total' | 'used' | 'remaining') => money(ledger.reduce((s, r) => s + num(r[k]), 0));
  return (
    <div>
      <SectionHead note={<>{ledger.length} {t('条 · 按周期发放至个人的接口额度')}</>}>{t('额度台账')}</SectionHead>
      <PlainTable label={t('额度台账')} rows={ledger} id={(r) => String(r.id)} foot={[t('合计'), '', '', '', tot('total'), tot('used'), tot('remaining'), '']} cols={[
        { label: t('使用人'), nw: true, cell: (r) => r.user_name }, { label: t('资源'), cell: (r) => r.resource || '—' }, { label: t('项目'), cell: (r) => r.project ?? '—' }, { label: t('周期'), nw: true, cell: (r) => r.period ?? '—' },
        { label: t('总额度'), r: true, cell: (r) => amt(r.total) }, { label: t('已用'), r: true, cell: (r) => amt(r.used) }, { label: t('剩余'), r: true, cell: (r) => amt(r.remaining) },
        { label: t('有效期'), nw: true, cell: (r) => (r.valid_to && /^\d{12,14}$/.test(r.valid_to) ? bj(new Date(Number(r.valid_to)).toISOString()) : r.valid_to ?? '—') }]} />
    </div>
  );
}

// ---------- 原始记录 ----------
const KEY: Record<string, string> = {
  id: t('编号'), name: t('名称'), status: t('状态'), leader_name: t('负责人'), amount: t('金额'), total_amount: t('合计'), approved_amount: t('通过金额'), requested_amount: t('申报金额'),
  pending_amount: t('待审金额'), rejected_amount: t('驳回金额'), submitted_at: t('提交时间'), created_at: t('创建时间'), updated_at: t('更新时间'), file_name: t('文件名'),
  finance_comment: t('财务意见'), note: t('备注'), quantity: t('数量'), unit: t('单位'), spec: t('规格'), category: t('类别'), location: t('存放地'), project_id: t('项目编号'),
  project_name: t('项目'), project_number: t('经费卡号'), category_name: t('科目'), category_id: t('科目编号'), expense_type: t('支出类型'), parent_category: t('上级科目'),
  unit_amount: t('单价'), serial: t('序号'), reason: t('原因'), version: t('版本'), action: t('动作'), asset_name: t('资产'), catalog_id: t('目录编号'), target_date: t('目标日期'),
  target_amount: t('目标金额'), purpose: t('用途'), items: t('明细'), bundle: t('套装'), submission_id: t('提交编号'), year: t('年度'), provider: t('服务商'), model: t('模型'),
  currency: t('币种'), purchased_amount: t('已购金额'), balance_amount: t('余额'), allocated_amount: t('已分配'), previous_amount: t('调整前'), adjusted_at: t('调整时间'),
  stock_quantity: t('库存'), stock_available: t('可用库存'), asset_nature: t('资产性质'), standard_quantity: t('标准数量'), standard_unit_price: t('标准单价'),
  start_date: t('开始日期'), end_date: t('结束日期'), voided_at: t('作废时间'), priority: t('优先级'), description: t('说明'), procurement: t('采购'), row_number: t('行号'),
};
const show = (v: unknown) => { const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return s.length > 80 ? `${s.slice(0, 80)}…` : s; };

function LegacyRows({ source, title }: { source: string; title: string }) {
  const { data, error } = useViews<{ rows: LegacyRecord[] }>({ rows: ['legacy_record', { source }] }, source);
  if (!data) return <Loading error={error} />;
  const keys = [...new Set(data.rows.slice(0, 100).flatMap((r) => Object.keys(r.data ?? {})))].filter((k) => !/_id$|^id$|_key|token/.test(k) || k === 'leader_id').slice(0, 14);
  const entity = source.startsWith('entity:');
  return (
    <Pane title={`${title}${t('：原始记录 {length} 条', { length: data.rows.length })}`}>
      <PlainTable label={title} rows={data.rows.slice(0, 500)} id={(r) => String(r.record_id)} cols={[entity && { label: t('状态'), nw: true, cell: (r) => r.status ?? '—' }, ...keys.map((k) => ({ label: KEY[k] ?? k, cell: (r: LegacyRecord) => show(r.data?.[k]) }))]} />
      {data.rows.length > 500 && <Foot>{t('仅显示前 500 条。')}</Foot>}
    </Pane>
  );
}

// 旧门户的记录统一放在这一页，按新系统的五步归类：预算、申请、承诺、入账、结清，再加资源和存档。
// 财务岗和中心负责人看到每一类的对账（旧门户多少、转入多少、新系统现有多少）；其他人只看到自己的申请和额度。
const STEPS: [number, string, string][] = [
  [1, t('预算'), t('经费项目、科目、预算和考核节点')], [2, t('申请'), t('旧门户已提交但未获批准的申请')], [3, t('承诺'), t('已批准但尚未入账的')],
  [4, t('入账'), t('学校已入账的支出')], [5, t('结清'), ''], [6, t('资源'), t('资产和接口额度')], [7, t('存档'), t('新系统中无对应位置的原件')],
];
const cnt = (n: number | null, a: string | null) => (n == null ? '—' : <>{n} {t('条')}{a != null && <span className="text-muted-foreground"> · {money(a)}</span>}</>);

export function History({ staff }: { staff: boolean }) {
  const { data, error } = useViews<{ recon: LegacyRecon[]; sources: LegacySource[]; subs: LegacyMsSub[]; items: LegacyMsItem[]; reqs: LegacyResReq[]; ledger: LegacyLedger[] }>({
    recon: ['legacy_recon'], sources: ['legacy_source'], subs: ['legacy_ms_submission'], items: ['legacy_ms_item'], reqs: ['legacy_resource_request'], ledger: ['legacy_quota_ledger'] });
  const [src, setSrc] = useState<{ step: number; source: string; title: string } | null>(null);
  const [files, setFiles] = useState(false);
  if (!data) return <Loading error={error} />;
  const recon = [...data.recon].sort((a, b) => a.step - b.step || a.sort - b.sort);
  const moved = recon.filter((r) => r.in_n != null), bad = moved.filter((r) => !r.ok);
  const total = recon.reduce((s, r) => s + r.old_n, 0), all = recon[0]?.all_n ?? 0;
  const attach = data.sources.filter((s) => !s.source.startsWith('entity:') && s.name !== '资源申请表' && s.name !== '额度台账表').sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const pick = (step: number, source: string, title: string) => setSrc(src?.source === source && src.step === step ? null : { step, source, title });
  const extra = (step: number) => (step === 2 ? (data.subs.length > 0 || data.reqs.length > 0) : step === 6 ? data.ledger.length > 0 : false);
  const nothing = recon.length === 0 && !extra(2) && !extra(6);

  const movedN = moved.reduce((s, r) => s + (r.in_n ?? 0), 0);
  return (
    <>
      <div data-pane-lead="" className="space-y-4">
        <p className="max-w-prose text-sub text-muted-foreground">{t('旧门户数据按新系统的五个环节归类，只读。')}{staff ? t('每类分别列出旧门户数量、转入新系统数量和新系统现有数量，三项数据实时计算比对。') : t('此处为本人在旧门户提交的申请和获得的额度。')}</p>
        {staff && recon.length > 0 && <Stats items={[
          { label: t('旧门户记录'), value: all, sub: total === all ? t('各类合计 {total} 条，无缺漏', { total }) : t('各类合计 {total} 条，相差 {0} 条', { total, 0: all - total }) },
          { label: t('转入新系统'), value: movedN, sub: <>{moved.length} {t('类，继续使用')}</> }, { label: t('仅存档'), value: all - movedN, sub: t('原样保留，只读') },
          { label: t('核对结果'), value: <span className={bad.length > 0 || total !== all ? 'text-bad' : undefined}>{bad.length > 0 ? t('{length} 类不一致', { length: bad.length }) : t('全部一致')}</span>, sub: t('转入的 {length} 类逐类比对', { length: moved.length }) }]} />}
      </div>
      {nothing && <Empty>{t('暂无旧门户记录。')}</Empty>}
      {STEPS.map(([step, name, desc]) => { const rows = recon.filter((r) => r.step === step);
        if (rows.length === 0 && !extra(step) && !(staff && step === 5 && recon.length > 0)) return null; return (
        <Fragment key={step}>
          <Pane title={name} note={desc}><div className="space-y-4">
            {step === 5 && <Empty>{t('旧门户无结清记录。经费卡结清自新系统起办理。')}</Empty>}
            {rows.length > 0 && <PlainTable label={name} rows={rows} id={(r) => r.key} cols={[
              { label: t('数据'), cell: (r) => <>{r.label}{r.note && <Sub>{r.note}</Sub>}</> }, { label: t('旧门户'), r: true, cell: (r) => cnt(r.old_n, r.old_amt) },
              { label: t('转入新系统'), cell: (r) => (r.in_n == null ? <span className="text-muted-foreground">{t('仅存档')}</span> : <>{cnt(r.in_n, r.in_amt)}{r.place && <Sub>{t('在：{0}', { 0: r.place })}</Sub>}</>) },
              { label: t('新系统现有'), r: true, cell: (r) => (r.in_n == null ? '—' : cnt(r.new_n ?? 0, r.new_amt)) }, { label: t('核对'), nw: true, cell: (r) => r.in_n != null && <Status tone={r.ok ? 'done' : 'alert'}>{r.ok ? t('一致') : t('不一致')}</Status> },
              { label: '', act: true, cell: (r) => <>{r.source && <Button size="sm" aria-pressed={src?.source === r.source && src.step === step} onClick={() => pick(step, r.source!, r.label)}>{t('原始记录')}</Button>}
                {r.key === 'attach' && <Button size="sm" aria-pressed={files} onClick={() => setFiles(!files)}>{attach.length} {t('张表')}</Button>}</> }]} />}
            {step === 7 && files && <PlainTable label={t('附件表格')} rows={attach} id={(s) => s.source} cols={[
              { label: t('附件表格'), cell: (s) => s.name }, { label: t('行数'), r: true, cell: (s) => s.n }, { label: '', act: true, cell: (s) => <Button size="sm" aria-pressed={src?.source === s.source} onClick={() => pick(7, s.source, s.name)}>{t('原始记录')}</Button> }]} />}
            {step === 2 && data.subs.length > 0 && <MsTable subs={data.subs} items={data.items} />}
            {step === 2 && data.reqs.length > 0 && <ResReqTable reqs={data.reqs} />}
            {step === 6 && data.ledger.length > 0 && <LedgerTable ledger={data.ledger} />}
          </div></Pane>
          {src?.step === step && <LegacyRows key={src.source} source={src.source} title={src.title} />}
        </Fragment>); })}
    </>
  );
}
