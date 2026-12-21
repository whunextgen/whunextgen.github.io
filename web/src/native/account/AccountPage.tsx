// 「我的 › 账号」（原生页面，shadcn/ui；0620）：本人的两项设置——GPU 集群的登录用户名（全中心只登记一次），
// 每天上午九点（北京时间）的飞书当日卡片收不收。数据、接口与旧页面（pages/MyAccount.tsx、token.tsx MyCluster）相同
import { useState } from 'react';
import { Server, BellRing } from 'lucide-react';
import { rpc, useViews, type ClusterAccount, type ClusterRequest, type Me } from '../../api';
import { clusterRegAct, clusterReqAct } from '../../token';
import { t } from '../../i18n';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { ActDialog, Loading, PageHeader, StatusBadge, notify, type Field } from '../kit';

type Act = { title: string; hint?: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> };
const SRC: Record<ClusterAccount['source'], string> = { self: t('本人登记'), auto: t('按集群登记的邮箱自动对应'), request: t('申请开通'), admin: t('管理员批量绑定') };
const ACC: Record<ClusterAccount['status'], [string, string]> = { pending: [t('待集群核对'), 'warn'], ok: [t('已核对'), 'ok'], bad: [t('未通过'), 'bad'] };
// 北京时间，到分钟
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');

function ClusterCard({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ mine: ClusterAccount[]; reqs: ClusterRequest[] }>({ mine: ['cluster_account', { user_id: me.id }], reqs: ['cluster_request', { user_id: me.id }] });
  const [act, setAct] = useState<Act | null>(null);
  const body = (() => {
    if (!data) return <Loading error={error} rows={1} />;
    const mine = data.mine[0], open = data.reqs.find((r) => r.status === 'open');
    const last = [...data.reqs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const hasAcc = !!mine && mine.status !== 'bad';
    const regAct = clusterRegAct(mine) as Act, reqAct = clusterReqAct() as Act;
    const cancel = () => { if (confirm(t('撤回这份集群账号申请？'))) rpc('cancel_cluster_request', { id: open!.id }).then(reload, notify.err); };
    return <>
      {mine ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2.5">
          <code className="font-mono text-sm font-medium">{mine.username}</code>
          <StatusBadge tone={ACC[mine.status][1]}>{ACC[mine.status][0]}</StatusBadge>
          {mine.status === 'bad' && mine.note && <span className="text-xs text-bad">{mine.note}</span>}
          <span className="text-xs text-muted-foreground">{t('来源：{0}', { 0: SRC[mine.source] })}</span>
        </div>
      ) : open ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2.5">
          <code className="font-mono text-sm font-medium">{open.username}</code><StatusBadge tone="warn">{t('申请待开通')}</StatusBadge>
          <span className="text-xs text-muted-foreground">{t('申请于 {0}，等集群一侧同步时开通。', { 0: at(open.created_at) })}</span>
        </div>
      ) : last?.status === 'failed' ? (
        <p className="text-sm">{t('上次申请的 {username} 没有开通：', { username: last.username })}{last.note}</p>
      ) : (
        <p className="text-sm text-muted-foreground">{t('尚未登记集群用户名。已有集群账号的点「登记本人的集群用户名」；还没有的点「申请集群账号」。')}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {!hasAcc && !open && <Button size="sm" onClick={() => setAct(reqAct)}>{reqAct.title}</Button>}
        {open && <Button size="sm" variant="outline" onClick={cancel}>{t('撤回申请')}</Button>}
        {!open && <Button size="sm" variant="outline" onClick={() => setAct(regAct)}>{regAct.title}</Button>}
      </div>
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} wide={act.fields.some((x) => x.type === 'area')} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>;
  })();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Server className="size-4 text-muted-foreground" />{t('集群账号')}</CardTitle>
        <CardDescription>{t('GPU 集群的登录用户名 · 全中心只登记一次')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-[13px] text-muted-foreground">{t('研究单元成立之前也可以登记或申请。登记的账号在集群上保留，研究单元成立后自动挂上该单元的 QOS；没有研究单元的 QOS 时不能提交 GPU 作业。')}</p>
        {body}
      </CardContent>
    </Card>
  );
}

function DailyCard() {
  const { data, error, reload } = useViews<{ dpref: { on: boolean; running: boolean }[] }>({ dpref: ['daily_card_pref'] });
  const [busy, setBusy] = useState(false);
  const on = data?.dpref[0]?.on ?? true;
  const toggle = async () => {
    setBusy(true);
    try { await rpc('set_daily_card', { on: !on }); reload(); } catch (e) { notify.err(e); }
    setBusy(false);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><BellRing className="size-4 text-muted-foreground" />{t('每日卡片')}</CardTitle>
        <CardDescription>{data ? (on ? t('收') : t('不收')) : '…'}</CardDescription>
        {data && <CardAction><Switch id="daily-card" checked={on} disabled={busy} onCheckedChange={toggle} aria-label={on ? t('改为不收') : t('改为收')} /></CardAction>}
      </CardHeader>
      <CardContent className="space-y-3">
        {!data ? <Loading error={error} rows={1} /> : <>
          <p className="text-[13px] text-muted-foreground">{t('每天上午九点（北京时间），正则在飞书上私信一张当日卡片：当日三项、今天的会、48 小时内截止的、待我办理的，以及昨天得的名义币和本回合还剩几天。')}</p>
          <Label htmlFor="daily-card" className="text-[13px] font-normal text-muted-foreground">{on ? t('改为不收') : t('改为收')}</Label>
        </>}
      </CardContent>
    </Card>
  );
}

export function NativeAccount({ me }: { me: Me }) {
  return (
    <div className="pb-6">
      <PageHeader title={t('账号')} description={t('本人的几项设置。当日三项、本回合日历和代币在首页任务面板；各期记录在「成长主线」。')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ClusterCard me={me} />
        <DailyCard />
      </div>
    </div>
  );
}
