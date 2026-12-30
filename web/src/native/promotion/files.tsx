// 组内宣传的附件（0786）：写作材料给写稿的人参考，不对外；宣传材料跟在通知后面发到群里。两组分开传、分开列
import { useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { uploadPromotionFile, type PromoKind } from '../../api';
import { t } from '../../i18n';
import { Group, GroupHead, GroupRow } from '../group';

export interface PromoFile { id: string; promotion_id: string; promotion_seq: number; kind: PromoKind; name: string; size: number; sort: number; state: 'sending' | 'sent' | 'failed' | null; error: string | null }
interface Item { key: string; id?: string; name: string; size: number; error?: string }
// 一张申请表开着期间的附件；seq 是这张表已经交上的申请号
export interface FileBag { draft: Item[]; send: Item[]; touched: boolean; seq?: number }

const IMG = /\.(png|jpe?g|gif|webp|bmp)$/i, OK = /\.(png|jpe?g|gif|webp|bmp|mp4|mov|pdf|docx?|pptx?|xlsx?|txt|md|zip)$/i, MB = 1048576, MAX = 9;
const ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.bmp,.mp4,.mov,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.zip';
const size = (n: number) => (n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const check = (f: File) => (!OK.test(f.name) ? t('不收这种文件') : !f.size ? t('文件是空的') : IMG.test(f.name) ? (f.size > 10 * MB ? t('图片不超过 10 MB') : '') : f.size > 30 * MB ? t('文件不超过 30 MB') : '');
export const fileBag = (files: PromoFile[]): FileBag => { const of = (k: PromoKind) => files.filter((f) => f.kind === k).map((f): Item => ({ key: f.id, id: f.id, name: f.name, size: f.size })); return { draft: of('draft'), send: of('send'), touched: false }; };
// 提交时要挂的编号；没动过附件的返回 null，不用再存
export function filesReady(b: FileBag): string[] | null {
  if (!b.touched) return null;
  const all = [...b.draft, ...b.send];
  if (all.some((x) => x.error)) throw new Error(t('有附件没传上，请移除或重新选择'));
  if (all.some((x) => !x.id)) throw new Error(t('附件还在上传，传完再提交'));
  return all.map((x) => x.id!);
}

export function PromoFiles({ bag }: { bag: FileBag }) {
  return <div className="mt-5 space-y-5">
    <One bag={bag} kind="draft" title={t('写作材料')} note={t('给写稿的人参考，不对外，不发群。')} />
    <One bag={bag} kind="send" title={t('宣传材料')} note={t('图片、视频等。选了「发通知」的，跟在通知后面发到群里。')} />
  </div>;
}
function One({ bag, kind, title, note }: { bag: FileBag; kind: PromoKind; title: string; note: string }) {
  const [, redraw] = useState(0), ref = useRef<HTMLInputElement>(null), list = bag[kind];
  const change = (next: Item[]) => { bag[kind] = next; bag.touched = true; redraw((n) => n + 1); };
  const patch = (key: string, p: Partial<Item>) => change(bag[kind].map((x) => (x.key === key ? { ...x, ...p } : x)));
  const add = async (files: File[]) => {
    const now = files.slice(0, MAX - bag[kind].length).map((f) => ({ f, item: { key: crypto.randomUUID(), name: f.name, size: f.size, error: check(f) || undefined } as Item }));
    change([...bag[kind], ...now.map((x) => x.item)]);
    // 一个一个传：手机网络上几个大文件一起传容易断
    for (const { f, item } of now) if (!item.error) await uploadPromotionFile(kind, f).then((id) => patch(item.key, { id }), (e) => patch(item.key, { error: (e as Error).message }));
  };
  return <section aria-label={title}>
    <GroupHead right={<Button type="button" size="sm" variant="secondary" className="min-h-11 md:min-h-8" disabled={list.length >= MAX} onClick={() => ref.current?.click()} aria-label={t('添加{0}', { 0: title })}><Paperclip aria-hidden />{t('添加')}</Button>}>{title}</GroupHead>
    <p className="mb-2 px-1 text-small text-muted-foreground">{note}</p>
    <input ref={ref} type="file" multiple hidden accept={ACCEPT} onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) add(fs); }} />
    {list.length > 0 && <Group>{list.map((x) => <GroupRow key={x.key}>
      <span className="min-w-0 flex-1"><span className="block truncate">{x.name}</span><span className="block text-small text-muted-foreground" role={x.error ? 'alert' : undefined}>{x.error ?? (x.id ? size(x.size) : t('正在上传…'))}</span></span>
      <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label={t('移除 {0}', { 0: x.name })} title={t('移除')} onClick={() => change(bag[kind].filter((y) => y.key !== x.key))}><X aria-hidden className="size-4" /></Button>
    </GroupRow>)}</Group>}
  </section>;
}

const STATE = { sending: t('待发到群里'), sent: t('已发到群里'), failed: t('没发出') };
export function FileFacts({ files }: { files: PromoFile[] }) {
  return <>{files.map((f) => <span key={f.id} className="block"><a className="inline-flex min-h-11 items-center break-all text-brand hover:underline md:min-h-7" href={`/api/promotion-file/${f.id}`} download={f.name}>{f.name}</a>
    <span className="text-small text-muted-foreground"> · {[size(f.size), f.state && STATE[f.state], f.error].filter(Boolean).join(' · ')}</span></span>)}</>;
}
