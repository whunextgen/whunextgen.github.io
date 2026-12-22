import { useState } from 'react';
import { list, rpc, useViews, type ClusterAccount, type ClusterNode, type ClusterQuota, type ClusterRequest, type ClusterTopic, type ClusterUsage, type Me, type SyncHeartbeat } from '../api';
import { ActionDialog, Badge, Empty, Loading, Tile, can, day, num, type Field } from '../ui';
import { t, tn, LOCALE } from '../i18n';
import { unitHref } from '../unitBasics';
import { topicHref } from '../nav';
import { UnitStopCard } from '../unitStop';

// 集群管理（资源岗）：把散在「资源调配」「资产盘点」「课题管理」里的卡时集中到一页。
// 集群一侧每天整份上报节点、用量和执行回执，这里只读；资源岗做的是核对接账号、办结开户申请、确认各研究单元的额度对得上。

const hrs = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const ACC: Record<ClusterAccount['status'], [string, string]> = { pending: [t('待核对'), 'warn'], ok: [t('已核对'), 'ok'], bad: [t('未通过'), 'bad'] };
const SRC: Record<ClusterAccount['source'], string> = { self: t('本人登记'), auto: t('按邮箱自动对应'), request: t('申请开通'), admin: t('管理员批量绑定') };

interface Act { label: string; title: string; hint?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
type HourKey = 'granted_hours' | 'used_hours' | 'left_hours' | 'expired_hours';

export function ClusterPage({ me }: { me: Me }) {
  const sync = can(me, 'cluster.sync');
  const grant = can(me, 'resource.grant');
  const { data, error, reload } = useViews<{ cq: ClusterQuota[]; topics: ClusterTopic[]; nodes: ClusterNode[]; accs: ClusterAccount[]; reqs: ClusterRequest[]; use: ClusterUsage[]; beat: SyncHeartbeat[] }>({
    cq: ['cluster_quota'], topics: ['cluster_topic'], nodes: ['cluster_node'], accs: ['cluster_account'], reqs: ['cluster_request'], use: ['cluster_usage'], beat: ['sync_heartbeat'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const [copied, setCopied] = useState('');
  if (!data) return <Loading error={error} />;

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

  return (
    <>
      <div className="top"><h2>{t('集群管理')}</h2></div>
      <p className="lede">{t('各研究单元用名义币换得的 GPU 卡时、集群上的 QOS、名单内各人的集群用户名，以及集群每天报回的节点和执行回执。额度由研究单元负责人在研究单元页兑换，这里看全局、核对账号、办结开户。')}</p>
      {!sync && <div className="msg warn" role="status">{t('账号核对和开户办结需要集群同步权限（cluster.sync），当前账号只能查看。额度以集群回执为准；某笔兑换在集群上没有执行时，联系集群管理员。')}</div>}

      <div className="tiles">
        <Tile k={t('累计换得')} v={hrs(sum('granted_hours'))} f={t('卡时')} />
        <Tile k={t('已用')} v={hrs(sum('used_hours'))} f={t('集群报回')} />
        <Tile k={t('剩余')} v={hrs(sum('left_hours'))} f={t('不含已过期')} tone={short.length > 0 ? 'warn' : undefined} />
        <Tile k={t('已过期')} v={hrs(sum('expired_hours'))} f={t('到期未用完的')} />
        {sync && <Tile k={t('待核对账号')} v={String(pending.length)} f={pending.length > 0 ? t('核对后才能用本单元的卡时') : t('都已核对')} tone={pending.length > 0 ? 'warn' : undefined} />}
      </div>

      <section className="card wide">
        <h3>{t('研究单元的卡时与 QOS')} <span className="h3sub">{t('{length} 个研究单元', { length: quotas.length })}</span></h3>
        <p className="hint">{t('每笔兑换买后有效期内可用，先买的先扣。回执是集群按该研究单元的 QOS 设定额度后报回的确认；「已执行」且总额度与累计换得减已过期一致才算对得上。回执「未执行」会提醒资源岗和研究单元负责人。QOS 名在研究单元成立时定下，改编号不变。')}</p>
        {data.beat.filter((b) => b.name === 'cluster').map((b) => <p key={b.name} className={`hint ${b.stale ? 'neg' : ''}`}>{t('集群同步程序最近一次回音：{0}{1}', { 0: at(b.last_at), 1: b.stale ? t('（已失联，请检查同步程序）') : '' })}</p>)}
        {quotas.length === 0 ? <Empty>{t('还没有研究单元换得 GPU 卡时。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('研究单元')}</th><th>QOS</th><th className="r">{t('换得')}</th><th className="r">{t('已用')}</th><th className="r">{t('剩余')}</th><th className="r">{t('已过期')}</th><th>{t('最近到期')}</th><th>{t('集群回执')}</th><th className="r">{t('集群账号')}</th>{grant && <th />}</tr></thead>
            <tbody>{quotas.map((q) => (
              <tr key={q.project_id}><td><a href={unitHref(q.project_id)}>{q.project_name}</a><span className="sub2">{q.project_code}</span></td>
                <td><span className="code">{`--qos=${q.qos}`}</span> <button className="sm ghost" onClick={() => copyQos(q.project_id, `--qos=${q.qos}`)}>{copied === q.project_id ? t('已复制') : t('复制')}</button>
                  {copied === `fail:${q.project_id}` && <div className="sub2">{t('复制失败，请选中参数手动复制。')}</div>}</td>
                <td className="r">{hrs(q.granted_hours)}</td><td className="r">{hrs(q.used_hours)}</td>
                <td className={`r ${num(q.left_hours) <= 0 ? 'neg' : ''}`}>{hrs(q.left_hours)}</td><td className="r">{hrs(q.expired_hours)}</td>
                <td>{q.next_expiry ? day(q.next_expiry) : '—'}</td>
                <td>{q.last_ack ? <>{q.last_ack.ok ? <Badge tone="ok">{t('已执行')}</Badge> : <Badge tone="bad">{t('未执行')}</Badge>}
                  <div className="sub2">{hrs(q.last_ack.hours)} {t('卡时')} · {at(q.last_ack.at)}</div>{q.last_ack.note && <div className="sub2">{q.last_ack.note}</div>}</> : <span className="sub2">{t('尚未回执')}</span>}</td>
                <td className="r">{list(q.cluster_users).length} / {q.members.length}</td>
                {grant && <td className="r"><button className="sm ghost" onClick={() => setAct(grantAct(q))}>{t('加卡时')}</button></td>}</tr>
            ))}</tbody>
          </table></div>
        )}
        {short.length > 0 && <p className="sub2">{t('剩余为 0 的研究单元：')}{short.map((q) => q.project_name).join(t('、'))}。{t('作业会一直排队，需要负责人在研究单元页再换卡时。')}</p>}
      </section>

      <UnitStopCard me={me} what="cluster" onChange={reload} />

      <section className="card wide">
        <h3>{t('按课题汇总')}</h3>
        {data.topics.length === 0 ? <Empty>{t('暂无课题下的研究单元换得卡时。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('课题')}</th><th className="r">{t('研究单元')}</th><th className="r">{t('换得')}</th><th className="r">{t('已用')}</th><th className="r">{t('剩余')}</th><th className="r">{t('已过期')}</th></tr></thead>
            <tbody>{[...data.topics].sort((a, b) => a.topic_code.localeCompare(b.topic_code)).map((x) => (
              <tr key={x.topic_id}><td><a href={topicHref(x.topic_id, 'people')}>{x.topic_name}</a><span className="sub2">{x.topic_code}</span></td>
                <td className="r">{x.units}</td><td className="r">{hrs(x.granted_hours)}</td><td className="r">{hrs(x.used_hours)}</td><td className="r">{hrs(x.left_hours)}</td><td className="r">{hrs(x.expired_hours)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card wide">
        <h3>{t('集群节点')} <span className="h3sub">{lastReport ? t('集群每天上报 · 更新于 {0}', { 0: at(lastReport) }) : t('集群尚未上报')}</span></h3>
        <p className="hint">{t('节点、卡型和卡数由集群每天整份上报，作为卡时标价和可供卡时的依据。可用指节点状态正常，不含宕机、下线维护的，不代表空闲。')}</p>
        {stale && <div className="msg warn" role="status">{t('超过两天没有更新，下面的数可能已过时。')}</div>}
        {nodes.length === 0 ? <Empty>{t('集群尚未上报节点清单。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('节点')}</th><th>{t('分区')}</th><th>{t('卡型')}</th><th className="r">{t('卡数')}</th><th>{t('状态')}</th><th>{t('上报于')}</th></tr></thead>
            <tbody>{nodes.map((x) => <tr key={x.name}><td className="code">{x.name}</td><td>{list(x.partitions).join(t('、')) || '—'}</td><td>{x.gpu_model ?? '—'}</td>
              <td className="r">{x.gpus}</td><td>{x.usable ? <Badge tone="ok">{t('可用')}</Badge> : <Badge tone="bad">{x.state}</Badge>}</td><td>{at(x.reported_at)}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>

      {sync && (
        <section className="card wide">
          <h3>{t('集群账号')} <span className="h3sub">{t('待核对 {0} · 已核对 {1} · 未通过 {2}', { 0: pending.length, 1: data.accs.filter((a) => a.status === 'ok').length, 2: data.accs.filter((a) => a.status === 'bad').length })}</span></h3>
          <p className="hint">{t('成员自己在研究单元页登记用户名，或在集群上报的用户清单里按邮箱自动对上。待核对的要确认集群上确实有这个人、有 Slurm 账户关联；未通过的写明原因，本人改正后重新登记。')}</p>
          {data.accs.length === 0 ? <Empty>{t('还没有人登记集群用户名。')}</Empty> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('成员')}</th><th>{t('集群用户名')}</th><th>{t('状态')}</th><th>{t('来源')}</th><th>{t('登记于')}</th><th>{t('核对于')}</th><th>{t('说明')}</th><th /></tr></thead>
              <tbody>{[...data.accs].sort((a, b) => Number(a.status !== 'pending') - Number(b.status !== 'pending') || a.user_name.localeCompare(b.user_name, 'zh')).map((a) => (
                <tr key={a.user_id}><td>{a.user_name}</td><td className="code">{a.username}</td><td><Badge tone={ACC[a.status][1]}>{ACC[a.status][0]}</Badge></td>
                  <td className="wrap">{SRC[a.source]}</td><td>{at(a.set_at)}</td><td>{a.checked_at ? at(a.checked_at) : '—'}</td><td className="wrap">{a.note ?? '—'}</td>
                  <td className="r"><button className="sm ghost" onClick={() => setAct(checkAct(a))}>{t('核对')}</button></td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}

      {sync && (
        <section className="card wide">
          <h3>{t('开户申请')} <span className="h3sub">{t('待办结 {0}', { 0: openReqs.length })}</span></h3>
          <p className="hint">{t('成员提交申请后，集群一侧每天同步时建好账号；建好的点「已开通」，没建成的写明原因。SSH 公钥只用于建号，不在这里显示全部。')}</p>
          {openReqs.length === 0 ? <Empty>{t('没有待办结的开户申请。')}</Empty> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('成员')}</th><th>{t('想用的用户名')}</th><th>{t('提交于')}</th><th /></tr></thead>
              <tbody>{openReqs.map((q) => <tr key={q.id}><td>{q.user_name}</td><td className="code">{q.username}</td><td>{at(q.created_at)}</td>
                <td className="r"><button className="sm" onClick={() => setAct(finishAct(q))}>{t('办结')}</button></td></tr>)}</tbody>
            </table></div>
          )}
          {data.reqs.filter((r) => r.status !== 'open').length > 0 && (
            <details style={{ marginTop: 12 }}><summary>{t('已办结的开户申请')}</summary>
              <div className="scroll"><table>
                <thead><tr><th>{t('成员')}</th><th>{t('用户名')}</th><th>{t('结果')}</th><th>{t('办结于')}</th><th>{t('说明')}</th></tr></thead>
                <tbody>{data.reqs.filter((r) => r.status !== 'open').sort((a, b) => (b.done_at ?? b.created_at).localeCompare(a.done_at ?? a.created_at)).map((r) => (
                  <tr key={r.id}><td>{r.user_name ?? '—'}</td><td className="code">{r.username}</td>
                    <td>{r.status === 'done' ? <Badge tone="ok">{t('已开通')}</Badge> : r.status === 'failed' ? <Badge tone="bad">{t('没有开通')}</Badge> : <Badge>{t('已撤回')}</Badge>}</td>
                    <td>{r.done_at ? at(r.done_at) : '—'}</td><td className="wrap">{r.note ?? '—'}</td></tr>))}</tbody>
              </table></div>
            </details>
          )}
        </section>
      )}

      <section className="card wide">
        <h3>{t('最近的用量回执')}</h3>
        <p className="hint">{t('集群按期间报回各研究单元实际用掉的卡时，剩余 = 换得 − 已用 − 已过期。')}</p>
        {uses.length === 0 ? <Empty>{t('集群还没有报回用量。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('研究单元')}</th><th>{t('起始')}</th><th className="r">{t('卡时')}</th><th>{t('报回于')}</th></tr></thead>
            <tbody>{uses.map((u) => <tr key={`${u.project_id}|${u.period_start}`}><td>{u.project_name}<span className="sub2">{u.project_code}</span></td>
              <td>{day(u.period_start)}</td><td className="r">{hrs(u.hours)}</td><td>{at(u.reported_at)}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>

      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger}
        onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}
