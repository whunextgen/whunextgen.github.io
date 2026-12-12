import React, { useState } from 'react';
import { ObjHead, Stages, Track } from '../tree';
import { rpc, useViews, type LinePick, type Me, type PettyCash, type Project, type ProjectTag, type Req, type ResourceRequest, type User } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, REQ, Tile, day, money, num, today } from '../ui';
import { KIND, RES_REQ, qty, type Act } from './Resource';
import { t, tn } from '../i18n';
import { topicHref } from '../nav';

const PETTY: Record<PettyCash['status'], [string, string]> = {
  pending: [t('待审批'), 'warn'], approved: [t('已领用，待核销'), 'pri'], settled: [t('已核销'), 'ok'], rejected: [t('已驳回'), ''], withdrawn: [t('已撤回'), ''],
};
const days = (from: string) => Math.max(0, Math.floor((Date.parse(today()) - Date.parse(day(from))) / 864e5));

// ---------- 备用金：先领后核销的小额周转；从预算行里领，领用期间占着这一行预算 ----------
// only 给出时是单笔备用金的页面（#/petty/<id>）
export function PettyPage({ me, only }: { me: Me; only?: string }) {
  const { data, error, reload } = useViews<{ rows: PettyCash[]; reqs: Req[]; lines: LinePick[]; projects: Project[]; tags: ProjectTag[] }>({ rows: ['petty_cash'], reqs: ['request'], lines: ['line_pick'], projects: ['project'], tags: ['project_tag'] });
  const [act, setAct] = useState<Act | null>(null);
  const [all, setAll] = useState(false);
  if (!data) return <Loading error={error} />;

  const rows = [...data.rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const open = rows.filter((r) => r.status === 'pending' || r.status === 'approved');
  const out = rows.filter((r) => r.status === 'approved');
  const year = today().slice(0, 4);
  const settled = rows.filter((r) => r.status === 'settled' && day(r.settled_on).startsWith(year));
  const sum = (list: PettyCash[], k: 'amount' | 'spent' = 'amount') => list.reduce((s, r) => s + num(r[k]), 0);
  // 钱从课题的预算行出（必填），哪个研究单元在用（选填；不选即课题自身的开销）（0302）
  // 只列挂在可选预算行所属课题下的研究单元，名称后注明课题，方便与所选预算行对上（#63）
  const lineTopics = new Set(data.lines.map((l) => l.project_id));
  const myUnits = data.projects.filter((p) => p.layer === 'paper' && p.active && (p.member || p.mine) && !!p.parent_id && lineTopics.has(p.parent_id) && !data.tags.some((tv) => tv.id === p.id && tv.proposed))
    .map((p): [string, string] => [p.id, t('{code} {name}（课题：{0}）', { code: p.code, name: p.name, 0: p.parent_name ?? '—' })]);
  const saveAct = (r?: PettyCash): Act => ({
    label: r ? t('保存') : t('提交申请'), title: r ? t('修改备用金申请') : t('申请备用金'),
    hint: t('备用金用于来不及办理支出申请的小额周转，同样从年度预算列支：选择一行预算，金额不得超过该预算行剩余额度；领用期间占用该预算行。由中心负责人审批，领用后凭票据由财务岗核销，未使用部分退回并释放预算。'),
    fields: [{ name: 'line_id', label: t('支出预算行'), value: r?.budget_line_id,
      options: data.lines.map((l): [string, string] => [l.id, `${l.project_code} ${l.project_name} · ${l.category_name} · ${l.purpose}`]) },
      ...(myUnits.length > 0 ? [{ name: 'unit_id', label: t('在用的研究单元（选填；须与所选预算行属同一课题；不选即课题自身的开销）'), required: false, options: myUnits }] : []),
      { name: 'amount', label: t('金额（元）'), type: 'number', value: r ? String(num(r.amount)) : '' }, { name: 'purpose', label: t('用途'), value: r?.purpose }],
    run: (v) => rpc('save_petty_cash', { id: r?.id ?? null, amount: v.amount, purpose: v.purpose, line_id: v.line_id, unit_id: v.unit_id || null }),
  });
  const decide = (r: PettyCash, action: 'approve' | 'reject' | 'withdraw'): Act => ({
    label: { approve: t('批准'), reject: t('驳回'), withdraw: t('撤回') }[action], danger: action !== 'approve',
    title: t('{0}备用金：{requester_name}，{1}', { 0: { approve: t('批准'), reject: t('驳回'), withdraw: t('撤回') }[action], requester_name: r.requester_name, 1: money(r.amount) }), hint: r.purpose,
    fields: action === 'withdraw' ? [] : [{ name: 'note', label: action === 'reject' ? t('驳回原因') : t('意见（选填）'), required: action === 'reject' }],
    run: (v) => rpc('decide_petty_cash', { id: r.id, action, note: v.note ?? null }),
  });
  const settle = (r: PettyCash): Act => ({
    label: t('核销'), title: t('核销备用金：{requester_name}，领用 {0}', { requester_name: r.requester_name, 0: money(r.amount) }),
    hint: t('预算行：{0} {1}。填写凭票据实际支出的金额，未使用部分视为退回。实际支出须对应同一预算行上一笔已批准的支出申请（先在「支出申请」中登记），全额退回的无需选择。', { 0: r.project_code ?? '', 1: r.line_purpose ?? '' }),
    fields: [{ name: 'spent', label: t('实际支出（元）'), type: 'number', value: String(num(r.amount)) }, { name: 'settled_on', label: t('核销日'), type: 'date', value: today() },
      { name: 'request_id', label: t('对应支出申请（实际支出大于 0 时必选）'), required: false,
        options: data.reqs.filter((q) => q.budget_line_id === r.budget_line_id && ['committed', 'at_school', 'posted'].includes(q.status)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 60).map((q): [string, string] => [q.id, `${day(q.created_at)} ${q.title} ${money(q.amount)}`]) },
      { name: 'note', label: t('说明（选填）'), required: false }],
    run: (v) => rpc('settle_petty_cash', { id: r.id, spent: v.spent, settled_on: v.settled_on, note: v.note, request_id: v.request_id }),
  });
  const one = only ? rows.find((r) => r.id === only) : undefined;
  const shown = only ? (one ? [one] : []) : all ? rows : open;

  const headOf = (r: PettyCash) => {
    const amt = num(r.amount), spent = r.spent != null ? num(r.spent) : null;
    const at = r.status === 'rejected' || r.status === 'withdrawn' ? 0 : r.status === 'pending' ? 2 : r.status === 'approved' ? 4 : 5;
    return (<>
      <ObjHead crumb={<><a href="#/s-finance">{t('财务')}</a> › <a href="#/requests">{t('支出')}</a> › <a href="#/requests/petty">{t('备用金')}</a> › {r.requester_name} {day(r.created_at)}</>}
        eyebrow={t('备用金 · {requester_name} · {0} 提交', { requester_name: r.requester_name, 0: day(r.created_at) })} title={r.purpose} badge={<Badge tone={PETTY[r.status][1]}>{PETTY[r.status][0]}</Badge>}
        label={r.status === 'settled' ? t('实际支出') : t('领用金额')} value={r.status === 'settled' && spent != null ? spent : amt}
        chart={spent != null ? <Track cap={t('核销 · 实际支出与退回')} segs={[{ cls: 'sa big', value: spent, text: t('实际支出 {0}', { 0: money(spent) }), tip: t('实际支出 {0}', { 0: money(spent) }) }, { cls: 'sr big', value: Math.max(amt - spent, 0), text: t('退回 {0}', { 0: money(amt - spent) }), tip: t('退回 {0}，释放预算', { 0: money(amt - spent) }) }]} />
          : at === 0 ? <Empty>{tn('该申请已{0}，不占用预算。', { 0: r.status === 'rejected' ? t('驳回') : t('撤回') })}</Empty>
          : <Track cap={t('领用期间占用预算行')} segs={[{ cls: 'sc big', value: amt, text: `${r.status === 'pending' ? t('待审批') : t('已领用，待核销')} ${money(amt)}`, tip: t('{0} 占用预算行', { 0: money(amt) }) }]} />}
        facts={[[t('研究单元 · 预算行'), <a href={topicHref(r.project_id ?? '', 'budget')}>{r.project_name ?? r.project_code}{r.line_purpose ? ` · ${r.line_purpose}` : ''}</a>], [t('领用'), money(amt)],
          ...(r.decided_by_name ? [[t('审批'), `${r.decided_by_name}${r.decided_at ? ` ${day(r.decided_at)}` : ''}`] as [string, string]] : []),
          ...(r.settled_on ? [[t('核销日'), day(r.settled_on)] as [string, string]] : []),
          ...(r.expense_request_id ? [[t('对应支出申请'), <a href={`#/req/${r.expense_request_id}`}>{t('查看')}</a>] as [string, React.ReactNode]] : [])]} />
      {at > 0 && <Stages path={t('申请 › 审批 › 领用 › 核销')} at={at} items={[
        { nm: t('申请'), ds: t('选择预算行，填写金额和用途'), v: day(r.created_at), f: t('{requester_name} 提交', { requester_name: r.requester_name }) },
        { nm: t('审批'), ds: t('中心负责人审批'), v: r.status === 'pending' ? t('待审批') : t('已批准'), f: r.decided_by_name ? `${r.decided_by_name}${r.decide_note ? t('：{decide_note}', { decide_note: r.decide_note }) : ''}` : '' },
        { nm: t('领用'), ds: t('领用期间占用预算行'), v: r.status === 'pending' ? t('未领用') : money(amt), f: r.status === 'approved' ? t('已领用 {0} 天', { 0: days(r.decided_at ?? r.created_at) }) : '' },
        { nm: t('核销'), ds: t('凭票据核销，未用退回'), v: spent != null ? money(spent) : t('未核销'), f: spent != null ? t('退回 {0}{1}', { 0: money(amt - spent), 1: r.settle_note ? ` · ${r.settle_note}` : '' }) : '' },
      ]} />}
    </>);
  };
  return (
    <div className={only ? 'wb obj' : undefined}>
      {only ? (one ? headOf(one) : <><div className="top"><h2>{t('备用金')}</h2></div><Empty>{t('该笔备用金不存在或无权查看。')}<a href="#/requests/petty">{t('返回备用金')}</a></Empty></>) : <>
      <div className="top"><h2>{t('备用金管理')}</h2><button onClick={() => setAct(saveAct())}>{t('申请备用金')}</button></div>
      <div className="tiles">
        <Tile k={t('待审批')} v={rows.filter((r) => r.status === 'pending').length} f={t('待中心负责人审批')} tone={can(me, 'petty.approve') && rows.some((r) => r.status === 'pending') ? 'warn' : ''} />
        <Tile k={t('已领用未核销')} v={money(sum(out))} f={t('{length} 笔已领用', { length: out.length })} tone={out.length ? 'warn' : ''} />
        <Tile k={t('{year} 年已核销', { year })} v={money(sum(settled, 'spent'))} f={t('{length} 笔，退回 {0}', { length: settled.length, 0: money(sum(settled) - sum(settled, 'spent')) })} />
        <Tile k={t('最长未核销')} v={out.length ? t('{0} 天', { 0: Math.max(...out.map((r) => days(r.decided_at ?? r.created_at))) }) : '—'} f={t('领用后应及时凭票核销')} />
      </div>
      </>}
      {(!only || one) && <section className={only ? 'card' : 'card wide'}>
        <h3>{only ? t('办理') : t('备用金申请')}</h3>
        {!only && <p className="hint">{t('备用金为先领用后报销，不在预算之外：申请时选择预算行 → 中心负责人审批 → 领用 → 财务岗凭票核销。领用期间占用该预算行；核销时实际支出部分对应同一预算行上的支出申请，由该笔申请计入经费卡，未使用部分释放回预算。')}</p>}
        {!only && <div className="tabs" style={{ marginBottom: 12 }}>
          <button className="sm" aria-pressed={!all} onClick={() => setAll(false)}>{t('在途')} {open.length}</button>
          <button className="sm" aria-pressed={all} onClick={() => setAll(true)}>{t('全部')} {rows.length}</button>
        </div>}
        {shown.length === 0 ? <Empty>{all ? t('暂无备用金申请。') : t('暂无在途备用金。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('提交日期')}</th><th>{t('申请人')}</th><th>{t('研究单元 · 预算行')}</th><th className="r">{t('领用')}</th><th>{t('用途')}</th><th>{t('状态')}</th><th className="r">{t('实际支出')}</th><th className="r">{t('退回')}</th><th /></tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.id}><td>{day(r.created_at)}</td><td>{r.requester_name}</td><td>{r.project_code}<div className="sub2">{r.line_purpose}</div></td><td className="r">{money(r.amount)}</td>
                <td className="wrap">{only ? r.purpose : <a href={`#/petty/${r.id}`}>{r.purpose}</a>}{r.decide_note && <div className="sub2">{r.decided_by_name}{t('：')}{r.decide_note}</div>}{r.settle_note && <div className="sub2">{t('核销：')}{r.settle_note}</div>}</td>
                <td><Badge tone={PETTY[r.status][1]}>{PETTY[r.status][0]}</Badge>{r.status === 'approved' && <div className="sub2">{tn('已领用 {0} 天', { 0: days(r.decided_at ?? r.created_at) })}</div>}</td>
                <td className="r">{r.spent != null ? money(r.spent) : '—'}{r.settled_on && <div className="sub2">{day(r.settled_on)}</div>}</td>
                <td className="r">{r.spent != null ? money(num(r.amount) - num(r.spent)) : '—'}</td>
                <td><div className="acts">
                  {r.status === 'pending' && can(me, 'petty.approve') && <><button className="sm" onClick={() => setAct(decide(r, 'approve'))}>{t('批准')}</button>
                    <button className="sm ghost danger" onClick={() => setAct(decide(r, 'reject'))}>{t('驳回')}</button></>}
                  {r.status === 'pending' && r.requested_by === me.id && <><button className="sm ghost" onClick={() => setAct(saveAct(r))}>{t('修改')}</button>
                    <button className="sm ghost danger" onClick={() => setAct(decide(r, 'withdraw'))}>{t('撤回')}</button></>}
                  {r.status === 'approved' && can(me, 'petty.settle') && <button className="sm" onClick={() => setAct(settle(r))}>{t('核销')}</button>}</div></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </div>
  );
}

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
