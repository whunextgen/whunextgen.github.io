// 选一个文件：按钮加选好的文件名；系统自己的文件框不显示。也可以把文件拖到按钮上
import { useRef } from 'react';
import { t } from '../i18n';
import { Button } from '@/components/ui/button';
import { UploadIcon } from './icons';

export function FilePick({ label, accept, name, disabled, onPick, id }: { label: string; accept?: string; name?: string; disabled?: boolean; onPick: (f: File) => unknown; id?: string }) {
  const box = useRef<HTMLInputElement>(null);
  return <span className="flex min-w-0 flex-wrap items-center gap-2" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !disabled) void onPick(f); }}><Button id={id} aria-label={label} disabled={disabled} onClick={() => box.current?.click()}><UploadIcon aria-hidden />{t('选择文件')}</Button>
    <input ref={box} type="file" hidden aria-label={label} accept={accept} disabled={disabled} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onPick(f); }} />
    {name && <span className="min-w-0 text-sub break-all text-muted-foreground">{name}</span>}</span>;
}
