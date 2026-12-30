import { useState } from 'react';
import { useViews, type Me, type PettyCash, type Req, type ResourceRequest, type User } from '../api';
import { Badge, Empty, Loading, can, REQ, Tile, day, money, today } from '../ui';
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
      <div className="top"><h2>{t('在途事项')}</h2></div>
      <div className="tiles">
        <Tile k={t('在途事项')} v={items.length} f={types.map((tv) => `${t(tv)} ${items.filter((i) => i.type === tv).length}`).join(' · ')} />
        <Tile k={t('紧急、加急')} v={items.filter((i) => i.flag).length} f={t('优先排列')} tone={items.some((i) => i.flag) ? 'bad' : ''} />
        <Tile k={t('等待超过 7 天')} v={slow} f={t('自提交之日起计算')} tone={slow ? 'warn' : ''} />
        <Tile k={t('学校退回')} v={data.reqs.filter((r) => r.status === 'returned').length} f={t('财务岗变更经费卡或释放')} tone={data.reqs.some((r) => r.status === 'returned') ? 'bad' : ''} />
      </div>
      <section className="card wide">
        <h3>{staff ? t('全部在途事项') : resStaff ? t('在途事项（资源申请为全部，其余为本人的）') : t('我的在途事项')} <span className="h3sub">{t('各事项当前等待对象')}</span></h3>
        <p className="hint">{t('本页仅供查看，不办理业务：支出申请（含紧急支出）、备用金、资源申请中尚未办结的事项均列于此，按紧急程度和提交先后排序。需办理的，点击右侧链接进入对应页面。')}</p>
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button className="sm" aria-pressed={!type} onClick={() => setType('')}>{t('全部')} {items.length}</button>
          {types.map((tv) => <button key={tv} className="sm" aria-pressed={type === tv} onClick={() => setType(tv)}>{tv} {items.filter((i) => i.type === tv).length}</button>)}
        </div>
        {shown.length === 0 ? <Empty>{t('暂无在途事项。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('类型')}</th><th>{t('事项')}</th><th>{t('申请人')}</th><th className="r">{t('金额 / 数量')}</th><th>{t('提交日期')}</th><th className="r">{t('已等待')}</th><th>{t('状态')}</th><th>{t('当前等待')}</th><th /></tr></thead>
            <tbody>{shown.map((i) => (
              <tr key={i.type + i.id}><td>{i.type}{i.flag && <> <Badge tone="bad">{i.flag}</Badge></>}</td><td className="wrap">{i.title}{i.sub && <div className="sub2">{i.sub}</div>}</td><td>{i.who}</td>
                <td className="r">{i.amount}</td><td>{day(i.at)}</td><td className={`r ${days(i.at) > 7 ? 'neg' : ''}`}>{days(i.at)} {t('天')}</td>
                <td><Badge tone={i.badge[1]}>{i.badge[0]}</Badge></td><td>{i.wait}</td><td><a href={i.href}>{t('办理 →')}</a></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <section className="card wide">
        <h3>{t('其他在办的事')} <span className="h3sub">{t('预算、人事、考核、议题、任务等，各线待办里还没办完的；每件列出在等谁')}</span></h3>
        <p className="hint">{t('中心负责人看全部；其他人看自己在等的和自己经手过的。点「去看」进入办理页。')}</p>
        {tags.length > 1 && <div className="tabs" style={{ marginBottom: 12 }}>
          <button className="sm" aria-pressed={!kind} onClick={() => setKind('')}>{t('全部')} {others.length}</button>
          {tags.map((g) => <button key={g} className="sm" aria-pressed={kind === g} onClick={() => setKind(g)}>{g} {others.filter((o) => o.tag === g).length}</button>)}
        </div>}
        {shownOthers.length === 0 ? <Empty>{t('暂无。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('类型')}</th><th>{t('事项')}</th><th>{t('在等')}</th><th>{t('起始')}</th><th className="r">{t('已等待')}</th><th>{t('期限')}</th><th /></tr></thead>
            <tbody>{shownOthers.map((o) => (
              <tr key={o.obj_kind + o.obj_id}><td>{o.tag}</td><td className="wrap">{o.title}</td><td className="wrap">{o.mine ? t('我') + (o.waiting_n > 1 ? t('等 {0} 人', { 0: o.waiting_n }) : '') : o.waiting_on}</td>
                <td>{day(o.since)}</td><td className={`r ${o.since && days(o.since) > 7 ? 'neg' : ''}`}>{o.since ? `${days(o.since)} ${t('天')}` : '—'}</td><td>{day(o.due)}</td>
                <td>{o.link && <a href={o.link.startsWith('#') ? o.link : `#${o.link}`}>{t('去看 →')}</a>}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
interface TrackOpen { obj_kind: string; obj_id: string; kind: string; tag: string; title: string; link: string | null; since: string | null; due: string | null; waiting_on: string | null; waiting_n: number; mine: boolean }
