// 考核：名册、合同、评价、提醒四段，都是可排序的表；合同、评价点一行进这一条的页（/assess/<编号>），名册点进信息收集。主操作随当前这一段：登记合同、登记评价。
// 晋升考核的规则不在这一页（见成长主线），这里只有合同、周期评价和提醒，数据与函数与 pages/hr/Personnel.tsx 相同
import { useEffect, useState, type ReactNode } from 'react';
import { useRoute } from '@/app/Shell';
import { Legacy } from '@/components/legacy';
import { useViews, type Me } from '../../api';
import { go } from '../../bridge';
import { can } from '../../ui';
import { t } from '../../i18n';
import { KIND, STATE, call, date, f, options, type Row } from '../../pages/hr/shared';
import { SiteContact } from '../../pages/hr/SiteContact';
import { Loading } from '../kit';
import type { SheetAct } from '../list';
import { Blank, Btn } from '../split';
import { DataTable } from '../table';
import { StackTables } from '../stack';
import { FinTabs, PrimaryBtn, SearchBox, useFinBar } from '../finance/kit';
import { ObjPage, Wide, approvalActs, useHrAct } from './bits';

type Seg = 'roster' | 'contract' | 'assessment' | 'remind';
const PST: Record<string, string> = { active: t('在岗'), offroll: t('非编'), left: t('已离开'), pending: t('待确认') };
const LABEL: Record<string, string> = { type: t('类型'), start_on: t('开始'), end_on: t('结束'), signed: t('已签署'), reference: t('归档'), meeting: t('会议'), date: t('日期'), status: t('签到'), note: t('说明'), mentor_id: t('意向博士'), goal: t('目标与标准'), project_id: t('关联项目'), work: t('承担工作'), evidence: t('事实材料'), period: t('周期'), criteria: t('评价标准'), conclusion: t('评价意见'), approver_id: t('审批老师') };

const SEGS: Seg[] = ['roster', 'contract', 'assessment', 'remind'];
export function NativeAssess({ me, id }: { me: Me; id: string }) {
  const want = new URLSearchParams(useRoute().split('?')[1] ?? '').get('f') as Seg, [due, setDue] = useState(0), [kind, setKind] = useState<Seg | null>(null);
  const seg: Seg = id ? kind ?? 'contract' : SEGS.includes(want) ? want : 'roster';
  return <FinTabs tabs={[['roster', t('名册')], ['contract', t('合同')], ['assessment', t('评价')], ['remind', due ? t('提醒 {0}', { 0: due }) : t('提醒')]] as [Seg, string][]} value={seg} onChange={(k) => go(k === 'roster' ? '#/assess' : `#/assess?f=${k}`, true)} label={t('考核的分段')}>
    <AssessBody me={me} open={id} seg={seg} onDue={setDue} onKind={setKind} /></FinTabs>;
}

function AssessBody({ me, open, seg, onDue, onKind }: { me: Me; open: string; seg: Seg; onDue: (n: number) => void; onKind: (k: Seg | null) => void }) {
  const { data, error, reload } = useViews<{ people: Row[]; records: Row[]; reminders: Row[]; users: Row[]; approvals: Row[]; projects: Row[] }>({ people: ['hr_people'], records: ['hr_record'], reminders: ['hr_reminder'], users: ['hr_option'], approvals: ['hr_approval'], projects: ['project'] });
  const [q, setQ] = useState('');
  const a = useHrAct(reload), mgr = can(me, 'hr.manage');
  const form: Record<string, ReturnType<typeof f>[]> = {
    contract: [f('type', t('合同类型'), { options: [['RA', 'RA'], ['RI', 'RI']] }), f('start_on', t('合同起始日'), { type: 'date' }), f('end_on', t('合同到期日'), { type: 'date' }), f('signed', t('签署状态'), { options: [['false', t('待签署')], ['true', t('已签署')]] }), f('reference', t('合同归档引用（入职流程支持PDF上传）'), { required: false })],
    assessment: [f('period', t('评价周期')), f('criteria', t('评价标准及版本'), { type: 'area' }), f('evidence', t('事实依据'), { type: 'area' }), f('conclusion', t('评价意见'), { type: 'area' }), f('approver_id', t('审批老师'), { options: options((data?.users ?? []).filter((u) => u.teacher)) })] };
  const pack = (kind: string, v: Row) => ({ ...v, ...(kind === 'contract' ? { signed: v.signed === 'true' } : {}) });
  const add = (kind: string) => a.setAct({ title: t('登记{0}', { 0: KIND[kind] }), fields: [f('person_id', t('人员'), { options: options(data?.people ?? []) }), ...form[kind]], run: (v) => { const { person_id, ...rest } = v; return call('record', null, 'create', { person_id, kind, data: pack(kind, rest) }); } });
  const edit = (r: Row) => a.setAct({ title: t('修改{0}记录', { 0: KIND[r.kind] }), fields: form[r.kind].map((x) => ({ ...x, value: String(r.data[x.name] ?? '') })), run: (v) => call('record', r.id, 'update', { data: pack(r.kind, v) }, r.revision) });
  const due = (data?.reminders ?? []).filter((r) => r.state === 'pending').length;
  const on = (data?.people ?? []).filter((p) => ['active', 'offroll'].includes(p.status));
  const openKind = data?.records.find((r) => r.id === open)?.kind as Seg | undefined;
  useEffect(() => { onDue(due); onKind(openKind ?? null); }, [due, openKind]);   // eslint-disable-line react-hooks/exhaustive-deps
  useFinBar({ status: data ? t('{0} 人在岗 · {1} 条待核对', { 0: on.length, 1: due }) : undefined,
    primary: data && mgr && (seg === 'contract' || seg === 'assessment') ? <PrimaryBtn onClick={() => add(seg)}>{t('登记{0}', { 0: KIND[seg] })}</PrimaryBtn> : undefined }, [data, seg, mgr]);
  if (!data) return <Loading error={error} />;

  const name = (id: string) => data.people.find((p) => p.id === id)?.name ?? t('已关联人员');
  const hit = (s: string) => !q.trim() || s.includes(q.trim());
  const value = (k: string, v: unknown): ReactNode => k === 'mentor_id' || k === 'approver_id' ? data.users.find((u) => u.id === v)?.name ?? t('已指定') : k === 'project_id' ? data.projects.find((p) => p.id === v)?.name ?? t('已关联') : k === 'signed' ? (v ? t('是') : t('否'))
    : k === 'status' ? ({ present: t('已签到'), not_signed: t('未签到'), unknown: t('待确认') } as Record<string, string>)[String(v)] ?? String(v) : v ? String(v) : null;
  const records = data.records.filter((r) => r.kind === seg && hit(r.person_name || name(r.person_id)));
  const cur = data.records.find((r) => r.id === open);
  const acts = (r: Row): SheetAct[] => [...approvalActs(data.approvals, r.id, me, a),
    ...(mgr && r.kind === 'assessment' && r.state === 'recorded' ? [{ label: t('提交老师审批'), onClick: () => void a.run(() => call('record', r.id, 'submit_assessment', {}, r.revision)) }] : []),
    ...(mgr && form[r.kind] && r.state !== 'pending' ? [{ label: t('修改记录'), onClick: () => edit(r) }] : [])];
  const people = on.filter((p) => hit(p.name)), reminders = data.reminders.filter((r) => hit(r.person_name ?? ''));
  const who = (r: Row) => r.person_name || name(r.person_id), RK = (r: Row) => (r.kind === 'join_month' ? t('入职满月核对') : t('合同到期前一月')), RS = (r: Row) => (r.state === 'pending' ? t('待核对') : STATE[r.state] ?? r.state);
  const ack = (r: Row) => a.setAct({ title: t('登记提醒已核对'), hint: `${r.person_name} · ${RK(r)}`, fields: [f('note', t('核对结果'))], run: (v) => call('reminder', r.id, 'acknowledge', v) });
  if (cur) return <>{a.error}<ObjPage title={who(cur)} sub={`${KIND[cur.kind]} · ${STATE[cur.state] ?? cur.state}`} acts={acts(cur)} back={{ label: KIND[cur.kind], href: `#/assess?f=${cur.kind}` }}
    facts={Object.entries(cur.data ?? {}).map(([k, v]): [string, ReactNode] => [LABEL[k] ?? k, value(k, v)])} />{a.dialog}</>;
  if (open) return <Blank action={<Btn href="#/assess">{t('返回考核')}</Btn>}>{t('这条记录不存在或无权查看。')}</Blank>;
  const acc = (p: Row) => (!p.user_id ? t('尚无账号') : p.account_active ? t('在用') : t('账号已停用')), clear = <Btn onClick={() => setQ('')}>{t('清掉搜索')}</Btn>;
  return (
    <Wide>
      {a.error}
      <div className="md:max-w-sm"><SearchBox value={q} onChange={setQ} label={t('人员筛选')} placeholder={t('搜索姓名')} /></div>
      {seg === 'roster' && <>
        {people.length === 0 ? <Blank action={q ? clear : <Btn href="#/people">{t('去人员档案')}</Btn>}>{t('没有符合条件的人。')}</Blank> : <DataTable label={t('名册')} rows={people} id={(p) => p.id} href={(p) => '#/profile/' + p.id} cols={[
          { key: 'name', label: t('姓名'), main: true, cell: (p) => p.name, sort: (p) => p.name }, { key: 'kind', label: t('类别'), cell: (p) => KIND[p.kind] ?? p.kind ?? '—', sort: (p) => p.kind },
          { key: 'st', label: t('状态'), cell: (p) => PST[p.status], sort: (p) => p.status }, { key: 'on', label: t('加入'), cell: (p) => (p.joined_on ? date(p.joined_on) : '—'), sort: (p) => p.joined_on }, { key: 'acc', label: t('账号'), cell: acc, sort: acc },
        ]} phone={(p) => ({ title: p.name, sub: [KIND[p.kind] ?? p.kind, PST[p.status], p.joined_on && t('{0} 加入', { 0: date(p.joined_on) })].filter(Boolean).join(' · '), value: p.user_id && p.account_active ? '' : acc(p) })} />}
        {can(me, 'people.manage') && <div className="mt-5"><Legacy><StackTables><SiteContact /></StackTables></Legacy></div>}
      </>}
      {(seg === 'contract' || seg === 'assessment') && (records.length === 0 ? <Blank action={q ? clear : mgr ? <Btn onClick={() => add(seg)}>{t('登记{0}', { 0: KIND[seg] })}</Btn> : undefined}>{t('暂无当前可见的人员记录。')}</Blank> : <DataTable label={KIND[seg]} rows={records} id={(r) => r.id} href={(r) => '#/assess/' + r.id} cols={[
        { key: 'name', label: t('姓名'), main: true, cell: who, sort: who },
        ...(seg === 'contract' ? [{ key: 'type', label: t('类型'), cell: (r: Row) => r.data.type ?? '—', sort: (r: Row) => r.data.type }, { key: 'from', label: t('开始'), cell: (r: Row) => date(r.data.start_on), sort: (r: Row) => r.data.start_on }, { key: 'to', label: t('结束'), cell: (r: Row) => date(r.data.end_on), sort: (r: Row) => r.data.end_on }]
          : [{ key: 'period', label: t('周期'), cell: (r: Row) => r.data.period ?? '—', sort: (r: Row) => r.data.period }]),
        { key: 'st', label: t('状态'), cell: (r) => STATE[r.state] ?? r.state, sort: (r) => r.state },
      ]} phone={(r) => ({ title: who(r), sub: r.kind === 'contract' ? `${r.data.type ?? ''} · ${date(r.data.start_on)} – ${date(r.data.end_on)}` : r.data.period, value: STATE[r.state] ?? r.state })} />)}
      {seg === 'remind' && (reminders.length === 0 ? <Blank action={q ? clear : <Btn href="#/assess?f=contract">{t('看合同')}</Btn>}>{t('没有提醒。入职满月、合同到期前一个月各提醒一次。')}</Blank> : <DataTable label={t('提醒')} rows={reminders} id={(r) => r.id} initial={['due', 'asc']} cols={[
        { key: 'name', label: t('姓名'), main: true, cell: (r) => r.person_name, sort: (r) => r.person_name }, { key: 'kind', label: t('事项'), cell: RK, sort: RK }, { key: 'due', label: t('日期'), cell: (r) => date(r.due_on), sort: (r) => r.due_on },
        { key: 'note', label: t('核对结果'), wrap: true, wide: true, cell: (r) => r.note || '—' }, { key: 'st', label: t('状态'), cell: RS, sort: RS }, { key: 'do', label: '', right: true, cell: (r) => (mgr && r.state === 'pending' ? <Btn onClick={() => ack(r)}>{t('登记已核对')}</Btn> : '') },
      ]} phoneRow={(r) => <div className="flex min-h-14 items-center gap-3 px-3.5 py-2"><span className="min-w-0 flex-1"><span className="block text-body">{r.person_name}</span><span className="block text-small text-muted-foreground">{[RK(r), date(r.due_on), RS(r), r.note].filter(Boolean).join(' · ')}</span></span>{mgr && r.state === 'pending' && <Btn onClick={() => ack(r)}>{t('登记已核对')}</Btn>}</div>} />)}
      {a.dialog}
    </Wide>
  );
}
