// 办一个申请人的事：名单和申请人页共用的对话框。能不能办由库判断（people_actions）。
import { rpc } from '../../api';
import { t } from '../../i18n';
import { notify } from '../kit';
import type { ListAct } from '../list';
import { JOIN_KINDS, type CandCard } from './data';
import { fillJoin, joinFields, termFields, type JoinPlan } from './joinPlan';

export interface Tpl { id: string; name: string; kind: string; body: string; revision: number }
export interface TplDefault { kind: string; template_id: string }
type C = NonNullable<CandCard['candidate']>;
const said = (msg: string) => () => { notify.ok(msg); };
export const INTAKE_KINDS: [string, string][] = [['ra', t('研究助理')], ['ri', t('研究实习生')], ['master', t('硕士')], ['intern', t('本科科研实习')], ['phd', t('博士')]];
const joinOf = (k: string) => (k === '博士' || k === '直博' ? 'phd' : k === '研究助理' ? 'ra' : k === '访问学者' ? 'visitor' : ['学硕', '专硕', '预推免'].includes(k) ? 'master' : 'ri');

export const rejectAct = (c: C): ListAct => ({ title: t('不录用{0}', { 0: c.name }), submitLabel: t('不录用'), hint: t('在办的面试一起关掉。结果信的模板已启用的，会给本人发一封。'), fields: [{ name: 'note', label: t('原因'), type: 'area' }],
  run: (v) => rpc('set_candidate_status', { id: c.id, status: 'reject', note: v.note }).then(said(t('已登记不录用'))) });
export const withdrawnAct = (c: C): ListAct => ({ title: t('{0}本人放弃', { 0: c.name }), submitLabel: t('登记放弃'), hint: t('在办的面试、送审一起关掉，不发信。'), fields: [{ name: 'note', label: t('原因'), type: 'area' }],
  run: (v) => rpc('set_candidate_status', { id: c.id, status: 'withdrawn', note: v.note }).then(said(t('已登记'))) });
export const againAct = (c: C): ListAct => ({ title: t('重新考虑{0}？', { 0: c.name }), submitLabel: t('改回待处理'), fields: [], run: () => rpc('set_candidate_status', { id: c.id, status: 'new', note: null }).then(said(t('已改回待处理'))) });
export const submitAct = (c: C, units: [string, string][], intro: string): ListAct => ({ title: t('把{0}送中心负责人决定', { 0: c.name }), submitLabel: t('送决定'), hint: t('同意后自动建档并开始入职；去哪个研究单元，由中心负责人在名单里安排。'),
  fields: [{ name: 'kind', label: t('申请岗位'), options: JOIN_KINDS, value: joinOf(c.apply_kind) }, { name: 'intro', label: t('推荐理由'), type: 'area', value: intro }, { name: 'unit', label: t('拟加入的研究单元'), options: units, value: '', required: false }, ...joinFields(c as JoinPlan)],
  run: (v) => fillJoin(c.id, v).then(() => rpc('submit_candidate', { id: c.id, kind: v.kind, intro: v.intro, unit: v.unit || null })).then(said(t('已送中心负责人决定'))) });
// 旧的申请人成批办：只有中心负责人能办，不发信
export const dropAct = (ids: string[], done: () => void): ListAct => ({ title: t('{n} 人不再考虑', { n: ids.length }), submitLabel: t('不再考虑'), hint: t('都记为不录用，不给本人发信。以后又来信的会回到待处理。'), fields: [{ name: 'note', label: t('原因'), type: 'area' }],
  run: (v) => rpc('candidates_drop', { ids, note: v.note }).then(() => { done(); notify.ok(t('已登记不录用')); }) });
export const recallAct = (c: C): ListAct => ({ title: t('撤回{0}的送审？', { 0: c.name }), submitLabel: t('撤回'), hint: t('撤回后回到送审前的状态，可以改了再送。'), fields: [], run: () => rpc('withdraw_admission', { id: c.id }).then(said(t('已撤回'))) });
export const decideAct = (id: string, c: C, yes: boolean): ListAct => ({ title: yes ? t('录用{0}', { 0: c.name }) : t('不录用{0}', { 0: c.name }), submitLabel: yes ? t('同意录用') : t('不录用'), hint: yes ? t('同意后立即建档，状态是待入职，并通知经办办入职。') : undefined,
  fields: [{ name: 'note', label: yes ? t('说明') : t('理由（推荐人看得到）'), type: 'area', required: !yes }, ...(yes ? [...termFields(c as JoinPlan), ...joinFields(c as JoinPlan)] : [])], run: (v) => (yes ? fillJoin(c.id, v) : Promise.resolve()).then(() => rpc('decide_center', { id, accept: yes, note: v.note || null })).then(said(yes ? t('已录用') : t('已定为不录用'))) });

// 成员推荐新人（不管招聘的人用）：登记和送决定一步办完
export const recommendAct = (units: [string, string][]): ListAct => ({ title: t('推荐新人加入'), submitLabel: t('提交'), hint: t('提交后直接送中心负责人决定，结果会告诉你；决定前可以撤回。'),
  fields: [{ name: 'name', label: t('姓名') }, { name: 'kind', label: t('申请岗位'), options: JOIN_KINDS }, { name: 'school', label: t('学校或单位'), required: false }, { name: 'dir', label: t('研究方向'), required: false },
    { name: 'intro', label: t('推荐理由'), type: 'area' }, { name: 'link', label: t('主页、简历或作品链接'), required: false }, { name: 'unit', label: t('拟加入的研究单元'), options: units, value: '', required: false }],
  run: async (v) => { const id = await rpc('submit_admission', { name: v.name, kind: v.kind, school: v.school || null, direction: v.dir || null, intro: v.intro, link: v.link || null }); if (v.unit) await rpc('set_admission_unit', { id, unit: v.unit }); notify.ok(t('已送中心负责人决定')); } });
