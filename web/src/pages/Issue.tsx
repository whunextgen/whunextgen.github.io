import { useState } from 'react';
import { rpc, useViews, type BudgetAlloc, type BudgetCategory, type BudgetSource, type BudgetYear, type Card, type CategorySubject, type ApiRecharge, type FundProject, type LineAdjust, type LineExec, type LineItem, type Me, type SchoolApply, type SchoolProject, type SchoolReject, type Project, type Subject } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, money, num, type Field } from '../ui';
import { t, tn } from '../i18n';
import { yearHref } from '../nav';
import { AccountTable } from './Account';
import { SchoolIssueTable } from './SchoolIssue';

interface Act { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 年度预算第 04 步核算：把每一行的核定数放到项目·科目上（不用卡号，经费卡到第 06 步下达时再挂；0309）。放不下的行驳回给课题负责人。
// 按课题核算：财务岗把一个课题的各行放完、点「核算完成」，这个课题随即可以支出（函数仍是 issue_topic / unissue_topic，12-09 只改叫法）。
// part：account 是第 04 步核算（不含登记学校下达）；school 是第 06 步，只出「学校下达」一节和「登记学校已下达」（advance_budget_year('issue')）；
// 不传的是原来的整页（#/budget），两样都出。原来逐行分到经费卡的对话框（allocate_line、suggest_allocation）在 12-09 撤掉，函数保留。
interface TopicIssue { year: number; project_id: string; code: string; name: string; status: string; issued_at: string | null; issued_by_name: string | null; issue_note: string | null;
  fixed: string; allocated: string; can_issue: boolean; can_unissue: boolean; rejected?: string; open_n?: number; rejected_n?: number }
const BST: Record<string, string> = { draft: t('草稿'), submitted: t('已提交'), returned: t('已退回') };

export function IssuePanel({ me, y, projects, cats, onStage, part }: { me: Me; y: BudgetYear; projects: Project[]; cats: BudgetCategory[]; onStage: () => void; part?: 'account' | 'school' }) {
  const year = y.year, director = can(me, 'budget.approve');
  const { data, error, reload } = useViews<{ exec: LineExec[]; allocs: BudgetAlloc[]; map: CategorySubject[]; subjects: Subject[]; cards: Card[]; topics: TopicIssue[]; funds: FundProject[]; sources: BudgetSource[]; adjusts: LineAdjust[]; api: ApiRecharge[]; items: LineItem[]; school: SchoolProject[]; sapply: SchoolApply[]; rejects: SchoolReject[] }>({
    exec: ['line_exec', { year: String(year) }], allocs: ['budget_alloc', { year: String(year) }], map: ['category_subject'], subjects: ['subject'], cards: ['card'], topics: ['topic_issue', { year: String(year) }],
    funds: ['fund_project'], sources: ['budget_source', { year: String(year) }], adjusts: ['line_adjust', { year: String(year) }], api: ['api_recharge', { year: String(year) }],
    items: ['line_item', { year: String(year) }],
    school: ['school_project', { year: String(year) }], sapply: ['school_apply', { year: String(year) }], rejects: ['school_apply_reject', { year: String(year) }],
  }, String(year));
  const [act, setAct] = useState<Act | null>(null);
  const [note, setNote] = useState('');
  if (!data) return <Loading error={error} />;
  // 能核算的：与 place_lines / allocate_line 同一权限（budget.issue），年度评定完成后、决算前
  const editable = (y.stage === 'fixed' || y.stage === 'issued') && can(me, 'budget.issue');
  const lines = data.exec.filter((l) => num(l.fixed) > 0 || !!l.rejected_at);   // 驳回后核定数调到 0 的也列出，驳回记录备查
  const live = lines.filter((l) => !l.rejected_at), rejected = lines.filter((l) => l.rejected_at);   // 驳回的行算在还没放里（0311：必须放好才算核算完成）
  const cat = new Map(cats.map((c) => [c.id, c]));
  const mapped = new Set(data.map.map((m) => m.category_id));
  const unmapped = [...new Set(live.map((l) => l.category_id))].filter((c) => !mapped.has(c)).map((c) => cat.get(c)?.name ?? '');
  // 算力与模型接口不逐行放，按季度汇成四条 API 充值行放（0312）；驳回的算力行照样挡着
  const coinCat = new Set(cats.filter((c) => c.coin).map((c) => c.id));
  const open = lines.filter((l) => num(l.fixed) > num(l.allocated) && (!!l.rejected_at || !coinCat.has(l.category_id)));
  const api = data.api.filter((a) => a.year === year);
  const apiGap = api.reduce((s, a) => s + Math.max(num(a.due) - num(a.placed), 0), 0), apiPlaced = api.reduce((s, a) => s + num(a.placed), 0);
  const apiBad = api.flatMap((a) => a.over ? [t('{0}：算力预算 {1} 超过本季度兑换总数 {2}，请驳回部分算力行', { 0: a.label, 1: money(a.due), 2: money(a.coin_total) })]
    : Math.abs(num(a.due) - num(a.placed)) > 0.005 ? [num(a.placed) < num(a.due) ? t('{0} 还差 {1} 没放', { 0: a.label, 1: money(num(a.due) - num(a.placed)) }) : t('{0} 放了 {1}，超过应充值 {2}', { 0: a.label, 1: money(a.placed), 2: money(a.due) })] : []);
  const gap = open.reduce((s, l) => s + num(l.fixed) - num(l.allocated), 0) + apiGap;
  const fixedSum = lines.reduce((s, l) => s + num(l.fixed), 0), allocSum = lines.reduce((s, l) => s + num(l.allocated), 0) + apiPlaced;
  // 06（0314）：本年度有还没挂卡的放法的项目都要先登记学校下达
  const schools = data.school.filter((x) => x.year === year);
  const unregistered = schools.filter((x) => !x.issue_id && num(x.cardless) > 0);
  const blocked = open.length > 0 || apiBad.length > 0;
  const go = (action: string) => rpc('advance_budget_year', { year, action, amount: null, on_date: null }).then(() => { reload(); onStage(); });
  const issueAct = (tv: TopicIssue): Act => ({ title: t('核算完成：{name}', { name: tv.name }), submitLabel: t('核算完成'), fields: [{ name: 'n', label: t('核算说明（选填）'), required: false }],
    hint: t('核定数 {0}。各行已放到项目·科目上，合计 {1}。核算完成后这个课题即可提交支出申请，批不批由财务岗定；课题负责人和研究单元成员会收到通知。', { 0: money(tv.fixed), 1: money(tv.allocated) }),
    run: (v) => rpc('issue_topic', { year, project: tv.project_id, note: v.n || null }).then(() => { setNote(t('已核算完成：{name}', { name: tv.name })); reload(); }) });
  const unissueAct = (tv: TopicIssue): Act => ({ title: t('撤回核算：{name}', { name: tv.name }), submitLabel: t('撤回'), danger: true, fields: [], hint: t('只能在还没有任何支出或在办申请时撤回；撤回后各行放好的项目·科目留着，可以修改后再点「核算完成」。'),
    run: () => rpc('unissue_topic', { year, project: tv.project_id }).then(() => { setNote(t('已撤回核算：{name}', { name: tv.name })); reload(); }) });
  const topicActs = (tv: TopicIssue) => <>
    {tv.can_issue && <button className="sm" onClick={() => setAct(issueAct(tv))}>{t('核算完成')}</button>}
    {tv.can_unissue && <button className="ghost sm" onClick={() => setAct(unissueAct(tv))}>{t('撤回核算')}</button>}
  </>;

  // 第 06 步：学校下达。财务岗按项目报学校（第 05 步）、学校下达后在这里登记，年度进入执行
  const school = (
    <section className="card" id="school-issue">
      <h3>{t('学校下达')} {y.stage === 'fixed' ? <Badge tone="warn">{t('未登记')}</Badge> : y.stage === 'issued' ? <Badge tone="ok">{t('已登记')}</Badge> : <Badge>{t('已决算')}</Badge>}</h3>
      <p className="hint">{y.stage === 'fixed' ? t('学校在学校系统下达后，财务岗按项目登记：选已有的经费卡或新开一张，填各科目的学校下达数；04 放在这个项目上、还没挂卡的份和等着的支出申请随即挂上这张卡，可以照常审批。科目对不上的回 04 重放。各项目都登记后，点「登记学校已下达」，年度进入第 07 步执行：调剂、调整核定数、复盘开放；没有明细的课题不能再提交明细。')
        : y.stage === 'issued' ? t('{0} 登记学校已下达，年度在执行中。', { 0: day(y.issued_at) }) : t('{year} 年度已决算。', { year })}</p>
      <p className="hint" id="school-cards-hint">{tn('这里只列 04 有放法的项目。不在本年度预算里的项目，到「{0}」在该项目上点「开经费卡」；全部经费卡在「{1}」。', { 0: <a href="#/funds">{t('项目 › 项目')}</a>, 1: <a href="#/funds/cards">{t('项目 › 经费卡')}</a> })}</p>
      <div className="tiles">
        <div className="tile"><div className="k">{t('核定数合计')}</div><div className="v">{money(fixedSum)}</div><div className="f">{lines.length} {t('行预算')}</div></div>
        <div className="tile"><div className="k">{t('已放到项目·科目')}</div><div className="v">{money(allocSum)}</div><div className="f">{lines.length - open.length} {t('行放完')}</div></div>
        <div className="tile"><div className="k">{t('尚未放到项目·科目')}</div><div className={`v ${gap > 0 ? 'bad' : ''}`}>{money(gap)}</div><div className="f">{open.length} {t('行')}</div></div>
      </div>
      <SchoolIssueTable me={me} y={y} rows={schools} applies={data.sapply} rejects={data.rejects ?? []} setAct={setAct} reload={reload} />
      {y.stage === 'fixed' && <div className="actions" style={{ justifyContent: 'flex-start' }}>
        <button className={blocked || unregistered.length > 0 ? 'ghost' : ''} disabled={blocked || unregistered.length > 0} title={blocked ? t('尚有预算行未放到项目·科目上，先在第 04 步核算') : unregistered.length > 0 ? t('尚有项目没登记学校下达') : undefined}
          onClick={() => setAct({ title: t('登记 {year} 年度学校已下达', { year }), submitLabel: t('登记'), fields: [],
            hint: t('{length} 行预算、合计 {0} 已全部放到项目·科目上，经费卡在学校下达后挂上。登记后年度进入执行：调剂、调整核定数、复盘开放；没有明细的课题不能再提交明细。', { length: lines.length, 0: money(fixedSum) }), run: () => go('issue') })}>{t('登记学校已下达')}</button>
        {open.length > 0 && <span className="sub2">{tn('尚有 {length} 行未放到项目·科目上，先在「{0}」放完。', { length: open.length, 0: <a href={yearHref(year, '04')}>{t('第 04 步 · 核算')}</a> })}</span>}
        {apiBad.length > 0 && <span className="sub2" id="school-api-bad">{apiBad.join(t('；'))}</span>}
        {unregistered.length > 0 && <span className="sub2" id="school-missing">{t('以下项目还没有登记学校下达：{0}', { 0: unregistered.map((x) => x.fund_project_name).join(t('、')) })}</span>}
      </div>}
    </section>
  );
  if (part === 'school') return <>{school}{act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={act.run} onClose={() => setAct(null)} />}</>;

  return (
    <>
      <section className="card" id="issue">
        <h3>{t('核算')} {y.stage === 'fixed' ? <Badge tone="warn">{t('核算中')}</Badge> : y.stage === 'issued' ? <Badge tone="ok">{t('学校已下达')}</Badge> : <Badge>{t('已决算')}</Badge>}</h3>
        <p className="hint">{y.stage === 'fixed' ? t('把每一行的核定数放到项目·科目上，不用卡号；经费卡到第 06 步下达时再挂。放不下的行驳回给课题负责人。一个课题的各行放完后，点「核算完成」，这个课题即可提交支出申请。各课题核算完后，到第 05 步按项目汇总报学校，学校下达后在第 06 步登记。')
          : y.stage === 'issued' ? t('{0} 登记学校已下达。复盘时调增核定数的行须在此补放到项目·科目上；调减部分系统已自动收回。', { 0: day(y.issued_at) }) : t('{year} 年度已决算，核算记录仅供查看。', { year })}</p>
        {unmapped.length > 0 && <div className="msg bad">{tn('以下预算科目尚未对应学校科目，「按建议填」给不出科目：{0}。', { 0: unmapped.join(t('、')) })}<a href={yearHref('', 'settings')}>{t('前往年度预算的设置')}</a></div>}
        {note && <div className="msg ok" role="status">{note}</div>}
        <div className="tiles">
          <div className="tile"><div className="k">{t('核定数合计')}</div><div className="v">{money(fixedSum)}</div><div className="f">{lines.length} {t('行预算')}</div></div>
          <div className="tile"><div className="k">{t('已放')}</div><div className="v">{money(allocSum)}</div><div className="f">{lines.length - open.length} {t('行放完')}</div></div>
          <div className="tile"><div className="k">{t('还没放')}</div><div className={`v ${gap > 0 ? 'bad' : ''}`}>{money(gap)}</div><div className="f">{open.length} {t('行')}</div></div>
          {rejected.length > 0 && <div className="tile"><div className="k">{t('已驳回')}</div><div className="v">{money(rejected.reduce((s, l) => s + num(l.fixed), 0))}</div><div className="f">{rejected.length} {t('行')}</div></div>}
        </div>
        <AccountTable y={y} lines={lines} allocs={data.allocs} funds={data.funds} sources={data.sources} subjects={data.subjects} cards={data.cards} map={data.map} cats={cats} projects={projects}
          topics={data.topics} adjusts={data.adjusts} api={api} items={data.items} school={schools} editable={editable} reload={reload} topicActs={(tv) => topicActs(tv as TopicIssue)} />
        {editable && y.stage === 'fixed' && director && allocSum === 0 && <div className="actions" style={{ justifyContent: 'flex-start' }}>
          <button className="ghost" onClick={() => setAct({ title: t('退回核定'), danger: true, submitLabel: t('退回'), fields: [], hint: t('退回核定阶段，可重新调整各行核定数和年度总预算。'), run: () => go('reopen') })}>{t('退回核定')}</button>
        </div>}
      </section>

      {!part && school}

      {y.stage === 'fixed' && <section className="card">
        <h3>{t('按课题核算')} <span className="h3sub">{t('财务岗点「核算完成」后，这个课题及其研究单元即可提交支出申请，批不批由财务岗定；不等其他课题，也不等学校下达')}</span></h3>
        {data.topics.length === 0 ? <Empty>{tn('还没有课题提交 {year} 年度预算。', { year })}</Empty> : (
          <div className="scroll"><table className="tight">
            <thead><tr><th>{t('课题')}</th><th>{t('预算')}</th><th className="r">{t('核定数')}</th><th className="r">{t('已放')}</th><th>{t('核算')}</th><th /></tr></thead>
            <tbody>{[...data.topics].sort((a, b) => a.code.localeCompare(b.code)).map((tv) => (
              <tr key={tv.project_id}><td>{tv.name}<span className="sub2">{tv.code}</span></td><td>{BST[tv.status] ?? tv.status}</td>
                <td className="r">{money(tv.fixed)}{num(tv.rejected) > 0 && <span className="sub2">{t('其中驳回')} {money(tv.rejected)}</span>}</td><td className="r">{money(tv.allocated)}</td>
                <td>{tv.issued_at ? <><Badge tone="ok">{t('已核算')}</Badge><span className="sub2">{tv.issued_by_name} {day(tv.issued_at)}{tv.issue_note ? ` · ${tv.issue_note}` : ''}</span></> : tv.status === 'submitted' ? <Badge tone="warn">{t('待核算')}</Badge> : <span className="sub2">{t('待课题提交')}</span>}</td>
                <td className="r">{!tv.issued_at && tv.status === 'submitted' && !tv.can_issue && (tv.open_n ?? 0) > 0 && <span className="sub2">{t('先在上面的核算表里放完')}</span>}
                  {tv.can_issue && <button className="sm" onClick={() => setAct(issueAct(tv))}>{t('核算完成')}</button>}
                  {tv.can_unissue && <button className="ghost sm" onClick={() => setAct(unissueAct(tv))}>{t('撤回核算')}</button>}</td></tr>))}</tbody>
          </table></div>)}
      </section>}

      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={act.run} onClose={() => setAct(null)} />}
    </>
  );
}
