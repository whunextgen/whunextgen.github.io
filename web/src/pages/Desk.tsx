import { useRef, useState } from 'react';
import { saveEdit } from '../finedit';
import { rpc, useViews, type BudgetCategory, type BudgetYear, type Card, type CategorySubject, type Me, type Subject } from '../api';
import { can, day, today, type Field } from '../base';
import { ActDialog, Button, Empty, Foot, Loading, PageHeader, Status } from '../native/kit';
import { Pane, PlainTable } from '../native/pane';
import { STAGE_TEXT } from './Budget';
import { Backfill, SchoolImport } from './Import';
import { t } from '../i18n';
import { yearHref } from '../nav';

// 财务工作台：年度预算用到的设置都在这里改，不写死在系统里。原「预算参数」页（#/desk），现在是「财务 › 年度预算」页头的「设置」（embed：不出页头）
export function Desk({ me, embed }: { me: Me; embed?: boolean }) {
  const { data, error, reload } = useViews<{ years: BudgetYear[]; cats: BudgetCategory[]; map: CategorySubject[]; subjects: Subject[]; cards: Card[] }>({
    years: ['budget_year'], cats: ['budget_category'], map: ['category_subject'], subjects: ['subject'], cards: ['card'] });
  const [link, setLink] = useState<BudgetCategory | null>(null);
  const linkWas = useRef<string[]>([]);   // 打开「对应学校科目」时看到的
  const [yr, setYr] = useState<BudgetYear | 'new' | null>(null);
  const [cat, setCat] = useState<BudgetCategory | 'new' | null>(null);
  if (!data) return <Loading error={error} />;
  const y = yr === 'new' ? null : yr, c = cat === 'new' ? null : cat;
  const next = Number(today().slice(0, 4)) + 1;
  const cats = data.cats.slice().sort((a, b) => a.sort - b.sort);
  const tpl = new Map(data.cards.map((c) => [c.template_id, c.template_name]));
  const cardName = new Map(data.cards.map((c) => [c.card_id, c.name]));   // 经费卡自编的预算科目按卡名列出
  const subs = data.subjects.slice().sort((a, b) => (tpl.get(a.template_id) ?? '').localeCompare(tpl.get(b.template_id) ?? '', 'zh') || a.sort - b.sort);
  const linked = (id: string) => subs.filter((s) => data.map.some((m) => m.category_id === id && m.subject_id === s.id));
  return (
    <>
      {!embed && <PageHeader title={t('预算参数')} />}
      <p className="max-w-prose text-sub text-muted-foreground">{t('年度预算截止日、预算科目及其对应的学校科目在此调整，学校系统导出的文件也在此导入；经费卡和用户在「权限管理」中管理。')}</p>
      <Pane title={t('年度预算')} actions={<Button onClick={() => setYr('new')}>{t('启动新年度预算')}</Button>}>
        {data.years.length === 0 ? <Empty>{t('暂无已启动的年度预算。')}</Empty> : <PlainTable label={t('年度预算')} rows={data.years.slice().sort((a, b) => b.year - a.year)} id={(r) => String(r.year)} cols={[
          { label: t('年度'), nw: true, cell: (r) => <a className="hover:text-brand hover:underline" href={yearHref(r.year)}>{r.year}</a> }, { label: t('当前环节'), nw: true, cell: (r) => <Status tone={r.stage === 'declare' ? 'wait' : 'doing'}>{STAGE_TEXT[r.stage]}</Status> },
          { label: t('申报截止日'), nw: true, cell: (r) => day(r.due_date) }, { label: t('报学校'), nw: true, cell: (r) => day(r.applied_on) }, { label: t('学校批复'), nw: true, cell: (r) => day(r.granted_on) },
          { label: '', act: true, cell: (r) => r.stage === 'declare' && <Button size="sm" onClick={() => setYr(r)}>{t('修改截止日')}</Button> }]} />}
      </Pane>
      <Pane title={t('预算科目')} actions={<Button onClick={() => setCat('new')}>{t('新增科目')}</Button>}>
        <PlainTable label={t('预算科目')} rows={cats} id={(r) => r.id} cols={[
          { label: t('名称'), cell: (r) => r.name }, { label: t('代码'), nw: true, cell: (r) => r.code }, { label: t('顺序'), r: true, cell: (r) => r.sort }, { label: t('劳务类'), nw: true, cell: (r) => (r.labor ? t('是') : '—') },
          { label: t('对应的学校科目'), cell: (r) => (linked(r.id).length === 0 ? (r.active ? <Status tone="alert">{t('尚未对应')}</Status> : '—') : [...new Set(linked(r.id).map((s) => s.name))].join(t('、'))) },
          { label: t('状态'), nw: true, cell: (r) => <Status tone={r.active ? 'done' : 'off'}>{r.active ? t('在用') : t('已停用')}</Status> },
          { label: '', act: true, cell: (r) => <><Button size="sm" onClick={() => { linkWas.current = linked(r.id).map((s) => s.id); setLink(r); }}>{t('对应学校科目')}</Button><Button size="sm" onClick={() => setCat(r)}>{t('修改')}</Button></> }]} />
        <Foot>{t('各研究单元申报年度预算时按以下科目填报。预算科目为中心内部口径；每个预算科目须对应到学校的经费卡科目，下达时据此确定该预算行可由哪张经费卡的哪个科目列支；未对应的科目不能自动分配。')}</Foot>
      </Pane>
      <SchoolImport finance={can(me, 'ledger.post')} />
      {can(me, 'ledger.post') && <Backfill />}
      {link && <ActDialog title={t('{name} 对应的学校科目', { name: link.name })} submitLabel={t('保存')} onClose={() => setLink(null)}
        hint={t('勾选该预算科目可列支的学校科目。不同经费卡的预算模板科目不同，各模板中可用的科目均须勾选。')}
        fields={[{ name: 'subjects', label: t('学校科目'), type: 'multi', required: false, value: linked(link.id).map((s) => s.id).join(','),
          options: subs.map((s): [string, string] => [s.id, s.card_id ? `${cardName.get(s.card_id) ?? t('经费卡')} · ${s.name}` : `${tpl.get(s.template_id) ?? t('模板')} · ${s.code} ${s.name}`]) }]}
        onSubmit={(v) => saveEdit('budget_category', link.id, { subjects: linkWas.current }, { subjects: v.subjects.split(',').filter(Boolean) }).then(reload)} />}
      {yr && <ActDialog title={y ? t('修改 {year} 年度预算申报截止日', { year: y.year }) : t('启动新年度预算')} submitLabel={t('保存')} onClose={() => setYr(null)}
        fields={[...(y ? [] : [{ name: 'year', label: t('年度'), type: 'number', value: String(next) } as Field]), { name: 'due', label: t('申报截止日'), type: 'date', value: y ? day(y.due_date) : '' }]}
        onSubmit={(v) => rpc('open_budget_year', { year: y?.year ?? Math.round(Number(v.year)), due_date: v.due }).then(reload)} />}
      {cat && <ActDialog title={c ? t('修改科目：{name}', { name: c.name }) : t('新增预算科目')} submitLabel={t('保存')} onClose={() => setCat(null)}
        fields={[{ name: 'code', label: t('代码'), value: c?.code }, { name: 'name', label: t('名称'), value: c?.name }, { name: 'sort', label: t('顺序'), type: 'number', value: String(c?.sort ?? (cats.at(-1)?.sort ?? 0) + 10) },
          { name: 'labor', label: t('劳务类（计入劳务上限）'), type: 'check', value: String(c?.labor ?? false) }, ...(c ? [{ name: 'active', label: t('在用'), type: 'check', value: String(c.active) } as Field] : [])]}
        onSubmit={(v) => (c ? saveEdit('budget_category', c.id, { code: c.code, name: c.name, labor: String(c.labor), sort: String(c.sort), active: String(c.active) }, { ...v, sort: String(Math.round(Number(v.sort))) })
          : rpc('save_budget_category', { id: null, code: v.code, name: v.name, labor: v.labor === 'true', sort: Math.round(Number(v.sort)), active: true })).then(reload)} />}
    </>
  );
}
