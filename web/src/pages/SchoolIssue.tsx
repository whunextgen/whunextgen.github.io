import { rpc, type BudgetYear, type Me, type SchoolApply, type SchoolProject, type SchoolReject } from '../api';
import { can, day, money, num, type Field } from '../base';
import { Button, Empty, SectionHead, Status, TableBox } from '../native/kit';
import { t } from '../i18n';
import type { Act } from './Caps';
import { usePrimaryInToolbar } from './budgetChrome';

// 05 报学校、06 学校下达按项目登记卡号（0314）。
// 05：财务岗按项目点「已报学校」，按当前已放（预算行的放法 + API 充值行）存一份快照；之后已放有变动的标「有变动」，再报一次。
// 06：学校下达后按项目登记经费卡（选已有的或新开）和各科目下达数；本年度该项目还没挂卡的放法和等着的支出申请随即挂上。
//     科目对不上的不挂，列出来回 04 重放；已放多于下达的科目标「超出学校下达」，不挡登记。
//     学校驳回或只批一部分的（0354），在 06 按项目登记，重新报学校或登记下达时了结。

export const schoolEditable = (me: Me, y: BudgetYear) => can(me, 'budget.issue') && (y.stage === 'fixed' || y.stage === 'issued');

// 05：每个项目一行
export function SchoolApplyTable({ me, y, rows, setAct, reload }: { me: Me; y: BudgetYear; rows: SchoolProject[]; setAct: (a: Act) => void; reload: () => void }) {
  const year = y.year, edit = schoolEditable(me, y);
  const list = rows.filter((r) => r.year === year && num(r.placed) > 0).sort((a, b) => a.fund_project_name.localeCompare(b.fund_project_name));
  const applyAct = (r: SchoolProject) => schoolApplyAct(year, r, reload);
  // 改版后的预算页：还没报、有变动的由工具栏「登记已报学校」办，这里只留已报且没变动的「再报一次」（学校退回后重报用）
  const inToolbar = usePrimaryInToolbar();
  return (
    <section id="apply-status">
      <SectionHead note={t('{year} 年度 · 按项目', { year })}>{t('报学校')}</SectionHead>
      <p className="mb-3 px-1 text-sub text-muted-foreground">{t('按项目到学校系统填好各科目的预算后，点「已报学校」记下报送日和金额。04 放法再有变动的标「有变动」，到学校改好后再报一次。')}</p>
      {list.length === 0 ? <Empty>{t('还没有预算行放到项目上。先在第 04 步核算。')}</Empty> : (
        <TableBox tight>
          <thead><tr><th>{t('项目')}</th><th className="r">{t('已放合计')}</th><th>{t('已报学校')}</th><th /></tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.fund_project_id} data-apply={r.fund_project_id}><td>{r.fund_project_name}</td><td className="r">{money(r.placed)}</td>
              <td>{r.applied_on ? <>{day(r.applied_on)} · {money(r.applied ?? 0)}{r.applied_by_name && <span className="ml-2 text-small text-muted-foreground">{r.applied_by_name}</span>}
                {r.changed && <> <Status tone="wait">{t('有变动')}</Status></>}</> : <span className="text-small text-muted-foreground">{t('还没报')}</span>}</td>
              <td className="r">{edit && (!inToolbar || (r.applied_on && !r.changed)) && <Button size="sm" onClick={() => setAct(applyAct(r))}>{r.applied_on ? t('再报一次') : t('已报学校')}</Button>}</td></tr>))}</tbody>
        </TableBox>)}
    </section>
  );
}

// 06：每个项目一行，登记学校下达、撤销登记、登记学校驳回或少给
export function SchoolIssueTable({ me, y, rows, applies, rejects, setAct, reload }: { me: Me; y: BudgetYear; rows: SchoolProject[]; applies: SchoolApply[]; rejects: SchoolReject[]; setAct: (a: Act) => void; reload: () => void }) {
  const year = y.year, edit = schoolEditable(me, y);
  const list = rows.filter((r) => r.year === year && (num(r.placed) > 0 || r.issue_id)).sort((a, b) => a.fund_project_name.localeCompare(b.fund_project_name));
  const openOf = (r: SchoolProject) => rejects.find((x) => x.open && x.year === year && x.fund_project_id === r.fund_project_id);
  const registerAct = (r: SchoolProject) => schoolRegisterAct(year, r, applies, reload);
  const inToolbar = usePrimaryInToolbar();   // 改版后的预算页：「登记学校下达」在工具栏上（选项目），这里只留驳回、撤销登记
  const undoAct = (r: SchoolProject): Act => ({ title: t('撤销登记：{0}', { 0: r.fund_project_name }), submitLabel: t('撤销登记'), danger: true, fields: [],
    hint: t('摘下这次挂到经费卡 {0} 上的放法和支出申请，科目下达数减回去；卡是这次新开、别处没用过的一并删掉。挂上的预算已有承诺的支出时不能撤销。', { 0: r.card_no ?? '' }),
    run: () => rpc('undo_school_issue', { year, project: r.fund_project_id }).then(reload) });
  // 学校驳回或少给（0354）：登记后通知课题负责人和财务岗；重新报学校或登记下达时了结
  // 重新核算的范围由财务岗当场选（0641）：只重放这个项目（默认），或整年重新核算（再确认一次后果）
  const rejectRun = (r: SchoolProject, v: Record<string, string>) => rpc('register_school_reject', { year, fund_project_id: r.fund_project_id, kind: v.kind, note: v.note,
    amount: v.kind === 'reduced' ? num(v.amount || null) || 0 : null, scope: v.scope || 'project' }).then(reload);
  const yearConfirm = (r: SchoolProject, v: Record<string, string>): Act => ({ title: t('整年重新核算？'), submitLabel: t('整年重新核算'), danger: true, fields: [],
    hint: t('{year} 年度各课题的核算一起撤回，回到第 04 步重新放；项目「{0}」上的预算行退回待重放。已经发生的支出和在办的申请不受影响，但重新核算完成之前，当年所有课题都不能提新的支出申请。课题负责人和成员会收到通知。', { year, 0: r.fund_project_name }),
    run: () => rejectRun(r, v) });
  const rejectAct = (r: SchoolProject): Act => {
    const fields: Field[] = [
      { name: 'kind', label: t('学校怎么处理的'), options: [['rejected', t('驳回，整个项目不批')], ['reduced', t('少给，只批一部分')]] },
      { name: 'amount', label: t('学校同意的数（元，少给时填）'), type: 'number', required: false },
      { name: 'note', label: t('学校说的原因（照批复或退回的话写）'), type: 'area' },
      { name: 'scope', label: t('重新核算的范围'), type: 'radio', value: 'project', options: [
        ['project', t('只重放这个项目：放在这个项目上的预算行退回待重放，只这几行暂停提新支出，其余照常，年度不回退')],
        ['year', t('整年重新核算：撤回整年的核算（有支出也可以），重新核算完成前当年所有课题都不能提新的支出申请')]] },
    ];
    return { title: t('登记学校驳回或少给：{0}', { 0: r.fund_project_name }), submitLabel: t('登记'), fields,
      hint: t('学校把报的预算驳回或只批一部分时登记在这里，课题负责人和财务岗会收到通知。重新放好后在第 04 步点「核算完成」，记为核算第 N 版，再到第 05 步重新报学校；这个项目上已经不放预算的，核算完成时自动了结。已登记下达的项目要先撤销登记。'),
      run: (v) => {
        if (v.scope === 'year') { setTimeout(() => setAct(yearConfirm(r, v)), 0); return Promise.resolve(); }
        return rejectRun(r, v);
      } };
  };
  return (
    <TableBox tight id="school-projects">
      <thead><tr><th>{t('项目')}</th><th className="r">{t('已放')}</th><th>{t('已报学校')}</th><th>{t('学校下达')}</th><th /></tr></thead>
      <tbody>{list.length === 0 ? <tr><td colSpan={5}><Empty>{t('还没有预算行放到项目上。')}</Empty></td></tr> : list.map((r) => { const or = openOf(r); return (
        <tr key={r.fund_project_id} data-issue={r.fund_project_id} data-reject={or ? (or.kind === 'reduced' ? 'reduced' : 'rejected') : undefined}>
          <td className="wrap">{r.fund_project_name}
            {(r.unattached ?? []).length > 0 && <div className="mt-1 text-small text-bad" data-mismatch="1">{t('科目对不上，没挂卡（回 04 重放）：')}{(r.unattached ?? []).map((u) => `${u.label} · ${u.subject_name} ${money(u.amount)}`).join(t('；'))}</div>}
            {(r.over ?? []).length > 0 && <div className="mt-1 text-small text-bad" data-over="1">{t('超出学校下达：')}{(r.over ?? []).map((o) => t('{0} 已放 {1}，下达 {2}', { 0: o.subject_name, 1: money(o.placed), 2: money(o.issued) })).join(t('；'))}</div>}
            {or && <div className="mt-1 text-small text-bad" data-reject-note="1">{or.kind === 'reduced' ? t('学校少给，同意 {0}：', { 0: money(or.amount) }) : t('学校驳回：')}{or.note}<span className="ml-2 text-small text-muted-foreground"> {or.registered_by_name ? t(' · {name} ', { name: or.registered_by_name }) : ''}{day(or.registered_at)}</span>{or.scope && <span className="sub2" data-reject-scope={or.scope}>{or.scope === 'year' ? t('整年重新核算') : t('只重放这个项目')}{or.reaccount_n ? t(' · 第 {0} 版核算已完成，待重新报学校', { 0: or.reaccount_n }) : t(' · 重放中')}</span>}</div>}</td>
          <td className="r">{money(r.placed)}</td>
          <td>{r.applied_on ? <>{day(r.applied_on)} · {money(r.applied ?? 0)}{r.changed && <> <Status tone="wait">{t('有变动')}</Status></>}</> : <span className="text-small text-muted-foreground">{t('还没报')}</span>}</td>
          <td>{r.issue_id ? <><Status tone="done">{r.card_no}</Status> {money(r.issued ?? 0)}<span className="ml-2 text-small text-muted-foreground">{day(r.issued_on)}{r.card_created ? t(' · 新开的卡') : ''}</span></>
            : num(r.cardless) > 0 ? <Status tone="wait">{t('未登记')}</Status> : <span className="text-small text-muted-foreground">{t('已全部挂卡')}</span>}</td>
          <td className="r"><div className="flex flex-wrap justify-end gap-2">
            {edit && !r.issue_id && !inToolbar && <Button size="sm" onClick={() => setAct(registerAct(r))}>{t('登记学校下达')}</Button>}
            {edit && !r.issue_id && r.applied_on && !or && <Button size="sm" onClick={() => setAct(rejectAct(r))}>{t('登记学校驳回或少给')}</Button>}
            {edit && r.can_undo && <Button size="sm" onClick={() => setAct(undoAct(r))}>{t('撤销登记')}</Button>}
          </div></td></tr>); })}</tbody>
    </TableBox>
  );
}

// 登记学校下达（06）的表单：本页每个项目一行的按钮和改版后预算页工具栏上的「登记学校下达」（native/finance/Budget.tsx）共用
export function schoolRegisterAct(year: number, r: SchoolProject, applies: SchoolApply[], reload: () => void): Act {
    const subs = new Map<string, string>();
    for (const c of r.cards) for (const s of c.subjects) subs.set(s.id, s.name);
    for (const s of r.new_subjects) subs.set(s.id, s.name);
    const applied = new Map(applies.filter((a) => a.year === year && a.fund_project_id === r.fund_project_id).map((a) => [a.subject_id, a.applied ?? a.placed]));
    const shown = [...subs.entries()].filter(([id]) => applied.has(id) || r.cards.length === 0 || r.cards.some((c) => c.subjects.some((s) => s.id === id)));
    const fields: Field[] = [
      { name: 'card', label: t('经费卡'), required: false, value: r.cards[0]?.id ?? '', options: [...r.cards.map((c): [string, string] => [c.id, t('{0} {1}（{2} 至 {3}）', { 0: c.card_no, 1: c.name, 2: day(c.start_date), 3: day(c.cutoff_date) })]), ['', t('新开一张卡')]] },
      { name: 'card_no', label: t('新卡卡号（新开时填）'), required: false },
      { name: 'name', label: t('新卡名称（空着即项目名称）'), required: false },
      { name: 'start', label: t('新卡下达日'), type: 'date', required: false, value: r.year_start },
      { name: 'cutoff', label: t('新卡单据截止日'), type: 'date', required: false, value: r.year_end },
      { name: 'on', label: t('学校下达日'), type: 'date', value: new Date().toISOString().slice(0, 10) },
      ...shown.map(([id, name]): Field => ({ name: `amt_${id}`, label: t('{0} 学校下达数（元）', { 0: name }), type: 'number', required: false, value: applied.has(id) ? String(num(applied.get(id))) : '0' })),
    ];
    return { title: t('登记学校下达：{0}', { 0: r.fund_project_name }), submitLabel: t('登记'), fields,
      hint: t('选这个项目已有、有效期覆盖本年度的经费卡，或新开一张。各科目下达数默认是报学校的数，学校少给了照实填；不在所选卡上的科目不计。登记后本年度这个项目还没挂卡的放法和等着的支出申请都挂到这张卡上，科目对不上的列出来回 04 重放。'),
      run: (v) => {
        const card = r.cards.find((c) => c.id === v.card);
        const ok = new Set(card ? card.subjects.map((s) => s.id) : r.new_subjects.map((s) => s.id));
        const amounts = shown.filter(([id]) => ok.has(id)).map(([id]) => ({ subject_id: id, amount: num(v[`amt_${id}`]) }));
        return rpc('register_school_issue', { year, project: r.fund_project_id, card: card?.id ?? null, amounts, on: v.on || null,
          card_no: card ? null : v.card_no || null, name: card ? null : v.name || null, start: card ? null : v.start || null, cutoff: card ? null : v.cutoff || null }).then(reload);
      } };
  }

// 已报学校（05）的表单：本页和改版后预算页共用
export const schoolApplyAct = (year: number, r: SchoolProject, reload: () => void): Act => ({ title: t('已报学校：{0}', { 0: r.fund_project_name }), submitLabel: t('已报学校'),
  hint: t('按这个项目当前已放的各科目合计（{0}）记一份报学校的快照。之后 04 有变动的会标「有变动」，改好后再报一次，旧的记录留底。', { 0: money(r.placed) }),
  fields: [{ name: 'on', label: t('报送日'), type: 'date', value: new Date().toISOString().slice(0, 10) }],
  run: (v) => rpc('apply_school', { year, project: r.fund_project_id, on: v.on || null }).then(reload) });
