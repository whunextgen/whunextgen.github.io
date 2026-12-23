// PR 悬赏（0697）：常驻在「中心 › 任务」第一栏顶上，人人可见。写怎么领、三档数额（读规则表）、本人的 GitHub 账号和已得记录；
// 能定档的人（中心负责人、合并人，合并人就是作者的由有任务指派权限的人）在同一处定档。能不能定由数据库判断（can_tier），这里只看结果
import { useState } from 'react';
import { GitPullRequest } from 'lucide-react';
import { rpc, useViews, type Me } from '../../api';
import { day } from '../../ui';
import type { Act } from '../../pages/Caps';
import { t } from '../../i18n';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ActDialog, Empty, Loading, StatusBadge, notify } from '../kit';

type Tier = 'small' | 'mid' | 'large';
interface PrBounty { number: number; title: string; url: string | null; author: string | null; author_name: string | null; merged_at: string; merged_by: string | null; has_account: boolean; mine: boolean; can_tier: boolean;
  tier: Tier | 'none' | null; coin: string | null; tier_at: string | null; tier_by_name: string | null; note: string | null }
const TIER: Record<Tier | 'none', string> = { small: t('小'), mid: t('中'), large: t('大'), none: t('不计') };
const num = (v: unknown) => Number(v ?? 0);

export function PrBountyCard({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ rules: { code: string; amount: string }[]; prs: PrBounty[]; acc: { user_id: string; login: string; confirmed_at: string | null }[] }>({
    rules: ['coin_task_rule'], prs: ['pr_bounty'], acc: ['github_account'] });
  const [act, setAct] = useState<Act | null>(null);
  const [all, setAll] = useState(false);
  if (!data) return <Loading error={error} rows={2} />;
  const amt = (k: Tier) => num(data.rules.find((r) => r.code === `pr_${k}`)?.amount);
  const acc = data.acc.find((a) => a.user_id === me.id);
  const recent = [...data.prs].sort((a, b) => b.merged_at.localeCompare(a.merged_at));
  const mine = recent.filter((p) => p.mine), wait = recent.filter((p) => p.can_tier && !p.tier);
  // 不计的可以改定；已定小、中、大的不能再改
  const skipped = recent.filter((p) => p.can_tier && p.tier === 'none');
  const got = mine.reduce((s, p) => s + num(p.coin), 0);
  const shown = all ? mine : mine.slice(0, 5);

  const loginAct: Act = { title: t('填写 GitHub 账号'), submitLabel: t('保存'),
    hint: t('只填本人的 GitHub 用户名（不带 @），由中心负责人或有人员维护权限的人确认。登记账号不会加入助理岗名单，也不参加议题轮转。写空即删除。'),
    fields: [{ name: 'login', label: t('GitHub 用户名'), value: acc?.login ?? '', required: false }], run: (v) => rpc('set_github_login', { login: v.login ?? '' }) };
  const tierAct = (p: PrBounty): Act => ({ title: t('定档：PR #{n}', { n: p.number }), submitLabel: t('定档'),
    hint: t('{title}。定小、中、大即给作者发名义币，每个 PR 只定一次，定后不能改；同步合并、发版这类不该计的选「不计」。', { title: p.title }),
    fields: [{ name: 'tier', label: t('档位'), options: [...(p.has_account ? (['small', 'mid', 'large'] as Tier[]).map((k): [string, string] => [k, t('{0} · {1} 名义币', { 0: TIER[k], 1: amt(k) })]) : []), ['none', TIER.none]] },
      { name: 'note', label: t('说明（选填）'), required: false }],
    run: (v) => rpc('pr_tier_set', { pr: p.number, tier: v.tier, note: v.note || null }) });

  const title = (p: PrBounty) => <span className="min-w-0 flex-1 break-words">
    {p.url ? <a className="tabular-nums hover:text-brand" href={p.url} target="_blank" rel="noreferrer">#{p.number} {p.title}</a> : `#${p.number} ${p.title}`}
  </span>;
  const row = 'flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm';
  const h4 = 'mb-1.5 text-sm font-medium';
  const tierRow = (p: PrBounty) => <li key={p.number} className={row}>
    {title(p)}
    <span className="text-xs text-muted-foreground">{[t('作者 {0}', { 0: p.author_name ?? p.author ?? '—' }), t('{0} 合并', { 0: day(p.merged_at) }), p.tier === 'none' ? t('不计') : ''].filter(Boolean).join(' · ')}</span>
    {!p.has_account && <StatusBadge tone="warn">{t('作者没有已确认的 GitHub 账号')}</StatusBadge>}
    <Button size="xs" variant="outline" onClick={() => setAct(tierAct(p))}>{t('定档')}</Button>
  </li>;

  return (
    <Card size="sm" className="mt-4 gap-3">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-[15px]"><GitPullRequest className="size-4 text-brand" />{t('PR 悬赏')} <StatusBadge>{t('长期有效')}</StatusBadge></CardTitle>
        <p className="text-xs leading-relaxed text-muted-foreground">{t('面向全体成员：给正则的 GitHub 仓库提 PR，合并后由中心负责人或合并人按改动大小定档，给作者发名义币。每个 PR 只发一次，不占每人每季做任务的上限，季末照常作废。不能给自己的 PR 定档。')}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-3 gap-2">{(['small', 'mid', 'large'] as Tier[]).map((k) => (
          <div key={k} className="rounded-xl bg-muted px-3 py-2"><dt className="text-xs text-muted-foreground">{TIER[k]}</dt><dd className="text-xl font-semibold tabular-nums">{amt(k)}</dd></div>
        ))}</dl>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          {t('本人的 GitHub 账号：')}{acc ? <><b className="font-medium">{acc.login}</b><StatusBadge tone={acc.confirmed_at ? 'ok' : 'warn'}>{acc.confirmed_at ? t('已确认') : t('待确认')}</StatusBadge></> : <span className="text-muted-foreground">{t('未填写')}</span>}
          <Button size="xs" variant="outline" onClick={() => setAct(loginAct)}>{acc ? t('修改') : t('填写')}</Button>
          {!acc?.confirmed_at && <span className="text-xs text-muted-foreground">{t('账号确认之后才能发币；此前合并的 PR 留在待定档，确认后补定。')}</span>}
        </p>
        {(wait.length > 0 || skipped.length > 0) && <div>
          <h4 className={h4}>{t('待定档')} <span className="ml-1 text-xs font-normal text-muted-foreground">{wait.length} {t('件')}</span></h4>
          {wait.length > 0 && <ul className="divide-y rounded-lg border">{wait.map(tierRow)}</ul>}
          {skipped.length > 0 && <details className="mt-1.5 text-xs text-muted-foreground"><summary className="cursor-pointer">{t('已记为不计的 {n} 件，可以改定', { n: skipped.length })}</summary><ul className="mt-1.5 divide-y rounded-lg border text-foreground">{skipped.map(tierRow)}</ul></details>}
        </div>}
        <div>
          <h4 className={h4}>{t('本人的 PR')} <span className="ml-1 text-xs font-normal text-muted-foreground">{t('{n} 件 · 已得 {0} 名义币', { n: mine.length, 0: got })}</span></h4>
          {mine.length === 0 ? <Empty>{t('还没有本人合并的 PR。')}</Empty> : <ul className="divide-y rounded-lg border">{shown.map((p) => <li key={p.number} className={row}>
            {title(p)}<span className="text-xs text-muted-foreground">{t('{0} 合并', { 0: day(p.merged_at) })}{p.note ? ` · ${p.note}` : ''}</span>
            {!p.tier ? <StatusBadge tone="warn">{t('待定档')}</StatusBadge> : p.tier === 'none' ? <StatusBadge>{TIER.none}</StatusBadge> : <StatusBadge tone="ok">{t('{0} · +{1}', { 0: TIER[p.tier], 1: num(p.coin) })}</StatusBadge>}
          </li>)}</ul>}
          {mine.length > 5 && <Button size="xs" variant="ghost" className="mt-1" onClick={() => setAll(!all)}>{all ? t('收起') : t('展开')}</Button>}
        </div>
      </CardContent>
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submitLabel}
        onSubmit={async (v) => { await act.run(v); notify.ok(t('已办：{0}', { 0: act.title })); reload(); }} onClose={() => setAct(null)} />}
    </Card>
  );
}
