import { useState } from 'react';
import { rpc, useViews, type ProjectTag, type BudgetLine, type BudgetYear, type LineExec, type Me, type Project, type ProjectBudget, type ProjectCap, type UnitApply, type User } from '../api';
import { ActionDialog, Badge, Empty, Loading, Scholar, can, money, num, type Field } from '../ui';
import { KIND, STAGE_TEXT } from './Budget';
import { capped } from './Caps';
import { typeText } from './Project';
import { UnitApplyCard, unitStage } from './Apply';
import { t, tn } from '../i18n';
import { UNIT_STATUS, unitHref } from '../unitBasics';

// 课题和研究单元：预算按它们管。研究单元挂在课题下面。每个一行，看它各年度的预算走到哪一步。
// 点名称进详情页，预算、成员、上限、调剂、设备、接口额度都在那一页。
export function Projects({ me, focus }: { me: Me; focus?: string }) {
  const staff = can(me, 'budget.setup');
  const { data, error, reload } = useViews<{ projects: Project[]; years: BudgetYear[]; budgets: ProjectBudget[]; lines: BudgetLine[]; exec: LineExec[]; users: User[]; caps: ProjectCap[]; tags: ProjectTag[]; uapps: UnitApply[] }>({
    tags: ['project_tag'], uapps: ['unit_apply'],
    projects: ['project'], years: ['budget_year'], budgets: ['project_budget'], lines: ['budget_line'], exec: ['line_exec'], users: ['users'], caps: ['project_cap'],
  });
  const [edit, setEdit] = useState<Project | 'new' | { under: Project } | null>(null);
  const [showEnded, setShowEnded] = useState(false);   // 已结束的研究单元默认不列
  if (!data) return <Loading error={error} />;
  const years = data.years.slice().sort((a, b) => b.year - a.year);
  const bigs = data.projects.filter((x) => x.layer !== 'paper').sort((a, b) => Number(b.active) - Number(a.active) || Number(a.kind === 'public') - Number(b.kind === 'public') || a.code.localeCompare(b.code));
  const listed = (x: Project) => showEnded || x.unit_status !== 'ended';
  const ended = data.projects.filter((x) => x.unit_status === 'ended').length;
  const kids = (b: Project) => data.projects.filter((x) => x.parent_id === b.id && listed(x)).sort((a, c) => Number(c.active) - Number(a.active) || a.code.localeCompare(c.code));
  // 研究单元跟在所属课题后面；课题自己看不到的（比如只负责其中一篇论文），研究单元单独列在最后
  const rows = [...bigs.flatMap((b) => [b, ...kids(b)]), ...data.projects.filter((x) => x.layer === 'paper' && listed(x) && !bigs.some((b) => b.id === x.parent_id))];
  const sum = (p: Project, year: number, k: 'declared' | 'applied' | 'fixed') => {
    const l = data.lines.filter((x) => x.project_id === p.id && x.year === year);
    return l.length === 0 || (k !== 'declared' && l.every((x) => x[k] == null)) ? null : l.reduce((s, x) => s + num(x[k]), 0);
  };
  const under = edit && edit !== 'new' && 'under' in edit ? edit.under : null;
  const p = edit === 'new' || under ? null : edit as Project | null;
  const paper = !!under || p?.layer === 'paper';
  const best = (r: Project, year: number) => sum(r, year, 'fixed') ?? sum(r, year, 'applied') ?? sum(r, year, 'declared');
  const capOf = (r: Project, year: number) => data.caps.find((c) => c.project_id === r.id && c.year === year);
  const fields: Field[] = [
    ...(paper ? [{ name: 'parent', label: t('所属课题'), options: bigs.filter((b) => b.kind !== 'public' && (b.active || b.id === p?.parent_id)).map((b) => [b.id, t('{name}（{code}）', { name: b.name, code: b.code })] as [string, string]), value: p?.parent_id ?? under?.id ?? '' } as Field] : []),
    { name: 'name', label: t('名称'), value: p?.name },
    { name: 'code', label: paper ? t('编号（留空则按课题编号加序号自动生成）') : t('编号（留空则自动生成）'), required: false, value: p?.code },
    ...(paper ? [] : [{ name: 'kind', label: t('类型'), options: [['project', KIND.project], ['public', KIND.public]], value: p?.kind ?? 'project' } as Field]),
    { name: 'owner', label: paper ? t('负责人') : t('负责人（中心公共开支可留空）'), required: paper, options: data.users.filter((u) => u.active).map((u) => [u.id, u.name]), value: p?.owner_id ?? '' },
    ...(p ? [{ name: 'active', label: t('在用'), type: 'check', value: String(p.active) } as Field] : [])];

  const tagged = new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id));
  return (
    <>
      <div className="top"><h2>{t('课题管理')}</h2>{staff && <button onClick={() => setEdit('new')}>{t('新立课题')}</button>}</div>
      <p className="lede">{tn('预算按课题管理，不按人员分配。课题通过立项申请成立，每年申请延续，由联席会议评定档次；研究单元隶属于课题，全年随时可以申请，不参加评定。立项与延续在「{0}」中办理，研究单元在本页下方申请。点击名称进入详情页，可查看预算、成员、上限、调剂、设备和接口额度。', { 0: <a href="#/apply">{t('立项与延续申请')}</a> })}</p>
      <section className="card">
        <h3>{t('全部课题和研究单元')}{ended > 0 && <span className="h3sub"><label><input type="checkbox" checked={showEnded} onChange={(e) => setShowEnded(e.target.checked)} /> {t('显示已结束的研究单元（{n} 个）', { n: ended })}</label></span>}</h3>
        {rows.length === 0 ? <Empty>{staff ? t('暂无课题。请先新立课题并指定负责人，再在其下新增研究单元。') : t('暂无课题。新课题请在「立项与延续申请」中申请立项。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('课题 / 研究单元')}</th><th>{t('类型')}</th><th>{t('负责人')}</th>{years.map((y) => <th key={y.year} className="r">{y.year} {t('年度')}<span className="sub2">{STAGE_TEXT[y.stage]}</span></th>)}{staff && <th />}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} style={r.active ? undefined : { opacity: .55 }}>
                <td style={r.layer === 'paper' ? { paddingLeft: 28 } : undefined}>{r.layer === 'paper' ? <a href={unitHref(r.id)}>{r.name}</a> : r.seen ? <a href={`#/project/${r.id}`}>{r.name}</a> : r.name}{data.tags.some((tv) => tv.id === r.id && tv.proposed) && (() => { const ua = r.layer === 'paper' ? data.uapps.find((x) => x.id === r.id) : undefined; const [lb, tn] = ua ? unitStage(ua) : [t('待立项'), 'warn'] as const;
                  return <> <Badge tone={tn}>{ua ? <a href={`#/projects/${r.id}`}>{lb}</a> : lb}</Badge></>; })()}{tagged.has(r.id) && <> <Badge>{t('晨星')}</Badge></>}<span className="sub2">{r.code}{r.layer === 'paper' && r.unit_status ? ` · ${UNIT_STATUS[r.unit_status]}${r.unit_status === 'active' && !r.recruiting ? t(' · 不招募') : ''}` : r.active ? '' : t(' · 已停用')}{r.layer === 'paper' && !bigs.some((b) => b.id === r.parent_id) ? t(' · 隶属 {parent_name}', { parent_name: r.parent_name }) : ''}</span>
                  {r.kind !== 'public' && <div className="sub2" style={{ marginLeft: 0 }}>{tn('成员 {members} 人', { members: r.members })}{r.layer === 'big' && t('（含下属研究单元，已去重；直属 {direct_members} 人）', { direct_members: r.direct_members })}{r.member && r.owner_id !== me.id ? t(' · 本人在名单中') : ''}</div>}</td><td>{typeText(r)}</td>
                <td>{r.owner_name ?? '—'}{r.owner_id === me.id && <span className="sub2">{t('本人')}</span>}<Scholar url={r.owner_scholar_url} /></td>
                {years.map((y) => { const b = data.budgets.find((x) => x.project_id === r.id && x.year === y.year);
                  const d = sum(r, y.year, 'declared'), a = sum(r, y.year, 'applied'), f = sum(r, y.year, 'fixed');
                  const ex = data.exec.filter((x) => x.project_id === r.id && x.year === y.year), run = y.stage === 'issued' || y.stage === 'closed' || (y.stage === 'fixed' && !!data.budgets.find((x) => x.project_id === (r.layer === 'paper' && r.parent_id ? r.parent_id : r.id) && x.year === y.year)?.issued_at);   // 分课题下达（0129）
                  const ks = r.layer === 'paper' ? [] : kids(r).filter((k) => k.active), kn = ks.map((k) => best(k, y.year)).filter((n): n is number => n != null);
                  const cp = capped(r) ? capOf(r, y.year) : undefined;
                  const capLine = cp && <div className="sub2" style={{ marginLeft: 0 }}>{tn('上限 {0}，已编入', { 0: money(cp.amount) })} {money(cp.used)}</div>;
                  const all = kn.length > 0 && <div className="sub2" style={{ marginLeft: 0 }}>{tn('连同 {length} 个研究单元合计', { length: ks.length })} {money(kn.reduce((s, n) => s + n, 0) + (best(r, y.year) ?? 0))}</div>;
                  if (d == null && !ex.length && (all || capLine) && r.seen) return <td key={y.year} className="r">{all}{capLine}</td>;
                  if (run && r.seen && ex.length > 0) { const fx = ex.reduce((s, x) => s + num(x.fixed), 0), us = ex.reduce((s, x) => s + num(x.used), 0), ac = ex.reduce((s, x) => s + num(x.actual), 0);
                    return <td key={y.year} className="r"><a href={`#/project/${r.id}/${y.year}`}>{money(fx)}<span className="sub2">{tn('已用 {0} · 入账 {1} · 剩余', { 0: money(us), 1: money(ac) })} {money(fx - us)}</span></a>{all}{capLine}</td>; }
                  return <td key={y.year} className="r">{!r.seen ? <span className="sub2">{t('待立项，评定通过后公开')}</span> : d == null ? <span className="sub2">{t('未填报')}</span> : (
                    <a href={`#/budget/${y.year}`}>{money(f ?? a ?? d)}<span className="sub2">{f != null ? t('核定数') : a != null ? t('申请数') : t('申报数')}
                      {b && b.status !== 'submitted' && <> · <Badge tone={b.status === 'returned' ? 'bad' : 'warn'}>{b.status === 'returned' ? t('已退回') : t('未提交')}</Badge></>}</span></a>)}{r.seen && d != null && all}{r.seen && d != null && capLine}</td>; })}
                {staff && <td className="r"><div className="acts">
                  {r.layer !== 'paper' && r.kind !== 'public' && r.active && <button className="ghost sm" onClick={() => setEdit({ under: r })}>{t('新增研究单元')}</button>}{r.kind !== 'public' && <button className="ghost sm" onClick={() => rpc('set_project_morningstar', { id: r.id, on: !tagged.has(r.id) }).then(reload)}>{tagged.has(r.id) ? t('取消晨星标签') : t('标为晨星')}</button>}<button className="ghost sm" onClick={() => setEdit(r)}>{t('修改')}</button></div></td>}
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <p className="hint">{t('已下达的年度显示核定数和执行情况，未下达的年度显示申报数、申请数或核定数。课题对全体成员公开：已立项的课题和研究单元，其预算、执行、成员、设备和接口额度所有人均可查看；逐笔的支出申请仅申请人、该课题负责人、财务岗和中心负责人可见。待立项的课题在评定通过前不公开金额。')}</p>
      </section>
      <UnitApplyCard me={me} onChange={reload} focus={focus} />
      {edit && <ActionDialog title={p ? t('修改{0}：{name}', { 0: paper ? t('研究单元') : t('课题'), name: p.name }) : under ? t('在「{name}」下新增研究单元', { name: under.name }) : t('新立课题')} fields={fields} submitLabel={t('保存')} onClose={() => setEdit(null)}
        onSubmit={(v) => rpc('save_project', { id: p?.id ?? null, code: v.code ?? '', name: v.name, kind: paper ? null : v.kind, owner_id: v.owner || null, active: p ? v.active === 'true' : true, parent_id: paper ? v.parent : null }).then(reload)} />}
    </>
  );
}
