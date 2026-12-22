import { useState } from 'react';
import { rpc, secretSet, useViews,
  type ApiGrant, type ApiQuarter, type Me, type Resource, type SyncHeartbeat, type UnitApiKey, type UnitKeyAccess, type UnitKeyOp } from '../api';
import { ActionDialog, Badge, Empty, Loading, Tile, can, day, num, type Field } from '../ui';
import { t, tn, LOCALE } from '../i18n';
import { SecretDialog } from './Resource';
import { unitHref } from '../unitBasics';
import { LlmUsageCard } from './System';
import { UnitStopCard } from '../unitStop';

// API 管理（资源岗）：本季度能兑多少、各研究单元的额度和 key、谁在什么时候取过 key。
// key 由红皇后按研究单元的兑换自动建好并保存；这里看对账、更换 key、处理兑换后还没 key 的单元。

const qty = (v: string | number | null, unit: string | null) => (v == null ? '—' : `${num(v).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`);
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');

interface Act { label: string; title: string; hint?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

export function ApiPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ res: Resource[]; ukeys: UnitApiKey[]; aq: ApiQuarter[]; grants: ApiGrant[]; acc: UnitKeyAccess[]; ops: UnitKeyOp[]; beat: SyncHeartbeat[] }>({
    res: ['resource'], ukeys: ['unit_api_key'], aq: ['api_quarter'], grants: ['api_grant'], acc: ['unit_key_access'], ops: ['unit_key_op'], beat: ['sync_heartbeat'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [view, setView] = useState<UnitApiKey | null>(null);
  if (!data) return <Loading error={error} />;

  const keyMgr = can(me, 'secret.manage');
  const grant = can(me, 'resource.grant');
  const apis = data.res.filter((r) => r.kind === 'api').sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'zh'));
  const q = data.aq[0];
  const units = [...data.ukeys].sort((a, b) => a.project_code.localeCompare(b.project_code));
  const withKey = units.filter((u) => u.has_key);
  const needKey = units.filter((u) => !u.has_key && num(u.api_quota) > 0);
  const rotate = units.filter((u) => u.rotate_since);
  const grants = [...data.grants].sort((a, b) => b.bought_at.localeCompare(a.bought_at));
  const acc = [...data.acc].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  const unitName = (id: string) => units.find((u) => u.project_id === id)?.project_name ?? data.grants.find((g) => g.project_id === id)?.project_name ?? id;
  // 每个研究单元还没办完的新建或删除 key（红皇后对账时执行）；调额度上限的另算，不挡这几个按钮
  const openOp = (id: string) => data.ops.find((o) => o.project_id === id && o.status === 'open' && o.op !== 'quota');
  const openQuota = (id: string) => data.ops.some((o) => o.project_id === id && o.status === 'open' && o.op === 'quota');
  const OP: Record<UnitKeyOp['op'], string> = { create: t('新建 key'), delete: t('删除 key'), quota: t('调额度上限') };
  const bot = data.beat.find((b) => b.name === 'apikey');

  // 直接加 API 额度：不经名义币兑换，计入本季度已兑换和季度上限
  const quotaAct = (u: UnitApiKey): Act => ({
    label: t('保存'), title: t('直接加 API 额度：{project_name}', { project_name: u.project_name }),
    hint: t('这一笔不经名义币兑换，直接记在这个研究单元名下，计入本季度已兑换，受全中心季度上限约束（换满即止）。原因必填，负责人和财务岗会收到通知；红皇后下一次对账时把 key 的上限调上去。'),
    fields: [{ name: 'amount', label: t('加多少额度（{unit}）', { unit: u.api_unit ?? q?.unit ?? '元' }), required: true },
      { name: 'note', label: t('原因'), required: true }],
    run: (v) => rpc('grant_api_quota', { project: u.project_id, amount: v.amount, note: v.note }),
  });
  const newKeyAct = (u: UnitApiKey): Act => ({
    label: t('提交'), title: t('新建 key：{project_name}', { project_name: u.project_name }),
    hint: t('红皇后在下一次对账时在 GreatRouter 上建好 key、设好上限，存进中台并私聊负责人。通常十分钟内办好。'),
    fields: [{ name: 'note', label: t('说明（选填）'), required: false }],
    run: (v) => rpc('request_unit_key_op', { project: u.project_id, op: 'create', note: v.note || null }),
  });
  const delKeyAct = (u: UnitApiKey): Act => ({
    label: t('删除'), danger: true, title: t('删除 key：{project_name}', { project_name: u.project_name }),
    hint: t('红皇后会在下一次对账时在 GreatRouter 上删掉这个 key，中台存的 key 立即清掉，名单内成员取不到。删除同时暂停这个单元的对账，不会自动重建；要恢复点「恢复对账」。'),
    fields: [{ name: 'note', label: t('原因'), required: true }],
    run: (v) => rpc('request_unit_key_op', { project: u.project_id, op: 'delete', note: v.note }),
  });
  const cancelOpAct = (o: UnitKeyOp): Act => ({
    label: t('撤回'), danger: true, title: t('撤回 key 操作：{project_name}', { project_name: o.project_name }),
    hint: t('撤回后红皇后不再执行这项操作。撤回「删除 key」不会恢复对账，中台里这个单元的 key 仍然没有；要重建请在上面点「恢复对账」。'),
    fields: [],
    run: () => rpc('cancel_unit_key_op', { id: o.id }),
  });
  const resumeAct = (u: UnitApiKey): Act => ({
    label: t('恢复'), title: t('恢复对账：{project_name}', { project_name: u.project_name }),
    hint: t('恢复后，有额度、没 key 的，红皇后下一轮对账时自动建 key 并通知名单内成员。'),
    fields: [],
    run: () => rpc('resume_unit_key', { project: u.project_id }),
  });

  const keyAct = (u: UnitApiKey): Act => ({
    label: t('保存'), title: t('{0}研究单元的 API key：{name}', { 0: u.has_key ? t('更换') : t('保存'), name: u.project_name }),
    hint: t('这是本研究单元名单内成员共用的 key。保存后中台通知名单内成员；更换前须在服务商处作废旧 key。目前尾号 {hint}，保存于 {at}。',
      { hint: u.key_hint ?? t('无'), at: u.key_set_at ? at(u.key_set_at) : t('尚未保存') }),
    fields: [{ name: 'secret', label: t('完整的 key'), required: !u.has_key }],
    run: (v) => secretSet('unit', u.project_id, v.secret.trim()),
  });

  return (
    <>
      <div className="top"><h2>{t('API 管理')}</h2></div>
      <p className="lede">{t('研究单元用名义币换得的 API 额度记在这个研究单元的 key 上，名单内成员在研究单元页取用。这里看本季度能兑多少、各单元换了多少、key 是否对得上，并处理更换 key。')}</p>

      {q ? (
        <div className="tiles">
          <Tile k={t('本季度可兑换')} v={qty(q.cap, q.unit)} f={q.resource_name ?? t('按 key 所在资源折算')} />
          <Tile k={t('已兑换')} v={qty(q.bought, q.unit)} f={t('全中心各单位合计')} />
          <Tile k={t('剩余可兑')} v={qty(q.room, q.unit)} f={t('换满即止')} tone={num(q.room) <= 0 ? 'warn' : undefined} />
          <Tile k={t('有 key 的研究单元')} v={`${withKey.length} / ${units.length}`} f={needKey.length > 0 ? t('{0} 个换了额度还没 key', { 0: needKey.length }) : t('都已有 key')} tone={needKey.length > 0 ? 'warn' : undefined} />
        </div>
      ) : <div className="msg warn" role="status">{t('本季度还没有公布可兑换的 API 额度，兑换比例由财务岗在「代币」页设置。')}</div>}

      {needKey.length > 0 && <div className="msg warn" role="status">{t('这些研究单元换了额度但还没有保存 key：')}{needKey.map((u) => u.project_code).join(t('、'))}。{t('红皇后会在下一次对账时按兑换建好并私聊负责人；还没好的，可在下表逐条保存。')}</div>}
      {rotate.length > 0 && <div className="msg warn" role="status">{t('这些研究单元有成员移出名单，key 需要更换：')}{rotate.map((u) => `${u.project_name}（${u.rotate_who ?? t('名单变动')}，${u.rotate_since ? day(u.rotate_since) : ''}）`).join(t('、'))}{t('。在服务商处作废旧 key 后在下方保存新的。')}</div>}

      <section className="card wide">
        <h3>{t('额度台账')} <span className="h3sub">{t('按服务商账户')}</span></h3>
        <p className="hint">{t('总配额是可以分配给研究单元的量，余额是服务商账户里剩下的钱，由红皇后每天从平台上回写，下面的日期是回写那天；还没接上时可在「资产盘点」里手工填。入库、改配额和盘点在「资产盘点」。')}</p>
        {apis.length === 0 ? <Empty>{t('还没有登记接口额度。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('资源')}</th><th>{t('服务商 · 模型')}</th><th>{t('计价单位')}</th><th className="r">{t('总配额')}</th><th className="r">{t('已分发')}</th><th className="r">{t('余额')}</th><th>{t('状态')}</th></tr></thead>
            <tbody>{apis.map((r) => (
              <tr key={r.id} style={r.active ? undefined : { opacity: .55 }}><td><a href={`#/res/${r.id}`}>{r.name}</a>{r.unit_granted != null && <span className="sub2">{t('研究单元 key 用')}</span>}</td>
                <td className="wrap">{[r.provider, r.model].filter(Boolean).join(' · ') || '—'}</td><td>{r.unit ?? '—'}</td>
                <td className="r">{qty(r.total, r.unit)}{r.fx_rate && <div className="sub2">{t('汇率 {0}', { 0: r.fx_rate })}</div>}</td>
                <td className="r">{qty(r.allocated, r.unit)}</td>
                <td className="r">{r.balance != null ? <>{qty(r.balance, r.unit)}{r.balance_on && <div className="sub2">{day(r.balance_on)}</div>}</> : '—'}</td>
                <td>{r.active ? <Badge tone="ok">{t('在用')}</Badge> : <Badge>{t('已停用')}</Badge>}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card wide">
        <h3>{t('研究单元的 key')} <span className="h3sub">{t('{0} 个单位有 key', { 0: withKey.length })}</span></h3>
        <p className="hint">{t('额度计入研究单元的 key，名单内成员在研究单元页取用，每次取用都有记录。移出名单后不能再取用，须更换 key 让旧 key 作废。')}</p>
        {units.length === 0 ? <Empty>{t('还没有研究单元换得 API 额度。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('研究单元')}</th><th>{t('负责人')}</th><th className="r">{t('累计额度')}</th><th>{t('最近兑换')}</th><th>{t('Key')}</th><th>{t('保存于')}</th><th>{t('需更换')}</th><th /></tr></thead>
            <tbody>{units.map((u) => (
              <tr key={u.project_id}><td><a href={unitHref(u.project_id)}>{u.project_name}</a><span className="sub2">{u.project_code}</span></td>
                <td>{u.owner_name ?? '—'}</td><td className="r">{qty(u.api_quota, u.api_unit)}</td><td>{u.last_bought_at ? at(u.last_bought_at) : '—'}</td>
                <td>{u.has_key ? <code>{u.key_hint ?? '…'}</code> : <Badge tone="warn">{t('未保存')}</Badge>}</td>
                <td>{u.key_set_at ? at(u.key_set_at) : '—'}</td>
                <td>{u.rotate_since ? <span className="sub2">{u.rotate_who ?? t('名单变动')} · {day(u.rotate_since)}</span> : '—'}</td>
                <td><div className="acts">
                  {openOp(u.project_id) && <Badge tone="warn">{openOp(u.project_id)!.op === 'create' ? t('待红皇后建 key') : t('待红皇后删 key')}</Badge>}
                  {openQuota(u.project_id) && <Badge tone="warn">{t('待红皇后调额度')}</Badge>}
                  {u.paused && <Badge tone="bad">{t('对账已暂停')}</Badge>}
                  {u.can_get && u.has_key && <button className="sm ghost" onClick={() => setView(u)}>{t('显示 key')}</button>}
                  {keyMgr && !u.paused && !openOp(u.project_id) && <button className="sm ghost" onClick={() => setAct(keyAct(u))}>{u.has_key ? t('更换') : t('保存')}</button>}
                  {keyMgr && !u.paused && !openOp(u.project_id) && !u.has_key && num(u.api_quota) > 0 && <button className="sm ghost" onClick={() => setAct(newKeyAct(u))}>{t('新建 key')}</button>}
                  {keyMgr && !openOp(u.project_id) && u.has_key && <button className="sm ghost" onClick={() => setAct(delKeyAct(u))}>{t('删除 key')}</button>}
                  {keyMgr && u.paused && !openOp(u.project_id) && <button className="sm ghost" onClick={() => setAct(resumeAct(u))}>{t('恢复对账')}</button>}
                  {grant && <button className="sm ghost" onClick={() => setAct(quotaAct(u))}>{t('加额度')}</button>}</div></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <UnitStopCard me={me} what="key" onChange={reload} />

      <section className="card wide">
        <h3>{t('最近的 key 操作')} <span className="h3sub">{t('{0} 条', { 0: data.ops.length })}</span></h3>
        <p className="hint">{t('新建、调额度上限和删除 key 都由红皇后在对账时按平台上的 key 编号办理，这里看进度和结果。研究单元用名义币或实际币换得额度后，中台自动登记「新建 key」或「调额度上限」；没办成的会提醒资源岗。删除后这个单元的对账暂停，不会自动重建；恢复要在上面的表里点「恢复对账」。')}</p>
        {bot && <p className={`hint ${bot.stale ? 'neg' : ''}`}>{t('红皇后最近一次回音：{0}{1}', { 0: at(bot.last_at), 1: bot.stale ? t('（已失联，请检查对账机器人）') : '' })}</p>}
        {data.ops.length === 0 ? <Empty>{t('还没有新建或删除 key 的操作。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('提交于')}</th><th>{t('研究单元')}</th><th>{t('操作')}</th><th>{t('状态')}</th><th>{t('经办')}</th><th>{t('结果')}</th><th></th></tr></thead>
            <tbody>{[...data.ops].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 12).map((o) => (
              <tr key={o.id}><td>{at(o.created_at)}</td><td>{o.project_name}<span className="sub2">{o.project_code}</span></td>
                <td>{OP[o.op] ?? o.op}{(o.key_id ?? o.current_key_id) && <span className="sub2">{o.key_id ?? o.current_key_id}</span>}
                  {o.op === 'quota' && o.api_quota != null && <span className="sub2">{t('调到 {0}', { 0: qty(o.api_quota ?? null, o.api_unit ?? null) })}</span>}</td>
                <td>{o.status === 'done' ? <Badge tone="ok">{t('已办结')}</Badge> : o.status === 'open' ? <Badge tone="warn">{t('待执行')}</Badge>
                  : o.status === 'failed' ? <Badge tone="bad">{t('失败')}</Badge> : <Badge>{t('已撤回')}</Badge>}</td>
                <td>{o.created_by_name ?? '—'}</td><td className="wrap">{o.result ?? o.note ?? '—'}</td>
                <td>{keyMgr && o.status === 'open' && <button className="sm ghost" onClick={() => setAct(cancelOpAct(o))}>{t('撤回')}</button>}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card wide">
        <h3>{t('本季度兑换')} <span className="h3sub">{t('{0} 笔', { 0: grants.length })}</span></h3>
        <p className="hint">{t('研究单元负责人按标价用研究单元账上的名义币换额度，换得的额度记在这个研究单元的 key 上。')}</p>
        {grants.length === 0 ? <Empty>{t('本季度还没有研究单元换 API 额度。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('时间')}</th><th>{t('研究单元')}</th><th className="r">{t('额度')}</th><th className="r">{t('扣名义币')}</th><th>{t('计价单位')}</th><th>{t('经手')}</th></tr></thead>
            <tbody>{grants.map((g) => <tr key={g.id}><td>{at(g.bought_at)}</td><td>{g.project_name}<span className="sub2">{g.project_code}</span></td>
              <td className="r">{qty(g.quota, g.unit)}</td><td className="r">{qty(g.coins, null)}</td><td>{g.resource_name}{g.fx_rate ? t('（汇率 {0}）', { 0: g.fx_rate }) : ''}</td><td>{g.bought_by_name ?? '—'}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>

      <section className="card wide">
        <h3>{t('key 的取用记录')}</h3>
        <p className="hint">{t('名单内成员每取用一次记一条。资源岗只能看到有审计权限的范围内（secret.audit）的记录；本单元负责人在研究单元页看到的是本单元的。')}</p>
        {acc.length === 0 ? <Empty>{t('没有可查看的取用记录。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('时间')}</th><th>{t('研究单元')}</th><th>{t('取用人')}</th></tr></thead>
            <tbody>{acc.map((x) => <tr key={x.id}><td>{at(x.at)}</td><td>{unitName(x.project_id)}</td><td>{x.user_name ?? '—'}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>

      <LlmUsageCard me={me} apis={apis} />

      {view && <SecretDialog kind="unit" id={view.project_id} title={t('密钥：{name}', { name: view.project_name })} onClose={() => { setView(null); reload(); }} />}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger}
        onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}
