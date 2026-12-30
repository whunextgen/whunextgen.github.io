import { list, rpc, useViews, type ClusterAccount, type ClusterQuota, type CoinQuarter, type Project } from './api';
import { Loading, day, num, type Field } from './ui';
import { t, LOCALE } from './i18n';
import { unitHref } from './unitBasics';
export interface UnitPool { project_id: string; parent_id: string | null; pool_cap: string | null; coins: string; people: number; pending: number; level: number }
export interface UnitShare { project_id: string; user_id: string; user_name: string; user_kind: string | null; coins: string; share: string | null }
export interface Outcome { id: string; project_id: string; level: number; link: string; venue: string | null; note: string | null; submitted_by_name: string | null; submitted_at: string;
  status: 'pending' | 'checked' | 'rejected' | 'withdrawn'; checked_by_name: string | null; checked_at: string | null; check_note: string | null; can_check: boolean }
export interface TokenParam { key: string; value: unknown }
export interface TierToken { tier_id: string; year: number; token_amount: string | null }

export const LEVEL = ['', t('一级 · 公开发布'), t('二级 · 完整发布'), t('三级 · 外部反响'), t('四级 · 同行认可')];
const coin = (v: string | number | null | undefined) => (v == null ? '—' : num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 }));
export const addDays = (d: string, n: number) => { const x = new Date(`${day(d)}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 中心季度：11–1 月、2–4 月、5–7 月、8–10 月（0178）。centerQ 给出所在季度第一天，qLabel 写成「2027 年第 1 季度（2026 年 11 月–2027 年 1 月）」
export const centerQ = (d: Date = new Date()) => { const tv = new Date(d.getFullYear(), d.getMonth() - 1, 1); const m = Math.floor(tv.getMonth() / 3) * 3 + 1;
  const s = new Date(tv.getFullYear(), m, 1); return `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}-01`; };
// 年度编号跟年度预算走：11–1 月是下一年度第 1 季度（0181 coin_fy / coin_fq）
export const qFY = (start: string) => { const y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7)); return m >= 11 ? y + 1 : y; };
export const qNo = (start: string) => Math.floor(((Number(start.slice(5, 7)) + 1) % 12) / 3) + 1;
export const qLabel = (start: string) => { const y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7)); const em = (m + 1) % 12 + 1, ey = m + 2 > 12 ? y + 1 : y;
  return t('{0} 年第 {1} 季度（{y} 年 {m} 月–{2}{em} 月）', { 0: qFY(start), 1: qNo(start), y, m, 2: ey === y ? '' : t('{ey} 年 ', { ey }), em }); };

// ---------- 首页 · 我的待办：我在各研究单元池子里的份额 ----------
// 研究单元就是池子：个人投入的币按投入数记份额（花掉不减），成果解锁时按份额铸造实际币；回应质疑只是任务，发名义币
// 卡时有效期按参数 hours_days（默认 56 天）显示，整周的写周数
export const hoursValid = (tp: { key: string; value: unknown }[]) => { const d = Number(tp.find((x) => x.key === 'hours_days')?.value ?? 56) || 56; return d % 7 === 0 ? t('{0} 周', { 0: d / 7 }) : t('{d} 天', { d }); };

// 登记、申请集群账号的动作：研究单元页的「GPU 卡时」（UnitCluster）和「我的待办」（MyCluster）共用。
// 登记不依赖研究单元：还没有研究单元的成员也能先登记，账号在集群上保留，研究单元成立后再挂 QOS
export const clusterRegAct = (mine?: ClusterAccount): Act => ({ title: mine ? t('修改本人的集群用户名') : t('登记本人的集群用户名'), label: t('保存'),
  hint: t('已有集群账号的，填本人在 GPU 集群上的登录用户名（小写）。全中心通用，不必每个研究单元各登一次。集群上有这个用户、并有 Slurm 账户关联，且集群上登记的邮箱就是本人的即生效，其余的待集群管理员核对；集群一侧每天上报用户清单，邮箱一致的会自动对上，不必手填。留空保存即撤销。'),
  fields: [{ name: 'username', label: t('集群用户名'), required: false, value: mine?.username ?? '' }],
  run: (v) => rpc('set_cluster_account', { username: v.username || null }) });
export const clusterReqAct = (): Act => ({ title: t('申请集群账号'), label: t('提交申请'),
  hint: t('没有集群账号的在岗、非编成员可以申请，不经人工审批：集群一侧每天同步时建好账号，建好后正则通知你，用户名随即登记生效。登录用 SSH 公钥，不设密码：在自己电脑上运行 ssh-keygen -t ed25519 生成密钥，把 ~/.ssh/id_ed25519.pub 的整行内容粘贴到下面。私钥只留在自己电脑上，不要粘贴。'),
  fields: [{ name: 'username', label: t('想用的用户名（小写字母开头，最长 32 位）') }, { name: 'ssh_key', label: t('SSH 公钥（.pub 文件整行）'), type: 'area' }],
  run: (v) => rpc('request_cluster_account', { username: v.username, ssh_key: v.ssh_key }) });
type HourKey = 'granted_hours' | 'used_hours' | 'left_hours' | 'expired_hours';

// 课题页：下属研究单元的 GPU 卡时，合计即课题汇总
export function TopicHours({ topic }: { topic: Project }) {
  const { data, error } = useViews<{ cq: ClusterQuota[] }>({ cq: ['cluster_quota', { topic_id: topic.id }] }, topic.id);
  if (!data) return <Loading error={error} />;
  if (data.cq.length === 0) return null;
  const rows = [...data.cq].sort((a, b) => a.project_code.localeCompare(b.project_code));
  const sum = (k: HourKey) => rows.reduce((tv, r) => tv + num(r[k]), 0);
  return (
    <section className="card" id="sec-gpu">
      <h3>{t('GPU 卡时')} <span className="h3sub">{rows.length} {t('个研究单元')}</span></h3>
      <p className="hint">{t('各研究单元用名义币换得的 GPU 卡时和集群报回的用量，合计即本课题的汇总。剩余不含已过期的；已登记指名单内已核对集群用户名的人数。')}</p>
      <div className="scroll"><table>
        <thead><tr><th>{t('研究单元')}</th><th>QOS</th><th className="r">{t('换得')}</th><th className="r">{t('已用')}</th><th className="r">{t('剩余')}</th><th className="r">{t('已过期')}</th><th className="r">{t('已登记')}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.project_id}><td><a href={unitHref(r.project_id)}>{r.project_name}</a><span className="sub2">{r.project_code}</span></td><td className="code">{r.qos}</td>
          <td className="r">{coin(r.granted_hours)}</td><td className="r">{coin(r.used_hours)}</td><td className="r">{coin(r.left_hours)}</td><td className="r">{coin(r.expired_hours)}</td>
          <td className="r">{list(r.cluster_users).length} / {r.members.length}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">{t('合计')}</th><td /><td className="r">{coin(sum('granted_hours'))}</td><td className="r">{coin(sum('used_hours'))}</td><td className="r">{coin(sum('left_hours'))}</td><td className="r">{coin(sum('expired_hours'))}</td><td /></tr></tfoot>
      </table></div>
    </section>
  );
}

// 公布本季度价目（兑换总额和比例、实际币换卡时）：12-16 起只在年度预算第 07 步办（native/finance/Budget.tsx 的主操作「公布第 N 季价目」），代币页只显示
export function coinQuarterAct(cur: CoinQuarter | undefined): Act {
  const nf = (name: string, label: string, v?: string): Field => ({ name, label, type: 'number', value: v ?? '' });
  return { title: cur ? t('修改本季度的兑换总额和比例') : t('公布本季度的兑换总额和比例'), label: t('公布'),
    hint: t('总额是本季度全中心可换 API 额度（按 key 所在资源的汇率折算，从现有库存出），也是课题预算本季度可兑换名义币的上限，换满、兑满即止。课题兑进来的预算作为购买下一季度 API 的预算，兑不满的部分由谢倩倩老师从自己项目的预算补足；学校执行后能报销多少，决定下一期的总额。本季度已有兑换的，比例不能再改，总额只能追加。卡时标价随之更新'),
    fields: [nf('total', t('本季度全中心可兑换总额（元）'), cur?.total), nf('rate', t('1 元预算兑多少名义币'), cur?.rate ?? '1'), nf('api_rate', t('1 币兑多少元 API 额度'), cur?.api_rate ?? '1'), nf('gpu_price', t('1 卡时多少实际币'), cur?.gpu_price ?? '1'), { ...nf('gpu_hours', t('本季度集群可供 GPU 卡时（用于通胀监控，可不填）'), cur?.gpu_hours ?? ''), required: false },
      { name: 'note', label: t('说明（选填）'), required: false, value: cur?.note ?? '' }],
    run: (v) => rpc('publish_coin_quarter', { total: v.total, rate: v.rate, api_rate: v.api_rate, gpu_price: v.gpu_price, gpu_hours: v.gpu_hours || null, note: v.note || null }) };
}
