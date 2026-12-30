import { saveForm } from '../finedit';
import { rpc, type Card, type FundProject, type Template, type User } from '../api';
import { CLOSE_RULE, END_RULE_CHOICES, FUND_KIND, FUND_SOURCE, ROLE, day, money, num, today, type Field } from '../base';
import { t } from '../i18n';

interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 开错的卡可以删：只限还没有预算、支出和记录的，由后台把关
export const blankCard = (c: Card) => c.status === 'active' && num(c.orig) === 0 && num(c.actual) === 0 && num(c.commit) === 0;
// 项目、经费卡的办理（新建、修改、开卡、归入、删除、结题、上缴、学校项目号）：项目页的列表、详情和改版后的项目页（native/finance/Funds.tsx）共用
export type FundAct = Act;
export function fundActs(data: { projects: FundProject[]; cards: Card[]; templates: Template[]; users: User[] }, active: FundProject[]) {
  const thisYear = Number(today().slice(0, 4));
  const tplOpts = data.templates.map((tv): [string, string] => [tv.id, tv.name]);
  const owners = data.users.filter((u) => u.active).map((u): [string, string] => [u.id, t('{name}（{0}）', { name: u.name, 0: ROLE[u.role] })]);
  const cardsOf = (p: FundProject) => data.cards.filter((c) => c.project_id === p.id).sort((a, b) => b.year - a.year);
  const projectAct = (p?: FundProject): Act => { const a: Act = {
    title: !p ? t('新建项目') : p.auto ? t('据经费卡新建项目：{name}', { name: p.name }) : t('修改项目：{name}', { name: p.name }), label: p && !p.auto ? t('保存') : t('新建'),
    hint: t('经费卡到期处理两种：到期回收，结余由学校收回，回到项目的额度剩余，可重新申请；结转，结余带入下一张经费卡。项目结束处理选结余上缴的（如财政项目），结题时额度剩余记为上缴数。额度为该项目批复的总数，期限为项目起止日期，均按任务书或合同填写；经费卡的下达年度可以在期限之外，页面会给出提示。每次实际下达的经费另在项目下开经费卡。'),
    fields: [
      { name: 'name', label: t('项目名称'), value: p?.name },
      { name: 'source', label: t('来源渠道（选填）'), options: Object.entries(FUND_SOURCE), required: false, value: p?.source ?? '' },
      { name: 'fund_kind', label: t('经费性质（选填）'), options: Object.entries(FUND_KIND), required: false, value: p?.fund_kind ?? '' },
      { name: 'owner_id', label: t('负责人（选填）'), options: owners, required: false, value: p?.owner_id ?? '' },
      { name: 'quota', label: t('额度（元，选填；未填时不校验下达合计）'), type: 'number', required: false, value: p?.quota != null ? String(num(p.quota)) : '' },
      { name: 'period_start', label: t('期限开始（选填）'), type: 'date', required: false, value: p?.period_start ? day(p.period_start) : '' },
      { name: 'period_end', label: t('期限结束（选填）'), type: 'date', required: false, value: p?.period_end ? day(p.period_end) : '' },
      { name: 'template_id', label: t('科目模板'), options: tplOpts, value: p?.template_id },
      { name: 'end_rule', label: t('经费卡到期处理（经费卡到期后结余的去向，各经费卡默认按此）'), options: END_RULE_CHOICES, value: p?.end_rule ?? 'recall' },
      { name: 'close_rule', label: t('项目结束处理（项目结束时结余的处理）'), options: Object.entries(CLOSE_RULE), value: p?.close_rule ?? 'none' },
      { name: 'note', label: t('备注（选填）'), required: false, value: p?.note ?? '' },
    ],
    // 资料和项目结束处理一次存完；新建也是
    run: (v) => (p ? saveForm('fund_project', p.id, a.fields, v) : rpc('finance_edit', { what: 'fund_project', id: null, to: v, was: {}, note: null })),
  }; return a; };
  const openAct = (p: FundProject): Act => {
    const cs = cardsOf(p);
    // 第一张卡：今年不在项目期限里的，按期限的头一年或末一年带出
    const from = day(p.period_start), to = day(p.period_end), first = Math.max(p.period_start ? Number(from.slice(0, 4)) : 0, p.period_end ? Math.min(thisYear, Number(to.slice(0, 4))) : thisYear);
    const year = cs.length === 0 ? first : !cs.some((c) => c.year === thisYear) ? Math.max(cs[0].year + 1, thisYear) : thisYear;
    const prev = cs.find((c) => c.year === year - 1);
    return {
      title: t('开经费卡：{name}', { name: p.name }), label: t('开卡'),
      hint: t('经费卡记项目某次下达的经费，可以跨年度使用，到单据截止日为止。同一年度可开多张（如直接费、间接费各一张），各自填写名称；卡号按学校财务系统填写，同一下达年度内不得重复。{0}下达数可在导入学校明细账时按收入明细自动得出，也可按下达通知填写。', { 0: p.end_rule === 'carry' ? t('前一张卡结清后，结余自动带入下达年度更晚的同卡号经费卡。') : '' }),
      fields: [
        { name: 'year', label: t('下达年度'), type: 'number', value: String(year) },
        { name: 'card_no', label: t('经费卡号'), value: '' },
        { name: 'name', label: t('经费卡名称（选填，留空则与项目同名）'), required: false, value: '' },
        { name: 'applied', label: t('申请数（元，选填）'), type: 'number', required: false },
        { name: 'granted', label: t('下达数（元，选填；按下达通知填写）'), type: 'number', required: false },
        { name: 'start_date', label: t('下达日'), type: 'date', value: cs.length === 0 && p.period_start && from.startsWith(String(year)) ? from : `${year}-01-01` },
        { name: 'cutoff_date', label: t('单据截止日（经费卡有效期至此，可跨年度）'), type: 'date', value: prev ? `${year}${day(prev.cutoff_date).slice(4)}` : p.period_end && to.startsWith(String(year)) ? to : `${year}-12-31` },
        { name: 'settle_date', label: t('结清日（选填，到期自动提交结清）'), type: 'date', required: false, value: prev?.settle_date ? `${year}${day(prev.settle_date).slice(4)}` : '' },
      ],
      run: async ({ granted, ...v }) => { const id = await rpc('open_card', { project_id: p.id, ...v }); if (granted) await rpc('set_card_granted', { card_id: id, granted }).catch((e) => { throw new Error(t('卡已经开好，但下达数没存上：{0}。关掉这张表，在卡上再填。', { 0: (e as Error).message })); }); },
    };
  };
  // 把一张卡归到已有的项目下：科目模板相同的项目才可选
  const moveAct = (c: Card): Act => {
    const targets = active.filter((tv) => tv.id !== c.project_id && tv.template_id === c.template_id);
    return {
      title: t('归入项目：{card_no} · {year} 年', { card_no: c.card_no, year: c.year }), label: t('归入'),
      hint: targets.length === 0 ? t('暂无可归入的项目：须先新建项目，且其科目模板与该经费卡相同。')
        : t('归入后该经费卡成为所选项目该年度的经费卡之一，负责人和经费性质随项目，名称保留。卡上的预算、支出和入账记录不变。'),
      fields: targets.length === 0 ? [] : [{ name: 'project_id', label: t('项目'), options: targets.map((tv): [string, string] => [tv.id, tv.name]) }],
      run: (v) => (targets.length === 0 ? Promise.resolve() : rpc('move_card', { card_id: c.card_id, project_id: v.project_id })),
    };
  };
  // 开错的卡、建错的项目可以删：只限还没有预算、支出和记录的，由后台把关
  const delCardAct = (c: Card): Act => ({
    title: t('删除经费卡：{card_no} · {year} 年', { card_no: c.card_no, year: c.year }), label: t('删除'), danger: true, fields: [],
    hint: t('{name}。仅尚未录入预算、没有支出和其他记录的经费卡可以删除，删除后不可恢复。', { name: c.name }),
    run: () => rpc('delete_card', { card_id: c.card_id }),
  });
  const delProjectAct = (p: FundProject): Act => ({
    title: t('删除项目：{name}', { name: p.name }), label: t('删除'), danger: true, fields: [],
    hint: t('该项目下没有经费卡，可以删除。删除后不可恢复。'),
    run: () => rpc('delete_fund_project', { id: p.id }),
  });
  const closeAct = (p: FundProject): Act => ({
    title: t('结题：{name}', { name: p.name }), label: t('确认结题'), danger: true, fields: [],
    hint: t('结题后该项目不得再修改或开经费卡。各年的经费卡须已全部结清。'),
    run: () => rpc('close_fund_project', { id: p.id }),
  });
  // 结题时记下的结余：上缴学校后登记（0450，待办「结余上缴」链到这里）
  const returnAct = (p: FundProject): Act => ({
    title: t('登记结余已上缴：{name}', { name: p.name }), label: t('登记'), fields: [{ name: 'on', label: t('上缴日期'), type: 'date', value: today() }],
    hint: t('结题时记下的结余 {0}。上缴学校后在这里登记，财务岗的待办随之办结。', { 0: money(p.returned) }),
    run: (v) => rpc('confirm_project_return', { id: p.id, on: v.on || null }),
  });
  return { projectAct, openAct, moveAct, delCardAct, delProjectAct, closeAct, returnAct };
}
