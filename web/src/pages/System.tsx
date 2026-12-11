import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { ActionDialog, Empty, Loading, can, type Field } from '../ui';
import { t } from '../i18n';

// 系统一组的几块小页面（联动修补第二轮 o 线，0510）：审计日志、模型用量、每日卡片的开关和预览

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

// 设置 › 规则参数页尾（中心负责人）：每日卡片总开关，预览某人今天的卡片
export function DailyCardAdmin({ me }: { me: Me }) {
  const { data, reload } = useViews<{ pref: { on: boolean; running: boolean }[]; users: { id: string; name: string; active?: boolean }[] }>({ pref: ['daily_card_pref'], users: ['users'] });
  const [who, setWho] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState('');
  if (me.role !== 'director' || !data) return null;
  const running = !!data.pref[0]?.running;
  const preview = async () => {
    setErr(''); setText(null);
    try { const r = (await rpc('preview_daily_card', { user: who })) as { text?: string } | null; setText(r?.text ?? ''); } catch (e) { setErr(String((e as Error).message ?? e)); }
  };
  return (
    <section className="card">
      <h3>{t('每日卡片')}</h3>
      <p className="hint">{t('每天上午九点，正则私信每人一张当日卡片。这里是总开关；成员自己也可以在「我的」里选不收。')}</p>
      <p>{running ? t('现在：发') : t('现在：不发')} <button className="sm ghost" style={{ marginLeft: 8 }} onClick={() => rpc('set_daily_card_running', { on: !running }).then(reload)}>{running ? t('停发') : t('开始发')}</button></p>
      <div className="row" style={{ gap: 8 }}>
        <select value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">{t('选一个人')}</option>
          {data.users.filter((u) => u.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <button className="sm" disabled={!who} onClick={preview}>{t('预览今天的卡片')}</button>
      </div>
      {err && <p className="neg">{err}</p>}
      {text != null && <pre style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{text || t('（这个人今天的卡片是空的）')}</pre>}
    </section>
  );
}
