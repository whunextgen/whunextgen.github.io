import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { ActionDialog, Empty, can, type Field } from '../ui';
import { t } from '../i18n';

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
