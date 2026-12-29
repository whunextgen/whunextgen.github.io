import { useEffect, useRef, useState } from 'react';
import { saveEdit, saveForm } from '../finedit';
import { useCut } from '../native/more';
import { rpc, secretGet, secretSet, useViews, type Allocation, type Me, type Project, type ProjectTag, type Req, type Resource, type ResourcePick, type ResourcePlan, type ResourceRequest, type ResourceStock, type YearCheck, type ResReqStatus,
  type SecretAccess, type SecretKind, type PeoplePick, type LinePick, type ApiQuarter, type UnitApiKey, type ResourceWaiting, type ExpenseDraft } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, DEVICE_OFF, Tile, day, money, num, today, type Field } from '../ui';
import { t, tn, LOCALE } from '../i18n';

export interface Act { label: string; title: string; hint?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
export const KIND: Record<string, string> = { api: t('接口额度'), asset: t('资产') };
export const RES_REQ: Record<ResReqStatus, [string, string]> = {
  pending: [t('待研究单元负责人批示'), 'warn'], reviewed: [t('待批准'), 'warn'], approved: [t('已批准，待分发'), 'pri'], fulfilled: [t('已分发'), 'ok'], rejected: [t('已驳回'), ''], withdrawn: [t('已撤回'), ''],
};
export const qty = (v: string | number | null, unit: string | null) => (v == null ? '—' : `${num(v).toLocaleString(LOCALE)}${unit ? ` ${unit}` : ''}`);
const spec = (o: { provider?: string | null; model?: string | null; spec?: string | null; category?: string | null }) => [o.provider, o.model, o.category, o.spec].filter(Boolean).join(' · ');
const monthEnd = (d: string) => { const [y, m] = d.split('-').map(Number); return `${d.slice(0, 7)}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}`; };
const soon = (d: string | null) => d != null && day(d) >= today() && day(d) <= new Date(Date.now() + 38 * 86400e3).toISOString().slice(0, 10);

// 查看密钥：点了才取，取一次记一次；关掉就从页面上清掉
export function SecretDialog({ kind, id, title, onClose }: { kind: SecretKind; id: string; title: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [plain, setPlain] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose}>
      <h3>{title}</h3>
      <p className="hint">{kind === 'unit' ? t('研究单元的 API key 加密保存于中台，仅本研究单元名单内成员和财务岗可取用，每次取用均记录在案。不得转发名单外的人或写入代码仓库；有成员移出名单后，财务岗或资源管理员会更换 key，旧 key 作废。')
        : t('密钥加密保存于中台，仅持有人和财务岗可取用，每次取用均记录在案。不得转发他人或写入代码仓库；归还或到期后，该密钥自本人名下撤销。')}</p>
      {plain ? <p className="secret"><code>{plain}</code></p> : <p className="empty">{t('尚未显示。')}</p>}
      {msg && <div className={`msg ${msg === t('已复制') ? '' : 'bad'}`} role="status">{msg}</div>}
      <div className="actions">
        <button type="button" className="ghost" onClick={onClose}>{t('关闭')}</button>
        {plain ? <button type="button" onClick={() => navigator.clipboard.writeText(plain).then(() => setMsg(t('已复制')), () => setMsg(t('复制失败，请手动选中复制')))}>{t('复制')}</button>
          : <button type="button" disabled={busy} onClick={() => { setBusy(true); setMsg('');
            secretGet(kind, id).then(setPlain, (e: Error) => setMsg(e.message)).finally(() => setBusy(false)); }}>{busy ? t('取用中…') : t('显示密钥')}</button>}
      </div>
    </dialog>
  );
}

const keyAct = (kind: SecretKind, id: string, name: string, has: boolean): Act => ({
  label: t('保存'), title: t('{0}密钥：{name}', { 0: has ? t('更换') : t('保存'), name }),
  hint: t('密钥经服务端加密后保存，页面仅显示掩码。{0}{1}', { 0: kind === 'resource' ? t('此为账号共用密钥，仅财务岗可取用；发放给个人的密钥请在额度台账中单独保存。')
    : kind === 'unit' ? t('此为研究单元的 API key，名单内成员在研究单元页自行取用；保存后通知名单内成员。更换前须在服务商处作废旧 key。')
    : t('此为发放给该持有人的密钥，持有人可在「资源申领」中自行取用，收回时自动删除。'), 1: has ? t('留空保存即删除现有密钥。') : '' }),
  fields: [{ name: 'secret', label: t('密钥'), required: !has }],
  run: (v) => secretSet(kind, id, v.secret.trim()),
});

// ---------- 申请与名下：所有人 ----------
export function ResourcePage({ me }: { me: Me }) {
  const staff = can(me, 'read.resource');
  const { data, error, reload } = useViews<{ allocs: Allocation[]; plans: ResourcePlan[]; reqs: ResourceRequest[]; projects: Project[]; tags: ProjectTag[]; lines: LinePick[]; picks: ResourcePick[] }>({
    allocs: ['allocation'], plans: ['resource_plan'], reqs: ['resource_request'], projects: ['project'], tags: ['project_tag'], lines: ['line_pick'], picks: ['resource_pick'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [key, setKey] = useState<Allocation | null>(null);
  if (!data) return <Loading error={error} />;

  const mine = data.allocs.filter((a) => a.user_id === me.id && a.current).sort((a, b) => a.kind.localeCompare(b.kind) || a.resource_name.localeCompare(b.resource_name, 'zh'));
  const myReqs = data.reqs.filter((r) => r.requested_by === me.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const toReview = data.reqs.filter((r) => r.status === 'pending' && r.my_project && r.requested_by !== me.id && !staff);
  const { rest, pub, own, eligible, cannot, lineOpts, none, reqAct, decide } = resourceReqActs(me, data);

  return (
    <>
      <div className="top"><h2>{t('资源申领')}</h2>
        {/* 没有可选的资源计划时不打开表单，入口处说明缺什么（#119） */}
        <div className="acts"><button disabled={!lineOpts('api').length} title={none('api') || undefined} onClick={() => setAct(reqAct('api'))}>{t('申请接口额度')}</button>
          <button className="ghost" disabled={!lineOpts('asset').length} title={none('asset') || undefined} onClick={() => setAct(reqAct('asset'))}>{t('申领资产')}</button></div></div>
      {(['api', 'asset'] as const).filter((k) => !lineOpts(k).length).map((k) => <div key={k} className="msg warn" role="status">{none(k)}</div>)}
      <div className="tiles">
        <Tile k={t('名下接口')} v={mine.filter((a) => a.kind === 'api').length} f={t('正在生效的额度')} />
        <Tile k={t('名下资产')} v={mine.filter((a) => a.kind === 'asset').length} f={t('本人在用的设备和耗材')} />
        <Tile k={t('在途申请')} v={myReqs.filter((r) => ['pending', 'reviewed', 'approved'].includes(r.status)).length} f={t('已提交、尚未分发')} />
        <Tile k={t('即将到期')} v={mine.filter((a) => soon(a.to_date)).length} f={t('一个月内到期')} tone={mine.some((a) => soon(a.to_date)) ? 'warn' : ''} />
      </div>

      {toReview.length > 0 && (
        <section className="card wide">
          <h3>{t('待批示')} <span className="h3sub">{t('本人负责研究单元的成员资源申请')}</span></h3>
          <div className="scroll"><table>
            <thead><tr><th>{t('提交日期')}</th><th>{t('申请人')}</th><th>{t('研究单元 · 预算行')}</th><th>{t('资源')}</th><th className="r">{t('数量')}</th><th>{t('使用月份')}</th><th>{t('用途')}</th><th /></tr></thead>
            <tbody>{toReview.map((r) => (
              <tr key={r.id}><td>{day(r.created_at)}</td><td>{r.requester_name}{r.device_off && <div className="sub2">{DEVICE_OFF[r.device_off]}</div>}{r.urgent && <> <Badge tone="bad">{t('加急')}</Badge></>}{r.priority && <> <Badge tone="ok">{t('优先')}</Badge><div className="sub2">{t('出资研究单元成员')}</div></>}</td><td>{r.project_code} {r.project_name}<div className="sub2">{r.line_purpose}{t('，计划')} {r.plan_qty == null ? t('未编') : qty(r.plan_qty, r.unit)}{num(r.plan_add) > 0 && r.status !== 'approved' && r.status !== 'fulfilled' && <>{t('；')}<b>{t('批准时追加')} {qty(r.plan_add ?? null, r.unit)}</b></>}</div></td>
                <td>{r.resource_name ?? t('{0}（未指定）', { 0: KIND[r.kind] })}</td><td className="r">{qty(r.amount, r.unit)}</td><td>{r.period ? r.period.slice(0, 7) : '—'}</td>
                <td className="wrap">{r.purpose}{r.usage_note && <div className="sub2">{r.usage_note}</div>}</td>
                <td><div className="acts"><button className="sm" onClick={() => setAct(decide(r, 'review'))}>{t('同意')}</button>
                  <button className="sm ghost danger" onClick={() => setAct(decide(r, 'reject'))}>{t('驳回')}</button></div></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      <section className="card wide">
        <h3>{t('研究单元预算资源计划')} <span className="h3sub">{t('由研究单元负责人批示')}</span></h3>
        <p className="hint">{t('接口额度、设备均编入各研究单元年度预算：研究单元负责人申报时在预算行上注明所需资源及全年数量，预算下达后研究单元成员按计划申请，由研究单元负责人批示。此处仅显示数量，不显示金额。')}</p>
        {own.length === 0 ? <Empty>{t('本年度已下达预算中暂无资源计划。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('研究单元')}</th><th>{t('预算行')}</th><th>{t('资源')}</th><th className="r">{t('全年计划')}</th><th className="r">{t('已分发')}</th><th className="r">{t('在途')}</th><th className="r">{t('可申请')}</th></tr></thead>
            <tbody>{own.map((p) => (
              <tr key={p.id}><td>{p.project_code}<div className="sub2">{p.project_name}</div></td><td className="wrap">{p.purpose}<div className="sub2">{p.category_name}</div></td>
                <td>{p.resource_name}<div className="sub2">{KIND[p.kind]}</div></td><td className="r">{qty(p.plan_qty, p.unit)}</td><td className="r">{qty(p.granted, p.unit)}</td>
                <td className="r">{num(p.asked) > 0 ? qty(p.asked, p.unit) : '—'}</td><td className={`r ${rest(p) <= 0 ? 'neg' : ''}`}>{rest(p) > 0 ? qty(rest(p), p.unit) : t('已用完')}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card wide">
        <h3>{t('公共设备')} <span className="h3sub">{t('线下的人才能领，领的是使用权')}</span></h3>
        <p className="hint">{t('由中心公共开支统一配置，设备归中心，用完或不再线下时归还。申领后直接提交财务岗。')}{!eligible && <b> {cannot}</b>}</p>
        {pub.length === 0 ? <Empty>{t('本年度中心公共开支中暂无设备计划。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('预算行')}</th><th>{t('设备')}</th><th className="r">{t('全年计划')}</th><th className="r">{t('已分发')}</th><th className="r">{t('在途')}</th><th className="r">{t('可申领')}</th></tr></thead>
            <tbody>{pub.map((p) => (
              <tr key={p.id}><td className="wrap">{p.purpose}<div className="sub2">{p.category_name}</div></td><td>{p.resource_name}</td>
                <td className="r">{qty(p.plan_qty, p.unit)}</td><td className="r">{qty(p.granted, p.unit)}</td>
                <td className="r">{num(p.asked) > 0 ? qty(p.asked, p.unit) : '—'}</td><td className={`r ${rest(p) <= 0 ? 'neg' : ''}`}>{rest(p) > 0 ? qty(rest(p), p.unit) : t('已用完')}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card wide">
        <h3>{t('本人名下资源')}</h3>
        <p className="hint">{t('接口密钥加密保存于中台：财务岗分发后，可在此自行取用，每次取用均有记录；额度到期或收回后密钥随之撤销。用量由财务岗按服务商账单回写。')}</p>
        {mine.length === 0 ? <Empty>{t('名下暂无资源。如需接口额度或设备，请按上方资源计划提交申请。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('资源')}</th><th>{t('类型')}</th><th className="r">{t('额度 / 数量')}</th><th className="r">{t('已用')}</th><th>{t('编号 · 存放')}</th><th>{t('起始')}</th><th>{t('到期')}</th><th>{t('密钥')}</th></tr></thead>
            <tbody>{mine.map((a) => { const over = a.quota != null && a.used != null && num(a.used) >= num(a.quota) * 0.9; return (
              <tr key={a.id}><td>{a.resource_name}{spec(a) && <div className="sub2">{spec(a)}</div>}{a.note && <div className="sub2">{a.note}</div>}</td><td>{KIND[a.kind]}</td>
                <td className="r">{qty(a.quota, a.unit)}</td>
                <td className={`r ${over ? 'neg' : ''}`}>{a.kind === 'asset' ? '—' : a.used == null ? t('未回写') : qty(a.used, a.unit)}{a.used_on && <div className="sub2">{t('截至')} {day(a.used_on)}</div>}</td>
                <td>{a.kind === 'asset' ? <>{a.asset_no ?? '—'}{a.location && <div className="sub2">{a.location}</div>}</> : <span className="code">{a.ref ?? '—'}</span>}</td>
                <td>{day(a.from_date)}</td><td>{a.to_date ? <>{day(a.to_date)}{soon(a.to_date) && <> <Badge tone="warn">{t('即将到期')}</Badge></>}</> : t('长期')}</td>
                <td>{a.has_secret ? <div className="acts"><span className="code">{a.secret_hint ?? t('已保存')}</span><button className="sm ghost" onClick={() => setKey(a)}>{t('查看')}</button></div>
                  : a.kind === 'api' ? <span className="sub2">{t('尚未发放')}</span> : '—'}</td></tr>); })}</tbody>
          </table></div>
        )}
      </section>

      <section className="card wide">
        <h3>{t('本人申请')}</h3>
        {myReqs.length === 0 ? <Empty>{t('暂无资源申请。')}</Empty> : (
          <div className="scroll"><table className="tight">
            <thead><tr><th>{t('提交日期')}</th><th>{t('类型')}</th><th>{t('资源')}</th><th>{t('研究单元 · 预算行')}</th><th className="r">{t('申请')}</th><th className="r">{t('批准')}</th><th>{t('使用月份')}</th><th>{t('用途')}</th><th>{t('状态')}</th><th /></tr></thead>
            <tbody>{myReqs.map((r) => (
              <tr key={r.id}><td>{day(r.created_at)}</td><td>{KIND[r.kind]}{r.urgent && <> <Badge tone="bad">{t('加急')}</Badge></>}</td><td>{r.resource_name ?? t('未指定')}</td>
                <td className="wrap">{r.project_code} {r.project_name}<div className="sub2">{r.line_purpose}</div></td><td className="r">{qty(r.amount, r.unit)}</td>
                <td className="r">{r.approved_amount != null ? qty(r.approved_amount, r.unit) : '—'}</td><td>{r.period ? r.period.slice(0, 7) : '—'}</td>
                <td className="wrap">{r.purpose}{r.decide_note && <div className="sub2">{r.decided_by_name ?? r.reviewed_by_name}{t('：')}{r.decide_note}</div>}</td>
                <td><Badge tone={RES_REQ[r.status][1]}>{RES_REQ[r.status][0]}</Badge></td>
                <td><div className="acts">{['pending', 'reviewed', 'approved'].includes(r.status) && <button className="sm ghost danger" onClick={() => setAct(decide(r, 'withdraw'))}>{t('撤回')}</button>}</div></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      {key && <SecretDialog kind="allocation" id={key.id} title={t('密钥：{resource_name}', { resource_name: key.resource_name })} onClose={() => { setKey(null); reload(); }} />}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
  );
}

// ---------- 需求池与分发：财务岗、中心负责人 ----------
export function PoolPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ resources: Resource[]; reqs: ResourceRequest[]; plans: ResourcePlan[]; waiting: ResourceWaiting[]; drafts: ExpenseDraft[] }>({
    resources: ['resource'], reqs: ['resource_request'], plans: ['resource_plan'], waiting: ['resource_waiting'], drafts: ['expense_draft'] });
  const [act, setAct] = useState<Act | null>(null);
  const [all, setAll] = useState(false);
  if (!data) return <Loading error={error} />;

  const open = data.reqs.filter((r) => ['pending', 'reviewed', 'approved'].includes(r.status));
  // 出钱买这台设备的研究单元的成员排在前面
  const shown = [...(all ? data.reqs : open)].sort((a, b) => Number(b.urgent) - Number(a.urgent) || Number(b.priority) - Number(a.priority) || a.created_at.localeCompare(b.created_at));
  const n = (s: ResReqStatus) => data.reqs.filter((r) => r.status === s).length;
  // 入库后待分发：按资源归在一起；库存不足时预填的支出草稿
  const waitRes = [...data.waiting.reduce((m, w) => m.set(w.resource_id, [...(m.get(w.resource_id) ?? []), w]), new Map<string, ResourceWaiting[]>())];
  const drafts = data.drafts.filter((d) => d.status === 'open');
  const active = data.resources.filter((r) => r.active);
  // 需求池：在途需求合计，对着剩余量看缺口；采购量按需求 ×120% 提示，留两成余量
  const yearNow = Number(today().slice(0, 4));
  const planned = (id: string, k: 'plan_qty' | 'granted') => data.plans.filter((p) => p.resource_id === id && p.year === yearNow).reduce((s, p) => s + num(p[k]), 0);
  const pool = active.filter((r) => num(r.asked) > 0 || planned(r.id, 'plan_qty') > 0).map((r) => {
    const left = r.total == null ? null : num(r.total) - num(r.allocated);
    const plan = r.kind === 'asset' ? Math.ceil(num(r.asked) * 1.2) : num(r.asked) * 1.2;
    return { r, left, plan, buy: left == null ? 0 : Math.max(0, plan - left) };
  });
  const price = (r: Resource) => (r.unit_price != null ? num(r.unit_price) : null);
  const cost = pool.reduce((s, p) => s + p.buy * (price(p.r) ?? 0), 0);
  const options = (kind: string) => active.filter((r) => r.kind === kind).map((r): [string, string] => [r.id, `${r.name}${r.total != null ? t('，余 {0}', { 0: qty(num(r.total) - num(r.allocated), r.unit) }) : ''}`]);
  const { approve, reject, fulfil } = poolActs(active);

  return (
    <>
      <div className="top"><h2>{t('资源调配')}</h2></div>
      <div className="tiles">
        <Tile k={t('待研究单元负责人批示')} v={n('pending')} f={t('每笔均对应预算行，先经研究单元负责人批示')} />
        <Tile k={t('待批准')} v={n('reviewed')} f={t('财务岗或中心负责人批准')} tone={n('reviewed') ? 'warn' : ''} />
        <Tile k={t('待分发')} v={n('approved')} f={t('已批准、尚未分发')} tone={n('approved') ? 'warn' : ''} />
        <Tile k={t('建议采购')} v={money(cost)} f={t('缺口按单价折算，由对应预算行列支')} />
      </div>

      <section className="card wide">
        <h3>{t('需求池')} <span className="h3sub">{t('预算计划和在途申请按资源汇总')}</span></h3>
        <p className="hint">{t('全年计划为本年度各预算行资源计划的合计，申请不得超过该数。采购量按在途需求 × 120% 备货，扣除现有剩余即为建议采购量；采购经费通过支出申请办理，对应同一预算行，批准并到货后方可在「资产盘点」入库。')}</p>
        {pool.length === 0 ? <Empty>{t('本年度预算中暂无资源计划，也无在途资源需求。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('资源')}</th><th>{t('类型')}</th><th className="r">{t('全年计划')}</th><th className="r">{t('已分发')}</th><th className="r">{t('在途需求')}</th><th className="r">{t('按 120% 备货')}</th><th className="r">{t('现有剩余')}</th><th className="r">{t('建议采购')}</th><th className="r">{t('单价')}</th><th className="r">{t('折合（元）')}</th></tr></thead>
            <tbody>{pool.map(({ r, left, plan, buy }) => (
              <tr key={r.id}><td><a href={`#/res/${r.id}`}>{r.name}</a>{spec(r) && <div className="sub2">{spec(r)}</div>}</td><td>{KIND[r.kind]}</td><td className="r">{planned(r.id, 'plan_qty') > 0 ? qty(planned(r.id, 'plan_qty'), r.unit) : '—'}</td><td className="r">{qty(planned(r.id, 'granted'), r.unit)}</td>
                <td className="r">{num(r.asked) > 0 ? qty(r.asked, r.unit) : '—'}</td><td className="r">{num(r.asked) > 0 ? qty(plan, r.unit) : '—'}</td>
                <td className="r">{left == null ? t('不限量') : qty(left, r.unit)}</td><td className={`r ${buy > 0 ? 'neg' : ''}`}>{left == null ? '—' : buy > 0 ? qty(buy, r.unit) : t('充足')}</td>
                <td className="r">{r.unit_price != null ? money(r.unit_price) : '—'}</td><td className="r">{buy > 0 && price(r) != null ? money(buy * price(r)!) : '—'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {(waitRes.length > 0 || drafts.length > 0) && <section className="card wide">
        <h3>{t('待分发与待采购')}</h3>
        <p className="hint">{t('批准时库存不足的，中台已给财务岗派采购任务，并在同一预算行预填支出草稿。到货入库或充值后，等待的申请人会收到通知；这里可按资源一键分发：出资研究单元的成员优先，其余按批准先后，库存发完即止。')}</p>
        {waitRes.length > 0 && <div className="scroll"><table>
          <thead><tr><th>{t('资源')}</th><th className="r">{t('等待分发')}</th><th className="r">{t('现有可发')}</th><th>{t('申请人')}</th><th /></tr></thead>
          <tbody>{waitRes.map(([rid, ws]) => (
            <tr key={rid}><td>{ws[0].resource_name}<div className="sub2">{KIND[ws[0].kind]}</div></td>
              <td className="r">{qty(ws.reduce((x, w) => x + num(w.amount), 0), ws[0].unit)}</td>
              <td className="r">{ws[0].free == null ? t('不限量') : qty(ws[0].free, ws[0].unit)}</td>
              <td className="wrap">{ws.map((w) => (w.requester_name ?? '—') + (w.device_off ? t('（{0}）', { 0: DEVICE_OFF[w.device_off] }) : '')).join('、')}{ws.some((w) => w.purchasing) && <div className="sub2">{t('部分在采购')}</div>}</td>
              <td>{(ws[0].free == null || num(ws[0].free) > 0) && ws.some((w) => !w.device_off) && <button className="sm" onClick={() => setAct({ label: t('分发'), title: t('一键分发：{0}', { 0: ws[0].resource_name }),
                hint: t('按顺序分发给等待的 {0} 笔申领，库存发完即止，没发到的留着等下一批。', { 0: ws.filter((w) => !w.device_off).length }) + (ws.some((w) => w.device_off) ? t('今天不能领公共设备的 {0} 笔跳过。', { 0: ws.filter((w) => w.device_off).length }) : ''), fields: [],
                run: () => rpc('fulfil_waiting', { resource: rid }) })}>{t('一键分发')}</button>}</td></tr>
          ))}</tbody>
        </table></div>}
        {drafts.length > 0 && <div className="scroll"><table>
          <thead><tr><th>{t('支出草稿')}</th><th>{t('课题 · 预算行')}</th><th className="r">{t('数量')}</th><th className="r">{t('估算金额')}</th><th>{t('生成于')}</th><th /></tr></thead>
          <tbody>{drafts.map((d) => (
            <tr key={d.id}><td className="wrap">{d.title}</td><td>{d.project_code ?? '—'}<div className="sub2">{d.line_purpose ?? ''}</div></td>
              <td className="r">{qty(d.qty, d.unit)}</td><td className="r">{d.amount != null ? money(d.amount) : '—'}</td><td>{day(d.created_at)}</td>
              <td><button className="sm ghost" onClick={() => setAct({ label: t('保存'), title: t('支出草稿：{0}', { 0: d.title }),
                hint: t('按草稿在同一预算行提交支出申请后，在这里填上那笔申请的编号，采购任务随之办结；不再采购的，写明原因后关掉。'),
                fields: [{ name: 'request', label: t('已提交的支出申请编号（不再采购的留空）'), required: false }, { name: 'note', label: t('说明（不再采购时必填）'), required: false }],
                run: (v) => rpc('close_expense_draft', { id: d.id, request: v.request || null, note: v.note || null }) })}>{t('办结')}</button></td></tr>
          ))}</tbody>
        </table></div>}
      </section>}

      <section className="card wide">
        <h3>{t('资源申请')}</h3>
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button className="sm" aria-pressed={!all} onClick={() => setAll(false)}>{t('在途')} {open.length}</button>
          <button className="sm" aria-pressed={all} onClick={() => setAll(true)}>{t('全部')} {data.reqs.length}</button>
        </div>
        {shown.length === 0 ? <Empty>{t('暂无资源申请。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('提交日期')}</th><th>{t('申请人')}</th><th>{t('研究单元 · 预算行')}</th><th>{t('资源')}</th><th className="r">{t('申请')}</th><th className="r">{t('批准')}</th><th>{t('使用月份')}</th><th>{t('用途')}</th><th>{t('状态')}</th><th /></tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.id}><td>{day(r.created_at)}</td><td>{r.requester_name}{r.device_off && <div className="sub2">{DEVICE_OFF[r.device_off]}</div>}{r.urgent && <> <Badge tone="bad">{t('加急')}</Badge></>}{r.priority && <> <Badge tone="ok">{t('优先')}</Badge><div className="sub2">{t('出资研究单元成员')}</div></>}</td>
                <td>{r.project_code}<div className="sub2">{r.line_purpose}{t('，计划')} {r.plan_qty == null ? t('未编') : qty(r.plan_qty, r.unit)}{num(r.plan_add) > 0 && r.status !== 'approved' && r.status !== 'fulfilled' && <>{t('；')}<b>{t('批准时追加')} {qty(r.plan_add ?? null, r.unit)}</b></>}</div></td>
                <td>{r.resource_name ?? t('未指定')}<div className="sub2">{KIND[r.kind]}</div></td><td className="r">{qty(r.amount, r.unit)}</td>
                <td className="r">{r.approved_amount != null ? qty(r.approved_amount, r.unit) : '—'}</td><td>{r.period ? r.period.slice(0, 7) : '—'}</td>
                <td className="wrap">{r.purpose}{r.usage_note && <div className="sub2">{r.usage_note}</div>}{r.decide_note && <div className="sub2">{r.decided_by_name ?? r.reviewed_by_name}{t('：')}{r.decide_note}</div>}</td>
                <td><Badge tone={RES_REQ[r.status][1]}>{RES_REQ[r.status][0]}</Badge></td>
                <td><div className="acts">
                  {(r.status === 'reviewed' || (r.status === 'pending' && can(me, 'resource.fasttrack'))) && <button className="sm" onClick={() => setAct(approve(r))}>{t('批准')}</button>}
                  {r.status === 'approved' && <button className="sm" onClick={() => setAct(fulfil(r))}>{t('分发')}</button>}
                  {['pending', 'reviewed'].includes(r.status) && <button className="sm ghost danger" onClick={() => setAct(reject(r))}>{t('驳回')}</button>}</div></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
  );
}

// ---------- 资源池与库存：看得到全部资源的人；保存密钥、登记库存和汇率、分配收回按各自的权限 ----------
export function StockPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ resources: Resource[]; allocs: Allocation[]; users: PeoplePick[]; stock: ResourceStock[]; access: SecretAccess[]; reqs: Req[]; checks: YearCheck[]; aq: ApiQuarter[]; ukeys: UnitApiKey[] }>({
    resources: ['resource'], allocs: ['allocation'], users: ['people_pick'], stock: ['resource_stock'], access: ['secret_access'], reqs: ['request'], checks: ['year_check'],
    aq: ['api_quarter'], ukeys: ['unit_api_key'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [key, setKey] = useState<{ kind: SecretKind; id: string; name: string } | null>(null);
  // 换一节会重开这一页：选中的是资产那几节时，仍停在资产
  const [tab, setTab] = useState<'api' | 'asset'>(() => ([t('资产与库存'), t('领用台账'), t('入库记录')].includes(new URLSearchParams(location.search).get('s') ?? '') ? 'asset' : 'api'));
  const [past, setPast] = useState(false);
  const [off, setOff] = useState(false);
  const [yr, setYr] = useState(0);
  const cut = useCut();
  if (!data) return <Loading error={error} />;

  const checkYears = [...new Set(data.checks.map((k) => k.year))].sort((a, b) => b - a);
  const checkYear = checkYears.includes(yr) ? yr : checkYears[0];
  const checks = data.checks.filter((k) => k.year === checkYear && k.kind === tab).sort((a, b) => a.resource_name.localeCompare(b.resource_name, 'zh'));
  const checkAct = (k: YearCheck): Act => ({
    label: t('保存'), title: t('{year} 年末盘点：{resource_name}', { year: k.year, resource_name: k.resource_name }),
    hint: t('当前账面为 {0}。{1}实盘与账面不一致的须注明原因。', { 0: qty(k.book_now, k.unit), 1: k.kind === 'api' ? t('实盘填写服务商账户的实际余额。') : t('实盘填写实际清点数量。') }),
    fields: [{ name: 'actual', label: t('实盘{0}', { 0: k.unit ? t('（{unit}）', { unit: k.unit }) : '' }), type: 'number', value: k.actual != null ? String(num(k.actual)) : String(num(k.book_now)) }, { name: 'note', label: t('说明（有差异时必填）'), required: false, value: k.note ?? '' }],
    run: (v) => saveEdit('year_check', `${k.year}|${k.resource_id}`, { actual: k.actual != null ? String(num(k.actual)) : '', note: k.note }, v),
  });
  // 盘点差额挂到一笔支出申请（买了补上、或费用已列支），或记为报损
  const settleAct = (k: YearCheck): Act => ({
    label: t('保存'), title: t('差额去向：{resource_name}', { resource_name: k.resource_name }),
    hint: t('账面 {0}，实盘 {1}。差额须挂到一笔支出申请，或记为报损并写明原因。', { 0: qty(k.book, k.unit), 1: qty(k.actual, k.unit) }),
    fields: [{ name: 'request', label: t('对应支出申请'), options: [['', t('（记为报损）')], ...bought], required: false }, { name: 'note', label: t('说明（报损时必填）'), required: false }],
    run: (v) => rpc('link_year_check', { year: k.year, resource_id: k.resource_id, request: v.request || null, writeoff: v.request ? 'false' : 'true', note: v.note || null }),
  });
  // 选使用人用全中心的在职名单（people_pick），资源管理员看不到人员档案也能分配
  const users = data.users.map((u): [string, string] => [u.id, u.name]);
  const keyMgr = can(me, 'secret.manage'), keyView = can(me, 'secret.view'), resMgr = can(me, 'resource.manage'), grantMgr = can(me, 'resource.grant');
  const list = data.resources.filter((r) => r.kind === tab).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'zh'));
  // 使用人已不在线下的公共设备：只在线上的和已离开的，等着登记归还
  const offline = data.allocs.filter((a) => a.kind === 'asset' && (a.device_off === 'online' || a.device_off === 'left')), onlyOff = tab === 'asset' && off && offline.length > 0;
  const allocs = (onlyOff ? offline : data.allocs.filter((a) => a.kind === tab && (past || a.current))).sort((a, b) => Number(b.current) - Number(a.current) || b.from_date.localeCompare(a.from_date));
  const apis = data.resources.filter((r) => r.kind === 'api' && r.active), assets = data.resources.filter((r) => r.kind === 'asset' && r.active);
  const low = apis.filter((r) => r.total != null && num(r.total) > 0 && num(r.used) >= num(r.total) * 0.8).length
    + assets.filter((r) => r.total != null && num(r.total) - num(r.allocated) <= 0).length;
  const info = (v: Record<string, string>, kind: string) => kind === 'api'
    ? { provider: v.provider, model: v.model, currency: v.currency, ...(v.balance ? { balance: v.balance } : {}) }
    : { category: v.category, spec: v.spec, unit_price: v.unit_price, bundle: v.bundle, location: v.location };
  const resAct = (r?: Resource): Act => { const kind = r?.kind ?? tab; const a: Act = {
    label: r ? t('保存') : t('登记'), title: r ? t('修改：{name}', { name: r.name }) : t('登记{0}', { 0: KIND[kind] }),
    hint: kind === 'api' ? t('总配额填写该账号可分配的总量（例如 元/月）；余额为服务商账户的剩余金额，由红皇后每天回写，只有还没接上时才在这里填。密钥请勿填写于此，登记后在列表中单独保存。')
      : t('单件资产（一台设备）不填库存，同一时间仅可登记在一人名下；成批资产（同一型号多件、耗材）填写库存数量，按件申领。'),
    fields: [{ name: 'name', label: t('名称'), value: r?.name },
      ...(kind === 'api' ? [{ name: 'provider', label: t('服务商（选填）'), required: false, value: r?.provider ?? '' }, { name: 'model', label: t('模型或套餐（选填）'), required: false, value: r?.model ?? '' },
        { name: 'ref', label: t('账号（选填，请勿填写密钥）'), required: false, value: r?.ref ?? '' },
        { name: 'total', label: t('总配额（不限量的留空）'), type: 'number', required: false, value: r?.total != null ? String(num(r.total)) : '' },
        { name: 'unit', label: t('单位（例如 元/月）'), required: false, value: r?.unit ?? '' }, { name: 'currency', label: t('币种（选填）'), required: false, value: r?.currency ?? '' },
        { name: 'balance', label: t('服务商账户余额（选填）'), type: 'number', required: false, value: r?.balance != null ? String(num(r.balance)) : '' }] as Field[]
      : [{ name: 'category', label: t('类别（例如 显卡、显示器、耗材）'), required: false, value: r?.category ?? '' }, { name: 'spec', label: t('规格型号（选填）'), required: false, value: r?.spec ?? '' },
        { name: 'ref', label: t('资产编号（成批资产可留空）'), required: false, value: r?.ref ?? '' },
        { name: 'total', label: t('库存数量（单件资产留空）'), type: 'number', required: false, value: r?.total != null ? String(num(r.total)) : '' },
        { name: 'unit', label: t('单位（例如 台、个）'), required: false, value: r?.unit ?? '' }, { name: 'unit_price', label: t('单价（元，选填）'), type: 'number', required: false, value: r?.unit_price != null ? String(num(r.unit_price)) : '' },
        { name: 'bundle', label: t('随附配件（选填）'), required: false, value: r?.bundle ?? '' }, { name: 'location', label: t('存放地点（选填）'), required: false, value: r?.location ?? '' }] as Field[]),
      { name: 'note', label: t('备注（选填）'), required: false, value: r?.note ?? '' },
      ...(r ? [{ name: 'active', label: t('在用（取消勾选即停用，不可再申请和分配）'), type: 'check', value: String(r.active) } as Field] : [])],
    run: async (v) => { if (r) return saveForm('resource', r.id, a.fields, v);
      const id = await rpc('save_resource', { id: null, kind, name: v.name, ref: v.ref, total: v.total, unit: v.unit, note: v.note, active: true });
      return rpc('set_resource_info', { id, info: info(v, kind) }); },
  }; return a; };
  const giveAct = (r: Resource): Act => ({
    label: t('分配'), title: t('直接分配：{name}', { name: r.name }),
    hint: (r.kind === 'asset' ? t('不经申请直接登记使用人，用于补记和续期。公共设备线下的人才能领。') : t('不经申请直接记入指定人员名下，用于补记和续期。'))
      + (r.total != null ? t('{0} {1}，已分配 {2}。', { 0: r.kind === 'asset' ? t('库存') : t('总配额'), 1: qty(r.total, r.unit), 2: qty(r.allocated, r.unit) }) : r.kind === 'asset' ? t('单件设备同一时间只有一个使用人，换人前先登记归还。') : ''),
    fields: [{ name: 'user_id', label: t('使用人'), options: users },
      ...(r.kind === 'api' ? [{ name: 'quota', label: t('额度{0}', { 0: r.unit ? t('（{unit}）', { unit: r.unit }) : '' }), type: 'number', required: r.total != null } as Field]
        : r.total != null ? [{ name: 'quota', label: t('数量{0}', { 0: r.unit ? t('（{unit}）', { unit: r.unit }) : '' }), type: 'number', value: '1' } as Field] : []),
      { name: 'from_date', label: t('起始日'), type: 'date', value: today() }, { name: 'to_date', label: t('到期日（长期使用的留空）'), type: 'date', required: false },
      { name: 'note', label: t('用途（选填）'), required: false }],
    run: (v) => rpc('allocate_resource', { resource_id: r.id, user_id: v.user_id, quota: v.quota ?? null, from_date: v.from_date, to_date: v.to_date, note: v.note }),
  });
  const bought = data.reqs.filter((q) => ['committed', 'at_school', 'posted'].includes(q.status)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 80)
    .map((q): [string, string] => [q.id, `${day(q.created_at)} ${q.title} ${money(q.amount)}`]);
  const stockAct = (r: Resource): Act => ({
    label: r.kind === 'api' ? t('充值') : t('入库'), title: t('{0}：{name}', { 0: r.kind === 'api' ? t('充值') : t('验收入库'), name: r.name }),
    hint: t('{0}采购须先经预算：该笔款项须先在支出申请中由预算行提出并获批准，在此选定对应的支出申请后方可{1}。', { 0: r.kind === 'api' ? t('充值后总配额和服务商账户余额同时增加。') : t('验收后库存增加。'), 1: r.kind === 'api' ? t('充值') : t('入库') }),
    fields: [{ name: 'request_id', label: t('对应支出申请（已批准）'), options: bought },
      { name: 'qty', label: `${r.kind === 'api' ? t('充值额度') : t('数量')}${r.unit ? t('（{unit}）', { unit: r.unit }) : ''}`, type: 'number' },
      { name: 'unit_price', label: r.kind === 'api' ? t('实付金额（元，选填）') : t('单价（元，选填）'), type: 'number', required: false, value: r.kind === 'asset' && r.unit_price != null ? String(num(r.unit_price)) : '' },
      { name: 'received_on', label: r.kind === 'api' ? t('充值日') : t('验收日'), type: 'date', value: today() }, { name: 'supplier', label: t('供应商（选填）'), required: false },
      { name: 'note', label: t('备注（选填）'), required: false }],
    run: (v) => rpc('stock_in', { resource_id: r.id, qty: v.qty, unit_price: v.unit_price, received_on: v.received_on, supplier: v.supplier, note: v.note, request_id: v.request_id }),
  });
  const useAct = (a: Allocation): Act => a.kind === 'api' ? {
    label: t('回写'), title: t('回写用量：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }), hint: t('按服务商账单填写截至指定日期的累计用量。额度 {0}。', { 0: qty(a.quota, a.unit) }),
    fields: [{ name: 'used', label: t('已用{0}', { 0: a.unit ? t('（{unit}）', { unit: a.unit }) : '' }), type: 'number', value: a.used != null ? String(num(a.used)) : '' }, { name: 'used_on', label: t('截至'), type: 'date', value: today() }],
    run: (v) => saveEdit('allocation', a.id, { used: a.used != null ? String(num(a.used)) : '', used_on: a.used_on ? day(a.used_on) : '' }, v, { along: ['used_on'] }),
  } : {
    label: t('保存'), title: t('编号和存放：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }),
    fields: [{ name: 'asset_no', label: t('资产编号'), required: false, value: a.asset_no ?? '' }, { name: 'location', label: t('存放地点'), required: false, value: a.location ?? '' }],
    run: (v) => saveEdit('allocation', a.id, { asset_no: a.asset_no, location: a.location }, v),
  };
  const quotaAct = (a: Allocation): Act => ({
    label: t('保存'), title: t('调整额度：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }),
    hint: t('当前额度 {0}，已用 {1}。新额度不能低于已回写的已用量；账号设了总配额的，所有在用额度合计不能超过总配额。按资源申请分发的额度只能调减。已发放密钥的，调整后请同步在服务商处改额度。', { 0: qty(a.quota, a.unit), 1: a.used != null ? qty(a.used, a.unit) : t('未回写') }),
    fields: [{ name: 'quota', label: t('新额度{0}', { 0: a.unit ? t('（{unit}）', { unit: a.unit }) : '' }), type: 'number', value: a.quota != null ? String(num(a.quota)) : '' }],
    run: (v) => saveEdit('allocation', a.id, { quota: a.quota != null ? String(num(a.quota)) : '' }, v),
  });
  const reqTitle = new Map(data.reqs.map((q) => [q.id, q.title]));
  const stock = data.stock.filter((s) => s.kind === tab).sort((a, b) => b.received_on.localeCompare(a.received_on));
  // 长的先列 30 条
  const resCut = cut(list, '资源'), allocCut = cut(allocs, '台账'), checkCut = cut(checks, '盘点'), stockCut = cut(stock, '入库'), accessCut = cut([...data.access].sort((a, b) => b.at.localeCompare(a.at)), '取用');

  return (
    <>
      <div className="top"><h2>{t('资产盘点')}</h2><button onClick={() => setAct(resAct())}>{t('登记{0}', { 0: KIND[tab] })}</button></div>
      <div className="tiles">
        <Tile k={t('接口账号')} v={apis.length} f={t('{length} 个已保存密钥', { length: apis.filter((r) => r.has_secret).length })} />
        <Tile k={t('资产')} v={assets.length} f={t('{length} 件单件，{0} 种成批', { length: assets.filter((r) => r.total == null).length, 0: assets.filter((r) => r.total != null).length })} />
        <Tile k={t('在用分配')} v={data.allocs.filter((a) => a.current).length} f={t('{size} 人名下', { size: new Set(data.allocs.filter((a) => a.current).map((a) => a.user_id)).size })} />
        <Tile k={t('需补货')} v={low} f={t('接口用量达八成，或库存已发完')} tone={low ? 'bad' : ''} />
      </div>
      <div className="tabs" style={{ marginBottom: 14 }}>
        <button aria-pressed={tab === 'api'} onClick={() => setTab('api')}>{t('接口额度')}</button>
        <button aria-pressed={tab === 'asset'} onClick={() => setTab('asset')}>{t('资产与库存')}</button>
      </div>

      <section className="card wide">
        <h3>{tab === 'api' ? t('接口账号') : t('资产与库存')}</h3>
        {list.length === 0 ? <Empty>{tn('暂无已登记的{0}。', { 0: KIND[tab] })}</Empty> : (
          <><div className="scroll"><table>
            {tab === 'api'
              ? <thead><tr><th>{t('名称')}</th><th>{t('账号')}</th><th className="r">{t('总配额')}</th><th className="r">{t('已分配')}</th><th className="r">{t('已用')}</th><th className="r">{t('服务商余额')}</th><th className="r">{t('在途需求')}</th><th>{t('密钥')}</th><th /></tr></thead>
              : <thead><tr><th>{t('名称')}</th><th>{t('编号')}</th><th className="r">{t('库存')}</th><th className="r">{t('已发出')}</th><th className="r">{t('剩余')}</th><th className="r">{t('单价')}</th><th>{t('存放')}</th><th className="r">{t('在途需求')}</th><th /></tr></thead>}
            <tbody>{resCut.list.map((r) => { const left = r.total == null ? null : num(r.total) - num(r.allocated); return (
              <tr key={r.id}><td><a href={`#/res/${r.id}`}>{r.name}</a>{!r.active && <> <Badge>{t('已停用')}</Badge></>}{spec(r) && <div className="sub2">{spec(r)}</div>}{r.note && <div className="sub2">{r.note}</div>}</td>
                <td className="code">{r.ref ?? '—'}</td>
                {tab === 'api' ? <>
                  <td className="r">{r.total == null ? t('不限') : qty(r.total, r.unit)}</td><td className="r">{qty(r.allocated, r.unit)}<div className="sub2">{r.holders} {t('人')}</div></td>
                  <td className={`r ${r.total != null && num(r.used) >= num(r.total) * 0.8 ? 'neg' : ''}`}>{qty(r.used, r.unit)}</td>
                  <td className="r">{r.balance != null ? <>{money(r.balance)}{r.currency ? ` ${r.currency}` : ''}<div className="sub2">{day(r.balance_on)}</div></> : '—'}</td>
                  <td className="r">{num(r.asked) > 0 ? qty(r.asked, r.unit) : '—'}</td>
                  <td>{r.has_secret ? <div className="acts"><span className="code">{r.secret_hint ?? t('已保存')}</span>{keyView && <button className="sm ghost" onClick={() => setKey({ kind: 'resource', id: r.id, name: r.name })}>{t('查看')}</button>}</div> : <span className="sub2">{t('未保存')}</span>}</td>
                </> : <>
                  <td className="r">{r.total == null ? t('单件') : qty(r.total, r.unit)}</td><td className="r">{r.total == null ? (r.holders ? t('在用') : t('在库')) : qty(r.allocated, r.unit)}</td>
                  <td className={`r ${left != null && left <= 0 ? 'neg' : ''}`}>{left == null ? '—' : qty(left, r.unit)}</td><td className="r">{r.unit_price != null ? money(r.unit_price) : '—'}</td>
                  <td className="wrap">{r.location ?? '—'}{r.bundle && <div className="sub2">{t('随附')} {r.bundle}</div>}</td><td className="r">{num(r.asked) > 0 ? qty(r.asked, r.unit) : '—'}</td>
                </>}
                <td><div className="acts">{r.active && <button className="sm ghost" onClick={() => setAct(giveAct(r))}>{t('分配')}</button>}
                  {r.active && (r.kind === 'api' || r.total != null) && <button className="sm ghost" onClick={() => setAct(stockAct(r))}>{r.kind === 'api' ? t('充值') : t('入库')}</button>}
                  {r.kind === 'api' && keyMgr && <button className="sm ghost" onClick={() => setAct(keyAct('resource', r.id, r.name, r.has_secret))}>{r.has_secret ? t('更换密钥') : t('保存密钥')}</button>}
                  <button className="sm ghost" onClick={() => setAct(resAct(r))}>{t('修改')}</button></div></td></tr>); })}</tbody>
          </table></div>{resCut.more}</>
        )}
      </section>

      <section className="card wide">
        <h3>{tab === 'api' ? t('额度台账') : t('领用台账')} <span className="h3sub">{tab === 'api' ? t('各人名下资源') : t('谁在用、从哪天到哪天')}</span></h3>
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button className="sm" aria-pressed={!past && !onlyOff} onClick={() => { setPast(false); setOff(false); }}>{t('在用')} {data.allocs.filter((a) => a.kind === tab && a.current).length}</button>
          <button className="sm" aria-pressed={past && !onlyOff} onClick={() => { setPast(true); setOff(false); }}>{t('全部')} {data.allocs.filter((a) => a.kind === tab).length}</button>
          {tab === 'asset' && offline.length > 0 && <button className="sm" aria-pressed={onlyOff} onClick={() => setOff(true)}>{t('使用人已不在线下')} {offline.length}</button>}
        </div>
        {allocs.length === 0 ? <Empty>{t('暂无记录。')}</Empty> : (
          <><div className="scroll"><table>
            <thead><tr><th>{tab === 'api' ? t('接口') : t('资产')}</th><th>{t('使用人')}</th><th className="r">{tab === 'api' ? t('额度') : t('数量')}</th>{tab === 'api' ? <><th className="r">{t('已用')}</th><th className="r">{t('剩余')}</th></> : <><th>{t('编号')}</th><th>{t('存放')}</th></>}
              <th>{t('起始')}</th><th>{t('到期')}</th>{tab === 'api' && <th>{t('密钥')}</th>}<th>{t('状态')}</th><th /></tr></thead>
            <tbody>{allocCut.list.map((a) => { const rest = a.quota != null && a.used != null ? num(a.quota) - num(a.used) : null; return (
              <tr key={a.id}><td>{a.resource_name}{a.note && <div className="sub2">{a.note}</div>}</td><td>{a.user_name}{a.device_off && <div className="sub2">{a.device_off === 'blank' ? t('参与方式没填') : DEVICE_OFF[a.device_off]}</div>}{a.request_id && <div className="sub2">{t('经申请')}</div>}</td><td className="r">{qty(a.quota, a.unit)}</td>
                {tab === 'api' ? <><td className="r">{a.used == null ? t('未回写') : qty(a.used, a.unit)}{a.used_on && <div className="sub2">{t('截至')} {day(a.used_on)}</div>}</td>
                  <td className={`r ${rest != null && rest <= num(a.quota) * 0.1 ? 'neg' : ''}`}>{rest == null ? '—' : qty(rest, a.unit)}</td></>
                  : <><td>{a.asset_no ?? '—'}</td><td className="wrap">{a.location ?? '—'}</td></>}
                <td>{day(a.from_date)}</td><td>{a.to_date ? day(a.to_date) : t('长期')}</td>
                {tab === 'api' && <td>{a.has_secret ? <span className="code">{a.secret_hint ?? t('已保存')}</span> : <span className="sub2">{a.returned_on ? '—' : t('未发放')}</span>}</td>}
                <td>{a.returned_on ? <Badge>{day(a.returned_on)} {tab === 'api' ? t('收回') : t('归还')}</Badge> : a.current ? <Badge tone="ok">{t('在用')}</Badge> : <Badge tone="warn">{t('已到期')}</Badge>}</td>
                <td><div className="acts">{!a.returned_on && <>
                  <button className="sm ghost" onClick={() => setAct(useAct(a))}>{tab === 'api' ? t('回写用量') : t('编号存放')}</button>
                  {tab === 'api' && grantMgr && a.current && <button className="sm ghost" onClick={() => setAct(quotaAct(a))}>{t('调整额度')}</button>}
                  {tab === 'api' && keyMgr && <button className="sm ghost" onClick={() => setAct(keyAct('allocation', a.id, `${a.user_name} · ${a.resource_name}`, a.has_secret))}>{a.has_secret ? t('更换密钥') : t('发放密钥')}</button>}
                  <button className={`sm ghost ${tab === 'api' ? 'danger' : ''}`} onClick={() => setAct({ label: tab === 'api' ? t('收回') : t('登记归还'), title: tab === 'api' ? t('收回：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }) : t('登记归还：{user_name} · {resource_name}', { user_name: a.user_name, resource_name: a.resource_name }), danger: tab === 'api',
                    hint: tab === 'api' ? t('使用权至收回日终止{0}', { 0: t('，发放给该持有人的密钥同时从中台删除。服务商侧的密钥须另行停用或轮换。') }) : t('使用权到归还日为止，成批设备的库存相应加回。'),
                    fields: [{ name: 'returned_on', label: tab === 'api' ? t('收回日') : t('归还日'), type: 'date', value: today() }], run: (v) => rpc('return_allocation', { id: a.id, returned_on: v.returned_on }) })}>{tab === 'api' ? t('收回') : t('登记归还')}</button></>}</div></td></tr>); })}</tbody>
          </table></div>{allocCut.more}</>
        )}
      </section>

      {tab === 'api' && (() => { const aq = data.aq[0];
        const ukeys = [...data.ukeys].sort((a, b) => Number(!!b.rotate_since) - Number(!!a.rotate_since) || Number(a.has_key) - Number(b.has_key) || a.project_code.localeCompare(b.project_code)); const ukeyCut = cut(ukeys, 'key');
        return (
        <section className="card wide">
          <h3>{t('研究单元 API key')} <span className="h3sub">{t('研究单元用名义币换的 API 额度，一个研究单元一个 key，名单内共用')}</span></h3>
          <p className="hint">{t('研究单元负责人用名义币换得的额度计入这个研究单元的 key：请在服务商处为研究单元开 key 并把额度加上，在此加密保存，名单内成员在研究单元页取用，每次取用均有记录。成员移出名单后标「待换 key」：在服务商处作废旧 key，再在此保存新 key。')}</p>
          {aq ? <p>{aq.resource_id ? <>{tn('key 开在「{resource_name}」，额度按{unit}记{0}。本季度全中心可换 {1} {unit}（总额 {2} 元{3}），已换 {4}，剩余 {5}，换满即止；库存 {6}，只做对账，不计入可换额度。这是全中心的季度上限，不是给哪个研究单元的额度：研究单元负责人在研究单元页换了额度才列入下表，发放 key 之后名单内成员才能取用。', { resource_name: aq.resource_name, unit: aq.unit, 0: aq.fx_rate != null && t('（1 {unit} = {0} 元）', { unit: aq.unit, 0: num(aq.fx_rate) }), 1: money(aq.cap), 2: money(aq.total), 3: aq.fx_rate != null && t('按汇率折算'), 4: money(aq.bought), 5: <b>{money(aq.room)}</b>, 6: aq.api_stock != null ? `${money(aq.api_stock)} ${aq.unit}` : t('未登记') })}</>
              : <Badge tone="warn">{t('尚未指定研究单元的 key 开在哪个接口资源上，研究单元暂不能换 API 额度')}</Badge>}
            {resMgr && <button className="sm ghost" style={{ marginLeft: 8 }} onClick={() => setAct({ label: t('登记'), title: t('登记 key 所在的接口资源和本季度的 API 库存'),
              hint: t('研究单元的 key 都开在这个接口资源上，换得的额度按它的计价单位记：额度 = 名义币 × 本季度比例（1 币兑 {0} 元）÷ 资源的折算汇率，人民币计价的不折算。库存按这个资源的计价单位填服务商账户里的余额。库存只做对账，不计入可换额度（可换额度是本季度公布的总额按汇率折算）。本季度已换过的，不能改到另一个资源。', { 0: num(aq.api_rate) }),
              fields: [{ name: 'resource', label: t('接口资源'), value: aq.resource_id ?? '', options: apis.map((r): [string, string] => [r.id, t('{name}（{0}）', { name: r.name, 0: r.unit ?? t('元') })]) },
                { name: 'stock', label: t('库存（按该资源的计价单位）'), type: 'number', value: aq.api_stock != null ? String(num(aq.api_stock)) : '0' }],
              run: (v) => rpc('set_api_stock', { stock: v.stock, resource: v.resource }) })}>{aq.resource_id ? t('登记库存') : t('指定资源')}</button>}</p>
            : <Empty>{t('本季度的兑换总额和比例尚未公布，研究单元暂不能换 API 额度。')}</Empty>}
          {ukeys.some((u) => !u.has_key) && <div className="msg warn" role="status">{ukeys.filter((u) => !u.has_key).length} {t('个研究单元已换额度、尚未发放 key，名单内成员暂时取不到：请在服务商处开 key 并加上额度，再点「发放 key」。')}</div>}
          {ukeys.length === 0 ? <Empty>{t('还没有研究单元换 API 额度。')}</Empty> : (
            <><div className="scroll"><table>
              <thead><tr><th>{t('研究单元')}</th><th>{t('负责人')}</th><th className="r">{t('换得的额度')}</th><th>{t('最近一次换')}</th><th>key</th><th /></tr></thead>
              <tbody>{ukeyCut.list.map((u) => (
                <tr key={u.project_id}><td>{u.project_code} {u.project_name}</td><td>{u.owner_name ?? '—'}</td><td className="r">{money(u.api_quota)} {u.api_unit ?? ''}</td><td>{u.last_bought_at ? day(u.last_bought_at) : '—'}</td>
                  <td>{u.has_key ? <span className="code">{u.key_hint ?? t('已保存')}</span> : <Badge tone="warn">{t('未发放')}</Badge>}
                    {u.rotate_since && <div><Badge tone="bad">{t('待换 key')}</Badge><span className="sub2">{u.rotate_who} {t('已移出名单')}</span></div>}</td>
                  <td><div className="acts">{u.has_key && u.can_get && <button className="sm ghost" onClick={() => setKey({ kind: 'unit', id: u.project_id, name: `${u.project_code} ${u.project_name}` })}>{t('查看')}</button>}
                    {keyMgr && <button className="sm ghost" onClick={() => setAct(keyAct('unit', u.project_id, `${u.project_code} ${u.project_name}`, u.has_key))}>{u.has_key ? t('更换 key') : t('发放 key')}</button>}</div></td></tr>
              ))}</tbody>
            </table></div>{ukeyCut.more}</>
          )}
        </section>); })()}

      <section className="card">
        <h3>{tab === 'api' ? t('充值记录') : t('入库记录')}</h3>
        {stock.length === 0 ? <Empty>{tn('暂无{0}记录。', { 0: tab === 'api' ? t('充值') : t('入库') })}</Empty> : (
          <><div className="scroll"><table>
            <thead><tr><th>{t('日期')}</th><th>{t('资源')}</th><th className="r">{t('数量')}</th><th className="r">{tab === 'api' ? t('实付') : t('单价')}</th><th>{tab === 'api' ? t('出资研究单元') : t('出资课题 · 在用研究单元')}</th><th>{t('对应支出申请')}</th><th>{t('供应商')}</th><th>{t('备注')}</th><th>{t('经办')}</th></tr></thead>
            <tbody>{stockCut.list.map((s) => (
              <tr key={s.id}><td>{day(s.received_on)}</td><td>{s.resource_name}</td><td className="r">{qty(s.qty, s.unit)}</td><td className="r">{s.unit_price != null ? money(s.unit_price) : '—'}</td>
                <td className="wrap">{s.project_name ?? '—'}{s.unit_id && <div className="sub2" data-stock-unit={s.unit_id}>{t('在用：{0} {1}', { 0: s.unit_code ?? '', 1: s.unit_name ?? '' })}</div>}{s.line_purpose && <div className="sub2">{s.line_purpose}</div>}</td>
                <td className="wrap">{s.expense_request_id ? reqTitle.get(s.expense_request_id) ?? t('已关联') : '—'}</td><td>{s.supplier ?? '—'}</td><td className="wrap">{s.note ?? '—'}</td><td>{s.created_by_name ?? '—'}</td></tr>
            ))}</tbody>
          </table></div>{stockCut.more}</>
        )}
      </section>

      {checkYear != null && (
        <section className="card">
          <h3>{t('年末盘点')} <span className="h3sub">{checkYear} {t('年度 ·')} {tab === 'api' ? t('接口账户余额') : t('设备和库存数量')}</span></h3>
          <p className="hint">{tn('年度决算前须核对账面与实际：{0}。购置的设备都归中心，不分研究单元，统一在此盘点。实盘与账面不一致的须注明原因；年度决算后盘点结果不可修改。', { 0: tab === 'api' ? t('接口核对服务商账户的实际余额') : t('设备和库存核对实际清点数量') })}</p>
          {checkYears.length > 1 && <div className="tabs" style={{ marginBottom: 12 }}>{checkYears.map((n) => <button key={n} className="sm" aria-pressed={n === checkYear} onClick={() => setYr(n)}>{n}</button>)}</div>}
          {checks.length === 0 ? <Empty>{tn('暂无需盘点的{0}。', { 0: KIND[tab] })}</Empty> : (
            <><div className="scroll"><table>
              <thead><tr><th>{tab === 'api' ? t('接口') : t('资产')}</th><th className="r">{t('账面')}</th><th className="r">{t('实盘')}</th><th className="r">{t('差异')}</th><th>{t('说明')}</th><th>{t('盘点')}</th><th /></tr></thead>
              <tbody>{checkCut.list.map((k) => (
                <tr key={k.resource_id}><td>{k.resource_name}</td><td className="r">{qty(k.book ?? k.book_now, k.unit)}</td><td className="r">{k.actual != null ? qty(k.actual, k.unit) : '—'}</td>
                  <td className={`r ${num(k.diff) !== 0 ? 'neg' : ''}`}>{k.actual == null ? '—' : num(k.diff) === 0 ? t('一致') : qty(k.diff, k.unit)}</td>
                  <td className="wrap">{k.note ?? '—'}</td><td>{k.checked_at ? <>{k.checked_by_name ?? ''}<span className="sub2">{day(k.checked_at)}</span></> : <Badge tone="warn">{t('尚未盘点')}</Badge>}</td>
                  <td className="r"><div className="acts"><button className="sm ghost" onClick={() => setAct(checkAct(k))}>{k.checked_at ? t('重新盘点') : t('盘点')}</button>
                    {resMgr && k.diff != null && num(k.diff) !== 0 && (k.writeoff || k.expense_request_id ? <span className="sub2">{k.writeoff ? t('已报损') : t('已挂支出')}</span>
                      : <button className="sm ghost" onClick={() => setAct(settleAct(k))}>{t('差额去向')}</button>)}</div></td></tr>
              ))}</tbody>
            </table></div>{checkCut.more}</>
          )}
        </section>
      )}

      {tab === 'api' && (
        <section className="card">
          <h3>{t('密钥取用记录')} <span className="h3sub">{data.access.length} {t('次')}</span></h3>
          {data.access.length === 0 ? <Empty>{t('暂无密钥取用记录。')}</Empty> : (
            <><div className="scroll"><table>
              <thead><tr><th>{t('时间')}</th><th>{t('取用人')}</th><th>{t('接口')}</th><th>{t('密钥归属')}</th></tr></thead>
              <tbody>{accessCut.list.map((s) => (
                <tr key={s.id}><td>{s.at.slice(0, 16).replace('T', ' ')}</td><td>{s.user_name}</td><td>{s.resource_name}</td><td>{s.owner_kind === 'resource' ? t('账号共用') : s.owner_kind === 'unit' ? t('研究单元 {0}', { 0: s.holder_name ?? '' }) : s.holder_name ?? '—'}</td></tr>
              ))}</tbody>
            </table></div>{accessCut.more}</>
          )}
        </section>
      )}
      {key && <SecretDialog kind={key.kind} id={key.id} title={t('密钥：{name}', { name: key.name })} onClose={() => { setKey(null); reload(); }} />}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
  );
}

// 资源申领的办理（申请接口额度、申领资产、同意、驳回、撤回）：申领页和改版后的库页（native/finance/Library.tsx）共用
export function resourceReqActs(me: Me, data: { plans: ResourcePlan[]; projects: Project[]; tags: ProjectTag[]; lines: LinePick[]; picks: ResourcePick[] }) {
  // 资源申请只能挂在做了资源计划的预算行上：选预算行，研究单元和资源跟着预算行走
  const plans = data.plans.filter((p) => p.open).sort((a, b) => a.project_code.localeCompare(b.project_code) || a.purpose.localeCompare(b.purpose, 'zh'));
  const rest = (p: ResourcePlan) => num(p.plan_qty) - num(p.asked) - num(p.granted);
  // 公共资源只有一种：中心公共开支里配的设备，线下的人才能领用。其余资源都在各研究单元自己的预算里，跟研究单元负责人走
  const pub = plans.filter((p) => p.project_kind === 'public'), own = plans.filter((p) => p.project_kind !== 'public');
  const eligible = me.device_state === 'ok';
  const cannot = eligible ? '' : me.device_state === 'online' ? t('你现在只在线上，不能领公共设备。') : t('先填参与方式：公共设备线下的人才能领，请人事在「人员」里填。');
  // 接口额度还可以挂在本人课题已下达、尚未编资源计划的预算行上，财务岗批准时追加资源计划（#158）；中心公共开支不列支接口额度
  const planned = new Set(data.plans.map((p) => p.id));
  const pubIds = new Set(data.projects.filter((p) => p.kind === 'public').map((p) => p.id));
  const bare = data.lines.filter((l) => !planned.has(l.id) && !pubIds.has(l.project_id))
    .sort((a, b) => a.project_code.localeCompare(b.project_code) || a.purpose.localeCompare(b.purpose, 'zh'));
  const apis = data.picks.filter((r) => r.kind === 'api');
  const lineOpts = (kind: 'api' | 'asset') => [
    ...plans.filter((p) => p.kind === kind && (p.project_kind !== 'public' || eligible)).map((p): [string, string] =>
      [p.id, t('{project_code} {purpose} · {resource_name}，计划 {0}，剩余 {1}{2}', { project_code: p.project_code, purpose: p.purpose, resource_name: p.resource_name, 0: qty(p.plan_qty, p.unit), 1: qty(rest(p), p.unit), 2: kind === 'api' ? t('（超出部分批准时追加）') : '' })]),
    ...(kind === 'api' && apis.length ? bare.map((l): [string, string] => [l.id, t('{project_code} {purpose}（{category_name}）· 未编资源计划，批准时追加', { project_code: l.project_code, purpose: l.purpose, category_name: l.category_name })]) : []),
  ];
  const none = (kind: 'api' | 'asset') => (lineOpts(kind).length ? '' : kind === 'api'
    ? t('本人所在课题还没有已下达的预算行，暂不能申请接口额度。课题预算下达后即可申请。')
    : pub.length > 0 && !eligible ? cannot : t('本年度预算中暂无{0}的资源计划，暂不能提交申请。如需使用，请研究单元负责人在年度预算中补充；年中追加的，由财务岗在复盘时调整。', { 0: KIND[kind] }));
  // 研究单元都用课题的钱：选课题的预算行，申请记在本人所在的研究单元名下，由该研究单元的负责人批示
  // 只列挂在可选预算行所属课题下的研究单元，名称后注明课题，方便与所选预算行对上（#63）
  const lineTopics = new Set([...own.map((x) => x.project_id), ...bare.map((x) => x.project_id)]);   // 公共设备的申领不分研究单元
  const myUnits = data.projects.filter((p) => p.layer === 'paper' && p.active && (p.member || p.mine) && !!p.parent_id && lineTopics.has(p.parent_id) && !data.tags.some((tv) => tv.id === p.id && tv.proposed))
    .map((p): [string, string] => [p.id, t('{code} {name}（课题：{0}）', { code: p.code, name: p.name, 0: p.parent_name ?? '—' })]);
  const unitField: Field[] = myUnits.length > 0 ? [{ name: 'unit_id', label: t('所属研究单元（选填；须与所选预算行属同一课题；本人在该课题下多个研究单元名单内时须选）'), required: false, options: myUnits }] : [];
  const reqAct = (kind: 'api' | 'asset'): Act => kind === 'api' ? {
    label: t('提交申请'), title: t('申请接口额度'),
    hint: t('接口额度从中心已充值的额度里分配，不动经费卡，计入所选预算行：本行支出加额度申请不得超过核定数。预算行没有资源计划或计划不够的也可以申请，财务岗批准时追加资源计划。先由研究单元负责人批示，再由财务岗批准并分发；本人负责的研究单元直接提交财务岗。申请中不得填写任何密钥。{0}', { 0: none(kind) }),
    fields: [{ name: 'line_id', label: t('计入的预算行'), options: lineOpts(kind) }, ...unitField,
      ...(apis.length ? [{ name: 'resource_id', label: t('接口资源（所选预算行已有资源计划的，按计划，不必选）'), options: apis.map((r): [string, string] => [r.id, r.name]), required: false }] : []),
      { name: 'amount', label: t('额度'), type: 'number' }, { name: 'period', label: t('使用月份'), type: 'month', value: today().slice(0, 7) },
      { name: 'purpose', label: t('用途') }, { name: 'usage_note', label: t('用量估算（模型、调用量；加急申请必填）'), required: false },
      { name: 'urgent', label: t('加急'), type: 'check', value: 'false' }],
    run: (v) => rpc('save_resource_request', { id: null, kind, resource_id: planned.has(v.line_id) ? null : (v.resource_id || (apis.length === 1 ? apis[0].id : null)), line_id: v.line_id, amount: v.amount, period: `${v.period}-01`,
      purpose: v.purpose, usage_note: v.usage_note, urgent: v.urgent === 'true', unit_id: v.unit_id || null }),
  } : {
    label: t('提交申请'), title: t('申领资产'),
    hint: t('设备和耗材同样由年度预算列支：选择一条已编制资源计划的预算行，累计申领不得超过计划数量。研究单元内设备由研究单元负责人批示；公共设备线下的人才能领，且须已在某个已立项的课题或研究单元的名单内，直接提交财务岗。库存不足时也可先行提交，财务岗按预算办理采购，到货入库后分发。{0}', { 0: none(kind) || (pub.length > 0 ? cannot : '') }),
    fields: [{ name: 'line_id', label: t('支出预算行'), options: lineOpts(kind) }, ...unitField, { name: 'amount', label: t('数量'), type: 'number', value: '1' },
      { name: 'purpose', label: t('用途') }, { name: 'usage_note', label: t('补充说明（加急申请必填）'), required: false },
      { name: 'urgent', label: t('加急'), type: 'check', value: 'false' }],
    run: (v) => rpc('save_resource_request', { id: null, kind, resource_id: null, line_id: v.line_id, amount: v.amount, period: null,
      purpose: v.purpose, usage_note: v.usage_note, urgent: v.urgent === 'true', unit_id: v.unit_id || null }),
  };
  const decide = (r: ResourceRequest, action: 'review' | 'reject' | 'withdraw'): Act => ({
    label: { review: t('同意'), reject: t('驳回'), withdraw: t('撤回') }[action], danger: action !== 'review',
    title: t('{0}：{requester_name} 申请 {1} {2}', { 0: { review: t('同意'), reject: t('驳回'), withdraw: t('撤回') }[action], requester_name: r.requester_name, 1: r.resource_name ?? KIND[r.kind], 2: qty(r.amount, r.unit) }),
    hint: action === 'review' ? t('同意后转财务岗批准并分发。') : action === 'withdraw' ? t('撤回后该申请作废，如有需要可重新提交。') : undefined,
    fields: action === 'withdraw' ? [] : [{ name: 'note', label: action === 'reject' ? t('驳回原因') : t('意见（选填）'), required: action === 'reject' }],
    run: (v) => rpc('decide_resource_request', { id: r.id, action, amount: null, note: v.note ?? null }),
  });

  return { plans, rest, pub, own, eligible, cannot, lineOpts, none, reqAct, decide };
}

// 批准、驳回、分发（财务岗、中心负责人）：调配页和改版后的库页共用。active 是在用的资源（分发时选哪一项）
export function poolActs(active: Resource[]) {
  const options = (kind: string) => active.filter((r) => r.kind === kind).map((r): [string, string] => [r.id, `${r.name}${r.total != null ? t('，余 {0}', { 0: qty(num(r.total) - num(r.allocated), r.unit) }) : ''}`]);
  const approve = (r: ResourceRequest): Act => ({
    label: t('批准'), title: t('批准：{requester_name} 申请 {0} {1}', { requester_name: r.requester_name, 0: r.resource_name ?? KIND[r.kind], 1: qty(r.amount, r.unit) }),
    hint: t('{purpose}{0}。批准数量可少于申请数量，核减的须注明原因。{1}', { purpose: r.purpose, 0: r.usage_note ? t('。{usage_note}', { usage_note: r.usage_note }) : '', 1: r.status === 'pending' ? t('该申请尚未经研究单元负责人批示，由中心负责人直接批准。') : '' }),
    fields: [{ name: 'amount', label: t('批准数量{0}', { 0: r.unit ? t('（{unit}）', { unit: r.unit }) : '' }), type: 'number', value: String(num(r.amount)) }, { name: 'note', label: t('意见（选填）'), required: false }],
    run: (v) => rpc('decide_resource_request', { id: r.id, action: 'approve', amount: v.amount, note: v.note }),
  });
  const reject = (r: ResourceRequest): Act => ({
    label: t('驳回'), danger: true, title: t('驳回：{requester_name} 申请 {0} {1}', { requester_name: r.requester_name, 0: r.resource_name ?? KIND[r.kind], 1: qty(r.amount, r.unit) }),
    fields: [{ name: 'note', label: t('驳回原因') }], run: (v) => rpc('decide_resource_request', { id: r.id, action: 'reject', amount: null, note: v.note }),
  });
  const fulfil = (r: ResourceRequest): Act => ({
    label: t('分发'), title: t('分发：{requester_name}，{0}', { requester_name: r.requester_name, 0: qty(r.approved_amount ?? r.amount, r.unit) }),
    hint: r.kind === 'asset' ? t('分发后记入领用台账：申请人是使用人，从今天起用。设备归中心，用完归还。') : t('分发后生成一条分配记录，记入申请人名下。发放给个人的密钥在「资产盘点」的额度台账中保存。'),
    fields: [...(r.resource_id ? [] : [{ name: 'resource_id', label: t('分发资源'), options: options(r.kind) } as Field]),
      { name: 'to_date', label: r.kind === 'api' ? t('到期日（默认为申请月份的月底）') : t('归还日（长期使用的留空）'), type: 'date', required: false, value: r.period ? monthEnd(r.period) : '' }, { name: 'note', label: t('备注（选填）'), required: false }],
    run: (v) => rpc('fulfil_resource_request', { id: r.id, resource_id: r.resource_id ?? v.resource_id, to_date: v.to_date, note: v.note }),
  });

  return { approve, reject, fulfil };
}

// 研究单元页「资源」一段的申领：只列本研究单元所在课题的预算行，申请直接记在本研究单元名下
export function UnitAsk({ me, unit, onDone }: { me: Me; unit: Project; onDone: () => void }) {
  const { data } = useViews<{ plans: ResourcePlan[]; projects: Project[]; tags: ProjectTag[]; lines: LinePick[]; picks: ResourcePick[] }>(
    { plans: ['resource_plan'], projects: ['project'], tags: ['project_tag'], lines: ['line_pick'], picks: ['resource_pick'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const mineOnly = <T extends { project_id: string }>(xs: T[]) => xs.filter((x) => x.project_id === unit.parent_id);
  const R = resourceReqActs(me, { ...data, plans: mineOnly(data.plans), lines: mineOnly(data.lines) });
  const ask = (kind: 'api' | 'asset') => {
    const a = R.reqAct(kind);
    setAct({ ...a, hint: t('计入所选预算行。本研究单元负责人同意后，由财务岗批准并分发；不要填写任何密钥。'), fields: a.fields.filter((f) => f.name !== 'unit_id'), run: (v) => a.run({ ...v, unit_id: unit.id }) });
  };
  const no = (['api', 'asset'] as const).filter((k) => !R.lineOpts(k).length);
  return (
    <section className="card">
      <h3>{t('申领')}</h3>
      <div className="actions" style={{ justifyContent: 'flex-start' }}>
        <button className="sm" disabled={no.includes('asset')} onClick={() => ask('asset')}>{t('申领资产')}</button>
        <button className="sm ghost" disabled={no.includes('api')} onClick={() => ask('api')}>{t('申请接口额度')}</button>
      </div>
      {no.map((k) => <p key={k} className="hint">{R.none(k)}</p>)}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={async (v) => { await act.run(v); onDone(); }} onClose={() => setAct(null)} />}
    </section>
  );
}
