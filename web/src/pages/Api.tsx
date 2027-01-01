import { useState, type ReactNode } from 'react';
import { rpc, secretSet, useViews,
  type ApiGrant, type ApiQuarter, type ApiSync, type Me, type Resource, type SyncHeartbeat, type UnitApiKey, type UnitKeyAccess, type UnitKeyOp } from '../api';
import { can, day, num } from '../base';
import { type Act, ActHost, Acts, Button, Empty, Foot, Loading, Note, Stats, Status } from '../native/kit';
import { Pane, PlainTable, When } from '../native/pane';
import { t, LOCALE } from '../i18n';
import { SecretDialog } from './Resource';
import { unitHref } from '../unitBasics';
import { LlmUsageCard } from './System';
import { ApiSyncPane } from './ApiSync';

// API 管理（资源岗）：本季度能兑多少、各研究单元的额度和 key、谁在什么时候取过 key。
// key 在对账时按研究单元的兑换自动建好并保存（见「自动对账」一栏，没打开时由外部程序办）；这里看对账、更换 key、处理兑换后还没 key 的单元。

const qty = (v: string | number | null, unit: string | null) => (v == null ? '—' : `${num(v).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`);
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');

const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-small text-muted-foreground">{children}</span>;

export function ApiPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ res: Resource[]; ukeys: UnitApiKey[]; aq: ApiQuarter[]; grants: ApiGrant[]; acc: UnitKeyAccess[]; ops: UnitKeyOp[]; beat: SyncHeartbeat[]; sync: ApiSync[] }>({
    res: ['resource'], ukeys: ['unit_api_key'], aq: ['api_quarter'], grants: ['api_grant'], acc: ['unit_key_access'], ops: ['unit_key_op'], beat: ['sync_heartbeat'], sync: ['api_sync'],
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
  // 每个研究单元还没办完的新建或删除 key（对账时执行）；调额度上限的另算，不挡这几个按钮
  const openOp = (id: string) => data.ops.find((o) => o.project_id === id && o.status === 'open' && o.op !== 'quota');
  const openQuota = (id: string) => data.ops.some((o) => o.project_id === id && o.status === 'open' && o.op === 'quota');
  const OP: Record<UnitKeyOp['op'], string> = { create: t('新建 key'), delete: t('删除 key'), quota: t('调额度上限') };
  const sync = data.sync[0];   // 没有「保存和更换密钥」权限的读到空
  const bot = sync?.mode === 'on' ? undefined : data.beat.find((b) => b.name === 'apikey');   // 正则自己对账时看「自动对账」一栏，不再看外部程序的回音

  // 直接加 API 额度：不经名义币兑换，计入本季度已兑换和季度上限
  const quotaAct = (u: UnitApiKey): Act => ({
    label: t('保存'), title: t('直接加 API 额度：{project_name}', { project_name: u.project_name }),
    hint: t('这一笔不经名义币兑换，直接记在这个研究单元名下，计入本季度已兑换，受全中心季度上限约束（换满即止）。原因必填，负责人和财务岗会收到通知；下一次对账时把 key 的上限调上去。'),
    fields: [{ name: 'amount', label: t('加多少额度（{unit}）', { unit: u.api_unit ?? q?.unit ?? '元' }), required: true },
      { name: 'note', label: t('原因'), required: true }],
    run: (v) => rpc('grant_api_quota', { project: u.project_id, amount: v.amount, note: v.note }),
  });
  const newKeyAct = (u: UnitApiKey): Act => ({
    label: t('提交'), title: t('新建 key：{project_name}', { project_name: u.project_name }),
    hint: t('下一次对账时在 GreatRouter 上建好 key、设好上限，存进中台并通知名单内成员。通常十分钟内办好。'),
    fields: [{ name: 'note', label: t('说明（选填）'), required: false }],
    run: (v) => rpc('request_unit_key_op', { project: u.project_id, op: 'create', note: v.note || null }),
  });
  const delKeyAct = (u: UnitApiKey): Act => ({
    label: t('删除'), danger: true, title: t('删除 key：{project_name}', { project_name: u.project_name }),
    hint: t('中台存的 key 立即清掉，名单内成员取不到；下一次对账时在 GreatRouter 上停用这个 key。删除同时暂停这个单元的对账，不会自动重建；要恢复点「恢复对账」。'),
    fields: [{ name: 'note', label: t('原因'), required: true }],
    run: (v) => rpc('request_unit_key_op', { project: u.project_id, op: 'delete', note: v.note }),
  });
  const cancelOpAct = (o: UnitKeyOp): Act => ({
    label: t('撤回'), danger: true, title: t('撤回 key 操作：{project_name}', { project_name: o.project_name }),
    hint: t('撤回后不再执行这项操作。撤回「删除 key」不会恢复对账，中台里这个单元的 key 仍然没有；要重建请在上面点「恢复对账」。'),
    fields: [],
    run: () => rpc('cancel_unit_key_op', { id: o.id }),
  });
  const resumeAct = (u: UnitApiKey): Act => ({
    label: t('恢复'), title: t('恢复对账：{project_name}', { project_name: u.project_name }),
    hint: t('恢复后，有额度、没 key 的，下一轮对账时自动建 key 并通知名单内成员。'),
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

  const keyActs = (u: UnitApiKey) => { const op = openOp(u.project_id), on = (a: Act) => () => setAct(a); return [
    u.can_get && u.has_key && { label: t('显示 key'), onClick: () => setView(u) },
    keyMgr && !u.paused && !op && { label: u.has_key ? t('更换') : t('保存'), onClick: on(keyAct(u)) },
    keyMgr && !u.paused && !op && !u.has_key && num(u.api_quota) > 0 && { label: t('新建 key'), onClick: on(newKeyAct(u)) },
    keyMgr && !op && u.has_key && { label: t('删除 key'), onClick: on(delKeyAct(u)) },
    keyMgr && u.paused && !op && { label: t('恢复对账'), onClick: on(resumeAct(u)) },
    grant && { label: t('加额度'), onClick: on(quotaAct(u)) }]; };

  return (
    <>
      <div data-pane-lead="" className="space-y-4">
        <p className="max-w-prose text-sub text-muted-foreground">{t('研究单元用名义币换得的 API 额度记在这个研究单元的 key 上，名单内成员在研究单元页取用。这里看本季度能兑多少、各单元换了多少、key 是否对得上，并处理更换 key。')}</p>
        {q ? <Stats items={[
          { label: t('本季度可兑换'), value: qty(q.cap, q.unit), sub: q.resource_name ?? t('按 key 所在资源折算') },
          { label: t('已兑换'), value: qty(q.bought, q.unit), sub: t('全中心各单位合计') },
          { label: t('剩余可兑'), value: qty(q.room, q.unit), sub: t('换满即止') },
          { label: t('有 key 的研究单元'), value: `${withKey.length} / ${units.length}`, sub: needKey.length > 0 ? t('{0} 个换了额度还没 key', { 0: needKey.length }) : t('都已有 key') }]} />
          : <Note>{t('本季度还没有公布可兑换的 API 额度，兑换比例由财务岗在「代币」页设置。')}</Note>}
      </div>

      {needKey.length > 0 && <Note>{t('这些研究单元换了额度但还没有保存 key：')}{needKey.map((u) => u.project_code).join(t('、'))}。{t('下一次对账时按兑换建好并通知名单内成员；还没好的，可在下表逐条保存。')}</Note>}
      {rotate.length > 0 && <Note>{t('这些研究单元有成员移出名单，key 需要更换：')}{rotate.map((u) => `${u.project_name}（${u.rotate_who ?? t('名单变动')}，${u.rotate_since ? day(u.rotate_since) : ''}）`).join(t('、'))}{t('。在服务商处作废旧 key 后在下方保存新的。')}</Note>}

      <Pane title={t('额度台账')} note={t('按服务商账户')}>
        {apis.length === 0 ? <Empty>{t('还没有登记接口额度。')}</Empty> : <PlainTable label={t('额度台账')} rows={apis} id={(r) => r.id} cols={[
          { label: t('资源'), cell: (r) => <><a href={`#/res/${r.id}`} className="hover:text-brand hover:underline">{r.name}</a>{[r.provider, r.model, r.unit].some(Boolean) && <Sub>{[r.provider, r.model, r.unit].filter(Boolean).join(' · ')}</Sub>}{r.unit_granted != null && <Sub>{t('研究单元 key 用')}</Sub>}</> },
          { label: t('总配额'), r: true, cell: (r) => <>{qty(r.total, r.unit)}{r.fx_rate && <Sub>{t('汇率 {0}', { 0: r.fx_rate })}</Sub>}</> },
          { label: t('已分发'), r: true, cell: (r) => qty(r.allocated, r.unit) },
          { label: t('余额'), r: true, cell: (r) => (r.balance != null ? <>{qty(r.balance, r.unit)}{r.balance_on && <Sub>{day(r.balance_on)}</Sub>}</> : '—') },
          { label: t('状态'), nw: true, cell: (r) => (r.active ? <Status tone="done">{t('在用')}</Status> : <Status tone="off">{t('已停用')}</Status>) }]} />}
        <Foot>{t('总配额是可以分配给研究单元的量，余额是服务商账户里剩下的钱，对账时每天从平台上取一次，下面的日期是取的那天；还没接上时可在「资产盘点」里手工填。入库、改配额和盘点在「资产盘点」。')}</Foot>
      </Pane>

      <Pane title={t('研究单元的 key')} note={t('{0} 个单位有 key', { 0: withKey.length })}>
        {units.length === 0 ? <Empty>{t('还没有研究单元换得 API 额度。')}</Empty> : <PlainTable label={t('研究单元的 key')} rows={units} id={(u) => u.project_id} cols={[
          { label: t('研究单元'), wide: true, cell: (u) => <><a href={unitHref(u.project_id)} className="hover:text-brand hover:underline">{u.project_name}</a><Sub>{[u.project_code, u.owner_name].filter(Boolean).join(' · ')}</Sub></> },
          { label: t('累计额度'), r: true, cell: (u) => qty(u.api_quota, u.api_unit) },
          { label: t('最近兑换'), cell: (u) => <When v={u.last_bought_at} /> },
          { label: t('Key'), nw: true, cell: (u) => (u.has_key ? <code>{u.key_hint ?? '…'}</code> : <Status tone="wait">{t('未保存')}</Status>) },
          { label: t('保存于'), cell: (u) => <When v={u.key_set_at} /> },
          { label: t('需更换'), cell: (u) => (u.rotate_since ? `${u.rotate_who ?? t('名单变动')} · ${day(u.rotate_since)}` : '—') },
          { label: '', act: true, cell: (u) => <>
            {openOp(u.project_id) && <Status tone="wait">{openOp(u.project_id)!.op === 'create' ? t('等待新建 key') : t('等待停用 key')}</Status>}
            {openQuota(u.project_id) && <Status tone="wait">{t('等待调额度')}</Status>}
            {u.paused && <Status tone="alert">{t('对账已暂停')}</Status>}
            <Acts max={2} menu={t('更多')} items={keyActs(u)} /></> }]} />}
        <Foot>{t('额度计入研究单元的 key，名单内成员在研究单元页取用，每次取用都有记录。移出名单后不能再取用，须更换 key 让旧 key 作废。')}</Foot>
      </Pane>

      {sync && <ApiSyncPane s={sync} onDone={reload} />}

      <Pane title={t('最近的 key 操作')} note={t('{0} 条', { 0: data.ops.length })}>
        {bot && (bot.stale ? <Note tone="bad" className="mb-3">{t('红皇后最近一次回音：{0}{1}', { 0: at(bot.last_at), 1: t('（已失联，请检查对账机器人）') })}</Note> : <p className="mb-3 px-1 text-small text-muted-foreground">{t('红皇后最近一次回音：{0}{1}', { 0: at(bot.last_at), 1: '' })}</p>)}
        {data.ops.length === 0 ? <Empty>{t('还没有新建或删除 key 的操作。')}</Empty> : <PlainTable label={t('最近的 key 操作')} id={(o) => o.id} rows={[...data.ops].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 12)} cols={[
          { label: t('研究单元'), wide: true, cell: (o) => <>{o.project_name}<Sub>{o.project_code}</Sub></> }, { label: t('提交于'), cell: (o) => at(o.created_at) },
          { label: t('操作'), cell: (o) => <>{OP[o.op] ?? o.op}{(o.key_id ?? o.current_key_id) && <Sub>{o.key_id ?? o.current_key_id}</Sub>}{o.op === 'quota' && o.api_quota != null && <Sub>{t('调到 {0}', { 0: qty(o.api_quota ?? null, o.api_unit ?? null) })}</Sub>}</> },
          { label: t('状态'), nw: true, cell: (o) => (o.status === 'done' ? <Status tone="done">{t('已办结')}</Status> : o.status === 'open' ? <Status tone="wait">{t('待执行')}</Status> : o.status === 'failed' ? <Status tone="alert">{t('失败')}</Status> : <Status tone="off">{t('已撤回')}</Status>) },
          { label: t('经办'), nw: true, cell: (o) => o.created_by_name ?? '—' }, { label: t('结果'), cell: (o) => o.result ?? o.note ?? '—' },
          keyMgr && { label: '', act: true, cell: (o) => o.status === 'open' && <Button size="sm" onClick={() => setAct(cancelOpAct(o))}>{t('撤回')}</Button> }]} />}
        <Foot>{t('新建、调额度上限和停用 key 都在对账时按平台上的 key 编号办理，这里看进度和结果。研究单元用名义币或实际币换得额度后，中台自动登记「新建 key」或「调额度上限」；没办成的会提醒资源岗。删除后这个单元的对账暂停，不会自动重建；恢复要在上面的表里点「恢复对账」。')}</Foot>
      </Pane>

      <Pane title={t('本季度兑换')} note={t('{0} 笔', { 0: grants.length })}>
        {grants.length === 0 ? <Empty>{t('本季度还没有研究单元换 API 额度。')}</Empty> : <PlainTable label={t('本季度兑换')} rows={grants} page={30} id={(g) => String(g.id)} cols={[
          { label: t('研究单元'), wide: true, cell: (g) => <>{g.project_name}<Sub>{g.project_code}</Sub></> }, { label: t('时间'), nw: true, cell: (g) => at(g.bought_at) },
          { label: t('额度'), r: true, cell: (g) => qty(g.quota, g.unit) }, { label: t('扣名义币'), r: true, cell: (g) => qty(g.coins, null) },
          { label: t('计价单位'), cell: (g) => <>{g.resource_name}{g.fx_rate ? t('（汇率 {0}）', { 0: g.fx_rate }) : ''}</> }, { label: t('经手'), nw: true, cell: (g) => g.bought_by_name ?? '—' }]} />}
        <Foot>{t('研究单元负责人按标价用研究单元账上的名义币换额度，换得的额度记在这个研究单元的 key 上。')}</Foot>
      </Pane>

      <Pane title={t('key 的取用记录')}>
        {acc.length === 0 ? <Empty>{t('没有可查看的取用记录。')}</Empty> : <PlainTable label={t('key 的取用记录')} rows={acc} id={(x) => String(x.id)} cols={[
          { label: t('研究单元'), wide: true, cell: (x) => unitName(x.project_id) }, { label: t('取用人'), nw: true, cell: (x) => x.user_name ?? '—' }, { label: t('时间'), nw: true, cell: (x) => at(x.at) }]} />}
        <Foot>{t('名单内成员每取用一次记一条。资源岗只能看到有审计权限的范围内（secret.audit）的记录；本单元负责人在研究单元页看到的是本单元的。')}</Foot>
      </Pane>

      <LlmUsageCard me={me} apis={apis} />

      {view && <SecretDialog kind="unit" id={view.project_id} title={t('密钥：{name}', { name: view.project_name })} onClose={() => { setView(null); reload(); }} />}
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </>
  );
}
