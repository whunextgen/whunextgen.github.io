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

// 面试邀约：按申请岗位用「设置 › 招聘」里配好的默认模板；缺邮箱、缺岗位、没配模板的不能发，先写明是谁
type Inv = { id: string; name: string; revision: number; kind: string | null; email: string | null };
export function inviteAct(list: Inv[], tpl: Tpl[], def: TplDefault[], done: () => void): ListAct {
  const pick = (x: Inv) => tpl.find((m) => m.id === def.find((d) => d.kind === x.kind)?.template_id && m.kind === x.kind);
  const bad = list.map((x) => (!x.email ? t('{0}没有邮箱', { 0: x.name }) : !x.kind ? t('{0}没有写申请岗位', { 0: x.name }) : !pick(x) ? t('{0}的岗位还没配默认模板（设置 › 招聘）', { 0: x.name }) : '')).filter(Boolean);
  const names = list.map((x) => x.name).join(t('、'));
  return { title: list.length > 1 ? t('给 {n} 人发面试邀约？', { n: list.length }) : t('给{0}发面试邀约？', { 0: names }), submitLabel: t('发面试邀约'), fields: [],
    hint: bad.length ? t('现在还不能发：{0}。', { 0: bad.join(t('；')) }) : t('发给{0}，用模板「{1}」，信里带选时间的链接。', { 0: list.length > 1 ? names : `${names}（${list[0].email}）`, 1: [...new Set(list.map((x) => pick(x)!.name))].join(t('、')) }),
    run: async () => {
      if (bad.length) throw new Error(t('先补全再发：{0}。', { 0: bad.join(t('；')) }));
      await rpc('hr_send_default_invitations', { candidates: list.map((x) => { const m = pick(x)!; return { id: x.id, revision: x.revision, template_id: m.id, template_revision: m.revision }; }), base_url: location.origin, manual: list.length === 1 });
      done(); notify.ok(t('已排队发送'));
    } };
}
export const rejectAct = (c: C): ListAct => ({ title: t('不录用{0}', { 0: c.name }), submitLabel: t('不录用'), hint: t('在办的面试一起关掉。结果信的模板已启用的，会给本人发一封。'), fields: [{ name: 'note', label: t('原因'), type: 'area' }],
  run: (v) => rpc('set_candidate_status', { id: c.id, status: 'reject', note: v.note }).then(said(t('已登记不录用'))) });
export const withdrawnAct = (c: C): ListAct => ({ title: t('{0}本人放弃', { 0: c.name }), submitLabel: t('登记放弃'), hint: t('在办的面试、送审一起关掉，不发信。'), fields: [{ name: 'note', label: t('原因'), type: 'area' }],
  run: (v) => rpc('set_candidate_status', { id: c.id, status: 'withdrawn', note: v.note }).then(said(t('已登记'))) });
export const againAct = (c: C): ListAct => ({ title: t('重新考虑{0}？', { 0: c.name }), submitLabel: t('改回待处理'), fields: [], run: () => rpc('set_candidate_status', { id: c.id, status: 'new', note: null }).then(said(t('已改回待处理'))) });
export const submitAct = (c: C, units: [string, string][], intro: string): ListAct => ({ title: t('把{0}送中心负责人决定', { 0: c.name }), submitLabel: t('送决定'), hint: t('同意后自动建档并开始入职；去哪个研究单元，由中心负责人在名单里安排。'),
  fields: [{ name: 'kind', label: t('申请岗位'), options: JOIN_KINDS, value: joinOf(c.apply_kind) }, { name: 'intro', label: t('推荐理由'), type: 'area', value: intro }, { name: 'unit', label: t('拟加入的研究单元'), options: units, value: '', required: false }, ...joinFields(c as JoinPlan)],
  run: (v) => fillJoin(c.id, v).then(() => rpc('submit_candidate', { id: c.id, kind: v.kind, intro: v.intro, unit: v.unit || null })).then(said(t('已送中心负责人决定'))) });
export const recallAct = (c: C): ListAct => ({ title: t('撤回{0}的送审？', { 0: c.name }), submitLabel: t('撤回'), hint: t('撤回后回到送审前的状态，可以改了再送。'), fields: [], run: () => rpc('withdraw_admission', { id: c.id }).then(said(t('已撤回'))) });
export const decideAct = (id: string, c: C, yes: boolean): ListAct => ({ title: yes ? t('录用{0}', { 0: c.name }) : t('不录用{0}', { 0: c.name }), submitLabel: yes ? t('同意录用') : t('不录用'), hint: yes ? t('同意后立即建档，状态是待入职，并通知经办办入职。') : undefined,
  fields: [{ name: 'note', label: yes ? t('说明') : t('理由（推荐人看得到）'), type: 'area', required: !yes }, ...(yes ? [...termFields(c as JoinPlan), ...joinFields(c as JoinPlan)] : [])], run: (v) => (yes ? fillJoin(c.id, v) : Promise.resolve()).then(() => rpc('decide_center', { id, accept: yes, note: v.note || null })).then(said(yes ? t('已录用') : t('已定为不录用'))) });

// 成员推荐新人（不管招聘的人用）：登记和送决定一步办完
export const recommendAct = (units: [string, string][]): ListAct => ({ title: t('推荐新人加入'), submitLabel: t('提交'), hint: t('提交后直接送中心负责人决定，结果会告诉你；决定前可以撤回。'),
  fields: [{ name: 'name', label: t('姓名') }, { name: 'kind', label: t('申请岗位'), options: JOIN_KINDS }, { name: 'school', label: t('学校或单位'), required: false }, { name: 'dir', label: t('研究方向'), required: false },
    { name: 'intro', label: t('推荐理由'), type: 'area' }, { name: 'link', label: t('主页、简历或作品链接'), required: false }, { name: 'unit', label: t('拟加入的研究单元'), options: units, value: '', required: false }],
  run: async (v) => { const id = await rpc('submit_admission', { name: v.name, kind: v.kind, school: v.school || null, direction: v.dir || null, intro: v.intro, link: v.link || null }); if (v.unit) await rpc('set_admission_unit', { id, unit: v.unit }); notify.ok(t('已送中心负责人决定')); } });
