import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { can, type Field } from '../base';
import { ActDialog, Button, Empty, Foot } from '../native/kit';
import { Pane, PlainTable } from '../native/pane';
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
    <Pane title={t('模型用量')} note={t('最近 30 天 · 录音补漏在用：{0}', { 0: data.cur[0]?.resource_name ?? t('未指定') })}
      actions={can(me, 'resource.manage') && <Button onClick={() => setPick(true)}>{t('指定录音补漏用的资源')}</Button>}>
      {sum.size === 0 ? <Empty>{t('最近 30 天没有调用。')}</Empty> : <PlainTable label={t('模型用量')} rows={[...sum.entries()]} id={([k]) => k} cols={[
        { label: t('资源'), cell: ([, s]) => s.name }, { label: t('调用'), r: true, cell: ([, s]) => s.n }, { label: t('输入 tokens'), r: true, cell: ([, s]) => s.inp.toLocaleString() },
        { label: t('输出 tokens'), r: true, cell: ([, s]) => s.out.toLocaleString() }, { label: t('失败'), r: true, cell: ([, s]) => <span className={s.fail ? 'text-bad' : undefined}>{s.fail}</span> }]} />}
      {pick && <ActDialog title={t('录音补漏用哪个 API 资源')} hint={t('录音稿提取质疑、质疑归类用这个资源的密钥和模型。只能选在用、已登记密钥的。')} fields={fields} submitLabel={t('保存')}
        onSubmit={async (v) => { await rpc('set_transcript_llm', { resource: v.r }); reload(); }} onClose={() => setPick(false)} />}
    </Pane>
  );
}

// 设置 › 规则参数页尾（0790）：各系统每一级通知近期发了多少条，用来看级别定得合不合适
const SRC: Record<string, string> = { submission: t('投稿'), meeting: t('会议'), finance: t('财务'), people: t('人事'), research: t('研究'), token: t('代币与算力'), task: t('任务'), decision: t('中心决定'), system: t('系统'), promo: t('宣传') };
const LEVEL: [string, string][] = [['log', t('只留记录')], ['info', t('9:00 合并')], ['action', t('要办的')], ['urgent', t('马上发')]];
export function NoticeLevelStat({ me }: { me: Me }) {
  const { data } = useViews<{ rows: { src: string | null; level: string; n7: number; n30: number; stopped: number }[] }>({ rows: ['notice_level_stat'] });
  if (me.role !== 'director' || !data) return null;
  const srcs = [...new Set(data.rows.map((r) => r.src))].sort((a, b) => String(a).localeCompare(String(b))), of = (s: string | null) => data.rows.filter((r) => r.src === s);
  return (
    <div>
      {srcs.length === 0 ? <Empty>{t('近 30 天还没有通知。')}</Empty> : <PlainTable label={t('通知级别')} rows={srcs} id={(s) => s ?? '-'} cols={[
        { label: t('系统'), cell: (s) => (s ? SRC[s] ?? s : t('没标系统')) },
        ...LEVEL.map(([k, l]) => ({ label: l, r: true, cell: (s: string | null) => { const r = of(s).find((x) => x.level === k); return r ? `${r.n7}（${r.n30}）` : null; } })),
        { label: t('拦下'), r: true, cell: (s) => of(s).reduce((n, r) => n + r.stopped, 0) || null }]} />}
      <Foot>{t('各系统每一级近 7 天的条数，括号里是近 30 天。拦下的是没发出去的：发往大群的非宣传消息、群里写到个人的消息、重复催办的。没标系统的一律只留记录。')}</Foot>
    </div>
  );
}
