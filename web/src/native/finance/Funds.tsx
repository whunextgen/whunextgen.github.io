// 项目 › 项目（改版第三块，12-16）：每个项目还剩多少（额度减实际花掉），名下的经费卡哪张快到期。
// 剩余 = 额度 − 实际花掉（已入账 + 已承诺未入账），不按学校余额。列表按剩余排，每行一条朱红进度条（实际花掉占额度）；详情是三格大数、名下经费卡、科目模板。
// 经费卡「正常」不写，只写例外：快到期加粗加图标，已结清灰字。项目金额黑字，不用金色（D6）；没有绿色标签（D1）。
// 主操作「新建项目」；选中项目后「开经费卡」在旁边的按钮组；修改、学校项目号、结题、上缴、删除在「…」。办理规则同 pages/Funds.tsx（fundActs）。
import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from 'cn';
import { useViews, type Card, type FundProject, type Me, type Subject, type Template, type User } from '../../api';
import { fundActs, blankCard } from '../../pages/Funds';
import { CLOSE_RULE, END_RULE, can, day, money, num, pct, today } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { useIsMobile } from '@/hooks/use-mobile';
import { Empty, Loading } from '../kit';
import { Bar, BarBtn, DetailHead, Foot, Head, ListGroup, ListRow, Metric, MoreMenu, PrimaryBtn, RunAct, Split, Table, useFinBar, type FinAct } from './kit';

// 一个项目实际花掉的：名下各卡的已入账加已承诺（批准后未入账）
export function fundSpent(p: FundProject, cards: Card[]) {
  const cs = cards.filter((c) => c.project_id === p.id);
  const actual = cs.reduce((s, c) => s + num(c.actual), 0), commit = cs.reduce((s, c) => s + num(c.commit), 0);
  return { actual, commit, spent: actual + commit };
}
const daysTo = (d: string) => (Date.parse(day(d)) - Date.parse(today())) / 864e5;
const ym = (d: string | null) => (d ? day(d).slice(0, 7) : '—');

export function FinFunds({ me, start = '' }: { me: Me; start?: string }) {
  const mobile = useIsMobile();
  const { data, error, reload } = useViews<{ projects: FundProject[]; cards: Card[]; templates: Template[]; users: User[]; subjects: Subject[] }>({
    projects: ['fund_project'], cards: ['card'], templates: ['template'], users: ['users'], subjects: ['subject'] });
  const [sel, setSel] = useState<string | null>(start || null);
  const [closed, setClosed] = useState(false);
  const [act, setAct] = useState<FinAct | null>(null);
  const staff = can(me, 'card.manage');
  const projects = (data?.projects ?? []).filter((p) => !p.auto);
  const active = projects.filter((p) => p.status === 'active');
  const shut = projects.filter((p) => p.status === 'closed');
  const left = (p: FundProject) => (p.quota != null ? num(p.quota) - fundSpent(p, data?.cards ?? []).spent : null);
  const listed = [...(closed ? shut : active)].sort((a, b) => (left(b) ?? -1) - (left(a) ?? -1));
  const cur = projects.find((p) => p.id === sel) ?? (mobile ? undefined : listed[0]);
  const acts = data ? fundActs(data, active) : null;
  const liveCards = (data?.cards ?? []).filter((c) => c.status === 'active' && day(c.cutoff_date) >= today() && projects.some((p) => p.id === c.project_id));
  const curCards = cur && data ? data.cards.filter((c) => c.project_id === cur.id) : [];
  const status = data ? t('{0} 个在期 · {1} 张经费卡', { 0: active.length, 1: liveCards.length }) : undefined;
  const more = !acts || !cur || !staff ? [] : [
    ...(cur.status === 'active' ? [{ label: t('修改项目…'), onClick: () => setAct(acts.projectAct(cur)) }] : []),
    { label: t('学校项目号…'), onClick: () => setAct(acts.schoolAct(cur)) },
    ...(cur.status === 'closed' && cur.close_rule === 'return' && !cur.returned_on && num(cur.returned) > 0 ? [{ label: t('登记结余已上缴…'), onClick: () => setAct(acts.returnAct(cur)) }] : []),
    ...(cur.status === 'active' && curCards.length > 0 && curCards.every((c) => c.status === 'settled') ? [{ label: t('结题…'), onClick: () => setAct(acts.closeAct(cur)) }] : []),
    ...(cur.status === 'active' && curCards.length === 0 ? [{ label: t('删除项目…'), onClick: () => setAct(acts.delProjectAct(cur)) }] : []),
    ...curCards.filter(blankCard).map((c) => ({ label: t('删除经费卡 {0}…', { 0: c.card_no }), group: t('经费卡'), onClick: () => setAct(acts.delCardAct(c)) })),
  ];
  useFinBar({
    status,
    actions: staff && cur ? <>{cur.status === 'active' && acts && <BarBtn onClick={() => setAct(acts.openAct(cur))}>{t('开经费卡')}</BarBtn>}<MoreMenu items={more} /></> : undefined,
    primary: staff && acts ? <PrimaryBtn onClick={() => setAct(acts.projectAct())}>{mobile ? '+' : t('新建项目')}</PrimaryBtn> : undefined,
  }, [status, cur?.id, cur?.status, staff, !!acts, more.length]);
  if (!data) return <Loading error={error} />;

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
      <ListGroup title={closed ? t('已结题') : t('在期')} right={!mobile && t('按剩余')}>
        {listed.length === 0 ? <Empty className="px-2.5">{closed ? t('没有已结题的项目。') : t('还没有项目。')}</Empty> : listed.map((p) => {
          const { spent } = fundSpent(p, data.cards);
          const n = notice(p);
          return (
            <ListRow key={p.id} title={p.name} selected={cur?.id === p.id} onClick={() => setSel(p.id)} dim={p.status === 'closed'}
              value={p.quota != null ? money(left(p)) : '—'} valueSub={p.quota != null ? t('剩余') : t('额度未填')}
              sub={n && mobile ? <span className="font-medium text-foreground">{n}</span> : p.quota != null ? t('额度 {0} · 到 {1}', { 0: money(p.quota), 1: ym(p.period_end) }) : t('到 {0}', { 0: ym(p.period_end) })}>
              {p.quota != null && <Bar value={spent} max={num(p.quota)} className="mt-1.5" label={t('实际花掉占额度')} />}
            </ListRow>
          );
        })}
      </ListGroup>
      {(shut.length > 0 || closed) && (
        <ListGroup><ListRow title={closed ? t('在期 {0}', { 0: active.length }) : t('已结题 {0}', { 0: shut.length })} sub={closed ? undefined : shut.slice(0, 2).map((p) => p.name).join(t('、')) + (shut.length > 2 ? t(' 等') : '')}
          dim onClick={() => { setClosed(!closed); setSel(null); }} /></ListGroup>
      )}
      {data.projects.some((p) => p.auto) && <p className="px-2.5 text-small text-muted-foreground">{t('另有经费卡还没归入项目，在「经费卡」栏归入。')}</p>}
    </>
  );
  const subjects = cur ? data.subjects.filter((s) => s.template_id === cur.template_id && !s.card_id).sort((a, b) => a.sort - b.sort) : [];
  const detail = !cur ? <Empty className="pt-10 text-center">{t('选一个项目看详情。')}</Empty> : (() => {
    const { actual, commit, spent } = fundSpent(cur, data.cards);
    const quota = cur.quota != null ? num(cur.quota) : null;
    const cs = [...curCards].sort((a, b) => b.year - a.year || a.card_no.localeCompare(b.card_no));
    return (
      <div>
        <DetailHead kind={[t('项目'), cur.period_start || cur.period_end ? t('{0} 至 {1}', { 0: day(cur.period_start), 1: day(cur.period_end) }) : '', t('项目结束时{0}', { 0: CLOSE_RULE[cur.close_rule] ?? '' }), cur.school_no ? t('学校项目号 {0}', { 0: cur.school_no }) : ''].filter(Boolean).join(' · ')}
          title={cur.name} sub={cur.status === 'closed' ? (cur.close_rule === 'return' ? (cur.returned_on ? t('已结题，结余 {0} 已于 {1} 上缴', { 0: money(cur.returned), 1: day(cur.returned_on) }) : t('已结题，结余 {0} 待上缴', { 0: money(cur.returned) })) : t('已结题')) : cur.owner_name ? t('负责人 {0}', { 0: cur.owner_name }) : undefined} />
        <div className="grid gap-3 md:grid-cols-3">
          <Metric label={t('额度')} value={quota != null ? money(quota) : t('未填')} sub={t('已下达 {0} · 未下达 {1}', { 0: money(cur.granted), 1: quota != null ? money(Math.max(quota - num(cur.granted), 0)) : '—' })} />
          <Metric label={quota ? t('实际花掉 · {0}', { 0: pct(spent, quota) }) : t('实际花掉')} value={money(spent)} bar={quota ? [spent, quota] : undefined} sub={t('已入账 {0} + 已承诺未入账 {1}', { 0: money(actual), 1: money(commit) })} />
          <Metric label={t('剩余')} value={quota != null ? money(quota - spent) : '—'} sub={t('按花销算，不按学校余额')} />
        </div>
        <Head>{t('经费卡 {0} 张', { 0: cs.length })}</Head>
        {cs.length === 0 ? <Empty className="px-1">{t('还没有开经费卡。')}</Empty> : mobile ? (
          <ListGroup>{cs.map((c) => <ListRow key={c.card_id} title={`${c.card_no} · ${t('{0} 年度', { 0: c.year })}${c.name !== cur.name ? ` · ${c.name}` : ''}`} dim={c.status === 'settled'}
            sub={fate(c)} value={money(c.avail)} valueSub={t('可用')} onClick={() => go(`/card/${c.card_id}`)} />)}</ListGroup>
        ) : (
          <Table head={[t('卡号'), t('下达'), t('下达数'), t('已用'), t('可用'), t('到期')]} align={['l', 'l', 'r', 'r', 'r', 'r']}
            rows={cs.map((c) => [
              <a className={cn('hover:underline', c.status === 'settled' && 'text-muted-foreground')} href={`/card/${c.card_id}`}>{c.card_no}</a>,
              <span className={cn(c.status === 'settled' && 'text-muted-foreground')}>{t('{0} 年度', { 0: c.year })}{c.name !== cur.name ? ` · ${c.name}` : ''}</span>,
              money(num(c.cur)), money(num(c.actual) + num(c.commit)), money(c.avail), fate(c)])} />
        )}
        <Foot>{t('「正常」不写，只写例外：快到期的加粗加图标，已结清的灰字。到期结转的，结余带进同卡号下一年度的卡。')}</Foot>
        <Head>{t('科目模板')}</Head>
        <div className="flex items-center gap-3 rounded-xl bg-card px-3.5 py-2.5 text-sub ring-1 ring-[var(--zz-sep)]">
          <span className="min-w-0 flex-1 truncate">{subjects.length ? subjects.map((s) => s.name).join(t('、')) : cur.template_name}</span>
          <span className="shrink-0 text-small text-muted-foreground">{t('{0} 项', { 0: subjects.length })}</span>
        </div>
      </div>
    );
  })();
  return (
    <div className="pb-6">
      <Split list={list} detail={detail} open={!!sel && !!cur} onBack={() => setSel(null)} backLabel={t('项目')} />
      <RunAct act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// 卡这一行的到期：正常的只写日期和到期处理；60 天内到期的加粗加图标；已结清灰字
function fate(c: Card) {
  if (c.status === 'settled') return <span className="text-muted-foreground">{num(c.carried_out) > 0 ? t('已结清，结转 {0}', { 0: money(c.carried_out) }) : num(c.recalled) > 0 ? t('已结清，回收 {0}', { 0: money(c.recalled) }) : t('已结清')}</span>;
  const d = daysTo(c.cutoff_date), text = `${day(c.cutoff_date)} · ${END_RULE[c.end_rule]}`;
  if (d < 0) return <span className="inline-flex items-center gap-1 font-semibold"><AlertTriangle className="size-3.5" />{t('已到期待结清')}</span>;
  if (d <= 60) return <span className="inline-flex items-center gap-1 font-semibold"><AlertTriangle className="size-3.5" />{t('{0} 到期 · {1}', { 0: day(c.cutoff_date).slice(5), 1: END_RULE[c.end_rule] })}</span>;
  return <span>{text}</span>;
}
