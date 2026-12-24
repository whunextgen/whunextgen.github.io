// 库 › 申领：左边是等你办的、最近分发的、名下在用的和自己的申领，右边是选中那一项走到哪一步。地址 /resource/<申领或在用的一项>。
// 主操作随状态变（分发、批准、同意），驳回、撤回在标题右边；「申领」分接口额度和资产，选不了的写明原因。办理规则同 pages/Resource.tsx（resourceReqActs、poolActs）。
import { useState, type ReactNode } from 'react';
import { useViews, type Allocation, type LinePick, type Me, type Project, type ProjectTag, type Resource, type ResourcePick, type ResourcePlan, type ResourceRequest } from '../../api';
import { KIND, RES_REQ, SecretDialog, poolActs, qty, resourceReqActs } from '../../pages/Resource';
import { Legacy } from '@/components/legacy';
import { DEVICE_OFF, can, day, num } from '../../ui';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Loading } from '../kit';
import { Group, GroupHead, GroupRow } from '../group';
import { Blank, Btn, Facts, MenuButton } from '../split';
import { Acts, Bar, ListGroup, ListRow, ObjTitle, PrimaryBtn, RunAct, Split, Timeline, md, useFinBar, type FinAct } from './kit';

const OPEN = ['pending', 'reviewed', 'approved'];

export function FinLibrary({ me, arg = '' }: { me: Me; arg?: string }) {
  const mobile = useIsMobile();
  const manager = can(me, 'read.resource');
  const { data, error, reload } = useViews<{ allocs: Allocation[]; plans: ResourcePlan[]; reqs: ResourceRequest[]; projects: Project[]; tags: ProjectTag[]; lines: LinePick[]; picks: ResourcePick[]; resources: Resource[] }>({
    allocs: ['allocation'], plans: ['resource_plan'], reqs: ['resource_request'], projects: ['project'], tags: ['project_tag'], lines: ['line_pick'], picks: ['resource_pick'], resources: ['resource'],
  });
  const [key, setKey] = useState<Allocation | null>(null);
  const [act, setAct] = useState<FinAct | null>(null);
  const reqs = data?.reqs ?? [];
  const mineReqs = reqs.filter((r) => r.requested_by === me.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  // 研究单元负责人：本人负责研究单元的成员申领，待批示
  const toReview = reqs.filter((r) => r.status === 'pending' && r.my_project && r.requested_by !== me.id && !manager);
  // 管的人：等自己批准、分发的；等研究单元负责人批示的；最近分发的
  const waitMe = manager ? reqs.filter((r) => r.status === 'approved' || r.status === 'reviewed').sort((a, b) => a.status.localeCompare(b.status) || a.created_at.localeCompare(b.created_at)) : toReview;
  const waitUnit = manager ? reqs.filter((r) => r.status === 'pending') : [];
  const recent = manager ? reqs.filter((r) => r.status === 'fulfilled').sort((a, b) => (b.fulfilled_at ?? '').localeCompare(a.fulfilled_at ?? '')).slice(0, 12) : [];
  const live = (data?.resources ?? []).filter((r) => r.active);
  const held = (data?.allocs ?? []).filter((a) => a.user_id === me.id && a.current), own = held.find((a) => a.id === arg);
  const picked = reqs.find((r) => r.id === arg);
  const cur = picked ?? (mobile || own ? undefined : (manager ? [...waitMe, ...waitUnit, ...recent] : [...toReview, ...(held.length ? [] : mineReqs)])[0]);
  const R = data ? resourceReqActs(me, data) : null;
  const P = data ? poolActs(live) : null;
  // 选中这一项时本人能办的：主操作一个，驳回在旁边
  const actsOf = (r: ResourceRequest): { main?: FinAct; back?: FinAct; label?: string } => {
    if (!R || !P) return {};
    if (manager && r.status === 'approved') return { main: P.fulfil(r), back: P.reject(r), label: t('分发') };
    if (manager && (r.status === 'reviewed' || r.status === 'pending')) return { main: P.approve(r), back: P.reject(r), label: t('批准') };
    if (r.status === 'pending' && r.my_project && r.requested_by !== me.id) return { main: R.decide(r, 'review'), back: R.decide(r, 'reject'), label: t('同意') };
    if (r.requested_by === me.id && OPEN.includes(r.status)) return { back: R.decide(r, 'withdraw') };
    return {};
  };
  const sa = cur ? actsOf(cur) : {};
  const status = !data ? undefined : manager ? t('{0} 项在用 · {1} 项等你', { 0: live.length, 1: waitMe.length }) : t('{0} 项在用 · {1} 项在途', { 0: held.length, 1: mineReqs.filter((r) => OPEN.includes(r.status)).length });
  const canApi = !!R && R.lineOpts('api').length > 0, canAsset = !!R && R.lineOpts('asset').length > 0;
  const asks = R ? [{ label: t('接口额度'), sub: canApi ? undefined : R.none('api'), disabled: !canApi, onClick: () => setAct(R.reqAct('api')) }, { label: t('资产'), sub: canAsset ? undefined : R.none('asset'), disabled: !canAsset, onClick: () => setAct(R.reqAct('asset')) }] : [];
  // 主操作随选中的那一项变；没有要办的，就是「申领」：两种都能申领时在左边列表上方选
  const first = canApi ? asks[0] : canAsset ? asks[1] : undefined;
  useFinBar({ status, primary: sa.main ? <PrimaryBtn onClick={() => setAct(sa.main!)}>{sa.label}</PrimaryBtn> : first && !(canApi && canAsset) ? <PrimaryBtn onClick={first.onClick}>{t('申领')}</PrimaryBtn> : undefined }, [status, cur?.id, cur?.status, !!sa.main, canApi, canAsset]);
  if (!data || !R) return <Loading error={error} />;

  const what = (r: ResourceRequest) => `${r.resource_name ?? KIND[r.kind]} ${r.kind === 'asset' ? `× ${num(r.amount)}` : qty(r.amount, r.unit)}`;
  const verb = (r: ResourceRequest) => (r.status === 'approved' ? t('分发') : r.status === 'reviewed' ? t('批准') : r.status === 'pending' ? t('批示') : '');
  const href = (id: string) => `#/resource/${id}`;
  const row = (r: ResourceRequest, right?: string) => <ListRow key={r.id} title={what(r)} sub={[r.requester_name, r.project_name].filter(Boolean).join(' · ')} value={right} valueSub={md(r.fulfilled_at ?? r.decided_at ?? r.created_at)} selected={cur?.id === r.id} href={href(r.id)} />;
  const used = (a: Allocation) => (a.kind === 'api' && a.quota != null ? `${a.used != null ? qty(a.used, null) : '—'} / ${qty(a.quota, a.unit)}` : qty(a.quota, a.unit));
  const one = own ?? (cur ? undefined : mobile ? undefined : held[0]);
  const ask = asks.some((a) => !a.disabled) && (manager || (canApi && canAsset)) ? <div className="mb-3 px-1"><MenuButton label={t('申领')} acts={asks} /></div> : null;
  const list = <>
    {ask}
    {manager && waitMe.length === 0 && <p className="mb-3 px-2.5 text-sub text-muted-foreground">{t('没有等你办的申领。')}</p>}
    {waitMe.length > 0 && <ListGroup title={t('等你 {0}', { 0: waitMe.length })}>{waitMe.map((r) => row(r, verb(r)))}</ListGroup>}
    {waitUnit.length > 0 && <ListGroup title={t('等研究单元负责人批示 {0}', { 0: waitUnit.length })}>{waitUnit.map((r) => row(r))}</ListGroup>}
    {recent.length > 0 && <ListGroup title={t('最近分发')}>{recent.map((r) => row(r))}</ListGroup>}
    {held.length > 0 && <ListGroup title={t('在用')}>{held.map((a) => <ListRow key={a.id} title={a.resource_name} sub={[KIND[a.kind], a.device_off === 'online' && t('要归还')].filter(Boolean).join(' · ')} value={used(a)} selected={one?.id === a.id} href={href(a.id)}>
      {a.kind === 'api' && a.quota != null && <Bar value={num(a.used ?? 0)} max={num(a.quota)} className="mt-1.5" label={t('已用占额度')} />}</ListRow>)}</ListGroup>}
    {mineReqs.length > 0 && <ListGroup title={t('我的申领')}>{mineReqs.map((r) => <ListRow key={r.id} title={what(r)} sub={RES_REQ[r.status][0]} valueSub={md(r.fulfilled_at ?? r.created_at)} selected={cur?.id === r.id} dim={!OPEN.includes(r.status)} href={href(r.id)} />)}</ListGroup>}
  </>;
  const back = { label: t('库'), href: '#/resource' }, rest = [...R.own, ...R.pub];
  const detail = cur ? <ResDetail r={cur} resources={data.resources} actions={sa.back && <Acts items={[{ label: sa.back.label, onClick: () => setAct(sa.back!) }]} />} />
    : one ? <>
      <ObjTitle title={one.resource_name} back={back} sub={KIND[one.kind]} actions={one.has_secret ? <Btn onClick={() => setKey(one)}>{t('查看密钥')}</Btn> : undefined} />
      <Facts rows={[[one.kind === 'api' ? t('已用 / 额度') : t('数量'), used(one)], [t('用量日期'), one.used_on && day(one.used_on)], [t('密钥'), one.kind === 'api' && (one.has_secret ? one.secret_hint ?? t('已保存') : t('尚未发放'))],
        [t('编号'), one.asset_no ?? one.ref], [t('存放'), one.location], [t('起始'), day(one.from_date)], [one.kind === 'asset' ? t('归还') : t('到期'), one.device_off === 'online' ? t('你现在只在线上，这样设备要归还') : one.to_date ? day(one.to_date) : one.public_device ? t('用完或不再线下时归还') : one.kind === 'asset' ? t('单元结项时归还') : t('长期')], [t('备注'), one.note]]} />
    </> : <Blank action={first ? <Btn onClick={first.onClick}>{t('申领')}</Btn> : <Btn href="#/research">{t('看研究单元')}</Btn>}>{first ? t('名下还没有资源，也没有申领。') : R.none('api') || t('名下还没有资源，也没有申领。')}</Blank>;
  return (
    <div className="pb-8">
      <Split open={!!picked || !!own} list={mobile && !waitMe.length && !held.length && !mineReqs.length && !manager ? detail : list} detail={<>{detail}
        {rest.length > 0 && !manager && <><GroupHead>{t('本年度可申领')}</GroupHead><Group>{rest.map((p) => <GroupRow key={p.id}><span className="min-w-0 flex-1"><span className="block">{p.resource_name}</span><span className="block text-small text-muted-foreground">{[p.project_code, p.purpose].filter(Boolean).join(' · ')}</span></span>
          <span className="shrink-0 tabular-nums">{p.project_kind === 'public' && !R.eligible ? DEVICE_OFF[me.device_state ?? 'blank'] ?? '—' : R.rest(p) > 0 ? t('剩 {0}', { 0: qty(R.rest(p), p.unit) }) : t('已用完')}</span></GroupRow>)}</Group>{R.pub.length > 0 && !R.eligible && <p className="mt-2 px-1 text-small text-muted-foreground">{R.cannot}</p>}</>}</>} />
      {key && <Legacy><SecretDialog kind="allocation" id={key.id} title={t('密钥：{resource_name}', { resource_name: key.resource_name })} onClose={() => { setKey(null); reload(); }} /></Legacy>}
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// 一项申领的详情：要点和五步（申领 → 批示 → 批准 → 分发 → 使用与盘点）
function ResDetail({ r, resources, actions }: { r: ResourceRequest; resources: Resource[]; actions?: ReactNode }) {
  const res = resources.find((x) => x.id === r.resource_id);
  const left = res && res.total != null ? num(res.total) - num(res.allocated) : null;
  const dead = r.status === 'rejected' || r.status === 'withdrawn';
  const now = r.status === 'pending' ? 2 : r.status === 'reviewed' ? 3 : r.status === 'approved' ? 4 : r.status === 'fulfilled' ? 5 : 0;
  const st = (i: number): 'done' | 'now' | 'todo' => (dead ? (i === 1 ? 'done' : 'todo') : i < now ? 'done' : i === now ? 'now' : 'todo');
  const items = [
    { label: t('{0}申领', { 0: r.requester_name }), at: md(r.created_at) },
    { label: r.reviewed_by_name ? t('研究单元负责人{0}批示', { 0: r.reviewed_by_name }) : t('研究单元负责人批示'), at: r.reviewed_at ? md(r.reviewed_at) : undefined },
    { label: r.decided_by_name && r.status !== 'rejected' ? t('{0}批准', { 0: r.decided_by_name }) : t('批准'), at: r.decided_at && r.status !== 'rejected' ? md(r.decided_at) : undefined },
    { label: t('分发'), at: r.fulfilled_at ? md(r.fulfilled_at) : undefined },
    { label: t('使用与盘点') },
  ].map((x, i) => ({ ...x, state: st(i + 1), at: x.at ?? (st(i + 1) === 'now' ? t('现在') : undefined) }));
  return (
    <div>
      <ObjTitle title={`${r.resource_name ?? KIND[r.kind]} ${r.kind === 'asset' ? `× ${num(r.amount)}` : qty(r.amount, r.unit)}`} back={{ label: t('库'), href: '#/resource' }} actions={actions}
        sub={[RES_REQ[r.status][0], dead && r.decide_note, r.urgent && t('加急'), r.priority && t('出资研究单元成员优先')].filter(Boolean).join(' · ')} />
      <Facts className="mb-5" rows={[
        [t('申领人'), [r.requester_name, r.device_off && t('今天不能领公共设备：{0}', { 0: DEVICE_OFF[r.device_off] })].filter(Boolean).join('\n')], [t('研究单元'), [r.project_code, r.project_name].filter(Boolean).join(' ')], [t('用途'), [r.purpose, r.usage_note].filter(Boolean).join('\n')],
        [t('预算行'), <>{r.line_purpose ?? '—'}<span className="block text-small text-muted-foreground">{t('计划 {0}', { 0: r.plan_qty == null ? t('未编') : qty(r.plan_qty, r.unit) })}{num(r.plan_add) > 0 && ['pending', 'reviewed'].includes(r.status) && t('；批准时追加 {0}', { 0: qty(r.plan_add ?? null, r.unit) })}</span></>],
        [t('批准'), r.approved_amount != null && qty(r.approved_amount, r.unit)], [t('库存'), left != null && qty(left, res!.unit)],
        [t('归还'), r.kind === 'asset' && t('公共设备不再线下或离开中心时归还，课题的设备单元结项时归还')], [t('使用月份'), r.kind !== 'asset' && r.period?.slice(0, 7)]]} />
      {!dead && <Timeline className="px-1" items={items} />}
    </div>
  );
}
