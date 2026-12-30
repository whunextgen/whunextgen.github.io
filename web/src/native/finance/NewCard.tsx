// 开经费卡：从经费卡列表、项目表、项目页一步到。选好项目，负责人、经费性质、科目模板、到期处理随项目带出，年度和日期照上一张卡推算，只剩卡号要填。
import { useState } from 'react';
import type { Card, FundProject } from '../../api';
import { fundActs } from '../../pages/Funds';
import { END_RULE, FUND_KIND } from '../../ui';
import { t } from '../../i18n';
import { FieldInput, FormSheet, notify } from '../kit';
import { Btn } from '../split';

interface Data { projects: FundProject[]; cards: Card[] }
const LAST = 'fp_newcard_fund';   // 上次开卡选的项目：一个项目常常接连开两张（直接费、间接费）
const last = () => { try { return sessionStorage.getItem(LAST) ?? ''; } catch { return ''; } };

export function NewCard({ data, fund, onClose, onDone, onNewProject }: { data: Data; fund?: FundProject; onClose: () => void; onDone: () => void; onNewProject?: () => void }) {
  const active = data.projects.filter((p) => !p.auto && p.status === 'active');
  const [id, setId] = useState(() => fund?.id ?? active.find((p) => p.id === last())?.id ?? (active.length === 1 ? active[0].id : '')), p = active.find((x) => x.id === id);
  const [busy, setBusy] = useState(false);
  return <FormSheet open wide onClose={onClose} title={fund ? t('开经费卡：{name}', { name: fund.name }) : t('开经费卡')} form={p ? 'new-card' : undefined} doneLabel={t('开卡')} busy={busy} detent="full">
    <div className="space-y-4 pt-1 pb-2">
      {!fund && <FieldInput f={{ name: 'project_id', label: t('项目'), options: active.map((x): [string, string] => [x.id, x.name]) }} value={id} set={setId} />}
      {!fund && onNewProject && <p className="flex flex-wrap items-center gap-2 text-sub text-muted-foreground">{active.length === 0 ? t('还没有在期的项目，经费卡要开在项目下。') : t('项目还没登记的，先建项目再开卡。')}<Btn onClick={onNewProject}>{t('新建项目')}</Btn></p>}
      {p && <Fill key={p.id} p={p} data={data} active={active} setBusy={setBusy} done={() => { try { sessionStorage.setItem(LAST, p.id); } catch { /* 存不了就算了 */ } onClose(); onDone(); }} />}
    </div>
  </FormSheet>;
}

function Fill({ p, data, active, setBusy, done }: { p: FundProject; data: Data; active: FundProject[]; setBusy: (b: boolean) => void; done: () => void }) {
  const [act] = useState(() => fundActs({ ...data, templates: [], users: [] }, active).openAct(p));
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(act.fields.map((f) => [f.name, f.value ?? '']))), [err, setErr] = useState('');
  // 改了下达年度，几个日期跟着挪到那一年
  const set = (k: string, x: string) => setV((o) => { const n = { ...o, [k]: x }, by = Number(x) - Number(o.year); if (k === 'year' && /^20\d\d$/.test(x) && by) for (const d of ['start_date', 'cutoff_date', 'settle_date']) if (n[d]) n[d] = `${Number(n[d].slice(0, 4)) + by}${n[d].slice(4)}`; return n; });
  const order = ['card_no', 'year', 'granted', 'name', 'start_date', 'cutoff_date', 'applied'], settle = act.fields.find((x) => x.name === 'settle_date')!, short: Record<string, string> = { name: t('经费卡名称，不填就与项目同名'), granted: t('下达数'), applied: t('申请数'), cutoff_date: t('单据截止日') };
  const run = async () => { setBusy(true); setErr(''); try { await act.run(v); notify.ok(t('已开卡：{0}', { 0: v.card_no })); done(); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  return <form id="new-card" className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(); }}>
    <p className="rounded-lg bg-[var(--zz-fill)] px-3 py-2 text-sub">{t('随项目带出：')}{[p.owner_name ? t('负责人 {0}', { 0: p.owner_name }) : t('负责人未填'), p.fund_kind && FUND_KIND[p.fund_kind], p.template_name, END_RULE[p.end_rule]].filter(Boolean).join(' · ')}</p>
    {err && <p role="alert" className="rounded-lg bg-[var(--zz-fill)] px-3 py-2 text-sub">{err}</p>}
    <div className="grid gap-x-5 gap-y-4 md:grid-cols-2">{order.map((k) => { const f = act.fields.find((x) => x.name === k)!; return <div key={k} className="min-w-0"><FieldInput f={{ ...f, label: short[k] ?? f.label }} value={v[k] ?? ''} set={(x) => set(k, x)} /></div>; })}</div>
    <section data-settle-date aria-label={t('结清日')} className="space-y-2 rounded-xl bg-[var(--zz-fill)] p-4">
      <div className="flex flex-wrap items-end gap-3"><div className="min-w-0 flex-1 basis-56"><FieldInput f={{ ...settle, label: t('结清日') }} value={v.settle_date ?? ''} set={(x) => set('settle_date', x)} /></div>
        {v.cutoff_date && v.settle_date !== v.cutoff_date && <Btn onClick={() => set('settle_date', v.cutoff_date)}>{t('同单据截止日')}</Btn>}</div>
      <p className="text-small text-muted-foreground">{t('到这一天，正则自动提交结清，中心负责人确认后结清，不用再手动提交。跨年度、先不结清的可以空着，以后在卡页补填。')}</p>
    </section>
    <p className="text-small text-muted-foreground">{t('卡号必填，按学校财务系统写；以后换了号，在卡页点「经费卡号」就能改。下达数可以先空着，导入学校明细账时按收入得出。')}</p>
  </form>;
}
