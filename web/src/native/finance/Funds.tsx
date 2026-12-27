// 项目 › 项目：左边是项目，按剩余排；右边是选中的那一个：额度、花掉、剩余，名下的经费卡，项目信息。地址 /funds/<项目>（旧地址 /fund/<项目> 是同一页）。
// 剩余 = 额度 − 实际花掉（已入账 + 已承诺未入账），不按学校余额。经费卡「正常」不写，只写例外：快到期加粗，已结清灰字。金额不用金色（D6）。
// 主操作「新建项目」；修改、开经费卡、学校项目号、结题、上缴、删除是标题右边的按钮。办理规则同 pages/Funds.tsx（fundActs）。
import { useState } from 'react';
import { useViews, type Card, type FundProject, type Me, type Subject, type Template, type User } from '../../api';
import { fundActs } from '../../pages/Funds';
import { CLOSE_RULE, END_RULE, FUND_KIND, FUND_SOURCE, can, cardGranted, day, money, num, pct, today } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useIsMobile } from '@/hooks/use-mobile';
import { Loading, Segmented } from '../kit';
import { DataTable } from '../table';
import { PAGE } from '../more';
import { Blank, Btn, Facts, SectionHead, Stats } from '../split';
import { Acts, Bar, ListGroup, ListRow, ObjTitle, PrimaryBtn, RunAct, Split, useFinBar, useFormPage, type FinAct } from './kit';

// 一个项目实际花掉的：名下各卡的已入账加已承诺（批准后未入账）
export function fundSpent(p: FundProject, cards: Card[]) {
  const cs = cards.filter((c) => c.project_id === p.id);
  const actual = cs.reduce((s, c) => s + num(c.actual), 0), commit = cs.reduce((s, c) => s + num(c.commit), 0);
  return { actual, commit, spent: actual + commit };
}
export const daysTo = (d: string) => (Date.parse(day(d)) - Date.parse(today())) / 864e5;
const ym = (d: string | null) => (d ? day(d).slice(0, 7) : '—');

export function FinFunds({ me, arg = '', query = '' }: { me: Me; arg?: string; query?: string }) {
  const mobile = useIsMobile();
  const { data, error, reload } = useViews<{ projects: FundProject[]; cards: Card[]; templates: Template[]; users: User[]; subjects: Subject[] }>({
    projects: ['fund_project'], cards: ['card'], templates: ['template'], users: ['users'], subjects: ['subject'] });
  const [act, setAct] = useState<FinAct | null>(null);
  const staff = can(me, 'card.manage');
  const projects = (data?.projects ?? []).filter((p) => !p.auto), active = projects.filter((p) => p.status === 'active'), shut = projects.filter((p) => p.status === 'closed');
  const picked = projects.find((p) => p.id === arg);
  const closed = picked ? picked.status === 'closed' : new URLSearchParams(query).get('f') === 'closed';
  const left = (p: FundProject) => (p.quota != null ? num(p.quota) - fundSpent(p, data?.cards ?? []).spent : null);
  const listed = [...(closed ? shut : active)].sort((a, b) => (left(b) ?? -1) - (left(a) ?? -1));
  const cur = picked ?? (mobile ? undefined : listed[0]);
  const acts = data ? fundActs(data, active) : null;
  const live = (data?.cards ?? []).filter((c) => c.status === 'active' && day(c.cutoff_date) >= today() && projects.some((p) => p.id === c.project_id));
  const loose = (data?.cards ?? []).filter((c) => data!.projects.some((p) => p.auto && p.id === c.project_id));
  const status = data ? t('{0} 个在期 · {1} 张经费卡', { 0: active.length, 1: live.length }) : undefined;
  const page = useFormPage(act, setAct, reload, picked ? { label: picked.name, href: `#/funds/${picked.id}` } : { label: t('项目'), href: '#/funds' });
  useFinBar({ status, primary: staff && acts && !page ? <PrimaryBtn onClick={() => setAct(acts.projectAct())}>{t('新建项目')}</PrimaryBtn> : undefined }, [status, staff, !!acts, !!page]);
  if (!data || !acts) return <Loading error={error} />;
  if (page) return page;

  // 一行例外提示：快到期（60 天内）的卡，没有有效期内经费卡的
  const notice = (p: FundProject) => {
    const cs = data.cards.filter((c) => c.project_id === p.id && c.status === 'active');
    const soon = cs.filter((c) => daysTo(c.cutoff_date) >= 0 && daysTo(c.cutoff_date) <= 60);
    if (soon.length) return t('{0} 张卡 {1} 到期', { 0: soon.length, 1: day(soon[0].cutoff_date).slice(5) });
    if (p.status === 'active' && !cs.some((c) => day(c.cutoff_date) >= today())) return t('没有在有效期内的经费卡');
    return null;
  };
  const list = (
    <>
      {(shut.length > 0 || closed) && <Segmented value={closed ? 'closed' : 'open'} onChange={(k) => go(k === 'closed' ? '#/funds?f=closed' : '#/funds', true)} options={[['open', t('在期 {0}', { 0: active.length })], ['closed', t('已结题 {0}', { 0: shut.length })]]} label={t('项目的范围')} className="mb-3 w-full" />}
      {listed.length === 0 ? <Blank action={staff ? <Btn onClick={() => setAct(acts.projectAct())}>{t('新建项目')}</Btn> : undefined}>{closed ? t('没有已结题的项目。') : t('还没有项目。')}</Blank> : <ListGroup>{listed.map((p) => {
        const n = notice(p);
        return (
          <ListRow key={p.id} title={p.name} selected={cur?.id === p.id} href={`#/funds/${p.id}`} dim={p.status === 'closed'} value={p.quota != null ? money(left(p)) : '—'} valueSub={p.quota != null ? t('剩余') : t('额度未填')}
            sub={n ? <span className="font-medium text-foreground">{n}</span> : p.period_end ? t('到 {0}', { 0: ym(p.period_end) }) : t('期限未填')}>
            {p.quota != null && <Bar value={fundSpent(p, data.cards).spent} max={num(p.quota)} className="mt-1.5" label={t('实际花掉占额度')} />}
          </ListRow>
        );
      })}</ListGroup>}
      {loose.length > 0 && <Btn href="#/funds/cards?f=loose">{t('{0} 张经费卡还没归入项目', { 0: loose.length })}</Btn>}
    </>
  );
  const detail = !cur ? <Blank action={staff ? <Btn onClick={() => setAct(acts.projectAct())}>{t('新建项目')}</Btn> : undefined}>{t('还没有项目。')}</Blank> : (() => {
    const { actual, commit, spent } = fundSpent(cur, data.cards), quota = cur.quota != null ? num(cur.quota) : null, on = cur.status === 'active';
    const cs = data.cards.filter((c) => c.project_id === cur.id);
    const subjects = data.subjects.filter((s) => s.template_id === cur.template_id && !s.card_id).sort((a, b) => a.sort - b.sort);
    // 年度在项目期限之外的经费卡：不拦截，只作提示
    const outOf = (c: Card) => (cur.period_start != null && c.year < Number(day(cur.period_start).slice(0, 4))) || (cur.period_end != null && c.year > Number(day(cur.period_end).slice(0, 4)));
    return (
      <>
        <ObjTitle title={cur.name} back={{ label: t('项目'), href: closed ? '#/funds?f=closed' : '#/funds' }}
          sub={[cur.source && FUND_SOURCE[cur.source], cur.fund_kind && FUND_KIND[cur.fund_kind], cur.owner_name && t('负责人 {0}', { 0: cur.owner_name }), !on && t('已结题')].filter(Boolean).join(' · ')}
          actions={staff ? <Acts items={[
            on && { label: t('开经费卡'), onClick: () => setAct(acts.openAct(cur)) }, on && { label: t('修改'), onClick: () => setAct(acts.projectAct(cur)) },
            { label: t('学校项目号'), onClick: () => setAct(acts.schoolAct(cur)) },
            on && cs.length > 0 && cs.every((c) => c.status === 'settled') && { label: t('结题'), onClick: () => setAct(acts.closeAct(cur)) },
            on && cs.length === 0 && { label: t('删除'), onClick: () => setAct({ ...acts.delProjectAct(cur), run: (v) => acts.delProjectAct(cur).run(v).then(() => go('#/funds', true)) }) },
            !on && cur.close_rule === 'return' && !cur.returned_on && num(cur.returned) > 0 && { label: t('登记结余已上缴'), onClick: () => setAct(acts.returnAct(cur)) },
          ]} max={5} /> : undefined} />
        <Stats items={[
          { label: t('剩余'), value: quota != null ? money(quota - spent) : '—', sub: t('额度减实际花掉') },
          { label: quota ? t('实际花掉 · {0}', { 0: pct(spent, quota) }) : t('实际花掉'), value: money(spent), sub: t('已入账 {0} · 已承诺 {1}', { 0: money(actual), 1: money(commit) }) },
          { label: t('额度'), value: quota != null ? money(quota) : t('未填'), sub: t('已下达 {0}', { 0: money(cur.granted) }) },
        ]} />
        <SectionHead note={cs.length}>{t('经费卡')}</SectionHead>
        {cs.length === 0 ? <Blank action={staff && on ? <Btn onClick={() => setAct(acts.openAct(cur))}>{t('开经费卡')}</Btn> : undefined}>{t('还没有开经费卡。')}</Blank>
          : <DataTable page={PAGE} label={t('经费卡')} rows={cs} id={(c) => c.card_id} href={(c) => `#/funds/cards/${c.card_id}`} initial={['year', 'desc']} cols={[
            { key: 'no', label: t('卡号'), main: true, cell: (c) => <>{c.card_no}{c.name !== cur.name && <span className="block text-small text-muted-foreground">{c.name}</span>}</>, sort: (c) => c.card_no },
            { key: 'year', label: t('年度'), cell: (c) => <>{c.year}{outOf(c) && ` · ${t('期限外')}`}</>, sort: (c) => c.year },
            { key: 'granted', label: t('下达数'), right: true, wide: true, cell: (c) => money(cardGranted(c)), sort: cardGranted },
            { key: 'used', label: t('已用'), right: true, wide: true, cell: (c) => money(num(c.actual) + num(c.commit)), sort: (c) => num(c.actual) + num(c.commit) },
            { key: 'avail', label: t('可用'), right: true, cell: (c) => <span className="text-foreground">{c.status === 'settled' ? '—' : money(c.avail)}</span>, sort: (c) => num(c.avail) },
            { key: 'end', label: t('到期'), right: true, cell: (c) => fate(c), sort: (c) => day(c.cutoff_date) },
          ]} phone={(c) => ({ title: `${c.card_no} · ${c.year}`, sub: fate(c), value: c.status === 'settled' ? '' : money(c.avail) })} />}
        <SectionHead>{t('项目信息')}</SectionHead>
        <Facts rows={[
          [t('期限'), (cur.period_start || cur.period_end) && t('{0} 至 {1}', { 0: day(cur.period_start), 1: day(cur.period_end) })], [t('学校项目号'), cur.school_no],
          [t('经费卡到期'), END_RULE[cur.end_rule]], [t('项目结束'), CLOSE_RULE[cur.close_rule]],
          [t('结余'), !on && cur.close_rule === 'return' && (cur.returned_on ? t('{0} 已于 {1} 上缴', { 0: money(cur.returned), 1: day(cur.returned_on) }) : t('{0} 待上缴', { 0: money(cur.returned) }))],
          [t('科目模板'), `${cur.template_name}${subjects.length ? `：${subjects.map((s) => s.name).join(t('、'))}` : ''}`], [t('备注'), cur.note]]} />
      </>
    );
  })();
  return <div className="pb-8"><Split list={list} detail={detail} open={!!picked} /><RunAct act={act} onClose={() => setAct(null)} onDone={reload} /></div>;
}

// 卡的到期：正常的只写日期；60 天内到期、已到期待结清的加粗；已结清写结余去向
export function fate(c: Card) {
  if (c.status === 'settled') return num(c.carried_out) > 0 ? t('已结清，结转 {0}', { 0: money(c.carried_out) }) : num(c.recalled) > 0 ? t('已结清，回收 {0}', { 0: money(c.recalled) }) : t('已结清');
  const d = daysTo(c.cutoff_date);
  return d < 0 ? <b className="font-semibold text-foreground">{t('已到期待结清')}</b> : d <= 60 ? <b className="font-semibold text-foreground">{day(c.cutoff_date)}</b> : day(c.cutoff_date);
}
