// 办一个人的事：名单和个人页共用的几个对话框。能不能办由库判断（people_actions），这里只写填什么。
import { rpc } from '../../api';
import { t } from '../../i18n';
import { notify } from '../kit';
import type { ListAct } from '../list';
import { KINDS, personHref, type Leave, type PersonRow } from './data';
import { go } from '../../bridge';

type P = Pick<PersonRow, 'id' | 'name' | 'user_id'> & { kind?: string | null; no?: string | null };
const said = (msg: string) => () => { notify.ok(msg); };
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const OFF: [string, string][] = [['no', t('在岗')], ['yes', t('非编')]];

export const confirmAct = (p: P): ListAct => ({ title: t('确认{0}在岗', { 0: p.name }), submitLabel: t('确认在岗'), hint: t('确认后账号启用，本人可以登录。其余资料之后再补。'),
  fields: [{ name: 'kind', label: t('类别'), options: KINDS, value: p.kind ?? '', required: false }, { name: 'joined', label: t('加入日期'), type: 'date', value: today(), required: false }, { name: 'off', label: t('状态'), type: 'radio', options: OFF, value: 'no' }],
  run: (v) => rpc('confirm_person', { person: p.id, kind: v.kind || null, joined: v.joined || null, offroll: v.off === 'yes' }).then(said(t('已确认在岗'))) });
export const mergeAct = (p: P, free: P[]): ListAct => ({ title: t('把{0}的账号并入已有档案', { 0: p.name }), submitLabel: t('并入'), hint: t('并入后账号对到选中的档案，这条待确认的删掉。'),
  fields: [{ name: 'person', label: t('已有档案（还没对上账号的）'), options: free.map((x) => [x.id, [x.no, x.name].filter(Boolean).join(' ')]) }],
  run: async (v) => { await rpc('link_person', { person: v.person, user: p.user_id }); notify.ok(t('已并入')); go(personHref(v.person), true); } });
export const ignoreAct = (p: P): ListAct => ({ title: t('忽略{0}的账号', { 0: p.name }), submitLabel: t('忽略'), hint: t('账号不启用，再登录也不提醒。以后可以在「已忽略的账号」里恢复。'),
  fields: [{ name: 'note', label: t('理由'), type: 'area' }], run: (v) => rpc('ignore_person', { person: p.id, note: v.note }).then(said(t('已忽略'))) });
export const unignoreAct = (p: P): ListAct => ({ title: t('把{0}改回待确认？', { 0: p.name }), submitLabel: t('改回待确认'), hint: t('恢复后在名单最上面确认在岗，或并入已有档案。'), fields: [], run: () => rpc('unignore_person', { person: p.id }).then(said(t('已改回待确认'))) });

export const joinAct = (p: P): ListAct => ({ title: t('确认{0}入职', { 0: p.name }), submitLabel: t('确认入职'), hint: t('确认后状态改为在岗。入职清单里没办完的事照常办。'),
  fields: [{ name: 'joined', label: t('到岗日期'), type: 'date', value: today() }, { name: 'off', label: t('状态'), type: 'radio', options: OFF, value: 'no' }],
  run: (v) => rpc('confirm_onboard', { person: p.id, joined: v.joined || null, offroll: v.off === 'yes' }).then(said(t('已确认入职'))) });
export const noShowAct = (p: P): ListAct => ({ title: t('{0}没有来入职', { 0: p.name }), submitLabel: t('登记'), hint: t('状态改为已离开，入职清单和没办的待办一起关掉。'),
  fields: [{ name: 'reason', label: t('原因'), type: 'area' }], run: (v) => rpc('drop_onboard', { person: p.id, reason: v.reason }).then(said(t('已登记'))) });
export const offrollAct = (p: P, on: boolean): ListAct => ({ title: on ? t('把{0}标为非编？', { 0: p.name }) : t('取消{0}的非编标记？', { 0: p.name }), submitLabel: on ? t('标为非编') : t('取消标记'), fields: [], run: () => rpc('set_person_offroll', { person: p.id, offroll: on }).then(said(t('已修改'))) });
export const awayAct = (p: P, on: boolean): ListAct => ({ title: on ? t('把{0}标为长期不在岗？', { 0: p.name }) : t('撤销{0}的长期不在岗标记？', { 0: p.name }), submitLabel: on ? t('标记') : t('撤销标记'),
  hint: on ? t('标着的时候不下达主线任务，已有的任务逾期不下调身份、不排面谈，也不算未安排。') : undefined, fields: [], run: () => rpc('set_person_away', { person: p.id, on }).then(said(t('已修改'))) });
export const restoreAct = (p: P): ListAct => ({ title: t('恢复{0}在岗', { 0: p.name }), submitLabel: t('恢复在岗'), hint: t('账号重新启用；离开时退出的研究单元不会自动加回来。'),
  fields: [{ name: 'reason', label: t('理由'), type: 'area' }, { name: 'off', label: t('状态'), type: 'radio', options: OFF, value: 'no' }],
  run: (v) => rpc('restore_person', { person: p.id, reason: v.reason, offroll: v.off === 'yes' }).then(said(t('已恢复在岗'))) });

export const askLeaveAct: ListAct = { title: t('提出离开'), submitLabel: t('提交'), hint: t('提交后由秘书登记、中心负责人确认，到日子办理。确认前可以找秘书撤回。'),
  fields: [{ name: 'on', label: t('打算离开的日期'), type: 'date', value: today() }, { name: 'reason', label: t('原因'), type: 'area' }], run: (v) => rpc('request_leave', { on: v.on, reason: v.reason }).then(said(t('已提交，等秘书登记'))) };
export const LEAVE_KIND: Record<string, string> = { voluntary: t('本人提出'), dismissal: t('退组'), other: t('其他') };
export const registerAct = (p: P, x?: Leave): ListAct => ({ title: t('登记{0}离开', { 0: p.name }), submitLabel: t('送中心负责人确认'), hint: t('退组和其他情形，中心负责人要先和本人谈一次 1v1 才能同意；本人提出的不用。同意后到日子自动办理。'),
  fields: [{ name: 'kind', label: t('情形'), type: 'radio', options: Object.entries(LEAVE_KIND), value: x?.kind && LEAVE_KIND[x.kind] ? x.kind : 'voluntary' }, { name: 'on', label: t('离开日期'), type: 'date', value: x?.on.slice(0, 10) ?? today() },
    { name: 'reason', label: t('原因（本人看得到）'), type: 'area', value: x?.reason ?? '' }, { name: 'internal', label: t('内部说明（本人看不到）'), type: 'area', value: '', required: false }],
  run: (v) => rpc('register_leave', { person: p.id, on: v.on, kind: v.kind, reason: v.reason, internal: v.internal || null }).then(said(t('已送中心负责人确认'))) });
export const cancelLeaveAct = (p: P, x: Leave): ListAct => ({ title: t('撤销{0}的离开登记', { 0: p.name }), submitLabel: t('撤销登记'), hint: t('还没决定的一并撤回，没办的交接不用再办。'), fields: [{ name: 'note', label: t('原因'), type: 'area' }],
  run: (v) => rpc('hr_cancel_exit', { id: x.id, revision: x.revision, note: v.note }).then(said(t('已撤销'))) });
export const runLeaveAct = (p: P, x: Leave): ListAct => ({ title: t('现在办理{0}离开？', { 0: p.name }), submitLabel: t('办理离开'), hint: t('状态改为已离开，账号停用，退出研究单元，历史保留。还有没收回的接口额度时办不了，会写明是哪些。'), fields: [],
  run: () => rpc('hr_execute_person_exit', { id: x.id, revision: x.revision }).then(said(t('已办理离开'))) });
