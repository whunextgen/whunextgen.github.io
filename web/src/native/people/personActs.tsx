// 办一个人的事：名单和个人页共用的几个对话框。能不能办由库判断（people_actions），这里只写填什么。
import { rpc } from '../../api';
import { t } from '../../i18n';
import { notify } from '../kit';
import type { Field } from '../kit';
import type { ListAct } from '../list';
import { hrRequest } from '../../pages/hr/PersonalForm';
import { tj, ym, CONTRACT_KINDS, DEGREES, LOADS, MODES, PARTS, ROLES, ROSTER, during, isNow, personHref, today, type Contract, type Edu, type FillPart, type Leave, type PersonRow, type Span } from './data';
import { go } from '../../bridge';

type P = Pick<PersonRow, 'id' | 'name' | 'user_id'> & { no?: string | null };
const said = (msg: string) => () => { notify.ok(msg); };
const OFF: [string, string][] = [['no', t('在岗')], ['yes', t('非编')]];

export const confirmAct = (p: P): ListAct => ({ title: t('确认{0}在岗', { 0: p.name }), submitLabel: t('确认在岗'), hint: t('确认后账号启用，本人可以登录。其余资料之后再补。'),
  fields: [{ name: 'joined', label: t('加入日期'), type: 'date', value: today(), required: false }, { name: 'off', label: t('状态'), type: 'radio', options: OFF, value: 'no' }],
  run: (v) => rpc('confirm_person', { person: p.id, kind: null, joined: v.joined || null, offroll: v.off === 'yes' }).then(said(t('已确认在岗'))) });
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
export const awayAct = (p: P, on: boolean): ListAct => ({ title: on ? t('把{0}标为长期不在岗？', { 0: p.name }) : t('撤销{0}的长期不在岗标记？', { 0: p.name }), submitLabel: on ? t('标记') : t('撤销标记'),
  hint: on ? t('标着的时候不下达主线任务，已有的任务逾期不下调级别、不排面谈，也不算未安排。') : undefined, fields: [], run: () => rpc('set_person_away', { person: p.id, on }).then(said(t('已修改'))) });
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

// ---------- 登记新人、更正以前的一段（现在的在 edit.tsx 里改） ----------
type Who = Pick<PersonRow, 'id' | 'name'>;
type V = Record<string, unknown>;
const str = (x: unknown) => (x == null ? '' : String(x)), nul = (x: string | undefined) => x?.trim() || null;
// 每样要填的几格，登记和更正用同一份；都可以空着，空就是没填
const PART_FIELDS: Record<FillPart, (v: V) => Field[]> = {
  school: (v) => [{ name: 'org', label: t('所在单位（学校或公司）'), value: str(v.org), required: false }, { name: 'dept', label: t('院系'), value: str(v.dept), required: false },
    { name: 'role', label: t('学校身份'), options: ROLES, value: str(v.role), required: false }, { name: 'mentor', label: t('导师'), value: str(v.mentor), required: false }, { name: 'co_mentor', label: t('小导师'), value: str(v.co_mentor), required: false },
    { name: 'major', label: t('专业（在读的填）'), value: str(v.major), required: false }, { name: 'enroll_year', label: t('入学年份（在读的填）'), type: 'number', value: str(v.enroll_year), required: false }, { name: 'grad_on', label: t('预计毕业（在读的填）'), type: 'month', value: ym(str(v.grad_on)), required: false }],
  mode: (v) => [{ name: 'mode', label: t('线下还是线上'), options: MODES, value: str(v.mode), required: false }, { name: 'load', label: t('全职还是兼职'), options: LOADS, value: str(v.load), required: false },
    { name: 'city', label: t('常驻城市'), value: str(v.city), required: false }],
  term: (v) => [{ name: 'roster', label: t('编内还是非编'), options: ROSTER, value: str(v.roster), required: false },
    { name: 'visiting', label: t('是访问人员'), type: 'check', value: String(v.visiting === true), required: false }] };
// 登记新人：档案和学校身份、参与方式一次写齐
export const newFields = (p: { name?: string; role?: string } = {}, status = true): Field[] => [{ name: 'name', label: t('姓名'), value: p.name ?? '' },
  ...(status ? [{ name: 'status', label: t('状态'), type: 'radio' as const, options: [['active', t('在岗')], ['offroll', t('非编')], ['left', t('已离开（补录）')]] as [string, string][], value: 'active' }] : []),
  { name: 'joined_on', label: t('加入日期'), type: 'date', value: '', required: false }, ...(status ? [{ name: 'left_on', label: t('离开日期（补录时填）'), type: 'date' as const, value: '', required: false }] : []),
  ...PART_FIELDS.school({ role: p.role }), ...PART_FIELDS.mode({}), { name: 'visiting', label: t('是访问人员'), type: 'check', value: 'false', required: false },
  { name: 'no', label: t('编号（留空的，硕士等自动顺延）'), value: '', required: false }, { name: 'direction', label: t('研究方向'), value: '', required: false }, { name: 'note', label: t('备注'), type: 'area', value: '', required: false }];
export const addPerson = (v: Record<string, string>) => rpc('person_register', { fields: Object.fromEntries(newFields().map((f) => [f.name, v[f.name] ?? '']).filter(([, x]) => x && x !== 'false')) }).then(String);
const typed = (f: Field, v: Record<string, string>) => (f.type === 'check' ? v[f.name] === 'true' : nul(v[f.name]));
// 更正一段：只传改了的几格，原来的由库留着。现在是编内还是非编和在岗状态是一回事，只能换聘期，不能更正
export const fixAct = (p: Who, s: Span): ListAct => {
  const fields: Field[] = [...PART_FIELDS[s.part as FillPart](s.fields).filter((f) => f.name !== 'roster' || !isNow(s)), { name: 'start_on', label: t('从哪天起'), type: 'date', value: str(s.start_on).slice(0, 10), required: false }, { name: 'end_on', label: t('到哪天（空着是到现在）'), type: 'date', value: str(s.end_on).slice(0, 10), required: false }];
  return { title: t('更正{0}的{1}', { 0: p.name, 1: PARTS[s.part] }), submitLabel: t('更正'), hint: t('这一段：{0}，{1}。更正后原来的记录留着，可以查。', { 0: tj(s.label) || PARTS[s.part], 1: during(s) }),
    fields: [...fields, { name: 'remove', label: t('这一段本来就没有'), type: 'check', value: 'false', required: false }, { name: 'note', label: t('更正的原因'), value: '' }],
    run: async (v) => {
      const to = v.remove === 'true' ? { remove: true } : Object.fromEntries(fields.filter((f) => (v[f.name] ?? '').trim() !== (f.value ?? '')).map((f) => [f.name, typed(f, v)]));
      if (!Object.keys(to).length) throw new Error(t('没有改动。'));
      await rpc('person_span_fix', { part: s.part, id: s.id, fields: to, note: v.note }); notify.ok(t('已更正'));
    } };
};

// ---------- 教育经历、合同 ----------
export const eduAct = (p: Who, e?: Edu): ListAct => ({ title: e ? t('改{0}的教育经历', { 0: p.name }) : t('给{0}记一段教育经历', { 0: p.name }), submitLabel: t('保存'), hint: t('只记已经毕业的，学历取最高的一段。在读的填在「入学年份」里，毕业后换学校身份时自动记一段。'),
  fields: [{ name: 'degree', label: t('学位'), options: DEGREES, value: e?.degree ?? 'bachelor' }, { name: 'school', label: t('学校'), value: str(e?.school), required: false }, { name: 'dept', label: t('院系'), value: str(e?.dept), required: false }, { name: 'major', label: t('专业'), value: str(e?.major), required: false },
    { name: 'enroll_year', label: t('入学年份'), type: 'number', value: str(e?.enroll_year), required: false }, { name: 'grad_on', label: t('毕业年月'), type: 'month', value: ym(e?.grad_on), required: false }, ...(e ? [{ name: 'remove', label: t('删掉这一段'), type: 'check' as const, value: 'false', required: false }] : [])],
  run: async (v) => {
    if (e && v.remove === 'true') await rpc('person_education_remove', { id: e.id, note: null });
    else await rpc('person_education_save', { id: e?.id ?? null, person: p.id, fields: { degree: v.degree, school: nul(v.school), dept: nul(v.dept), major: nul(v.major), enroll_year: nul(v.enroll_year), grad_on: nul(v.grad_on) } });
    notify.ok(t('已保存'));
  } });
export const contractAct = (p: Who, c?: Contract): ListAct => ({ title: c ? t('改{0}的合同', { 0: p.name }) : t('登记{0}的合同', { 0: p.name }), submitLabel: t('保存'), hint: c ? undefined : t('一份合同登记一次，续签的另登记一份。文件登记后再传。'),
  fields: [{ name: 'party', label: t('签约单位'), value: str(c?.party), required: false }, { name: 'kind', label: t('类型'), options: CONTRACT_KINDS, value: str(c?.kind), required: false }, { name: 'no', label: t('合同编号'), value: str(c?.no), required: false },
    { name: 'start_on', label: t('从哪天起'), type: 'date', value: str(c?.start_on).slice(0, 10), required: false }, { name: 'end_on', label: t('到哪天'), type: 'date', value: str(c?.end_on).slice(0, 10), required: false }],
  run: async (v) => { await rpc('person_contract_save', { id: c?.id ?? null, person: p.id, fields: Object.fromEntries(['party', 'kind', 'no', 'start_on', 'end_on'].map((k) => [k, nul(v[k])])) }); notify.ok(t('已保存')); } });
export const dropContractAct = (c: Contract): ListAct => ({ title: t('删掉这份合同？'), submitLabel: t('删掉'), danger: true, hint: t('登记错了才删，到期的留着。删掉后这里不再列出，记录留底。'), fields: [], run: async () => { await rpc('person_contract_remove', { id: c.id, note: null }); notify.ok(t('已删掉')); } });
export async function openContract(c: Contract) {
  const f = await hrRequest(`/api/hr/person-contract?${new URLSearchParams({ id: c.id })}`);
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(f.base64), (x) => x.charCodeAt(0))], { type: 'application/pdf' })), a = document.createElement('a');
  a.href = url; a.download = f.filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function sendContract(c: Contract, file: File) {
  if (file.size > 8388608 || !/\.pdf$/i.test(file.name)) throw new Error(t('只接受 8MB 以内的 PDF'));
  const base64 = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(new Error(t('无法读取文件'))); r.readAsDataURL(file); });
  await hrRequest('/api/hr/person-contract', { id: c.id, filename: file.name, base64 }); notify.ok(t('文件已存'));
}
