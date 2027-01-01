import { useState, type ReactNode } from 'react';
import { list, rpc, useViews, type ClusterAccount, type ClusterNode, type ClusterQuota, type ClusterRequest, type ClusterSync, type ClusterTopic, type ClusterUsage, type Me, type SyncHeartbeat } from '../api';
import { can, day, num } from '../base';
import { type Act, ActHost, Button, Empty, Fold, Foot, Group, Loading, Note, Stats, Status, toneOf } from '../native/kit';
import { Pane, PlainTable, When } from '../native/pane';
import { t, LOCALE } from '../i18n';
import { unitHref } from '../unitBasics';
import { topicHref } from '../nav';
import { ClusterSyncPane } from './ClusterSync';

// 集群管理（资源岗）：把散在「资源调配」「资产盘点」「课题管理」里的卡时集中到一页。
// 集群一侧每天整份上报节点、用量和执行回执，这里只读；资源岗做的是核对接账号、办结开户申请、确认各研究单元的额度对得上。

const hrs = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const ACC: Record<ClusterAccount['status'], [string, string]> = { pending: [t('待核对'), 'warn'], ok: [t('已核对'), 'ok'], bad: [t('未通过'), 'bad'] };
const SRC: Record<ClusterAccount['source'], string> = { self: t('本人登记'), auto: t('按邮箱自动对应'), request: t('申请开通'), admin: t('管理员批量绑定') };

const Sub = ({ children }: { children: ReactNode }) => <span className="mt-1 block text-small text-muted-foreground">{children}</span>;
type HourKey = 'granted_hours' | 'used_hours' | 'left_hours' | 'expired_hours';

export function ClusterPage({ me }: { me: Me }) {
  const sync = can(me, 'cluster.sync');
  const grant = can(me, 'resource.grant');
  const { data, error, reload } = useViews<{ cq: ClusterQuota[]; topics: ClusterTopic[]; nodes: ClusterNode[]; accs: ClusterAccount[]; reqs: ClusterRequest[]; use: ClusterUsage[]; beat: SyncHeartbeat[]; auto: ClusterSync[] }>({
    cq: ['cluster_quota'], topics: ['cluster_topic'], nodes: ['cluster_node'], accs: ['cluster_account'], reqs: ['cluster_request'], use: ['cluster_usage'], beat: ['sync_heartbeat'], auto: ['cluster_sync'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [copied, setCopied] = useState('');
  const [past, setPast] = useState(false);   // 已办结的开户申请，点开才列
  if (!data) return <Loading error={error} />;

  const auto = data.auto[0], own = auto?.mode === 'on';   // 开着时由正则自己的同步程序办，回音看「自动同步」一栏
  const quotas = [...data.cq].sort((a, b) => a.project_code.localeCompare(b.project_code));
  const sum = (k: HourKey) => quotas.reduce((s, q) => s + num(q[k]), 0);
  const short = quotas.filter((q) => num(q.left_hours) <= 0);
  const pending = data.accs.filter((a) => a.status === 'pending');
  const openReqs = data.reqs.filter((r) => r.status === 'open');
  const nodes = [...data.nodes].sort((a, b) => a.name.localeCompare(b.name));
  const lastReport = nodes.reduce((m, x) => (x.reported_at > m ? x.reported_at : m), '');
  const stale = !!lastReport && Date.now() - Date.parse(lastReport) > 2 * 864e5;
  const uses = [...data.use].sort((a, b) => b.reported_at.localeCompare(a.reported_at)).slice(0, 12);

  const copyQos = async (id: string, arg: string) => {
    try { await navigator.clipboard.writeText(arg); setCopied(id); }
    catch { setCopied(`fail:${id}`); }
  };
  const checkAct = (a: ClusterAccount): Act => ({
    label: t('保存'), title: t('核对集群账号：{user_name}', { user_name: a.user_name }),
    hint: t('核对的是集群上确实有这个人，且有 Slurm 账户关联。用户名填错的按未通过，本人在研究单元页改正后重新核对。'),
    fields: [{ name: 'username', label: t('集群用户名'), value: a.username },
      { name: 'ok', label: t('核对结果'), options: [['true', t('通过：集群上有这个用户')], ['false', t('未通过：集群上没有，或邮箱不是本人的')]], value: a.status === 'ok' ? 'true' : 'false' },
      { name: 'note', label: t('说明（未通过时写明原因）'), required: false, value: a.note ?? '' }],
    run: (v) => rpc('check_cluster_account', { user: a.user_id, username: v.username, ok: v.ok === 'true', note: v.note || null }),
  });
  const finishAct = (q: ClusterRequest): Act => ({
    label: t('保存'), title: t('开户申请：{username}', { username: q.username }),
    hint: t('集群一侧建好账号后点「已开通」；没建成的点「没有开通」并写明原因，本人会收到私信。'),
    fields: [{ name: 'ok', label: t('结果'), options: [['true', t('已开通')], ['false', t('没有开通')]], value: 'true' },
      { name: 'note', label: t('说明（没有开通时必填）'), required: false }],
    run: (v) => rpc('finish_cluster_request', { id: q.id, ok: v.ok === 'true', note: v.note || null }),
  });
  // 直接加卡时：不经名义币购买，集群下一次同步按新的额度设 QOS
  const grantAct = (q: ClusterQuota): Act => ({
    label: t('保存'), title: t('直接加卡时：{project_name}', { project_name: q.project_name }),
    hint: t('这一笔不经名义币兑换，直接记在研究单元名下，集群下一次同步时按新的累计额度设 QOS。原因必填，负责人和财务岗会收到通知。'),
    fields: [{ name: 'hours', label: t('加多少小时'), required: true },
      { name: 'note', label: t('原因'), required: true }],
    run: (v) => rpc('grant_compute_hours', { project: q.project_id, hours: v.hours, note: v.note }),
  });

  const closed = data.reqs.filter((r) => r.status !== 'open').sort((a, b) => (b.done_at ?? b.created_at).localeCompare(a.done_at ?? a.created_at));
  const unit = (id: string, name: string, code: string) => <><a href={unitHref(id)} className="hover:text-brand hover:underline">{name}</a><Sub>{code}</Sub></>;

  return (
    <>
      <div data-pane-lead="" className="space-y-4">
        <p className="max-w-prose text-sub text-muted-foreground">{t('各研究单元用名义币换得的 GPU 卡时、集群上的 QOS、名单内各人的集群用户名，以及集群每天报回的节点和执行回执。额度由研究单元负责人在研究单元页兑换，这里看全局、核对账号、办结开户。')}</p>
        <Stats className={sync ? 'xl:grid-cols-5' : undefined} items={[
          { label: t('累计换得'), value: hrs(sum('granted_hours')), sub: t('卡时') }, { label: t('已用'), value: hrs(sum('used_hours')), sub: t('集群报回') },
          { label: t('剩余'), value: hrs(sum('left_hours')), sub: t('不含已过期') }, { label: t('已过期'), value: hrs(sum('expired_hours')), sub: t('到期未用完的') },
          ...(sync ? [{ label: t('待核对账号'), value: String(pending.length), sub: pending.length > 0 ? t('核对后才能用本单元的卡时') : t('都已核对') }] : [])]} />
      </div>
      {!sync && <Note>{t('账号核对和开户办结需要集群同步权限（cluster.sync），当前账号只能查看。额度以集群回执为准；某笔兑换在集群上没有执行时，联系集群管理员。')}</Note>}

      <Pane title={t('研究单元的卡时与 QOS')} note={t('{length} 个研究单元', { length: quotas.length })}>
        {!own && data.beat.filter((b) => b.name === 'cluster').map((b) => (b.stale ? <Note key={b.name} tone="bad" className="mb-3">{t('集群同步程序最近一次回音：{0}{1}', { 0: at(b.last_at), 1: t('（已失联，请检查同步程序）') })}</Note>
          : <p key={b.name} className="mb-3 px-1 text-small text-muted-foreground">{t('集群同步程序最近一次回音：{0}{1}', { 0: at(b.last_at), 1: '' })}</p>))}
        {quotas.length === 0 ? <Empty>{t('还没有研究单元换得 GPU 卡时。')}</Empty> : <PlainTable label={t('研究单元的卡时与 QOS')} rows={quotas} id={(q) => q.project_id} cols={[
          { label: t('研究单元'), wide: true, cell: (q) => <>{unit(q.project_id, q.project_name, q.project_code)}
            <span className="mt-1 flex flex-wrap items-center gap-2"><code className="text-small break-all">{`--qos=${q.qos}`}</code><Button size="sm" onClick={() => copyQos(q.project_id, `--qos=${q.qos}`)}>{copied === q.project_id ? t('已复制') : t('复制')}</Button></span>
            {copied === `fail:${q.project_id}` && <Sub>{t('复制失败，请选中参数手动复制。')}</Sub>}</> },
          { label: t('换得'), r: true, cell: (q) => hrs(q.granted_hours) }, { label: t('已用'), r: true, cell: (q) => hrs(q.used_hours) },
          { label: t('剩余'), r: true, cell: (q) => <span className={num(q.left_hours) <= 0 ? 'text-bad' : undefined}>{hrs(q.left_hours)}</span> }, { label: t('已过期'), r: true, cell: (q) => hrs(q.expired_hours) },
          { label: t('最近到期'), nw: true, cell: (q) => (q.next_expiry ? day(q.next_expiry) : '—') },
          { label: t('集群回执'), cell: (q) => (q.last_ack ? <>{q.last_ack.ok ? <Status tone="done">{t('已执行')}</Status> : <Status tone="alert">{t('未执行')}</Status>}
            <Sub>{hrs(q.last_ack.hours)} {t('卡时')}<br /><When v={q.last_ack.at} /></Sub>{q.last_ack.note && <Sub>{q.last_ack.note}</Sub>}</> : t('尚未回执')) },
          { label: t('集群账号'), r: true, cell: (q) => `${list(q.cluster_users).length} / ${q.members.length}` },
          grant && { label: '', act: true, cell: (q) => <Button size="sm" onClick={() => setAct(grantAct(q))}>{t('加卡时')}</Button> }]} />}
        {short.length > 0 && <Foot>{t('剩余为 0 的研究单元：')}{short.map((q) => q.project_name).join(t('、'))}。{t('作业会一直排队，需要负责人在研究单元页再换卡时。')}</Foot>}
        <Foot>{t('每笔兑换买后有效期内可用，先买的先扣。回执是集群按该研究单元的 QOS 设定额度后报回的确认；「已执行」且总额度与累计换得减已过期一致才算对得上。回执「未执行」会提醒资源岗和研究单元负责人。QOS 名在研究单元成立时定下，改编号不变。')}</Foot>
      </Pane>

      {auto && <ClusterSyncPane s={auto} onDone={reload} />}

      <Pane title={t('按课题汇总')}>
        {data.topics.length === 0 ? <Empty>{t('暂无课题下的研究单元换得卡时。')}</Empty> : <PlainTable label={t('按课题汇总')} rows={[...data.topics].sort((a, b) => a.topic_code.localeCompare(b.topic_code))} id={(x) => x.topic_id} cols={[
          { label: t('课题'), cell: (x) => <><a href={topicHref(x.topic_id, 'people')} className="hover:text-brand hover:underline">{x.topic_name}</a><Sub>{x.topic_code}</Sub></> },
          { label: t('研究单元'), r: true, cell: (x) => x.units }, { label: t('换得'), r: true, cell: (x) => hrs(x.granted_hours) }, { label: t('已用'), r: true, cell: (x) => hrs(x.used_hours) },
          { label: t('剩余'), r: true, cell: (x) => hrs(x.left_hours) }, { label: t('已过期'), r: true, cell: (x) => hrs(x.expired_hours) }]} />}
      </Pane>

      <Pane title={t('集群节点')} note={lastReport ? t('集群每天上报 · 更新于 {0}', { 0: at(lastReport) }) : t('集群尚未上报')}>
        {stale && <Note className="mb-3">{t('超过两天没有更新，下面的数可能已过时。')}</Note>}
        {nodes.length === 0 ? <Empty>{t('集群尚未上报节点清单。')}</Empty> : <PlainTable label={t('集群节点')} rows={nodes} id={(x) => x.name} cols={[
          { label: t('节点'), nw: true, cell: (x) => <code>{x.name}</code> }, { label: t('分区'), cell: (x) => list(x.partitions).join(t('、')) || '—' }, { label: t('卡型'), nw: true, cell: (x) => x.gpu_model ?? '—' },
          { label: t('卡数'), r: true, cell: (x) => x.gpus }, { label: t('状态'), nw: true, cell: (x) => (x.usable ? <Status tone="done">{t('可用')}</Status> : <Status tone="alert">{x.state}</Status>) }, { label: t('上报于'), nw: true, cell: (x) => at(x.reported_at) }]} />}
        <Foot>{t('节点、卡型和卡数由集群每天整份上报，作为卡时标价和可供卡时的依据。可用指节点状态正常，不含宕机、下线维护的，不代表空闲。')}</Foot>
      </Pane>

      {sync && <Pane title={t('集群账号')} note={t('待核对 {0} · 已核对 {1} · 未通过 {2}', { 0: pending.length, 1: data.accs.filter((a) => a.status === 'ok').length, 2: data.accs.filter((a) => a.status === 'bad').length })}>
        {data.accs.length === 0 ? <Empty>{t('还没有人登记集群用户名。')}</Empty> : <PlainTable label={t('集群账号')} id={(a) => a.user_id}
          rows={[...data.accs].sort((a, b) => Number(a.status !== 'pending') - Number(b.status !== 'pending') || a.user_name.localeCompare(b.user_name, 'zh'))} cols={[
            { label: t('成员'), nw: true, cell: (a) => a.user_name }, { label: t('集群用户名'), nw: true, cell: (a) => <code>{a.username}</code> },
            { label: t('状态'), nw: true, cell: (a) => <Status tone={toneOf(ACC[a.status][1])}>{ACC[a.status][0]}</Status> }, { label: t('来源'), nw: true, cell: (a) => SRC[a.source] },
            { label: t('登记于'), cell: (a) => <When v={a.set_at} /> }, { label: t('核对于'), cell: (a) => <When v={a.checked_at} /> }, { label: t('说明'), cell: (a) => a.note ?? '—' },
            { label: '', act: true, cell: (a) => <Button size="sm" onClick={() => setAct(checkAct(a))}>{t('核对')}</Button> }]} />}
        <Foot>{t('成员自己在研究单元页登记用户名，或在集群上报的用户清单里按邮箱自动对上。待核对的要确认集群上确实有这个人、有 Slurm 账户关联；未通过的写明原因，本人改正后重新登记。')}</Foot>
      </Pane>}

      {sync && <Pane title={t('开户申请')} note={t('待办结 {0}', { 0: openReqs.length })}>
        {openReqs.length === 0 ? <Empty>{t('没有待办结的开户申请。')}</Empty> : <PlainTable label={t('开户申请')} rows={openReqs} id={(q) => q.id} cols={[
          { label: t('成员'), nw: true, cell: (q) => q.user_name }, { label: t('想用的用户名'), nw: true, cell: (q) => <code>{q.username}</code> }, { label: t('提交于'), nw: true, cell: (q) => at(q.created_at) },
          { label: '', act: true, cell: (q) => <Button size="sm" kind="primary" onClick={() => setAct(finishAct(q))}>{t('办结')}</Button> }]} />}
        {closed.length > 0 && <Group className="mt-4"><Fold title={t('已办结的开户申请')} value={closed.length} open={past} onToggle={() => setPast(!past)} /></Group>}
        {past && closed.length > 0 && <div className="mt-2"><PlainTable label={t('已办结的开户申请')} rows={closed} page={30} id={(r) => r.id} cols={[
          { label: t('成员'), nw: true, cell: (r) => r.user_name ?? '—' }, { label: t('用户名'), nw: true, cell: (r) => <code>{r.username}</code> },
          { label: t('结果'), nw: true, cell: (r) => (r.status === 'done' ? <Status tone="done">{t('已开通')}</Status> : r.status === 'failed' ? <Status tone="alert">{t('没有开通')}</Status> : <Status tone="off">{t('已撤回')}</Status>) },
          { label: t('办结于'), nw: true, cell: (r) => (r.done_at ? at(r.done_at) : '—') }, { label: t('说明'), cell: (r) => r.note ?? '—' }]} /></div>}
        <Foot>{t('成员提交申请后，集群一侧每天同步时建好账号；建好的点「已开通」，没建成的写明原因。SSH 公钥只用于建号，不在这里显示全部。')}</Foot>
      </Pane>}

      <Pane title={t('最近的用量回执')}>
        {uses.length === 0 ? <Empty>{t('集群还没有报回用量。')}</Empty> : <PlainTable label={t('最近的用量回执')} rows={uses} id={(u) => `${u.project_id}|${u.period_start}`} cols={[
          { label: t('研究单元'), wide: true, cell: (u) => <>{u.project_name}<Sub>{u.project_code}</Sub></> }, { label: t('起始'), nw: true, cell: (u) => day(u.period_start) },
          { label: t('卡时'), r: true, cell: (u) => hrs(u.hours) }, { label: t('报回于'), nw: true, cell: (u) => at(u.reported_at) }]} />}
        <Foot>{t('集群按期间报回各研究单元实际用掉的卡时，剩余 = 换得 − 已用 − 已过期。')}</Foot>
      </Pane>

      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </>
  );
}
