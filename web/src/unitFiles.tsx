// 研究单元申请的附件（0787）：表单里增删，申请详情和「决定」页打开。先传后交，提交申请时带上编号
import { useRef, useState } from 'react';
import { getResult, uploadUnitFile, type UnitFile } from './api';
import { t } from './i18n';
import { Button, notify } from './native/kit';
import { CloseIcon, FileIcon } from './native/icons';

export const UNIT_FILES_MAX = 5;
const MB = 1024 * 1024, KIND = /\.(pdf|png|jpe?g)$/i;
const size = (n: number) => (n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const filesValue = (xs: UnitFile[]) => (xs.length ? JSON.stringify(xs) : '');
export const parseFiles = (v?: string): UnitFile[] => (v ? JSON.parse(v) as UnitFile[] : []);
// 提交时带的编号；一个也没有的写 none，把原来的去掉
export const filesArg = (v?: string) => {
  const xs = parseFiles(v);
  if (xs.some((x) => !x.id)) throw new Error(t('附件还在上传，请稍等'));
  return xs.map((x) => x.id).join(',') || 'none';
};

// 打开一个附件：取一次短时链接。先开窗口再取，免得被浏览器当成弹窗拦掉
async function open(f: UnitFile) {
  const w = window.open('', '_blank');
  try {
    const r = await getResult<{ url: string } | null>(`/api/unit-file/${f.id}`);
    if (!r) throw new Error(t('附件不存在或无权查看'));
    if (w) { w.opener = null; w.location.href = r.url; } else window.location.href = r.url;
  } catch (e) { w?.close(); notify.err(e); }
}
const Name = ({ f }: { f: UnitFile }) => <Button kind="bare" onClick={() => open(f)} className="flex min-h-11 min-w-0 shrink gap-2 text-brand hover:underline md:min-h-8">
  <FileIcon aria-hidden className="size-4 shrink-0" /><span className="min-w-0 break-all">{f.name}</span><span className="shrink-0 text-small text-muted-foreground tabular-nums">{size(Number(f.size))}</span></Button>;
export const FileLinks = ({ files }: { files?: UnitFile[] }) => (files?.length ? <>{files.map((f) => <Name key={f.id} f={f} />)}</> : null);

export function FilesInput({ value, set }: { value: string; set: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null), live = useRef<UnitFile[]>([]), [err, setErr] = useState('');
  const files = parseFiles(value); live.current = files;
  const put = (xs: UnitFile[]) => { live.current = xs; set(filesValue(xs)); };
  const add = async (list: File[]) => {
    setErr('');
    for (const f of list) {
      if (live.current.length >= UNIT_FILES_MAX) { setErr(t('附件至多 {n} 个', { n: UNIT_FILES_MAX })); return; }
      if (!KIND.test(f.name)) { setErr(t('{name}：只收 PDF、PNG、JPG', { name: f.name })); continue; }
      if (f.size > 20 * MB) { setErr(t('{name}：每个不超过 20MB', { name: f.name })); continue; }
      const wait: UnitFile = { id: '', name: f.name, kind: '', size: f.size };
      put([...live.current, wait]);
      const same = (x: UnitFile) => !x.id && x.name === f.name;
      try { const got = await uploadUnitFile(f); put(live.current.map((x) => (same(x) ? got : x))); }
      catch (e) { put(live.current.filter((x) => !same(x))); setErr(`${f.name}：${(e as Error).message}`); }
    }
  };
  return <div className="grid gap-2">
    <div className="text-sub font-medium">{t('附件')}<span className="font-normal text-muted-foreground">{t('（选填，如 proposal、论文图；PDF、PNG、JPG，每个不超过 20MB，至多 5 个）')}</span></div>
    {files.map((f, i) => <div key={f.id || `w${i}`} className="flex items-center justify-between gap-2">
      {f.id ? <Name f={f} /> : <span className="min-h-8 min-w-0 truncate py-1 text-muted-foreground">{t('正在上传 {name}…', { name: f.name })}</span>}
      {f.id && <Button kind="quiet" size="icon" aria-label={t('去掉 {name}', { name: f.name })} onClick={() => put(live.current.filter((x) => x.id !== f.id))}><CloseIcon aria-hidden /></Button>}
    </div>)}
    {err && <p role="alert" className="text-small text-destructive">{err}</p>}
    {files.length < UNIT_FILES_MAX && <div><Button onClick={() => ref.current?.click()}><FileIcon aria-hidden />{t('加附件')}</Button></div>}
    <input ref={ref} type="file" multiple accept=".pdf,.png,.jpg,.jpeg" className="hidden" aria-label={t('附件')} onChange={(e) => { const xs = [...e.target.files ?? []]; e.target.value = ''; void add(xs); }} />
  </div>;
}
