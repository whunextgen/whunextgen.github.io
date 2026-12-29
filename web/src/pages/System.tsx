import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { ActionDialog, Empty, Loading, can, type Field } from '../ui';
import { t } from '../i18n';

// 系统一组的几块小页面（联动修补第二轮 o 线，0510）：审计日志、模型用量、通知级别的条数

const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const ACTION: Record<string, string> = { INSERT: t('新增'), UPDATE: t('修改'), DELETE: t('删除'), LOGOUT: t('退出登录') };

interface AuditRow { id: number; at: string; actor: string | null; actor_name: string | null; action: string; entity: string; entity_id: string | null; via: string | null; detail: unknown }

// 改了哪些字段：修改的只列变了的字段
function changed(d: unknown): string {
  if (!d || typeof d !== 'object') return '';
  const o = d as Record<string, unknown>;
  if (o.old && o.new && typeof o.old === 'object' && typeof o.new === 'object') {
    const a = o.old as Record<string, unknown>, b = o.new as Record<string, unknown>;
    return Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k}: ${short(a[k])} → ${short(b[k])}`).join('；');
  }
  return Object.entries(o).slice(0, 6).map(([k, v]) => `${k}: ${short(v)}`).join('；');
}
const short = (v: unknown) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s == null ? '—' : s.length > 40 ? `${s.slice(0, 40)}…` : s; };

// 设置 › 审计：谁在什么时候改了哪张表的哪一行。只有有 audit.read 的人（中心负责人）看得到；密文、证件、银行账号一类的字段不显示
export function AuditPage({ me }: { me: Me }) {
  const [entity, setEntity] = useState('');
  const [obj, setObj] = useState('');
  const filters: Record<string, string> = {};
  if (entity.trim()) filters.entity = entity.trim();
  if (/^[0-9a-f-]{36}$/.test(obj.trim())) filters.entity_id = obj.trim();
  const { data, error } = useViews<{ rows: AuditRow[] }>({ rows: ['audit_log', filters] }, JSON.stringify(filters));
  const [open, setOpen] = useState<number | null>(null);
  if (!can(me, 'audit.read')) return <Empty>{t('审计日志由中心负责人查看。')}</Empty>;
  return (
    <div className="wb">
      <h2>{t('审计')}</h2>
      <p className="hint">{t('每张有状态的表增、改、删都记一条：谁、什么时候、经网页还是经令牌。按表名或对象编号筛选；点一行看改了什么。密文、证件号、银行账号不显示。')}</p>
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <label>{t('表名')} <input value={entity} onChange={(e) => setEntity(e.target.value)} placeholder={t('例如 path_param')} /></label>
        <label>{t('对象编号')} <input value={obj} onChange={(e) => setObj(e.target.value)} placeholder={t('选填')} /></label>
      </div>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <Empty>{t('没有记录。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('时间')}</th><th>{t('谁')}</th><th>{t('操作')}</th><th>{t('表')}</th><th>{t('经由')}</th><th>{t('改动')}</th></tr></thead>
          <tbody>{data.rows.slice(0, 500).map((r) => <tr key={r.id} onClick={() => setOpen(open === r.id ? null : r.id)} style={{ cursor: 'pointer' }}>
            <td>{at(r.at)}</td><td>{r.actor_name ?? t('正则')}</td><td>{ACTION[r.action] ?? r.action}</td><td>{r.entity}</td><td>{r.via ?? t('网页')}</td>
            <td className="wrap"><span className="sub2">{open === r.id ? <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{JSON.stringify(r.detail, null, 2)}</pre> : changed(r.detail)}</span></td>
          </tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}

interface LlmUse { id: number; at: string; resource_id: string | null; resource_name: string | null; provider: string | null; model: string | null; purpose: string; input_tokens: number | null; output_tokens: number | null; ok: boolean; error: string | null; by_name: string | null }

// 资源 › API 页尾：模型用量（录音稿提取质疑、质疑归类、人事抽取邮件），按资源记；录音补漏用哪个资源在这里指定
export function LlmUsageCard({ me, apis }: { me: Me; apis: { id: string; name: string; active: boolean }[] }) {
  const { data, reload } = useViews<{ use: LlmUse[]; cur: { resource_id: string; resource_name: string }[] }>({ use: ['llm_usage'], cur: ['transcript_llm_setting'] });
  const [pick, setPick] = useState(false);
  if (!data) return null;
  const since = Date.now() - 30 * 86400e3;
  const recent = data.use.filter((u) => Date.parse(u.at) >= since);
  const sum = new Map<string, { name: string; n: number; inp: number; out: number; fail: number }>();
  for (const u of recent) {
    const k = u.resource_id ?? `-${u.provider ?? ''}`;
    const s = sum.get(k) ?? { name: u.resource_name ?? u.provider ?? '—', n: 0, inp: 0, out: 0, fail: 0 };
    s.n++; s.inp += u.input_tokens ?? 0; s.out += u.output_tokens ?? 0; if (!u.ok) s.fail++;
    sum.set(k, s);
  }
  const fields: Field[] = [{ name: 'r', label: t('API 资源'), options: apis.filter((a) => a.active).map((a) => [a.id, a.name]), value: data.cur[0]?.resource_id ?? '' }];
  return (
    <section className="card">
      <h3>{t('模型用量')} <span className="h3sub">{t('最近 30 天 · 录音补漏在用：{0}', { 0: data.cur[0]?.resource_name ?? t('未指定') })}</span>
        {can(me, 'resource.manage') && <button className="ghost sm" style={{ marginLeft: 12 }} onClick={() => setPick(true)}>{t('指定录音补漏用的资源')}</button>}</h3>
      {sum.size === 0 ? <Empty>{t('最近 30 天没有调用。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('资源')}</th><th className="r">{t('调用')}</th><th className="r">{t('输入 tokens')}</th><th className="r">{t('输出 tokens')}</th><th className="r">{t('失败')}</th></tr></thead>
          <tbody>{[...sum.entries()].map(([k, s]) => <tr key={k}><td>{s.name}</td><td className="r">{s.n}</td><td className="r">{s.inp.toLocaleString()}</td><td className="r">{s.out.toLocaleString()}</td><td className={`r ${s.fail ? 'neg' : ''}`}>{s.fail}</td></tr>)}</tbody>
        </table></div>
      )}
      {pick && <ActionDialog title={t('录音补漏用哪个 API 资源')} hint={t('录音稿提取质疑、质疑归类用这个资源的密钥和模型。只能选在用、已登记密钥的。')} fields={fields} submitLabel={t('保存')}
        onSubmit={async (v) => { await rpc('set_transcript_llm', { resource: v.r }); reload(); }} onClose={() => setPick(false)} />}
    </section>
  );
}

// 设置 › 规则参数页尾（0781）：各系统每一级通知近期发了多少条，用来看级别定得合不合适
const SRC: Record<string, string> = { submission: t('投稿'), meeting: t('会议'), finance: t('财务'), people: t('人事'), research: t('研究'), token: t('代币与算力'), task: t('任务'), decision: t('中心决定'), system: t('系统'), promo: t('宣传') };
const LEVEL: [string, string][] = [['log', t('只留记录')], ['info', t('9:00 合并')], ['action', t('要办的')], ['urgent', t('马上发')]];
export function NoticeLevelStat({ me }: { me: Me }) {
  const { data } = useViews<{ rows: { src: string | null; level: string; n7: number; n30: number; stopped: number }[] }>({ rows: ['notice_level_stat'] });
  if (me.role !== 'director' || !data) return null;
  const srcs = [...new Set(data.rows.map((r) => r.src))].sort((a, b) => String(a).localeCompare(String(b)));
  return (
    <section className="card">
      <h3>{t('通知级别')}</h3>
      <p className="hint">{t('各系统每一级近 7 天的条数，括号里是近 30 天。拦下的是没发出去的：发往大群的非宣传消息、群里写到个人的消息、重复催办的。没标系统的一律只留记录。')}</p>
      {srcs.length === 0 ? <Empty>{t('近 30 天还没有通知。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('系统')}</th>{LEVEL.map(([k, l]) => <th key={k} className="r">{l}</th>)}<th className="r">{t('拦下')}</th></tr></thead>
        <tbody>{srcs.map((s) => { const of = data.rows.filter((r) => r.src === s); return <tr key={s ?? '-'}><td>{s ? SRC[s] ?? s : t('没标系统')}</td>
          {LEVEL.map(([k]) => { const r = of.find((x) => x.level === k); return <td key={k} className="r">{r ? `${r.n7}（${r.n30}）` : '—'}</td>; })}
          <td className="r">{of.reduce((n, r) => n + r.stopped, 0) || '—'}</td></tr>; })}</tbody>
      </table></div>}
    </section>
  );
}
