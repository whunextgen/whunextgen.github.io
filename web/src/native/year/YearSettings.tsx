// 设置 › 年终报告（0808）：只给中心负责人。开放、信给不给看两个开关，和已授权几人的总数；看不到别人的报告，也不列名字。动开关不发通知
import { useState } from 'react';
import { rpc, useViews } from '../../api';
import { day, today } from '../../base';
import { t } from '../../i18n';
import { yearName } from '../../nav';
import { type Act, ActHost, Button, Empty, Foot, Group, ListRow, Loading, Page, SectionHead } from '../kit';
import type { AdminRow, EntryRow } from './pages';

const inDays = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export function yearActs(c: AdminRow): Record<'open' | 'date' | 'close' | 'show' | 'hide', Act> {
  const name = yearName(c.year), until = c.closes_on && day(c.closes_on) >= today() ? day(c.closes_on) : inDays(30);
  const date = { name: 'until', label: t('看到哪天为止'), type: 'date' as const, value: until };
  const open = (v: Record<string, string>) => rpc('set_year_report_open', { year: c.year, open: true, closes_on: v.until });
  return {
    open: { label: t('开放'), title: t('开放{0}', { 0: name }), fields: [date], run: open,
      hint: <>{t('开放后，有报告的人菜单里多一项，本人授权后才看得到内容。正则不会自动发通知。')}{!c.letter_ready && <span className="mt-2 block text-foreground">{t('信还没有设成成员可读，现在开放的话，成员看到的没有这一屏。')}</span>}</> },
    date: { label: t('保存'), title: t('看到哪天为止'), fields: [date], run: open, hint: t('过了这一天，菜单里的这一项消失，内容也看不到了。') },
    close: { label: t('收回'), title: t('收回{0}', { 0: name }), danger: true, fields: [], run: () => rpc('set_year_report_open', { year: c.year, open: false }), hint: t('收回后成员就看不到了，可以再开放。本人的授权不变。') },
    show: { label: t('给成员看'), title: t('给成员看这封信'), danger: true, fields: [], run: () => rpc('set_year_letter_ready', { year: c.year, ready: true }), hint: t('请先在自己的报告里读过全文。以后信的内容有改动，会自动收起来，要再打开一次。') },
    hide: { label: t('收起'), title: t('收起这封信'), danger: true, fields: [], run: () => rpc('set_year_letter_ready', { year: c.year, ready: false }), hint: t('收起后成员的报告里没有这一屏。') },
  };
}

export function YearSettings() {
  const { data, error, reload } = useViews<{ all: AdminRow[]; has: EntryRow[] }>({ all: ['year_report_admin'], has: ['year_report_entry'] }, 'year-settings');
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} rows={3} />;
  if (!data.all.length) return <Page inner><Empty>{t('还没有导入年终报告。')}</Empty></Page>;
  return <Page inner>
    {[...data.all].sort((a, b) => b.year - a.year).map((c) => { const acts = yearActs(c), over = !!c.opened_at && !!c.closes_on && day(c.closes_on) < today(); return <section key={c.year}>
      <SectionHead>{yearName(c.year)}</SectionHead>
      <Group>
        <ListRow title={t('开放')} sub={!c.opened_at ? t('没有开放，成员看不到') : over ? t('已在 {0} 结束', { 0: day(c.closes_on!) }) : t('已开放，看到 {0} 为止', { 0: c.closes_on ? day(c.closes_on) : '—' })}>
          {c.opened_at ? <><Button size="sm" onClick={() => setAct(acts.date)}>{t('改日期')}</Button><Button size="sm" onClick={() => setAct(acts.close)}>{t('收回')}</Button></>
            : <Button size="sm" kind="primary" disabled={!c.reports} onClick={() => setAct(acts.open)}>{t('开放')}</Button>}</ListRow>
        <ListRow title={t('信')} sub={!c.has_letter ? t('还没有导入') : c.letter_ready ? t('成员可读') : t('成员读不到')}>
          {c.has_letter && <Button size="sm" onClick={() => setAct(c.letter_ready ? acts.hide : acts.show)}>{c.letter_ready ? t('收起') : t('给成员看')}</Button>}</ListRow>
        <ListRow title={t('已授权')} value={t('{0} / {1} 人', { 0: c.agreed, 1: c.reports })} />
        {data.has.some((x) => x.year === c.year) && <ListRow title={t('看自己的这一份')} sub={c.opened_at ? undefined : t('没有开放时是预览，同样先授权')} href={`#/year-report/${c.year}`} />}
      </Group></section>; })}
    <Foot>{t('每个人的报告只有本人看得到，这里只有总数。')}</Foot>
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </Page>;
}
