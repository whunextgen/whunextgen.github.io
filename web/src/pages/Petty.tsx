import { useState } from 'react';
import { useViews, type Me, type PettyCash, type Req, type ResourceRequest, type User } from '../api';
import { can, REQ, day, money, today } from '../base';
import { Empty, Loading, PageHeader, SectionHead, Segmented, Stats, Status, TableBox, toneOf } from '../native/kit';
import { NextIcon } from '../native/icons';
import { KIND, RES_REQ, qty } from './Resource';
import { t } from '../i18n';

const PETTY: Record<PettyCash['status'], [string, string]> = {
  pending: [t('待审批'), 'warn'], approved: [t('已领用，待核销'), 'pri'], settled: [t('已核销'), 'ok'], rejected: [t('已驳回'), ''], withdrawn: [t('已撤回'), ''],
};

const days = (from: string) => Math.max(0, Math.floor((Date.parse(today()) - Date.parse(day(from))) / 864e5));

// ---------- 审批跟踪：所有在途的事项放在一张表里，看每一笔现在等谁 ----------
interface Item { id: string; type: '支出申请' | '备用金' | '资源申请'; flag: string; title: string; sub: string; who: string; amount: string; at: string; wait: string; badge: [string, string]; href: string }
export function TrackPage({ me }: { me: Me }) {
  const staff = can(me, 'read.finance');
  // 资源管理员看得到全部资源申请，办理在资源调配页（#72）
  const resStaff = staff || can(me, 'read.resource');
  const { data, error } = useViews<{ reqs: Req[]; petty: PettyCash[]; res: ResourceRequest[]; users: User[]; open: TrackOpen[] }>({
    reqs: ['request'], petty: ['petty_cash'], res: ['resource_request'], users: ['users'], open: ['track_open'],
  });
  const [type, setType] = useState('');
  const [kind, setKind] = useState('');
  if (!data) return <Loading error={error} />;

  const name = new Map(data.users.map((u) => [u.id, u.name]));
  const WAIT: Record<string, string> = { pending: t('中心负责人批准'), committed: t('财务岗提交单据至学校'), at_school: t('学校入账'), returned: t('财务岗变更经费卡或释放') };
  const items: Item[] = [
    ...data.reqs.filter((r) => r.status in WAIT).map((r): Item => ({ id: r.id, type: '支出申请', flag: r.emergency ? t('紧急') : '', title: r.title, sub: r.code ?? '',
      who: r.requested_by === me.id ? t('我') : name.get(r.requested_by ?? '') ?? '—', amount: money(r.amount), at: r.created_at, wait: r.status === 'pending' && r.step ? { confirm: t('研究单元负责人确认'), director: t('中心负责人批准'), check: t('财务岗核对') }[r.step] ?? WAIT.pending : WAIT[r.status], badge: REQ[r.status], href: `#/requests/${r.status}` })),
    ...data.petty.filter((r) => r.status === 'pending' || r.status === 'approved').map((r): Item => ({ id: r.id, type: '备用金', flag: '', title: r.purpose, sub: '',
      who: r.requested_by === me.id ? t('我') : r.requester_name, amount: money(r.amount), at: r.created_at, wait: r.status === 'pending' ? t('中心负责人审批') : t('财务岗凭票核销'), badge: PETTY[r.status], href: '#/requests/petty' })),
    ...data.res.filter((r) => ['pending', 'reviewed', 'approved'].includes(r.status)).map((r): Item => ({ id: r.id, type: '资源申请', flag: r.urgent ? t('加急') : '', title: r.purpose,
      sub: `${r.resource_name ?? KIND[r.kind]}${r.project_code ? ` · ${r.project_code}` : ''}`, who: r.requested_by === me.id ? t('我') : r.requester_name, amount: qty(r.approved_amount ?? r.amount, r.unit), at: r.created_at,
      wait: { pending: t('研究单元负责人批示'), reviewed: t('财务岗批准'), approved: t('财务岗分发') }[r.status as 'pending'], badge: RES_REQ[r.status], href: resStaff ? '#/resource/pool' : '#/resource' })),
  ].sort((a, b) => Number(!!b.flag) - Number(!!a.flag) || a.at.localeCompare(b.at));
  const types = ['支出申请', '备用金', '资源申请'] as const;
  const shown = items.filter((i) => !type || i.type === type);
  const slow = items.filter((i) => days(i.at) > 7).length;
  // 其余在办的事（0510）：各线待办汇成，支出、备用金、资源申请上面已列，这里不重复
  const others = data.open.filter((o) => !['expense', 'petty_cash', 'resource_request'].includes(o.obj_kind));
  const tags = [...new Set(others.map((o) => o.tag))].sort((a, b) => a.localeCompare(b, 'zh'));
  const shownOthers = others.filter((o) => !kind || o.tag === kind);

  return (
    <>
      <PageHeader title={t('在途事项')} />
      <Stats className="mb-6" items={[
        { label: t('在途事项'), value: items.length, sub: types.map((tv) => `${t(tv)} ${items.filter((i) => i.type === tv).length}`).join(' · ') },
        { label: t('紧急、加急'), value: <span className={items.some((i) => i.flag) ? 'text-bad' : undefined}>{items.filter((i) => i.flag).length}</span>, sub: t('优先排列') },
        { label: t('等待超过 7 天'), value: slow, sub: t('自提交之日起计算') },
        { label: t('学校退回'), value: <span className={data.reqs.some((r) => r.status === 'returned') ? 'text-bad' : undefined}>{data.reqs.filter((r) => r.status === 'returned').length}</span>, sub: t('财务岗变更经费卡或释放') }]} />
      <section>
        <SectionHead note={t('各事项当前等待对象')}>{staff ? t('全部在途事项') : resStaff ? t('在途事项（资源申请为全部，其余为本人的）') : t('我的在途事项')}</SectionHead>
        <p className="mb-3 px-1 text-sub text-muted-foreground">{t('本页仅供查看，不办理业务：支出申请（含紧急支出）、备用金、资源申请中尚未办结的事项均列于此，按紧急程度和提交先后排序。需办理的，点击右侧链接进入对应页面。')}</p>
        <div className="mb-3 overflow-x-auto"><Segmented className="min-w-max [&>button]:flex-auto" label={t('类型')} value={type} onChange={setType} options={[['', `${t('全部')} ${items.length}`], ...types.map((tv): [string, string] => [tv, `${tv} ${items.filter((i) => i.type === tv).length}`])]} /></div>
        {shown.length === 0 ? <Empty>{t('暂无在途事项。')}</Empty> : (
          <TableBox>
            <thead><tr><th>{t('类型')}</th><th>{t('事项')}</th><th>{t('申请人')}</th><th className="r">{t('金额 / 数量')}</th><th>{t('提交日期')}</th><th className="r">{t('已等待')}</th><th>{t('状态')}</th><th>{t('当前等待')}</th><th /></tr></thead>
            <tbody>{shown.map((i) => (
              <tr key={i.type + i.id}><td>{i.type}{i.flag && <> <Status tone="alert">{i.flag}</Status></>}</td><td className="wrap">{i.title}{i.sub && <div className="mt-1 text-small text-muted-foreground">{i.sub}</div>}</td><td>{i.who}</td>
                <td className="r">{i.amount}</td><td>{day(i.at)}</td><td className={`r ${days(i.at) > 7 ? 'text-bad' : ''}`}>{days(i.at)} {t('天')}</td>
                <td><Status tone={toneOf(i.badge[1])}>{i.badge[0]}</Status></td><td>{i.wait}</td><td><a href={i.href}><span className="inline-flex items-center gap-1">{t('办理')}<NextIcon aria-hidden className="size-4 text-label-3" /></span></a></td></tr>
            ))}</tbody>
          </TableBox>
        )}
      </section>
      <section>
        <SectionHead note={t('预算、人事、考核、议题、任务等，各线待办里还没办完的；每件列出在等谁')}>{t('其他在办的事')}</SectionHead>
        <p className="mb-3 px-1 text-sub text-muted-foreground">{t('中心负责人看全部；其他人看自己在等的和自己经手过的。点「去看」进入办理页。')}</p>
        {tags.length > 1 && <div className="mb-3 overflow-x-auto"><Segmented className="min-w-max [&>button]:flex-auto" label={t('其他在办的事')} value={kind} onChange={setKind} options={[['', `${t('全部')} ${others.length}`], ...tags.map((g): [string, string] => [g, `${g} ${others.filter((o) => o.tag === g).length}`])]} /></div>}
        {shownOthers.length === 0 ? <Empty>{t('暂无。')}</Empty> : (
          <TableBox>
            <thead><tr><th>{t('类型')}</th><th>{t('事项')}</th><th>{t('在等')}</th><th>{t('起始')}</th><th className="r">{t('已等待')}</th><th>{t('期限')}</th><th /></tr></thead>
            <tbody>{shownOthers.map((o) => (
              <tr key={o.obj_kind + o.obj_id}><td>{o.tag}</td><td className="wrap">{o.title}</td><td className="wrap">{o.mine ? t('我') + (o.waiting_n > 1 ? t('等 {0} 人', { 0: o.waiting_n }) : '') : o.waiting_on}</td>
                <td>{day(o.since)}</td><td className={`r ${o.since && days(o.since) > 7 ? 'text-bad' : ''}`}>{o.since ? `${days(o.since)} ${t('天')}` : '—'}</td><td>{day(o.due)}</td>
                <td>{o.link && <a href={o.link.startsWith('#') ? o.link : `#${o.link}`}><span className="inline-flex items-center gap-1">{t('去看')}<NextIcon aria-hidden className="size-4 text-label-3" /></span></a>}</td></tr>
            ))}</tbody>
          </TableBox>
        )}
      </section>
    </>
  );
}
interface TrackOpen { obj_kind: string; obj_id: string; kind: string; tag: string; title: string; link: string | null; since: string | null; due: string | null; waiting_on: string | null; waiting_n: number; mine: boolean }
