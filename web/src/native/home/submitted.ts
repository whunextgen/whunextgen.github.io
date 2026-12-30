// 首页「我提交的」：本人交出去的申请各走到哪了，新的在前。只看进度，不是待办，不算进「等你」的件数。
// 都从现有的视图读，只留本人交的（看得到全部的人也只列自己的）；办完的留 30 天。
import type { PettyCash, Project, Req, ResourceRequest, UnitApply } from '../../api';
import { day, money, reqBadge } from '../../base';
import { t } from '../../i18n';
import { researchHref } from '../../nav';
import { unitHref } from '../../unitBasics';
import { at, regState, type ArrReg } from '../outcome/arrText';

export interface Sent { key: string; title: string; kind: string; state: string; on: string; done: boolean; href: string }
interface Dec { id: string; kind: string; ref_id: string; title: string; status: 'open' | 'approved' | 'returned' | 'withdrawn'; mine: boolean; created_at: string; decided_at: string | null }
const KEEP = 30 * 864e5;
const RES: Record<ResourceRequest['status'], string> = { pending: t('等课题负责人审'), reviewed: t('等中心批准'), approved: t('等交付'), fulfilled: t('已交付'), rejected: t('没有批准'), withdrawn: t('已撤回') };
const PETTY: Record<PettyCash['status'], string> = { pending: t('等审批'), approved: t('已领用，等核销'), settled: t('已核销'), rejected: t('没有批准'), withdrawn: t('已撤回') };
const DEC: Record<Dec['status'], string> = { open: t('等中心决定'), approved: t('已同意'), returned: t('已退回'), withdrawn: t('已撤回') };
export function mySubmitted(x: { me: { id: string; name: string }; regs: ArrReg[]; uapps: UnitApply[]; reqs: Req[]; petty: PettyCash[]; res: ResourceRequest[]; dec: Dec[]; projects: Pick<Project, 'id' | 'owner_id' | 'layer'>[] }, now = Date.now()): Sent[] {
  const recent = (v: string | null | undefined) => !!v && now - Date.parse(v) < KEEP, own = new Set(x.projects.filter((p) => p.owner_id === x.me.id).map((p) => p.id)), out: (Sent | false)[] = [];
  for (const r of x.regs) { const mine = r.project_id ? own.has(r.project_id) : r.created_by_name === x.me.name, done = r.project_id ? !r.stage || r.stage === 'review' : r.steps.state === 'done' || !['pending', 'approved', 'returned'].includes(r.status);
    out.push(mine && (r.live ? !done || recent(r.decided_at ?? r.created_at) : recent(r.created_at)) && { key: `reg:${r.id}`, title: t('投 {0}：{1}', { 0: r.pool_title, 1: r.title }), kind: t('投稿'), state: regState(r), on: r.created_at, done, href: r.project_id ? unitHref(r.project_id, 'outcome', `a-${r.id}`) : `#${at(r.id)}` }); }
  for (const u of x.uapps) out.push(u.mine && (u.proposed || recent(u.checked_at)) && { key: `unit:${u.id}`, title: t('立项：{0}', { 0: u.name }), kind: t('研究'), state: !u.proposed ? t('已同意') : u.return_note ? t('已退回，改好再提交') : u.parent_ok_at ? t('等中心决定') : t('等课题负责人同意'), on: u.applied_at, done: !u.proposed, href: u.proposed ? researchHref('apply', u.id) : unitHref(u.id) });
  for (const r of x.reqs) { const done = ['posted', 'rejected', 'released'].includes(r.status);
    out.push(r.requested_by === x.me.id && (!done || recent(r.posted_on ?? r.created_at)) && { key: `req:${r.id}`, title: `${r.title} ${money(r.amount)}`, kind: t('单据'), state: reqBadge(r)[0], on: r.created_at, done, href: `#/requests/${r.id}` }); }
  for (const p of x.petty) { const done = ['settled', 'rejected', 'withdrawn'].includes(p.status);
    out.push(p.requested_by === x.me.id && (!done || recent(p.decided_at ?? p.created_at)) && { key: `petty:${p.id}`, title: `${p.purpose} ${money(p.amount)}`, kind: t('备用金'), state: PETTY[p.status], on: p.created_at, done, href: `#/petty/${p.id}` }); }
  for (const r of x.res) { const done = ['fulfilled', 'rejected', 'withdrawn'].includes(r.status);
    out.push(r.requested_by === x.me.id && (!done || recent(r.fulfilled_at ?? r.decided_at ?? r.created_at)) && { key: `res:${r.id}`, title: r.resource_name ?? r.purpose, kind: t('资源'), state: RES[r.status], on: r.created_at, done, href: x.projects.some((p) => p.id === r.project_id && p.layer === 'paper') ? unitHref(r.project_id!, 'resource', `q-${r.id}`) : '#/resource' }); }
  // 研究单元申请和投稿申请上面已经列了，这里只列别的
  for (const d of x.dec) out.push(d.mine && !['unit', 'arr_register'].includes(d.kind) && (d.status === 'open' || recent(d.decided_at)) && { key: `dec:${d.id}`, title: d.title, kind: t('决定'), state: DEC[d.status], on: d.created_at, done: d.status !== 'open', href: `#/decide/${d.id}` });
  return out.filter((s): s is Sent => !!s).sort((a, b) => b.on.localeCompare(a.on));
}
export const sentSub = (s: Sent) => [s.kind, s.state, day(s.on).slice(5)].join(' · ');
