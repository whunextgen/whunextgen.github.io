// 一个人的考核：学期考核、身份变动、晋升申请；管人事的另有评价和合同（登记、送老师审批、到期提醒）。
import { rpc, useViews, type Me } from '../../api';
import { can as has, day } from '../../ui';
import { t } from '../../i18n';
import { Group } from '../group';
import { NavRow, type ListAct } from '../list';
import { Blank, Btn, PaneHead, SectionHead } from '../split';
import { notify, type Field } from '../kit';
import type { PersonCard } from './data';

interface Rec { id: string; person_id: string; kind: string; state: string; revision: number; data: Record<string, unknown>; created_at: string }
interface Remind { id: string; person_id: string; kind: string; due_on: string; state: string; note: string | null }
interface Ap { id: string; object_id: string; approver_id: string; state: string; revision: number }
const ST: Record<string, string> = { draft: t('草稿'), recorded: t('已登记'), pending: t('待老师审批'), approved: t('已通过'), returned: t('退回补充'), rejected: t('未通过'), cancelled: t('已取消') };
const ASSESS: Record<string, string> = { applied: t('待认定'), examining: t('待认定'), recommended: t('待认定'), passed: t('已通过'), failed: t('未通过'), withdrawn: t('已撤回') };
const act2 = (kind: string, id: string | null, action: string, payload: unknown, revision = 0) => rpc('hr_action', { kind, id, action, payload, revision });

export function AssessPane({ me, card, setAct, reload, back }: { me: Me; card: PersonCard; setAct: (a: ListAct) => void; reload: () => void; back?: { label: string; href: string } }) {
  const p = card.person!, a = card.assess, hr = has(me, 'hr.manage');
  return <>
    <PaneHead title={t('考核')} back={back} />
    <SectionHead>{t('学期考核')}</SectionHead>
    {a.terms.length ? <Group>{a.terms.map((x) => <div key={x.id} className="border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0"><span className="flex gap-3 text-body"><span className="flex-1">{x.term}</span><span className="text-sub text-muted-foreground">{x.label ? t(x.label) : t('进行中')}</span></span>
      {x.goals && <span className="block text-small whitespace-pre-wrap text-muted-foreground">{x.goals}{x.goals_due && t('（{0} 前）', { 0: day(x.goals_due) })}</span>}</div>)}</Group> : <Blank>{t('还没有学期考核。')}</Blank>}
    {a.ranks.length > 0 && <><SectionHead>{t('身份变动')}</SectionHead><Group>{a.ranks.map((r, i) => <NavRow key={i} title={[r.from, r.to].filter(Boolean).join(' → ')} sub={r.basis} value={day(r.at)} />)}</Group></>}
    {a.applies.length > 0 && <><SectionHead>{t('晋升申请')}</SectionHead><Group>{a.applies.map((r) => <NavRow key={r.id} title={t(r.label)} sub={t('{0} 申请', { 0: day(r.applied_at) })} value={ASSESS[r.status] ?? r.status} href={`#/assessment/${r.id}`} />)}</Group></>}
    <Records me={me} pid={p.id} name={p.name} hr={hr} setAct={setAct} reload={reload} />
  </>;
}

const str = (v: unknown) => (v == null ? '' : String(v));
const evalFields = (teachers: [string, string][], d: Record<string, unknown> = {}): Field[] => [{ name: 'period', label: t('评价周期'), value: str(d.period) }, { name: 'criteria', label: t('评价标准'), type: 'area', value: str(d.criteria) }, { name: 'evidence', label: t('事实依据'), type: 'area', value: str(d.evidence) },
  { name: 'conclusion', label: t('评价意见'), type: 'area', value: str(d.conclusion) }, { name: 'approver_id', label: t('审批老师'), options: teachers, value: str(d.approver_id) }];
const contractFields = (d: Record<string, unknown> = {}): Field[] => [{ name: 'type', label: t('合同类型'), options: [['RA', 'RA'], ['RI', 'RI']], value: str(d.type) }, { name: 'start_on', label: t('开始日期'), type: 'date', value: str(d.start_on) }, { name: 'end_on', label: t('到期日期'), type: 'date', value: str(d.end_on) },
  { name: 'signed', label: t('签署'), type: 'radio', options: [['false', t('待签署')], ['true', t('已签署')]], value: d.signed === true ? 'true' : 'false' }, { name: 'reference', label: t('归档编号'), value: str(d.reference), required: false }];

// 评价和合同。评价由老师审批：经办登记后送出，老师从自己的待办进来，只看到要批的这一份
export function Records({ me, pid, name, hr, only, setAct, reload }: { me: Me; pid: string; name: string; hr: boolean; only?: string; setAct: (a: ListAct) => void; reload: () => void }) {
  const { data, reload: again } = useViews<{ rec: Rec[]; ap: Ap[]; rem: Remind[]; users: { id: string; name: string; teacher: boolean }[] }>({ rec: ['hr_record'], ap: ['hr_approval'], rem: ['hr_reminder'], users: ['hr_option'] });
  if (!data) return null;
  const all = () => { again(); reload(); };
  const rows = data.rec.filter((r) => (only ? r.id === only : r.person_id === pid)), evals = rows.filter((r) => r.kind === 'assessment'), contracts = rows.filter((r) => r.kind === 'contract'), rem = data.rem.filter((r) => r.person_id === pid && r.state === 'pending');
  const teachers = data.users.filter((u) => u.teacher).map((u): [string, string] => [u.id, u.name]);
  const save = (kind: string, r: Rec | null) => (v: Record<string, string>) => {
    const d = kind === 'contract' ? { ...v, signed: v.signed === 'true' } : v;
    return act2('record', r?.id ?? null, r ? 'update' : 'create', r ? { data: d } : { person_id: pid, kind, data: d }, r?.revision ?? 0).then(() => { all(); notify.ok(t('已保存')); });
  };
  const evalAct = (r: Rec | null): ListAct => ({ title: r ? t('修改评价') : t('登记{0}的评价', { 0: name }), submitLabel: t('保存'), hint: t('保存后还要送老师审批，通过后本人看得到评价意见。'), fields: evalFields(teachers, r?.data), run: save('assessment', r) });
  const contractAct = (r: Rec | null): ListAct => ({ title: r ? t('修改合同') : t('登记{0}的合同', { 0: name }), submitLabel: t('保存'), hint: t('合同文件在「入职」里上传；这里只记起止日期，到期前一个月提醒。'), fields: contractFields(r?.data), run: save('contract', r) });
  const decide = (a: Ap, decision: string, label: string): ListAct => ({ title: t('{0}：{1}的评价', { 0: label, 1: name }), submitLabel: label, fields: [{ name: 'note', label: t('说明'), type: 'area', required: decision !== 'approved' }], run: (v) => act2('approval', a.id, 'decide', { decision, note: v.note }, a.revision).then(() => { all(); notify.ok(t('已办')); }) });
  return <>
    {(hr || evals.length > 0) && <><SectionHead actions={hr && <Btn onClick={() => setAct(evalAct(null))}>{t('登记评价')}</Btn>}>{t('评价')}</SectionHead>
      {evals.length ? <Group>{evals.map((r) => { const ap = data.ap.find((x) => x.object_id === r.id && x.state === 'pending' && x.approver_id === me.id); return <div key={r.id} className="space-y-1 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0">
        <span className="flex gap-3 text-body"><span className="flex-1">{str(r.data.period)}</span><span className="text-sub text-muted-foreground">{ST[r.state] ?? r.state}</span></span>
        {[[t('标准'), r.data.criteria], [t('依据'), r.data.evidence], [t('意见'), r.data.conclusion]].map(([k, v]) => v ? <p key={str(k)} className="text-sub whitespace-pre-wrap text-muted-foreground">{t('{0}：{1}', { 0: str(k), 1: str(v) })}</p> : null)}
        {(ap || (hr && r.state !== 'pending')) && <span className="flex flex-wrap gap-2 pt-1">{ap && <><Btn onClick={() => setAct(decide(ap, 'approved', t('通过')))}>{t('通过')}</Btn><Btn onClick={() => setAct(decide(ap, 'returned', t('退回补充')))}>{t('退回补充')}</Btn><Btn onClick={() => setAct(decide(ap, 'rejected', t('不通过')))}>{t('不通过')}</Btn></>}
          {hr && r.state === 'recorded' && <Btn onClick={() => act2('record', r.id, 'submit_assessment', {}, r.revision).then(() => { all(); notify.ok(t('已送老师审批')); }, notify.err)}>{t('送老师审批')}</Btn>}
          {hr && r.state !== 'pending' && <Btn onClick={() => setAct(evalAct(r))}>{t('修改')}</Btn>}</span>}</div>; })}</Group> : <Blank>{t('还没有评价。')}</Blank>}</>}
    {hr && !only && <><SectionHead actions={<Btn onClick={() => setAct(contractAct(null))}>{t('登记合同')}</Btn>}>{t('合同')}</SectionHead>
      {contracts.length ? <Group>{contracts.map((r) => <div key={r.id} className="flex items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0"><span className="min-w-0 flex-1"><span className="block text-body">{t('{0} 到 {1}', { 0: day(str(r.data.start_on)), 1: day(str(r.data.end_on)) })}</span>
        <span className="block text-small text-muted-foreground">{[str(r.data.type), r.data.signed ? t('已签署') : t('待签署'), str(r.data.reference)].filter(Boolean).join(' · ')}</span></span><Btn onClick={() => setAct(contractAct(r))}>{t('修改')}</Btn></div>)}</Group> : <Blank>{t('还没有登记合同。')}</Blank>}
      {rem.length > 0 && <><SectionHead>{t('到期提醒')}</SectionHead><Group>{rem.map((r) => <div key={r.id} className="flex items-center gap-3 border-b border-[var(--zz-sep)] px-3.5 py-2.5 last:border-b-0"><span className="min-w-0 flex-1"><span className="block text-body">{r.kind === 'join_month' ? t('入职满一个月，核对一次') : t('合同还有一个月到期')}</span><span className="block text-small text-muted-foreground">{day(r.due_on)}</span></span>
        <Btn onClick={() => setAct({ title: t('登记核对结果'), submitLabel: t('登记'), fields: [{ name: 'note', label: t('核对结果'), type: 'area' }], run: (v) => act2('reminder', r.id, 'acknowledge', v).then(() => { all(); notify.ok(t('已登记')); }) })}>{t('登记核对结果')}</Btn></div>)}</Group></>}</>}
  </>;
}
