// 「我的 › 账号」（12-23 铺开）：本人的两项设置——GPU 集群的登录用户名（全中心只登记一次），每天上午九点（北京时间）的飞书当日卡片收不收。
// 数据、接口与旧页面（pages/MyAccount.tsx、token.tsx MyCluster）相同
import { useState } from 'react';
import { rpc, useViews, type ClusterAccount, type ClusterRequest, type Me } from '../../api';
import { clusterRegAct, clusterReqAct } from '../../token';
import { t } from '../../i18n';
import { Switch } from '@/components/ui/switch';
import { ActRow, Mini } from '../dir';
import { Group } from '../group';
import { Loading, notify } from '../kit';
import { ActHost, type ListAct } from '../list';
import { PaneHead, SectionHead } from '../split';

const SRC: Record<ClusterAccount['source'], string> = { self: t('本人登记'), auto: t('按集群登记的邮箱自动对应'), request: t('申请开通'), admin: t('管理员批量绑定') };
const ACC: Record<ClusterAccount['status'], string> = { pending: t('待集群核对'), ok: t('已核对'), bad: t('未通过') };
// 北京时间，到分钟
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');

export function AccountPane({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ mine: ClusterAccount[]; reqs: ClusterRequest[]; dpref: { on: boolean; running: boolean }[] }>({ mine: ['cluster_account', { user_id: me.id }], reqs: ['cluster_request', { user_id: me.id }], dpref: ['daily_card_pref'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data) return <Loading error={error} rows={3} />;
  const mine = data.mine[0], open = data.reqs.find((r) => r.status === 'open'), last = [...data.reqs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const hasAcc = !!mine && mine.status !== 'bad', reg = clusterRegAct(mine) as ListAct, req = clusterReqAct() as ListAct, on = data.dpref[0]?.on ?? true;
  const [name, sub, value] = mine ? [mine.username, [t('来源：{0}', { 0: SRC[mine.source] }), mine.status === 'bad' && mine.note].filter(Boolean).join(' · '), ACC[mine.status]]
    : open ? [open.username, t('申请于 {0}，等集群一侧同步时开通。', { 0: at(open.created_at) }), t('申请待开通')]
      : [t('还没有集群用户名'), last?.status === 'failed' ? `${t('上次申请的 {username} 没有开通：', { username: last.username })}${last.note ?? ''}` : t('研究单元成立之前也可以登记或申请。'), undefined];
  const toggle = async () => { setBusy(true); try { await rpc('set_daily_card', { on: !on }); reload(); } catch (e) { notify.err(e); } setBusy(false); };
  return <div>
    <PaneHead title={t('账号')} />
    <SectionHead note={t('GPU 集群的登录用户名，全中心只登记一次')}>{t('集群账号')}</SectionHead>
    <Group><ActRow title={mine || open ? <code>{name}</code> : name} sub={sub} value={value}>
      {!hasAcc && !open && <Mini onClick={() => setAct(req)}>{t('申请账号')}</Mini>}
      {open ? <Mini onClick={() => setAct({ title: t('撤回这份集群账号申请？'), submitLabel: t('撤回'), danger: true, fields: [], run: () => rpc('cancel_cluster_request', { id: open.id }) })}>{t('撤回申请')}</Mini>
        : <Mini onClick={() => setAct(reg)}>{mine ? t('修改') : t('登记已有的')}</Mini>}</ActRow></Group>
    <SectionHead>{t('通知')}</SectionHead>
    <Group><ActRow title={t('每日卡片')} sub={t('每天上午九点（北京时间）在飞书上收一张：当日三项、今天的会、48 小时内截止的和等我办的。')}>
      <Switch id="daily-card" checked={on} disabled={busy} onCheckedChange={toggle} aria-label={on ? t('改为不收') : t('改为收')} /></ActRow></Group>
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </div>;
}
