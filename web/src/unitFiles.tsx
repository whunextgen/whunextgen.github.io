import { useRef, useState } from 'react';
import { getResult, rpc, uploadFile, useViews } from './api';
import { t } from './i18n';

// 研究单元申请的附件（0679）：开题 PDF、图。看得到申请的人看得到附件；链接五分钟有效，点开时现取
interface UnitFile { id: string; project_id: string; name: string; kind: 'pdf' | 'png' | 'jpg'; size: string | number; uploaded_by_name: string | null; uploaded_at: string; can_delete: boolean }
export const UNIT_FILE_MAX = 10;
const ACCEPT = '.pdf,.png,.jpg,.jpeg';
const mb = (n: number) => (n < 104858 ? '<0.1' : (n / 1048576).toFixed(1));

// 传之前在页面上先查一遍，服务端同样会拦
export function unitFileProblem(f: File): string | null {
  const ext = f.name.toLowerCase().match(/\.(pdf|png|jpe?g)$/)?.[1];
  if (!ext) return t('{0}：只收 PDF、PNG、JPG', { 0: f.name });
  if (f.size === 0) return t('{0}：文件是空的', { 0: f.name });
  if (f.size > (ext === 'pdf' ? 50 : 20) * 1024 * 1024) return ext === 'pdf' ? t('{0}：PDF 不超过 50MB', { 0: f.name }) : t('{0}：图片不超过 20MB', { 0: f.name });
  return null;
}
// 逐个传；没传上的返回原因，其余照传
export async function uploadUnitFiles(unit: string, files: File[]): Promise<string[]> {
  const bad: string[] = [];
  for (const f of files) {
    const p = unitFileProblem(f);
    if (p) { bad.push(p); continue; }
    try { await uploadFile(`/api/unit-file/${unit}?name=${encodeURIComponent(f.name)}`, f); } catch (e) { bad.push(`${f.name}：${(e as Error).message}`); }
  }
  return bad;
}

// 申请表里选文件：提交申请以后再传
export function UnitFilePick({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const add = (list: FileList | null) => {
    const got = [...(list ?? [])], bad = got.map(unitFileProblem).filter(Boolean);
    const next = [...files, ...got.filter((f) => !unitFileProblem(f))];
    setMsg([...bad, next.length > UNIT_FILE_MAX ? t('至多 {0} 个文件', { 0: UNIT_FILE_MAX }) : ''].filter(Boolean).join('；'));
    onChange(next.slice(0, UNIT_FILE_MAX));
  };
  return <div className="field"><span>{t('附件（选填）：开题 PDF、图。PDF 不超过 50MB，PNG、JPG 不超过 20MB，至多 {0} 个', { 0: UNIT_FILE_MAX })}</span>
    {files.map((f, i) => <div key={`${f.name}${i}`} className="sub2" style={{ marginLeft: 0 }}>{f.name}（{mb(f.size)} MB）<button type="button" className="sm ghost" onClick={() => onChange(files.filter((_, j) => j !== i))}>{t('去掉')}</button></div>)}
    <div><button type="button" className="sm ghost" onClick={() => ref.current?.click()}>{t('选文件')}</button></div>
    <input ref={ref} type="file" accept={ACCEPT} multiple hidden aria-label={t('选文件')} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
    {msg && <span className="sub2" role="status" style={{ marginLeft: 0 }}>{msg}</span>}</div>;
}

// 附件清单：申请列表、研究单元主页、联席会议的立项议题共用。canUpload：申请人，研究单元还没成立
export function UnitFiles({ unit, canUpload }: { unit: string; canUpload?: boolean }) {
  const { data, reload } = useViews<{ files: UnitFile[] }>({ files: ['unit_apply_file', { project_id: unit }] }, unit);
  const ref = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const files = [...(data?.files ?? [])].sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at));
  if (!data || (files.length === 0 && !canUpload)) return null;
  // 先开窗口再取链接：等取到再开会被浏览器当成弹窗拦下
  const open = async (f: UnitFile) => {
    const w = window.open('', '_blank');
    try {
      const r = await getResult<{ url: string } | null>(`/api/unit-file/${f.id}`);
      if (!r) throw new Error(t('附件不存在或无权查看'));
      if (w) { w.opener = null; w.location.href = r.url; } else window.location.href = r.url;
    } catch (e) { w?.close(); setMsg((e as Error).message); }
  };
  const up = async (list: FileList | null) => {
    const got = [...(list ?? [])];
    if (!got.length) return;
    setMsg(t('正在上传…'));
    const bad = await uploadUnitFiles(unit, got);
    setMsg(bad.length ? bad.join('；') : t('已上传')); reload();
  };
  const del = async (f: UnitFile) => {
    if (!window.confirm(t('删除附件「{0}」？', { 0: f.name }))) return;
    try { await rpc('unit_file_delete', { id: f.id }); setMsg(''); reload(); } catch (e) { setMsg((e as Error).message); }
  };
  return <div className="unit-files sub2" style={{ marginLeft: 0 }}>
    {files.length > 0 && <span>{t('附件：')}</span>}
    {files.map((f) => <span key={f.id} style={{ marginRight: 10 }}><button type="button" className="sm ghost" onClick={() => open(f)}>{f.name}</button>（{mb(Number(f.size))} MB）
      {f.can_delete && <button type="button" className="sm ghost danger" aria-label={t('删除附件「{0}」', { 0: f.name })} onClick={() => del(f)}>{t('删除')}</button>}</span>)}
    {canUpload && files.length < UNIT_FILE_MAX && <><button type="button" className="sm ghost" onClick={() => ref.current?.click()}>{t('加附件')}</button>
      <input ref={ref} type="file" accept={ACCEPT} multiple hidden aria-label={t('加附件')} onChange={(e) => { const l = e.target.files; up(l).finally(() => { if (ref.current) ref.current.value = ''; }); }} /></>}
    {msg && <span role="status"> {msg}</span>}
  </div>;
}
