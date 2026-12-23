// 考核（12-23 重做）：名册、合同、评价、提醒四段，一行一人或一条，点开看全部内容和能办的事。主操作随当前这一段：登记合同、登记评价。
// 晋升考核的规则不在这一页（见成长主线），这里只有合同、周期评价和提醒，数据与函数与 pages/hr/Personnel.tsx 相同
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { Legacy } from '@/components/legacy';
import { useViews, type Me } from '../../api';
import { routeHash } from '../../bridge';
import { can } from '../../ui';
import { t } from '../../i18n';
import { KIND, STATE, call, date, f, options, type Row } from '../../pages/hr/shared';
import { SiteContact } from '../../pages/hr/SiteContact';
import { Loading } from '../kit';
import { Group, GroupNone } from '../group';
import { DetailSheet, ListPage, NavRow, PageSegs, Primary, type SheetAct } from '../list';
import { StackTables } from '../stack';
import { approvalActs, useHrAct } from './bits';

type Seg = 'roster' | 'contract' | 'assessment' | 'remind';
const PST: Record<string, string> = { active: t('在岗'), offroll: t('非编'), left: t('已离开'), pending: t('待确认') };
const LABEL: Record<string, string> = { type: t('类型'), start_on: t('开始'), end_on: t('结束'), signed: t('已签署'), reference: t('归档'), meeting: t('会议'), date: t('日期'), status: t('签到'), note: t('说明'), mentor_id: t('意向博士'), goal: t('目标与标准'), project_id: t('关联项目'), work: t('承担工作'), evidence: t('事实材料'), period: t('周期'), criteria: t('评价标准'), conclusion: t('评价意见'), approver_id: t('审批老师') };

export function NativeAssess({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ people: Row[]; records: Row[]; reminders: Row[]; users: Row[]; approvals: Row[]; projects: Row[] }>({ people: ['hr_people'], records: ['hr_record'], reminders: ['hr_reminder'], users: ['hr_option'], approvals: ['hr_approval'], projects: ['project'] });
  const [seg, setSeg] = useState<Seg>('roster');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState('');   // 打开的合同、评价
  const a = useHrAct(reload), once = useRef(false), mgr = can(me, 'hr.manage');
  // 任务里带 ?case=<记录> 的，直接打开那一条
  useEffect(() => { if (!data || once.current) return; once.current = true; const r = data.records.find((x) => x.id === new URLSearchParams(routeHash().split('?')[1] || '').get('case')); if (r && (r.kind === 'contract' || r.kind === 'assessment')) { setSeg(r.kind); setOpen(r.id); } }, [data]);
  const form: Record<string, ReturnType<typeof f>[]> = {
    contract: [f('type', t('合同类型'), { options: [['RA', 'RA'], ['RI', 'RI']] }), f('start_on', t('合同起始日'), { type: 'date' }), f('end_on', t('合同到期日'), { type: 'date' }), f('signed', t('签署状态'), { options: [['false', t('待签署')], ['true', t('已签署')]] }), f('reference', t('合同归档引用（入职流程支持PDF上传）'), { required: false })],
    assessment: [f('period', t('评价周期')), f('criteria', t('评价标准及版本'), { type: 'area' }), f('evidence', t('事实依据'), { type: 'area' }), f('conclusion', t('评价意见'), { type: 'area' }), f('approver_id', t('审批老师'), { options: options((data?.users ?? []).filter((u) => u.teacher)) })] };
  const pack = (kind: string, v: Row) => ({ ...v, ...(kind === 'contract' ? { signed: v.signed === 'true' } : {}) });
  const add = (kind: string) => a.setAct({ title: t('登记{0}', { 0: KIND[kind] }), fields: [f('person_id', t('人员'), { options: options(data?.people ?? []) }), ...form[kind]], run: (v) => { const { person_id, ...rest } = v; return call('record', null, 'create', { person_id, kind, data: pack(kind, rest) }); } });
  const edit = (r: Row) => a.setAct({ title: t('修改{0}记录', { 0: KIND[r.kind] }), fields: form[r.kind].map((x) => ({ ...x, value: String(r.data[x.name] ?? '') })), run: (v) => call('record', r.id, 'update', { data: pack(r.kind, v) }, r.revision) });
  const due = (data?.reminders ?? []).filter((r) => r.state === 'pending').length;
  const on = (data?.people ?? []).filter((p) => ['active', 'offroll'].includes(p.status));
  useToolbar({ status: data ? t('{0} 人在岗 · {1} 条待核对', { 0: on.length, 1: due }) : undefined,
    primary: data && mgr && (seg === 'contract' || seg === 'assessment') ? <Primary onClick={() => add(seg)}>{t('登记{0}', { 0: KIND[seg] })}</Primary> : undefined }, [data, seg, mgr]);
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
  return (
    <ListPage>
      <PageSegs value={seg} onChange={setSeg} options={[['roster', t('名册')], ['contract', t('合同')], ['assessment', t('评价')], ['remind', due ? t('提醒 {0}', { 0: due }) : t('提醒')]]} label={t('考核的分段')} />
      {a.error}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('搜索姓名')} aria-label={t('人员筛选')} className="my-3 h-9 w-full rounded-full bg-[var(--zz-fill)] px-3 text-sub outline-none" />
      {seg === 'roster' && <>
        <Group>{people.length === 0 ? <GroupNone>{t('没有符合条件的人。')}</GroupNone> : people.map((p) => <NavRow key={p.id} title={p.name} sub={[KIND[p.kind] ?? p.kind, PST[p.status], p.joined_on && t('{0} 加入', { 0: date(p.joined_on) })].filter(Boolean).join(' · ')} value={!p.user_id ? t('尚无账号') : p.account_active ? '' : t('账号已停用')} href={'#/profile/' + p.id} />)}</Group>
        {can(me, 'people.manage') && <div className="mt-4"><Legacy><StackTables><SiteContact /></StackTables></Legacy></div>}
        {mgr && <Group className="mt-4"><NavRow title={t('人员档案')} href="#/people" /></Group>}
      </>}
      {(seg === 'contract' || seg === 'assessment') && <Group>{records.length === 0 ? <GroupNone>{t('暂无当前可见的人员记录。')}</GroupNone> : records.map((r) => <NavRow key={r.id} title={r.person_name || name(r.person_id)}
        sub={r.kind === 'contract' ? `${r.data.type ?? ''} · ${date(r.data.start_on)} – ${date(r.data.end_on)}` : r.data.period} value={STATE[r.state] ?? r.state} onClick={() => setOpen(r.id)} />)}</Group>}
      {seg === 'remind' && <Group>{reminders.length === 0 ? <GroupNone>{t('没有提醒。入职满月、合同到期前一个月各提醒一次。')}</GroupNone> : reminders.map((r) => <NavRow key={r.id} title={r.person_name} sub={[r.kind === 'join_month' ? t('入职满月核对') : t('合同到期前一月'), date(r.due_on), r.note].filter(Boolean).join(' · ')} value={r.state === 'pending' ? t('待核对') : STATE[r.state] ?? r.state}
        onClick={mgr && r.state === 'pending' ? () => a.setAct({ title: t('登记提醒已核对'), hint: `${r.person_name} · ${r.kind === 'join_month' ? t('入职满月核对') : t('合同到期前一月')}`, fields: [f('note', t('核对结果'))], run: (v) => call('reminder', r.id, 'acknowledge', v) }) : undefined} />)}</Group>}
      {cur && <DetailSheet title={`${cur.person_name || name(cur.person_id)} · ${KIND[cur.kind]}`} onClose={() => setOpen('')} acts={acts(cur)}
        facts={[[t('状态'), STATE[cur.state] ?? cur.state], ...Object.entries(cur.data ?? {}).map(([k, v]): [string, ReactNode] => [LABEL[k] ?? k, value(k, v)])]} />}
      {a.dialog}
    </ListPage>
  );
}
