// 库 › 申领（改版第三块，12-16）：申领的流水。管资源的人（财务岗、有 read.resource 的）处理等自己的那一项；研究单元负责人批示；成员看在用的和申领到哪了。
// 资源汇总（/s-res）撤掉：大数进工具栏的状态行，「按类别」进详情右侧两行，待办就是列表顶上的「等你」（D5：不再有墨色比例条）。
// 不用黄底小标签和绿色「已分发」「在用」：改成分组标题和灰字（D1）。
// 主操作随状态变（分发、批准、同意），驳回在旁边的按钮组，要确认；成员是「申领」（接口额度或资产）。办理规则同 pages/Resource.tsx（resourceReqActs、poolActs）。
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useViews, type Allocation, type LinePick, type Me, type Project, type ProjectTag, type Resource, type ResourcePick, type ResourcePlan, type ResourceRequest } from '../../api';
import { KIND, RES_REQ, poolActs, qty, resourceReqActs } from '../../pages/Resource';
import { can, day, num } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useIsMobile } from '@/hooks/use-mobile';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Empty, Loading, SwipeRow } from '../kit';
import { Group, GroupHead, GroupNone, GroupRow } from '../group';
import { Bar, BarBtn, DetailHead, Facts, Foot, Head, ListGroup, ListRow, MoreMenu, PrimaryBtn, RunAct, Split, Timeline, md, useFinBar, type FinAct } from './kit';

const OPEN = ['pending', 'reviewed', 'approved'];

export function FinLibrary({ me, start = '' }: { me: Me; start?: string }) {
  const mobile = useIsMobile();
  const manager = can(me, 'read.resource');
  const { data, error, reload } = useViews<{ allocs: Allocation[]; plans: ResourcePlan[]; reqs: ResourceRequest[]; projects: Project[]; tags: ProjectTag[]; lines: LinePick[]; picks: ResourcePick[]; resources: Resource[] }>({
    allocs: ['allocation'], plans: ['resource_plan'], reqs: ['resource_request'], projects: ['project'], tags: ['project_tag'], lines: ['line_pick'], picks: ['resource_pick'], resources: ['resource'],
  });
  const [sel, setSel] = useState<string | null>(/^[0-9a-f-]{36}$/.test(start) ? start : null);
  const [act, setAct] = useState<FinAct | null>(null);
  const reqs = data?.reqs ?? [];
  const mineReqs = reqs.filter((r) => r.requested_by === me.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  // 研究单元负责人：本人负责研究单元的成员申领，待批示
  const toReview = reqs.filter((r) => r.status === 'pending' && r.my_project && r.requested_by !== me.id && !manager);
  // 管的人：等自己批准、分发的；等研究单元负责人批示的；最近分发的
  const waitMe = manager ? reqs.filter((r) => r.status === 'approved' || r.status === 'reviewed').sort((a, b) => a.status.localeCompare(b.status) || a.created_at.localeCompare(b.created_at)) : toReview;
  const waitUnit = manager ? reqs.filter((r) => r.status === 'pending') : [];
  const recent = manager ? reqs.filter((r) => r.status === 'fulfilled').sort((a, b) => (b.fulfilled_at ?? '').localeCompare(a.fulfilled_at ?? '')).slice(0, 6) : [];
  const live = (data?.resources ?? []).filter((r) => r.active);
  const cur = reqs.find((r) => r.id === sel) ?? (mobile || !manager ? undefined : [...waitMe, ...waitUnit, ...recent][0]);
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
  const mine = (data?.allocs ?? []).filter((a) => a.user_id === me.id && a.current);
  const status = !data ? undefined : manager ? t('{0} 项在用 · {1} 项等你', { 0: live.length, 1: waitMe.length }) : t('{0} 项在用 · {1} 项在途', { 0: mine.length, 1: mineReqs.filter((r) => OPEN.includes(r.status)).length });
  const canApi = !!R && R.lineOpts('api').length > 0, canAsset = !!R && R.lineOpts('asset').length > 0;
  const askBtn = R && (canApi || canAsset) ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button data-primary-action="" className={mobile ? 'h-11 rounded-full px-4 text-body' : 'h-8 rounded-full px-4'}>{t('申领')}</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!canApi} onSelect={() => setAct(R.reqAct('api'))}>{t('接口额度')}</DropdownMenuItem>
        <DropdownMenuItem disabled={!canAsset} onSelect={() => setAct(R.reqAct('asset'))}>{t('资产')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : undefined;
  useFinBar({
    status,
    actions: sa.back || manager ? <>{sa.back && <BarBtn onClick={() => setAct(sa.back!)}>{sa.back.label}</BarBtn>}
      {manager && <MoreMenu items={[{ label: t('调配'), onClick: () => go('/resource/pool') }, { label: t('盘点'), onClick: () => go('/resource/stock') }]} />}</> : undefined,
    primary: sa.main ? <PrimaryBtn onClick={() => setAct(sa.main!)}>{sa.label}</PrimaryBtn> : askBtn,
  }, [status, cur?.id, cur?.status, !!sa.main, !!sa.back, canApi, canAsset, manager]);
  if (!data || !R) return <Loading error={error} />;

  const what = (r: ResourceRequest) => `${r.resource_name ?? KIND[r.kind]} ${r.kind === 'asset' ? `× ${num(r.amount)}` : qty(r.amount, r.unit)}`;
  const verb = (r: ResourceRequest) => (r.status === 'approved' ? t('分发') : r.status === 'reviewed' ? t('批准') : r.status === 'pending' ? t('批示') : '');
  const row = (r: ResourceRequest, right?: string) => {
    const el = <ListRow key={r.id} title={what(r)} sub={[r.requester_name, r.project_name].filter(Boolean).join(' · ')} value={right} valueSub={md(r.fulfilled_at ?? r.decided_at ?? r.created_at)}
      selected={cur?.id === r.id} onClick={() => setSel(r.id)} />;
    const a = mobile && manager ? actsOf(r) : {};
    const sw = [...(a.back ? [{ label: a.back.label, onClick: () => setAct(a.back!) }] : []), ...(a.main ? [{ label: a.label!, onClick: () => setAct(a.main!), primary: true }] : [])];
    return sw.length ? <SwipeRow key={r.id} actions={sw}>{el}</SwipeRow> : el;
  };

  // ---------- 成员（含研究单元负责人）：在用、我的申领 ----------
  if (!manager) {
    const body = (
      <div className="pb-6">
        {toReview.length > 0 && <>
          <GroupHead right={toReview.length}>{t('等你批示')}</GroupHead>
          <ListGroup>{toReview.map((r) => row(r, t('批示')))}</ListGroup>
        </>}
        <GroupHead>{t('在用')}</GroupHead>
        <Group>
          {mine.length === 0 ? <GroupNone>{t('名下暂无资源。需要接口额度或设备，点「申领」。')}</GroupNone> : mine.map((a) => (
            <GroupRow key={a.id} className="block py-2.5">
              <div className="flex items-baseline gap-3"><span className="min-w-0 flex-1 truncate">{a.resource_name}</span>
                <span className="shrink-0 tabular-nums">{a.kind === 'api' && a.quota != null ? `${a.used != null ? qty(a.used, null) : '—'} / ${qty(a.quota, a.unit)}` : a.kind === 'asset' ? qty(a.quota, a.unit) : ''}</span></div>
              {a.kind === 'api' && a.quota != null && <Bar value={num(a.used ?? 0)} max={num(a.quota)} className="mt-1.5" label={t('已用占额度')} />}
              <div className="mt-1 text-small text-muted-foreground">{a.kind === 'asset' ? [a.asset_no, a.location, a.to_date ? t('{0} 归还', { 0: day(a.to_date) }) : t('单元结项时归还')].filter(Boolean).join(' · ')
                : [a.secret_hint ? t('key 尾号 {0}', { 0: a.secret_hint }) : '', a.to_date ? t('{0} 到期', { 0: md(a.to_date) }) : ''].filter(Boolean).join(' · ')}</div>
            </GroupRow>))}
        </Group>
        <GroupHead>{t('我的申领')}</GroupHead>
        <Group>
          {mineReqs.length === 0 ? <GroupNone>{t('还没有申领。')}</GroupNone> : mineReqs.slice(0, 12).map((r) => (
            <GroupRow key={r.id} className={OPEN.includes(r.status) ? '' : 'text-muted-foreground'} onClick={() => setSel(r.id)} role="button" tabIndex={0}>
              <span className="min-w-0 flex-1"><span className="block truncate">{what(r)}</span><span className="block text-small text-muted-foreground">{RES_REQ[r.status][0]} · {md(r.fulfilled_at ?? r.created_at)}</span></span>
              <ChevronRight className="size-4 shrink-0 text-[var(--zz-label-3)]" />
            </GroupRow>))}
        </Group>
        <Foot>{t('卡时和 API 额度用实际币换，在研究单元页「资源」段办，这里只看余量。')}</Foot>
        {sel && cur && <div className="mt-6"><ResDetail r={cur} resources={data.resources} onClose={() => setSel(null)} /></div>}
        <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
      </div>
    );
    return body;
  }

  // ---------- 管资源的人：等你、等研究单元负责人批示、最近分发 ----------
  const list = (
    <>
      <ListGroup title={t('等你 {0}', { 0: waitMe.length })}>{waitMe.length === 0 ? <Empty className="px-2.5">{t('没有等你办的申领。')}</Empty> : waitMe.map((r) => row(r, verb(r)))}</ListGroup>
      {waitUnit.length > 0 && <ListGroup title={t('等研究单元负责人批示 {0}', { 0: waitUnit.length })}>{waitUnit.map((r) => row(r, verb(r)))}</ListGroup>}
      {recent.length > 0 && <ListGroup title={t('最近分发')}>{recent.map((r) => row(r))}</ListGroup>}
    </>
  );
  const apis = live.filter((r) => r.kind === 'api').length, assets = live.filter((r) => r.kind === 'asset').length;
  const detail = (
    <div>
      {cur ? <ResDetail r={cur} resources={data.resources} /> : <Empty className="pt-10 text-center">{t('选一项看详情。')}</Empty>}
      <Head>{t('在用 · 按类别')}</Head>
      <Group className="max-w-xl">
        <GroupRow role="button" tabIndex={0} onClick={() => go('/resource/stock')} className="cursor-pointer hover:bg-[var(--zz-fill)]"><span className="flex-1">{t('接口额度')}</span><span className="text-muted-foreground">{t('{0} 项', { 0: apis })}</span><ChevronRight className="size-4 text-[var(--zz-label-3)]" /></GroupRow>
        <GroupRow role="button" tabIndex={0} onClick={() => go('/resource/stock')} className="cursor-pointer hover:bg-[var(--zz-fill)]"><span className="flex-1">{t('资产')}</span><span className="text-muted-foreground">{t('{0} 项', { 0: assets })}</span><ChevronRight className="size-4 text-[var(--zz-label-3)]" /></GroupRow>
      </Group>
      <Foot>{t('点进去是「盘点」栏。')}</Foot>
    </div>
  );
  return (
    <div className="pb-6">
      <Split list={list} detail={detail} open={!!sel && !!cur} onBack={() => setSel(null)} backLabel={t('库')} />
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// 一项申领的详情：要点和五步（申领 → 批示 → 批准 → 分发 → 使用与盘点）
function ResDetail({ r, resources, onClose }: { r: ResourceRequest; resources: Resource[]; onClose?: () => void }) {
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
      <DetailHead kind={t('申领 · {0}', { 0: KIND[r.kind] })} title={`${r.resource_name ?? KIND[r.kind]} ${r.kind === 'asset' ? `× ${num(r.amount)}` : qty(r.amount, r.unit)}`}
        sub={dead ? `${RES_REQ[r.status][0]}${r.decide_note ? t('：{0}', { 0: r.decide_note }) : ''}` : r.urgent ? t('加急') : undefined} />
      <Facts className="mb-5" rows={[
        [t('申领人'), r.requester_name],
        [t('研究单元'), [r.project_code, r.project_name].filter(Boolean).join(' ') || '—'],
        [t('用途'), r.purpose, r.usage_note ?? undefined],
        [t('预算行'), r.line_purpose ?? '—', r.plan_qty != null ? t('计划 {0}', { 0: qty(r.plan_qty, r.unit) }) : undefined],
        ...(r.approved_amount != null ? [[t('批准'), qty(r.approved_amount, r.unit)] as [string, string]] : []),
        ...(left != null ? [[t('库存'), qty(left, res!.unit)] as [string, string]] : []),
        ...(r.kind === 'asset' ? [[t('归还'), t('离开中心或单元结项时收回')] as [string, string]] : r.period ? [[t('使用月份'), r.period.slice(0, 7)] as [string, string]] : []),
      ]} />
      {!dead && <Timeline items={items} />}
      {onClose && <Button variant="ghost" size="sm" className="mt-3 text-brand" onClick={onClose}>{t('收起')}</Button>}
    </div>
  );
}
