import { rpc, useViews, personLabel, type LaborEntry, type LaborLine, type Me, type PersonPick, type Project } from '../api';
import { money, num } from '../base';
import { Button, SectionHead, Status, TableBox, toneOf } from '../native/kit';
import { t } from '../i18n';
import type { Act } from './Caps';

// 劳务行经工资表发放（0315）：劳务费不走支出申请。课题负责人在课题页对劳务行「提报劳务」（人员、月份、金额、说明），
// 进那个月工资表的「课题提报」，由编工资表的人确认或退回。金额只给这一行的课题负责人和看全部工资的人看（api.labor_line / labor_entry 已按此筛）。
export const LABOR_STATUS: Record<LaborEntry['status'], [string, 'warn' | 'ok' | 'bad']> = { pending: [t('待确认'), 'warn'], confirmed: [t('已确认'), 'ok'], returned: [t('已退回'), 'bad'] };
export const ymOf = (d: string) => t('{0} 年 {1} 月', { 0: d.slice(0, 4), 1: Number(d.slice(5, 7)) });

export function LaborPanel({ topic, year, units, persons, setAct, reload }: {
  me: Me; topic: Project; year: number; units: Project[]; persons: PersonPick[]; setAct: (a: Act) => void; reload: () => void;
}) {
  const { data, reload: again } = useViews<{ lines: LaborLine[]; entries: LaborEntry[] }>({ lines: ['labor_line', { year: String(year) }], entries: ['labor_entry', { year: String(year) }] }, String(year));
  const mine = new Set([topic.id, ...units.map((u) => u.id)]);
  const lines = (data?.lines ?? []).filter((l) => l.year === year && mine.has(l.project_id));
  if (lines.length === 0) return null;
  const done = () => { again(); reload(); };
  const month0 = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
  const proposeAct = (l: LaborLine): Act => ({ title: t('提报劳务：{0}', { 0: l.purpose }), submitLabel: t('提报'),
    hint: t('劳务费通过工资表发放：提报后进那个月工资表的「课题提报」，由财务岗确认或退回。这一行剩余 {0}，超出的提报不了。', { 0: money(l.rest) }),
    fields: [
      { name: 'person', label: t('人员'), options: persons.map((p): [string, string] => [p.id, personLabel(p)]) },
      { name: 'month', label: t('月份'), type: 'month', value: month0 },
      { name: 'amount', label: t('金额（元）'), type: 'number' },
      { name: 'note', label: t('说明（选填）'), required: false },
    ],
    run: (v) => rpc('propose_labor', { line: l.id, person: v.person, month: `${v.month}-01`, amount: v.amount, note: v.note || null }).then(done) });
  const resubmitAct = (e: LaborEntry): Act => ({ title: t('改后重交：{0}', { 0: e.person_name }), submitLabel: t('重交'),
    hint: t('退回的劳务改金额或说明后重新提报，由财务岗再确认。'),
    fields: [{ name: 'amount', label: t('金额（元）'), type: 'number', value: String(e.amount) }, { name: 'note', label: t('说明（选填）'), required: false, value: e.note ?? '' }],
    run: (v) => rpc('resubmit_labor', { id: e.id, amount: v.amount, note: v.note || null }).then(done) });
  const withdrawAct = (e: LaborEntry): Act => ({ title: t('撤回提报：{0}', { 0: e.person_name }), submitLabel: t('撤回'), danger: true, fields: [],
    run: () => rpc('withdraw_labor', { id: e.id }).then(done) });
  return (
    <section id="sec-labor">
      <SectionHead note={t('{year} 年度劳务行 · 经工资表发放', { year })}>{t('劳务')}</SectionHead>
      <p className="mb-3 px-1 text-sub text-muted-foreground">{t('劳务费不走支出申请，通过每月工资表发放：对劳务行点「提报劳务」，财务岗在工资表里确认后发放，计入这一行的已用。本栏只有课题负责人和财务岗看得到。')}</p>
      {lines.map((l) => {
        const es = (data?.entries ?? []).filter((e) => e.line_id === l.id).sort((a, b) => b.month.localeCompare(a.month) || a.person_name.localeCompare(b.person_name, 'zh'));
        return (
          <div key={l.id} data-labor-line={l.id} className="mt-4">
            <div className="mb-2 flex flex-wrap items-center gap-2 px-1"><b>{l.purpose}</b><span className="text-small text-muted-foreground">{t('核定数')} {money(l.fixed)} · {t('已用')} {money(l.used)} · {t('剩余')} {money(l.rest)}</span>
              {!l.live && <Status tone="wait">{t('还不能发放')}</Status>}
              {l.mine && l.live && num(l.rest) > 0 && <Button size="sm" onClick={() => setAct(proposeAct(l))}>{t('提报劳务')}</Button>}</div>
            {es.length > 0 && <TableBox tight>
              <thead><tr><th>{t('月份')}</th><th>{t('人员')}</th><th className="r">{t('金额')}</th><th>{t('状态')}</th><th>{t('说明')}</th><th /></tr></thead>
              <tbody>{es.map((e) => (
                <tr key={e.id} data-entry={e.id}><td>{ymOf(e.month)}</td><td>{e.person_name}</td><td className="r">{money(e.amount)}</td>
                  <td><Status tone={toneOf(LABOR_STATUS[e.status][1])}>{LABOR_STATUS[e.status][0]}</Status>{e.source === 'salary' && <span className="ml-2 text-small text-muted-foreground">{t('工资条计入')}</span>}</td>
                  <td className="wrap">{e.note ?? ''}{e.status === 'returned' && e.decide_note && <span className="ml-2 text-small text-bad">{t('退回原因：')}{e.decide_note}</span>}</td>
                  <td className="r"><div className="flex flex-wrap justify-end gap-2">{e.can_withdraw && e.status === 'returned' && e.source === 'topic' && <Button size="sm" onClick={() => setAct(resubmitAct(e))}>{t('改后重交')}</Button>}{e.can_withdraw && <Button size="sm" onClick={() => setAct(withdrawAct(e))}>{t('撤回')}</Button>}</div></td></tr>))}</tbody>
            </TableBox>}
          </div>);
      })}
    </section>
  );
}
