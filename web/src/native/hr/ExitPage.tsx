// 离职：登记、收尾两段。登记左边是人，右边是这一次离职的办理（事实、交接、能办的事），地址 /exit/<登记>；收尾是可排序的表，能办的在行内办。主操作是发起离职登记。
import { useEffect, useState } from 'react';
import { useRoute } from '@/app/Shell';
import { useIsMobile } from '@/hooks/use-mobile';
import { rpc, useViews, type Me } from '../../api';
import { go } from '../../bridge';
import { can } from '../../ui';
import { t } from '../../i18n';
import { STATE, call, date, f, options, type Row } from '../../pages/hr/shared';
import { Loading } from '../kit';
import type { SheetAct } from '../list';
import { Blank, Btn, MenuButton, SectionHead } from '../split';
import { DataTable } from '../table';
import { FinTabs, ListGroup, ListRow, PrimaryBtn, Split, useFinBar } from '../finance/kit';
import { ObjPage, Wide, approvalActs, useHrAct } from './bits';

// 不经离职登记离开的途径（0331）：自动建的离开登记写明从哪条路来的
const VIA: Record<string, string> = { record: t('人员档案改为已离开'), term_review: t('学期考核退组'), council_removal: t('联席会议退组'), roster: t('名册导入'), direct: t('其他途径离开') };
const kindOf = (x: Row) => (x.kind === 'voluntary' ? t('主动离职') : x.kind === 'dismissal' ? t('被动清退') : VIA[x.via] ?? t('其他途径离开'));

// 分段在工具栏里，要读到收尾的条数，由里面报上来
export function NativeExit({ me, id }: { me: Me; id: string }) {
  const seg = !id && new URLSearchParams(useRoute().split('?')[1] ?? '').get('f') === 'leave' ? 'leave' : 'exit', [n, setN] = useState<[number, number]>([0, 0]);
  return <FinTabs tabs={n[0] || seg === 'leave' ? [['exit', t('登记')], ['leave', n[1] ? t('收尾 {0}', { 0: n[1] }) : t('收尾')]] : [['exit', t('登记')]]} value={seg} onChange={(k) => go(k === 'leave' ? '#/exit?f=leave' : '#/exit', true)} label={t('离职的分段')}>
    <ExitBody me={me} selected={id} seg={seg} onCount={(a, b) => setN((o) => (o[0] === a && o[1] === b ? o : [a, b]))} /></FinTabs>;
}

function ExitBody({ me, selected, seg, onCount }: { me: Me; selected: string; seg: 'exit' | 'leave'; onCount: (all: number, todo: number) => void }) {
  const mobile = useIsMobile();
  const { data, error, reload } = useViews<{ exits: Row[]; people: Row[]; users: Row[]; approvals: Row[]; handover: Row[]; leave: Row[] }>({ exits: ['hr_exit'], people: ['hr_people'], users: ['hr_option'], approvals: ['hr_approval'], handover: ['hr_handover'], leave: ['leave_action'] });
  const a = useHrAct(reload);
  const mgr = can(me, 'hr.manage');
  const busy = (data?.exits ?? []).filter((x) => ['draft', 'pending', 'approved'].includes(String(x.state))).length;
  const create = () => data && a.setAct({ title: t('发起离职登记'), fields: [f('person_id', t('人员'), { options: options(data.people.filter((p) => mgr || p.user_id === me.id)) }), f('kind', t('类型'), { options: mgr ? [['voluntary', t('主动离职')], ['dismissal', t('被动清退')]] : [['voluntary', t('主动离职')]] }),
    f('effective_on', t('拟生效日期'), { type: 'date' }), f('public_note', t('本人可见的正式说明'), { type: 'area' }), ...(mgr ? [f('internal_note', t('内部原因与依据（仅经办及审批人可见）'), { type: 'area', required: false })] : []),
    f('approver_id', t('审批老师'), { options: options(data.users.filter((u) => u.teacher && u.id !== me.id)) })], run: (v) => call('exit', null, 'create', v) });
  const left = data?.leave.length ?? 0, todo = (data?.leave ?? []).filter((x) => x.status === 'pending').length;
  useEffect(() => { onCount(left, todo); }, [left, todo]);   // eslint-disable-line react-hooks/exhaustive-deps
  useFinBar({ status: data ? t('{0} 人在办', { 0: busy }) : undefined, primary: data ? <PrimaryBtn onClick={create}>{t('发起离职登记')}</PrimaryBtn> : undefined }, [data, busy]);
  if (!data) return <Loading error={error} />;

  const exit = data.exits.find((x) => x.id === selected) ?? (mobile ? undefined : data.exits[0]), own = exit && (mgr || exit.owner_id === me.id);
  const user = (id: string) => data.users.find((u) => u.id === id)?.name;
  const act = (label: string, run: () => void): SheetAct => ({ label, onClick: run });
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
    return [...(done ? [act(t('完成交接'), complete)] : []), ...(assign ? [act(h.assignee_id ? t('改派') : t('指定接手人'), move)] : [])];
  };
  const items = exit ? data.handover.filter((h) => h.exit_id === exit.id) : [];
  const leaveDone = (row: Row) => a.setAct({ title: t('已办结'), hint: row.title, fields: [f('note', t('说明（选填）'), { required: false })], run: (v) => rpc('leave_action_done', { id: row.id, done: true, note: v.note }) });
  const leaveSkip = (row: Row) => a.setAct({ title: t('不必办'), hint: row.title, fields: [f('note', t('原因'))], run: (v) => rpc('leave_action_done', { id: row.id, done: false, note: v.note }) });
  const leaveMenu = (x: Row) => x.status === 'pending' && x.can_do ? <MenuButton label={t('办理')} acts={[{ label: t('已办结'), onClick: () => leaveDone(x) }, { label: t('不必办'), onClick: () => leaveSkip(x) }]} /> : null;
  const LS = (x: Row) => (x.status === 'pending' ? t('待办') : x.status === 'done' ? t('已办结') : t('不必办'));
  const handTo = (h: Row) => (h.assignee_id ? user(h.assignee_id) ?? t('已指定责任人') : t('待指定接手人'));
  const row = (x: Row) => <ListRow key={x.id} title={x.person_name} sub={`${kindOf(x)} · ${t('{0} 生效', { 0: date(x.effective_on) })}`} value={STATE[x.state]} selected={exit?.id === x.id} href={'#/exit/' + x.id} />;
  const doing = data.exits.filter((x) => ['draft', 'pending', 'approved'].includes(String(x.state))), past = data.exits.filter((x) => !doing.includes(x));
  return (
    <>
      {a.error}
      {seg === 'leave' ? <Wide>{data.leave.length === 0 ? <Blank action={<Btn href="#/exit">{t('看离职登记')}</Btn>}>{t('没有收尾事项。')}</Blank> : <DataTable label={t('收尾')} rows={data.leave} id={(x) => x.id} initial={['st', 'asc']} cols={[
        { key: 'title', label: t('事项'), main: true, cell: (x) => x.title, sort: (x) => x.title }, { key: 'who', label: t('人员'), cell: (x) => x.person_name, sort: (x) => x.person_name },
        { key: 'note', label: t('说明'), wrap: true, cell: (x) => x.note || '—' }, { key: 'st', label: t('状态'), cell: LS, sort: (x) => ['pending', 'done'].indexOf(x.status) + (x.status === 'pending' || x.status === 'done' ? 0 : 3) }, { key: 'do', label: '', right: true, cell: leaveMenu },
      ]} phoneRow={(x) => <div className="flex min-h-14 items-center gap-3 px-3.5 py-2"><span className="min-w-0 flex-1"><span className="block text-body">{x.title}</span><span className="block text-small text-muted-foreground">{[x.person_name, LS(x), x.note].filter(Boolean).join(' · ')}</span></span>{leaveMenu(x)}</div>} />}</Wide>
        : data.exits.length === 0 ? <Wide><Blank action={<Btn onClick={create}>{t('发起离职登记')}</Btn>}>{t('暂无与你有关的离职登记。')}</Blank></Wide>
        : <Split open={!!selected && !!exit} list={<>{doing.length > 0 && <ListGroup title={t('在办')}>{doing.map(row)}</ListGroup>}{past.length > 0 && <ListGroup title={t('已了结')}>{past.map(row)}</ListGroup>}</>}
          detail={exit && <ObjPage split title={exit.person_name} sub={`${kindOf(exit)} · ${STATE[exit.state]}`} back={{ label: t('离职'), href: '#/exit' }} acts={acts(exit)} facts={[
            [t('拟生效日'), date(exit.effective_on)], [t('说明'), exit.public_note], [t('内部依据'), exit.internal_note], [t('来自'), exit.via && exit.via !== 'hr_exit' ? VIA[exit.via] ?? t('其他途径离开') : ''],
            [t('消息接手人'), exit.handover_to_name ?? t('未指定（发给本人的私信记为未送达）')], [t('老师决定'), data.approvals.filter((x) => x.object_id === exit.id).map((x) => `${STATE[x.state]}${x.note ? ` · ${x.note}` : ''}`).join('\n')]]}>
            <SectionHead note={items.length || undefined}>{t('交接清单')}</SectionHead>
            {items.length === 0 ? <p className="px-1 text-sub text-muted-foreground">{t('还没有交接事项。')}</p> : <DataTable label={t('交接清单')} rows={items} id={(h) => h.id} cols={[
              { key: 'title', label: t('事项'), main: true, cell: (h) => <>{h.title}{h.note && <span className="block text-small text-muted-foreground">{h.note}</span>}</>, sort: (h) => h.title }, { key: 'to', label: t('接手人'), cell: handTo, sort: handTo },
              { key: 'st', label: t('状态'), cell: (h) => (h.done ? t('已完成') : t('待办理')), sort: (h) => Number(!!h.done) }, { key: 'do', label: '', right: true, cell: (h) => <span className="inline-flex gap-1.5">{hand(h).map((x) => <Btn key={x.label} onClick={x.onClick}>{x.label}</Btn>)}</span> },
            ]} phoneRow={(h) => <div className="space-y-2 px-3.5 py-2.5"><span className="block text-body">{h.title}</span><span className="block text-small text-muted-foreground">{[handTo(h), h.done ? t('已完成') : t('待办理'), h.note].filter(Boolean).join(' · ')}</span>{hand(h).length > 0 && <span className="flex gap-2">{hand(h).map((x) => <Btn key={x.label} onClick={x.onClick}>{x.label}</Btn>)}</span>}</div>} />}
          </ObjPage>} />}
      {a.dialog}
    </>
  );
}
