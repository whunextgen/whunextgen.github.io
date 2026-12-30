import { useEffect, useState } from 'react';
import { rpc, view } from './api';
import { t } from './i18n';
import { ActHost, Button } from './native/kit';

// 课题和研究单元在 NAS 上的数据目录（0411）。资源岗或中心负责人登记；所有人看得到路径，经 /nas/ 访问 NAS
type Row = { project_id: string; nas_path: string | null; can_set: boolean };
export function NasPath({ project, kv = true }: { project: string; kv?: boolean }) {
  const [row, setRow] = useState<Row | null>(null);
  const [edit, setEdit] = useState(false);
  const load = () => view<Row>('nas_binding', { project_id: project }).then((r) => setRow(r[0] ?? null)).catch(() => setRow(null));
  useEffect(() => { load(); }, [project]);
  if (!row) return null;
  const val = <>
    {row.nas_path ? <code>{row.nas_path}</code> : <span className="text-muted-foreground">{t('未登记')}</span>}
    {row.can_set && <Button size="sm" className="ml-2" onClick={() => setEdit(true)}>{row.nas_path ? t('修改') : t('登记')}</Button>}
    <ActHost act={edit ? { title: t('NAS 目录'), submitLabel: t('保存'),
      hint: t('写 NAS 上以 / 开头的完整路径，例如 /volume1/research/课题编号。一个目录只登记给一个课题或研究单元；留空即清掉。'),
      fields: [{ name: 'path', label: t('NAS 目录'), required: false, value: row.nas_path ?? '' }],
      run: (v) => rpc('set_nas_path', { project, path: (v.path ?? '').trim() || null }) } : null} onClose={() => setEdit(false)} onDone={load} />
  </>;
  return kv ? <div><dt>{t('NAS 目录')}</dt><dd>{val}</dd></div> : <div className="text-sub text-muted-foreground">{t('NAS 目录：')}{val}</div>;
}
