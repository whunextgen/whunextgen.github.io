// 离职（12-23 重做）：登记、收尾两段；一行一人，点开是这一次离职的办理（事实、交接、能办的事）。主操作是发起离职登记。
import { useState } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { rpc, useViews, type Me } from '../../api';
import { routeHash } from '../../bridge';
import { can } from '../../ui';
import { t } from '../../i18n';
import { STATE, call, date, f, options, type Row } from '../../pages/hr/shared';
import { FormSheet, Loading } from '../kit';
import { Group, GroupHead, GroupNone, GroupRow } from '../group';
import { DetailSheet, ListPage, NavRow, PageSegs, Primary, type SheetAct } from '../list';
import { approvalActs, useHrAct } from './bits';

// 不经离职登记离开的途径（0331）：自动建的离开登记写明从哪条路来的
const VIA: Record<string, string> = { record: t('人员档案改为已离开'), term_review: t('学期考核退组'), council_removal: t('联席会议退组'), roster: t('名册导入'), direct: t('其他途径离开') };
const kindOf = (x: Row) => (x.kind === 'voluntary' ? t('主动离职') : x.kind === 'dismissal' ? t('被动清退') : VIA[x.via] ?? t('其他途径离开'));

export function NativeExit({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ exits: Row[]; people: Row[]; users: Row[]; approvals: Row[]; handover: Row[]; leave: Row[] }>({ exits: ['hr_exit'], people: ['hr_people'], users: ['hr_option'], approvals: ['hr_approval'], handover: ['hr_handover'], leave: ['leave_action'] });
  const [selected, setSelected] = useState(new URLSearchParams(routeHash().split('?')[1] || '').get('case') || '');
  const [seg, setSeg] = useState<'exit' | 'leave'>('exit');
  const [row, setRow] = useState<Row | null>(null);   // 打开的收尾事项
  const a = useHrAct(reload);
  const mgr = can(me, 'hr.manage');
  const busy = (data?.exits ?? []).filter((x) => ['draft', 'pending', 'approved'].includes(String(x.state))).length;
  const create = () => data && a.setAct({ title: t('发起离职登记'), fields: [f('person_id', t('人员'), { options: options(data.people.filter((p) => mgr || p.user_id === me.id)) }), f('kind', t('类型'), { options: mgr ? [['voluntary', t('主动离职')], ['dismissal', t('被动清退')]] : [['voluntary', t('主动离职')]] }),
    f('effective_on', t('拟生效日期'), { type: 'date' }), f('public_note', t('本人可见的正式说明'), { type: 'area' }), ...(mgr ? [f('internal_note', t('内部原因与依据（仅经办及审批人可见）'), { type: 'area', required: false })] : []),
    f('approver_id', t('审批老师'), { options: options(data.users.filter((u) => u.teacher && u.id !== me.id)) })], run: (v) => call('exit', null, 'create', v) });
  useToolbar({ status: data ? t('{0} 人在办', { 0: busy }) : undefined, primary: data ? <Primary onClick={create}>{t('发起离职登记')}</Primary> : undefined }, [data, busy]);
  if (!data) return <Loading error={error} />;

  const exit = data.exits.find((x) => x.id === selected), own = exit && (mgr || exit.owner_id === me.id);
  const user = (id: string) => data.users.find((u) => u.id === id)?.name;
  const close = () => setSelected('');
  const todo = data.leave.filter((x) => x.status === 'pending').length;
  const act = (label: string, run: () => void): SheetAct => ({ label, onClick: () => { close(); run(); } });
  const acts = (x: Row): SheetAct[] => [
    ...(x.state === 'draft' && own ? [act(t('提交老师审批'), () => void a.run(() => call('exit', x.id, 'submit', {}, x.revision)))] : []),
    ...approvalActs(data.approvals, x.id, me, a).map((s) => act(s.label, s.onClick!)),
    ...(mgr && x.state === 'approved' ? [
      act(t('添加交接事项'), () => a.setAct({ title: t('添加交接事项'), fields: [f('title', t('事项（工作、资产、财务、权限等）')), f('assignee_id', t('责任人'), { options: options(data.users) })], run: (v) => call('handover', null, 'create', { exit_id: x.id, ...v }) })),
      act(t('办理离职并更新档案'), () => a.setAct({ title: t('办理离职并更新人员档案'), hint: t('确认交接已完成。将标记原档案为已离开、停用对应账号并退出课题成员名单，保留历史；存在未回收额度则整笔操作回滚。'), fields: [], run: () => rpc('hr_execute_person_exit', { id: x.id, revision: x.revision }) })),
      act(t('核验离职办结'), () => void a.run(() => call('exit', x.id, 'verify', {}, x.revision))), { label: t('查看人员档案'), href: '#/people' }] : []),
    ...(mgr ? [act(x.handover_to ? t('改消息接手人') : t('指定消息接手人'), () => a.setAct({ title: t('指定消息接手人'), hint: t('账号停用后，发给本人的私信转给接手人。指定第一项交接的接手人时，默认也是消息接手人。'), fields: [f('user', t('接手人'), { options: options(data.users) })], run: (v) => rpc('set_handover_receiver', { person: x.person_id, user: v.user }) }))] : []),
    ...(['draft', 'pending', 'approved', 'rejected'].includes(String(x.state)) && own ? [act(t('撤销登记'), () => a.setAct({ title: t('撤销离开登记'), fields: [f('note', t('撤销原因'), { type: 'area' })], run: (v) => call('exit', x.id, 'cancel', v, x.revision) }))] : []),
  ];
  // 交接一项点下去：责任人是本人的先完成；经办改派
  const hand = (h: Row) => {
    const done = !h.done && h.assignee_id === me.id, assign = mgr && !h.done;
    const complete = () => a.setAct({ title: t('完成本人交接项'), hint: h.title, fields: [f('note', t('完成证据与说明'))], run: (v) => call('handover', h.id, 'complete', v) });
    const move = () => a.setAct({ title: h.assignee_id ? t('改派接手人') : t('指定接手人'), hint: h.title, fields: [f('assignee_id', t('接手人'), { options: options(data.users) })], run: (v) => call('handover', h.id, 'assign', v) });
    return [...(done ? [act(t('完成交接：{0}', { 0: h.title }), complete)] : []), ...(assign ? [act(h.assignee_id ? t('改派：{0}', { 0: h.title }) : t('指定接手人：{0}', { 0: h.title }), move)] : [])];
  };
  const fact = (k: string, v: unknown) => v ? <GroupRow key={k}><span className="w-24 shrink-0 self-start text-muted-foreground">{k}</span><span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{String(v)}</span></GroupRow> : null;
  const items = exit ? data.handover.filter((h) => h.exit_id === exit.id) : [];
  const all = exit ? [...acts(exit), ...items.flatMap(hand)] : [];
  return (
    <ListPage>
      <PageSegs value={seg} onChange={setSeg} options={data.leave.length ? [['exit', t('登记')], ['leave', todo ? t('收尾 {0}', { 0: todo }) : t('收尾')]] : [['exit', t('登记')]]} label={t('离职的分段')} />
      {a.error}
      {seg === 'exit' || !data.leave.length ? <Group className="mt-3">
        {data.exits.length === 0 ? <GroupNone>{t('暂无与你有关的离职登记。')}</GroupNone>
          : data.exits.map((x) => <NavRow key={x.id} title={x.person_name} sub={`${kindOf(x)} · ${t('{0} 生效', { 0: date(x.effective_on) })}`} value={STATE[x.state]} onClick={() => setSelected(x.id)} />)}
      </Group> : <Group className="mt-3">
        {data.leave.map((x) => <NavRow key={x.id} title={x.title} sub={[x.person_name, x.note].filter(Boolean).join(' · ')} value={x.status === 'pending' ? t('待办') : x.status === 'done' ? t('已办结') : t('不必办')} onClick={x.status === 'pending' && x.can_do ? () => setRow(x) : undefined} />)}
      </Group>}
      {exit && <FormSheet open onClose={close} title={exit.person_name}>
        <div className="space-y-4 pt-1">
          <Group>
            {fact(t('状态'), STATE[exit.state])}{fact(t('类型'), kindOf(exit))}{fact(t('拟生效日'), date(exit.effective_on))}{fact(t('说明'), exit.public_note)}{fact(t('内部依据'), exit.internal_note)}
            {fact(t('来自'), exit.via && exit.via !== 'hr_exit' ? VIA[exit.via] ?? t('其他途径离开') : '')}
            {fact(t('消息接手人'), exit.handover_to_name ?? t('未指定（发给本人的私信记为未送达）'))}
            {data.approvals.filter((x) => x.object_id === exit.id).map((x) => <GroupRow key={x.id}><span className="w-24 shrink-0 text-muted-foreground">{t('老师决定')}</span><span className="min-w-0 flex-1">{STATE[x.state]}{x.note ? ` · ${x.note}` : ''}</span></GroupRow>)}
          </Group>
          <div><GroupHead className="mt-0">{t('交接清单')}</GroupHead><Group>{items.length === 0 ? <GroupNone>{t('还没有交接事项。')}</GroupNone>
            : items.map((h) => <NavRow key={h.id} title={h.title} sub={[h.assignee_id ? user(h.assignee_id) ?? t('已指定责任人') : t('待指定接手人'), h.note].filter(Boolean).join(' · ')} value={h.done ? t('已完成') : t('待办理')} />)}</Group></div>
          {all.length > 0 && <Group>{all.map((s, i) => <NavRow key={i} title={s.label} href={s.href} onClick={s.onClick} />)}</Group>}
        </div>
      </FormSheet>}
      {row && <DetailSheet title={row.title} facts={[[t('人员'), row.person_name], [t('状态'), t('待办')]]} onClose={() => setRow(null)} acts={[
        { label: t('已办结'), onClick: () => a.setAct({ title: t('已办结'), hint: row.title, fields: [f('note', t('说明（选填）'), { required: false })], run: (v) => rpc('leave_action_done', { id: row.id, done: true, note: v.note }) }) },
        { label: t('不必办'), onClick: () => a.setAct({ title: t('不必办'), hint: row.title, fields: [f('note', t('原因'))], run: (v) => rpc('leave_action_done', { id: row.id, done: false, note: v.note }) }) }]} />}
      {a.dialog}
    </ListPage>
  );
}
