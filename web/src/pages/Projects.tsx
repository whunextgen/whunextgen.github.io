import { useState } from 'react';
import { rpc, useViews, type Me, type Project, type ProjectTag, type User } from '../api';
import { hostsUnits } from '../hosts';
import { ActionDialog, Loading, can, type Field } from '../ui';
import { KIND } from './Budget';
import { t } from '../i18n';

// 原「课题管理」页（#/projects）已拆开：浏览在「研究 › 课题与研究单元」（Research.tsx，#/research），
// 研究单元申请在研究目录「研究单元申请」一栏（#/research/apply），预算各年度数字在课题页和「经费使用」。
// 这里留下只有财务岗（budget.setup）用的几项操作：新立课题、在课题下新增研究单元、修改（名称、编号、类型、负责人、在用）、晨星标签。
// 新立课题在研究目录「目录」一栏；其余在课题页、研究单元主页页首。
export type EditTarget = Project | 'new' | { under: Project };

export function ProjectEditDialog({ target, onClose, onDone }: { target: EditTarget; onClose: () => void; onDone: () => void }) {
  const { data, error } = useViews<{ projects: Project[]; users: User[] }>({ projects: ['project'], users: ['users'] });
  if (!data) return error ? <Loading error={error} /> : null;
  const bigs = data.projects.filter((x) => x.layer !== 'paper');
  const under = target !== 'new' && 'under' in target ? target.under : null;
  const p = target === 'new' || under ? null : target as Project;
  const paper = !!under || p?.layer === 'paper';
  const fields: Field[] = [
    ...(paper ? [{ name: 'parent', label: t('所属课题'), options: bigs.filter((b) => hostsUnits(b) && (b.active || b.id === p?.parent_id)).sort((a, b) => a.code.localeCompare(b.code)).map((b) => [b.id, t('{name}（{code}）', { name: b.name, code: b.code })] as [string, string]), value: p?.parent_id ?? under?.id ?? '' } as Field] : []),
    { name: 'name', label: t('名称'), value: p?.name },
    { name: 'code', label: paper ? t('编号（留空则按课题编号加序号自动生成）') : t('编号（留空则自动生成）'), required: false, value: p?.code },
    ...(paper ? [] : [{ name: 'kind', label: t('类型'), options: [['project', KIND.project], ['public', KIND.public]], value: p?.kind ?? 'project' } as Field]),
    { name: 'owner', label: paper ? t('负责人') : t('负责人（中心公共开支可留空）'), required: paper, options: data.users.filter((u) => u.active).map((u) => [u.id, u.name]), value: p?.owner_id ?? '' },
    ...(p ? [{ name: 'active', label: t('在用'), type: 'check', value: String(p.active) } as Field] : [])];
  return <ActionDialog title={p ? t('修改{0}：{name}', { 0: paper ? t('研究单元') : t('课题'), name: p.name }) : under ? t('在「{name}」下新增研究单元', { name: under.name }) : t('新立课题')} fields={fields} submitLabel={t('保存')} onClose={onClose}
    onSubmit={(v) => rpc('save_project', { id: p?.id ?? null, code: v.code ?? '', name: v.name, kind: paper ? null : v.kind, owner_id: v.owner || null, active: p ? v.active === 'true' : true, parent_id: paper ? v.parent : null }).then(onDone)} />;
}

// 课题页、研究单元主页页首的财务岗操作
export const ProjectStaffActs = (props: { me: Me; r: Project; onChange: () => void }) => can(props.me, 'budget.setup') ? <StaffActs {...props} /> : null;
function StaffActs({ r, onChange }: { me: Me; r: Project; onChange: () => void }) {
  const { data, reload } = useViews<{ tags: ProjectTag[] }>({ tags: ['project_tag'] });
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const star = !!data?.tags.some((tv) => tv.id === r.id && tv.morningstar);
  const done = () => { reload(); onChange(); };
  return (
    <div className="actions" style={{ justifyContent: 'flex-start', margin: '0 0 12px' }}>
      <span className="sub2" style={{ marginLeft: 0 }}>{t('财务岗：')}</span>
      {hostsUnits(r) && r.active && <button className="ghost sm" onClick={() => setEdit({ under: r })}>{t('新增研究单元')}</button>}
      {r.kind !== 'public' && data && <button className="ghost sm" onClick={() => rpc('set_project_morningstar', { id: r.id, on: !star }).then(done)}>{star ? t('取消晨星标签') : t('标为晨星')}</button>}
      <button className="ghost sm" onClick={() => setEdit(r)}>{t('修改')}</button>
      {edit && <ProjectEditDialog target={edit} onClose={() => setEdit(null)} onDone={done} />}
    </div>
  );
}
