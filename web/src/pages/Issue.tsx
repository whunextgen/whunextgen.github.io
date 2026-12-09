import { useState } from 'react';
import { rpc, subjectsOf, useViews, type BudgetAlloc, type BudgetCategory, type BudgetYear, type Card, type CategorySubject, type Cell, type ExpenseType, type LineExec, type Rule, type Me, type Project, type Subject } from '../api';
import { ActionDialog, Badge, Empty, END_RULE, Loading, budgetYearEnd, budgetYearStart, can, day, money, num, type Field } from '../ui';
import { t, tn } from '../i18n';
import { yearHref } from '../nav';

interface Act { title: string; hint?: string; fields: Field[]; submitLabel?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
const RANK: Record<Card['end_rule'], number> = { recall: 0, carry: 2 };
const endOf = (c: Card) => day(c.settle_date ?? c.cutoff_date);

// 年度预算第 04 步核算：把每一行的核定数放到经费卡的学校科目上。到期回收的卡先填满，填不满的缺口在这里标出来。
// 按课题核算：财务岗把一个课题的各行放完、点「核算完成」，这个课题随即可以支出（函数仍是 issue_topic / unissue_topic，12-09 只改叫法）。
// part：account 是第 04 步核算（不含登记学校下达）；school 是第 06 步，只出「学校下达」一节和「登记学校已下达」（advance_budget_year('issue')）；
// 不传的是原来的整页（#/budget），两样都出。
interface TopicIssue { year: number; project_id: string; code: string; name: string; status: string; issued_at: string | null; issued_by_name: string | null; issue_note: string | null;
  fixed: string; allocated: string; can_issue: boolean; can_unissue: boolean }
const BST: Record<string, string> = { draft: t('草稿'), submitted: t('已提交'), returned: t('已退回') };

export function IssuePanel({ me, y, projects, cats, onStage, part }: { me: Me; y: BudgetYear; projects: Project[]; cats: BudgetCategory[]; onStage: () => void; part?: 'account' | 'school' }) {
  const year = y.year, director = can(me, 'budget.approve');
  const { data, error, reload } = useViews<{ exec: LineExec[]; allocs: BudgetAlloc[]; map: CategorySubject[]; subjects: Subject[]; cards: Card[]; cells: Cell[]; topics: TopicIssue[]; rules: Rule[]; types: ExpenseType[] }>({
    exec: ['line_exec', { year: String(year) }], allocs: ['budget_alloc', { year: String(year) }], map: ['category_subject'], subjects: ['subject'], cards: ['card'], cells: ['cell'], topics: ['topic_issue', { year: String(year) }], rules: ['rule'], types: ['expense_type'],
  }, String(year));
  const [act, setAct] = useState<Act | null>(null);
  const [note, setNote] = useState('');
  if (!data) return <Loading error={error} />;
  const editable = y.stage === 'fixed' || y.stage === 'issued';
  const lines = data.exec.filter((l) => num(l.fixed) > 0);
  const cat = new Map(cats.map((c) => [c.id, c]));
  const subject = new Map(data.subjects.map((s) => [s.id, s]));
  const cell = new Map(data.cells.map((c) => [`${c.card_id}|${c.subject_id}`, c]));
  // 有效期与预算年度有交集的卡（2027 年度起是上一年 11-01 至当年 10-31，与 allocate_line 一致）
  const inYear = data.cards.filter((c) => c.status === 'active' && day(c.start_date) <= budgetYearEnd(year) && day(c.cutoff_date) >= budgetYearStart(year))
    .sort((a, b) => RANK[a.end_rule] - RANK[b.end_rule] || endOf(a).localeCompare(endOf(b)) || a.card_no.localeCompare(b.card_no));
  const rest = (a: BudgetAlloc) => Math.max(num(a.amount) - num(a.used), 0);
  // 一个格子上别的行已经放上、还没用掉的预算
  const held = (key: string, except: string) => data.allocs.filter((a) => `${a.card_id}|${a.subject_id}` === key && a.line_id !== except).reduce((s, a) => s + rest(a), 0);
  const mapped = new Set(data.map.map((m) => m.category_id));
  const unmapped = [...new Set(lines.map((l) => l.category_id))].filter((c) => !mapped.has(c)).map((c) => cat.get(c)?.name ?? '');
  const open = lines.filter((l) => num(l.fixed) > num(l.allocated));
  const gap = open.reduce((s, l) => s + num(l.fixed) - num(l.allocated), 0);
  const fixedSum = lines.reduce((s, l) => s + num(l.fixed), 0), allocSum = lines.reduce((s, l) => s + num(l.allocated), 0);
  const go = (action: string) => rpc('advance_budget_year', { year, action, amount: null, on_date: null }).then(() => { reload(); onStage(); });

  // 经费卡上已答复可报销的支出类型，供财务岗判断这张卡能不能列支这一行的支出
  const typeName = new Map(data.types.map((tv) => [tv.id, tv.name]));
  const canPay = (cardId: string) => { const ok = data.rules.filter((r) => r.card_id === cardId && (r.verdict === 'yes' || r.verdict === 'conditional')).map((r) => `${typeName.get(r.expense_type_id) ?? ''}${r.verdict === 'conditional' ? t('（有条件）') : ''}`);
    return ok.length ? t('可报销：{0}', { 0: ok.join(t('、')) }) : t('尚无可报销答复'); };
  type Suggest = { parts: { card_id: string; subject_id: string; amount: string | number }[]; short: string | number } | null;
  // 经费卡由财务岗手动匹配，系统按算法推荐（0142）：尚未分配的行按推荐预填，已分配的保持原样、推荐写在说明里
  const allocAct = (l: LineExec, p?: Project, sug: Suggest = null): Act => {
    const mine = data.allocs.filter((a) => a.line_id === l.id);
    const rec = new Map((sug?.parts ?? []).map((x) => [`${x.card_id}|${x.subject_id}`, num(x.amount)]));
    const prefill = mine.length === 0;
    const subs = new Set(data.map.filter((m) => m.category_id === l.category_id).map((m) => m.subject_id));
    const cand = inYear.flatMap((c) => subjectsOf(data.subjects, { id: c.card_id, template_id: c.template_id }).filter((s) => subs.has(s.id)).map((s) => ({ c, s })));
    const keys = new Set(cand.map(({ c, s }) => `${c.card_id}|${s.id}`));
    const extra = mine.filter((a) => !keys.has(`${a.card_id}|${a.subject_id}`));
    const fields: Field[] = [
      ...cand.map(({ c, s }): Field => { const k = `${c.card_id}|${s.id}`; const free = num(cell.get(k)?.avail) - held(k, l.id); const cur = mine.find((a) => `${a.card_id}|${a.subject_id}` === k);
        const r = rec.get(k);
        return { name: k, type: 'number', required: false, value: cur ? String(num(cur.amount)) : prefill && r ? String(r) : '',
          label: t('{0}{name} · {1}（{2}，{3} 止；尚可分配 {4}{5}；{6}）', { 0: r ? t('【推荐 ') + money(r) + t('】') : '', name: c.name, 1: s.name, 2: END_RULE[c.end_rule], 3: endOf(c), 4: money(free), 5: cur && num(cur.used) > 0 ? t('，该行已用 {0}', { 0: money(cur.used) }) : '', 6: canPay(c.card_id) }) }; }),
      ...extra.map((a): Field => ({ name: `${a.card_id}|${a.subject_id}`, type: 'number', required: false, value: String(num(a.amount)), label: t('{card_name} · {subject_name}（不在科目对应范围内）', { card_name: a.card_name, subject_name: a.subject_name }) })),
    ];
    return { title: t('核算：{0} · {purpose}', { 0: p?.name ?? '', purpose: l.purpose }), submitLabel: t('保存'), fields,
      hint: fields.length === 0 ? t('「{0}」尚未对应学校科目，或没有有效期覆盖 {year} 年的经费卡。请先在「预算参数」中设置科目对应，并在「项目管理」中开出经费卡。', { 0: cat.get(l.category_id)?.name ?? '', year })
        : t('核定数 {0}。由财务岗决定分配到哪些经费卡，合计不得超过核定数，不使用的经费卡留空。{1}{2}', { 0: money(l.fixed), 1: rec.size ? (prefill ? t('已按系统推荐预填（标有【推荐】），') : t('系统推荐见标有【推荐】的经费卡，')) + t('推荐先用设了下达优先级的经费卡（在经费卡详情的「修改」中设置，数值小者优先），其余按到期回收优先和可用余额计算，不看能否列支，请对照每张卡的可报销答复核对后修改。放不到任何项目·科目上的行，驳回给课题负责人。') : t('系统没有可推荐的经费卡。'), 2: sug && num(sug.short) > 0 ? t('可用余额不足，推荐后仍差 {0}。', { 0: money(sug.short) }) : '' }),
      run: (v) => rpc('allocate_line', { id: l.id, parts: Object.entries(v).filter(([, x]) => Number(x) > 0).map(([k, x]) => { const [card_id, subject_id] = k.split('|'); return { card_id, subject_id, amount: Number(x) }; }) }).then(reload) };
  };

  const recall = inYear.filter((c) => c.end_rule === 'recall');
  const onCard = (id: string) => data.allocs.filter((a) => a.card_id === id).reduce((s, a) => s + rest(a), 0);
  const byProject = projects.map((p) => ({ p, rows: lines.filter((l) => l.project_id === p.id) })).filter((x) => x.rows.length > 0);

  // 第 06 步：学校下达。财务岗按项目报学校（第 05 步）、学校下达后在这里登记，年度进入执行
  const school = (
    <section className="card" id="school-issue">
      <h3>{t('学校下达')} {y.stage === 'fixed' ? <Badge tone="warn">{t('未登记')}</Badge> : y.stage === 'issued' ? <Badge tone="ok">{t('已登记')}</Badge> : <Badge>{t('已决算')}</Badge>}</h3>
      <p className="hint">{y.stage === 'fixed' ? t('学校在学校系统下达年度预算后，财务岗在这里登记。登记后年度进入第 07 步执行：调剂、调整核定数、复盘开放；没有明细的课题不能再提交明细。')
        : y.stage === 'issued' ? t('{0} 登记学校已下达，年度在执行中。', { 0: day(y.issued_at) }) : t('{year} 年度已决算。', { year })}</p>
      <div className="tiles">
        <div className="tile"><div className="k">{t('核定数合计')}</div><div className="v">{money(fixedSum)}</div><div className="f">{lines.length} {t('行预算')}</div></div>
        <div className="tile"><div className="k">{t('已放到经费卡')}</div><div className="v">{money(allocSum)}</div><div className="f">{lines.length - open.length} {t('行放完')}</div></div>
        <div className="tile"><div className="k">{t('尚未放到经费卡')}</div><div className={`v ${gap > 0 ? 'bad' : ''}`}>{money(gap)}</div><div className="f">{open.length} {t('行')}</div></div>
      </div>
      {y.stage === 'fixed' && <div className="actions" style={{ justifyContent: 'flex-start' }}>
        <button className={open.length > 0 ? 'ghost' : ''} disabled={open.length > 0} title={open.length > 0 ? t('尚有预算行未放到经费卡，先在第 04 步核算') : undefined}
          onClick={() => setAct({ title: t('登记 {year} 年度学校已下达', { year }), submitLabel: t('登记'), fields: [],
            hint: t('{length} 行预算、合计 {0} 已全部放到经费卡。登记后年度进入执行：调剂、调整核定数、复盘开放；没有明细的课题不能再提交明细。', { length: lines.length, 0: money(fixedSum) }), run: () => go('issue') })}>{t('登记学校已下达')}</button>
        {open.length > 0 && <span className="sub2">{tn('尚有 {length} 行未放到经费卡，先在「{0}」放完。', { length: open.length, 0: <a href={yearHref(year, '04')}>{t('第 04 步 · 核算')}</a> })}</span>}
      </div>}
    </section>
  );
  if (part === 'school') return <>{school}{act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={act.run} onClose={() => setAct(null)} />}</>;

  return (
    <>
      <section className="card" id="issue">
        <h3>{t('核算到经费卡')} {y.stage === 'fixed' ? <Badge tone="warn">{t('核算中')}</Badge> : y.stage === 'issued' ? <Badge tone="ok">{t('学校已下达')}</Badge> : <Badge>{t('已决算')}</Badge>}</h3>
        <p className="hint">{y.stage === 'fixed' ? t('一个课题的各行放到经费卡后，在下一节「按课题核算」点「核算完成」，这个课题即可提交支出申请。各课题核算完后，到第 05 步按项目汇总报学校，学校下达后在第 06 步登记。')
          : y.stage === 'issued' ? t('{0} 登记学校已下达。复盘时调增核定数的行须在此补放到经费卡；调减部分系统已自动收回。', { 0: day(y.issued_at) }) : t('{year} 年度已决算，核算记录仅供查看。', { year })}</p>
        {unmapped.length > 0 && <div className="msg bad">{tn('以下预算科目尚未对应学校科目，推荐分配时无法匹配经费卡：{0}。', { 0: unmapped.join(t('、')) })}<a href={yearHref('', 'settings')}>{t('前往年度预算的设置')}</a></div>}
        {note && <div className="msg ok" role="status">{note}</div>}
        <div className="tiles">
          <div className="tile"><div className="k">{t('核定数合计')}</div><div className="v">{money(fixedSum)}</div><div className="f">{lines.length} {t('行预算')}</div></div>
          <div className="tile"><div className="k">{t('已放到经费卡')}</div><div className="v">{money(allocSum)}</div><div className="f">{lines.length - open.length} {t('行放完')}</div></div>
          <div className="tile"><div className="k">{t('尚未放到经费卡')}</div><div className={`v ${gap > 0 ? 'bad' : ''}`}>{money(gap)}</div><div className="f">{open.length} {t('行')}</div></div>
        </div>
        {editable && y.stage === 'fixed' && director && allocSum === 0 && <div className="actions" style={{ justifyContent: 'flex-start' }}>
          {y.stage === 'fixed' && director && allocSum === 0 && <button className="ghost" onClick={() => setAct({ title: t('退回核定'), danger: true, submitLabel: t('退回'), fields: [], hint: t('退回核定阶段，可重新调整各行核定数和年度总预算。'), run: () => go('reopen') })}>{t('退回核定')}</button>}
        </div>}
      </section>

      {!part && school}

      {y.stage === 'fixed' && <section className="card">
        <h3>{t('按课题核算')} <span className="h3sub">{t('财务岗点「核算完成」后，这个课题及其研究单元即可提交支出申请，批不批由财务岗定；不等其他课题，也不等学校下达')}</span></h3>
        {data.topics.length === 0 ? <Empty>{tn('还没有课题提交 {year} 年度预算。', { year })}</Empty> : (
          <div className="scroll"><table className="tight">
            <thead><tr><th>{t('课题')}</th><th>{t('预算')}</th><th className="r">{t('核定数')}</th><th className="r">{t('已放到经费卡')}</th><th>{t('核算')}</th><th /></tr></thead>
            <tbody>{[...data.topics].sort((a, b) => a.code.localeCompare(b.code)).map((tv) => (
              <tr key={tv.project_id}><td>{tv.name}<span className="sub2">{tv.code}</span></td><td>{BST[tv.status] ?? tv.status}</td>
                <td className="r">{money(tv.fixed)}</td><td className="r">{money(tv.allocated)}</td>
                <td>{tv.issued_at ? <><Badge tone="ok">{t('已核算')}</Badge><span className="sub2">{tv.issued_by_name} {day(tv.issued_at)}{tv.issue_note ? ` · ${tv.issue_note}` : ''}</span></> : tv.status === 'submitted' ? <Badge tone="warn">{t('待核算')}</Badge> : <span className="sub2">{t('待课题提交')}</span>}</td>
                <td className="r">{tv.can_issue && num(tv.allocated) < num(tv.fixed) && <span className="sub2">{t('先在下方逐行放到经费卡')}</span>}
                  {tv.can_issue && num(tv.allocated) >= num(tv.fixed) && <button className="sm" onClick={() => setAct({ title: t('核算完成：{name}', { name: tv.name }), submitLabel: t('核算完成'), fields: [{ name: 'n', label: t('核算说明（选填）'), required: false }],
                    hint: t('核定数 {0}。各行已由财务岗放到经费卡，合计 {1}。核算完成后这个课题即可提交支出申请，批不批由财务岗定；课题负责人和研究单元成员会收到通知。', { 0: money(tv.fixed), 1: money(tv.allocated) }),
                    run: (v) => rpc('issue_topic', { year, project: tv.project_id, note: v.n || null }).then(() => { setNote(t('已核算完成：{name}', { name: tv.name })); reload(); }) })}>{t('核算完成')}</button>}
                  {tv.can_unissue && <button className="ghost sm" onClick={() => setAct({ title: t('撤回核算：{name}', { name: tv.name }), submitLabel: t('撤回'), danger: true, fields: [], hint: t('只能在还没有任何支出或在办申请时撤回；撤回后收回放到经费卡的数额。'),
                    run: () => rpc('unissue_topic', { year, project: tv.project_id }).then(() => { setNote(t('已撤回核算：{name}', { name: tv.name })); reload(); }) })}>{t('撤回核算')}</button>}</td></tr>))}</tbody>
          </table></div>)}
      </section>}

      <section className="card">
        <h3>{t('到期回收的经费卡须使用完毕')}</h3>
        <p className="hint">{t('到期回收经费卡的资金到期未使用完毕将由学校收回。核算时优先将预算放到此类经费卡；放完后仍未被预算覆盖的可用额即为将被收回的缺口，应追加预算安排支出，或提前向学校申请调整。')}</p>
        {recall.length === 0 ? <Empty>{year} {t('年内暂无到期回收的经费卡。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('经费卡')}</th><th>{t('到期日')}</th><th className="r">{t('当前可用')}</th><th className="r">{t('已放到该经费卡（未用）')}</th><th className="r">{t('无预算覆盖')}</th><th /></tr></thead>
            <tbody>{recall.map((c) => { const a = num(c.avail), h = onCard(c.card_id), d = a - h; return (
              <tr key={c.card_id}><td><a href={`#/card/${c.card_id}`}>{c.name}</a><span className="sub2">{c.card_no}</span></td><td>{endOf(c)}</td>
                <td className="r">{money(a)}</td><td className="r">{money(h)}</td><td className={`r ${d > 0.005 ? 'neg' : ''}`}>{money(Math.max(d, 0))}</td>
                <td>{d > 0.005 ? <Badge tone="bad">{t('将被收回')} {money(d)}</Badge> : <Badge tone="ok">{t('预算可用完')}</Badge>}</td></tr>); })}</tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h3>{t('各预算行分配情况')}</h3>
        {byProject.length === 0 ? <Empty>{t('暂无核定数大于 0 的预算行。')}</Empty> : (
          <div className="scroll"><table className="tight">
            <thead><tr><th>{t('研究单元')}</th><th>{t('科目')}</th><th>{t('用途')}</th><th className="r">{t('核定数')}</th><th className="r">{t('已分配')}</th><th>{t('经费卡 · 学校科目')}</th><th /></tr></thead>
            <tbody>{byProject.flatMap(({ p, rows }) => rows.map((l, i) => { const mine = data.allocs.filter((a) => a.line_id === l.id).sort((a, b) => RANK[a.end_rule] - RANK[b.end_rule]); const d = num(l.fixed) - num(l.allocated); return (
              <tr key={l.id}>{i === 0 && <td rowSpan={rows.length}>{p.name}<span className="sub2">{p.code}</span></td>}
                <td>{cat.get(l.category_id)?.name ?? '—'}</td><td className="wrap">{l.purpose}</td><td className="r">{money(l.fixed)}</td>
                <td className={`r ${d > 0.005 ? 'neg' : ''}`}>{money(l.allocated)}{d > 0.005 && <span className="sub2">{t('差额')} {money(d)}</span>}</td>
                <td className="wrap">{mine.length === 0 ? <span className="sub2">{t('尚未分配')}</span> : mine.map((a) => (
                  <div key={a.id}>{a.card_name} · {subject.get(a.subject_id)?.name ?? a.subject_name} <b>{money(a.amount)}</b>{a.end_rule === 'recall' && <> <Badge tone="warn">{t('回收')}</Badge></>}
                    {num(a.used) > 0 && <span className="sub2">{t('已用')} {money(a.used)}</span>}</div>))}</td>
                <td className="r">{editable && <button className="ghost sm" onClick={async () => { let sug: Suggest = null; try { sug = await rpc('suggest_allocation', { id: l.id }) as Suggest; } catch { sug = null; } setAct(allocAct(l, p, sug)); }}>{mine.length ? t('修改') : t('分配')}</button>}</td></tr>); }))}</tbody>
          </table></div>
        )}
      </section>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel} danger={act.danger} onSubmit={act.run} onClose={() => setAct(null)} />}
    </>
  );
}
