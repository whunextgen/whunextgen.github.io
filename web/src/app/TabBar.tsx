// 手机标签栏（改版 12-16，iOS 26 HIG）：浮动的玻璃条，按角色给 4 个入口，搜索是末端单独的圆钮。去掉了原来中间的「提交」。
// 长按标签栏（或头像菜单「标签栏」）自选入口：从侧栏六项和「我的」里挑，最多 4 个，存在这台手机上（localStorage）。
// 原来「提交」里的几项回到对象页：支出申请在「财务 › 单据」页首、双周表和阶段稿在研究单元主页、阶段稿也在「研究 › 迭代」，
// 首页「本期」里要填的双周表直接从卡片打开；反馈在头像菜单「反馈」（右下角的「遇到问题？」已去掉）。
import { useEffect, useRef, useState } from 'react';
import { Check, Layers, Search, Target } from 'lucide-react';
import { cn } from 'cn';
import { t } from '../i18n';
import type { SideItem, SideKey } from '../nav';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SIDE_ICON, type MineItem } from './Sidebar';
import { TABS_EDIT, useSearch } from './Toolbar';

export interface Tab { id: string; href: string; label: string; icon: React.ComponentType<{ className?: string }> }
const KEY = 'zz-tabs';
export const TABS_MAX = 4;

// 按角色的默认四项：财务岗（看得到经费卡）首页、研究、会议、财务；看得到人员档案或办人事的：首页、研究、会议、人员；其他人：首页、研究、成果、会议
export function defaultTabs(role: { finance: boolean; people: boolean }): SideKey[] {
  if (role.finance) return ['home', 'research', 'meet', 'finance'];
  if (role.people) return ['home', 'research', 'meet', 'people'];
  return ['home', 'research', 'outcome', 'meet'];
}
const read = (): string[] | null => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.slice(0, TABS_MAX) : null; } catch { return null; }
};
const write = (ids: string[] | null) => { try { if (ids) localStorage.setItem(KEY, JSON.stringify(ids)); else localStorage.removeItem(KEY); } catch { /* 无痕模式 */ } };

export function TabBar({ items, mine, active, role }: { items: SideItem[]; mine: MineItem[]; active: string | null; role: { finance: boolean; people: boolean } }) {
  const [, setSearch] = useSearch();
  // 可选的入口：侧栏六项（id 是 key），「我的」里的课题和研究单元（id 是地址）
  const all: Tab[] = [
    ...items.map((it) => ({ id: it.key, href: it.href, label: it.label, icon: SIDE_ICON[it.key] })),
    ...mine.map((m) => ({ id: m.href, href: m.href, label: m.label, icon: m.kind === 'topic' ? Layers : Target })),
  ];
  const [saved, setSaved] = useState<string[] | null>(read);
  const ids = (saved ?? defaultTabs(role)).filter((id) => all.some((a) => a.id === id)).slice(0, TABS_MAX);
  const tabs = ids.map((id) => all.find((a) => a.id === id)!);
  const [editing, setEditing] = useState(false);
  useEffect(() => { const f = () => setEditing(true); addEventListener(TABS_EDIT, f); return () => removeEventListener(TABS_EDIT, f); }, []);
  // 长按 0.5 秒打开自选；长按之后松手不跳转
  const timer = useRef<number | undefined>(undefined);
  const pressed = useRef(false);
  const down = () => { pressed.current = false; timer.current = window.setTimeout(() => { pressed.current = true; navigator.vibrate?.(10); setEditing(true); }, 500); };
  const up = () => window.clearTimeout(timer.current);
  return <>
    <div className="fixed inset-x-0 bottom-0 z-30 flex items-end gap-3 px-4 pb-[max(12px,env(safe-area-inset-bottom))] md:hidden">
      <nav aria-label={t('标签栏')} onPointerDown={down} onPointerUp={up} onPointerLeave={up} onPointerCancel={up}
        onContextMenu={(e) => { e.preventDefault(); setEditing(true); }}
        className="glass flex h-[62px] min-w-0 flex-1 items-stretch rounded-full p-1 select-none [-webkit-touch-callout:none]">
        {tabs.map((tb) => {
          const on = active === tb.id;
          const Icon = tb.icon;
          return (
            <a key={tb.id} href={tb.href} aria-current={on ? 'page' : undefined} draggable={false}
              onClick={(e) => { if (pressed.current) { e.preventDefault(); pressed.current = false; } }}
              className={cn('flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-medium text-foreground', on && 'bg-[var(--zz-fill-2)] text-brand')}>
              <Icon className="size-[22px]" />
              <span className="max-w-full truncate px-1">{tb.label}</span>
            </a>
          );
        })}
      </nav>
      <Button variant="ghost" aria-label={t('搜索')} onClick={() => setSearch(true)} className="glass size-[62px] shrink-0 rounded-full text-foreground">
        <Search className="size-[22px]" />
      </Button>
    </div>
    <TabsEditor open={editing} onClose={() => setEditing(false)} all={all} ids={ids} onSave={(next) => { const d = defaultTabs(role); const same = next.length === d.length && next.every((x, i) => x === d[i]); write(same ? null : next); setSaved(same ? null : next); }} />
  </>;
}

// 自选标签：放在标签栏的（最多 4 个，按点选的先后）和其他的两组；左上取消、右上完成
function TabsEditor({ open, onClose, all, ids, onSave }: { open: boolean; onClose: () => void; all: Tab[]; ids: string[]; onSave: (ids: string[]) => void }) {
  const [pick, setPick] = useState(ids);
  useEffect(() => { if (open) setPick(ids); }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= TABS_MAX ? p : [...p, id]));
  const row = (tb: Tab) => {
    const on = pick.includes(tb.id);
    const full = !on && pick.length >= TABS_MAX;
    return (
      <li key={tb.id}>
        <button type="button" role="checkbox" aria-checked={on} disabled={full} onClick={() => toggle(tb.id)}
          className="flex min-h-11 w-full items-center gap-3 px-4 text-left text-body disabled:opacity-40">
          <span className={cn('flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--zz-label-3)]', on && 'border-brand bg-brand text-white')}>{on && <Check className="size-3.5" strokeWidth={3} />}</span>
          <span className="min-w-0 flex-1 truncate">{tb.label}</span>
        </button>
      </li>
    );
  };
  const picked = pick.map((id) => all.find((a) => a.id === id)!).filter(Boolean);
  const rest = all.filter((a) => !pick.includes(a.id));
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="bottom" className="max-h-[92dvh] gap-0 rounded-t-[28px] bg-background p-0 [&>button]:hidden">
        <div aria-hidden className="mx-auto mt-2 h-[5px] w-9 rounded-full bg-[var(--zz-label-3)]" />
        <SheetHeader className="grid grid-cols-[auto_1fr_auto] items-center gap-2 px-4 py-2">
          <Button variant="ghost" className="glass h-11 rounded-full px-4" onClick={onClose}>{t('取消')}</Button>
          <SheetTitle className="text-center text-title">{t('标签栏')}</SheetTitle>
          <Button className="h-11 rounded-full px-4" disabled={pick.length === 0} onClick={() => { onSave(pick); onClose(); }}>{t('完成')}</Button>
          <SheetDescription className="sr-only">{t('选出放在标签栏上的入口，最多 4 个')}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          <h3 className="mx-4 mt-3 mb-1.5 text-sub text-muted-foreground">{t('放在标签栏 · 最多 {n} 个', { n: TABS_MAX })}</h3>
          <ul className="divide-y divide-[var(--zz-sep)] overflow-hidden rounded-xl bg-card">{picked.map(row)}</ul>
          {rest.length > 0 && <>
            <h3 className="mx-4 mt-5 mb-1.5 text-sub text-muted-foreground">{t('其他')}</h3>
            <ul className="divide-y divide-[var(--zz-sep)] overflow-hidden rounded-xl bg-card">{rest.map(row)}</ul>
          </>}
          <p className="mx-4 mt-2 text-small text-muted-foreground">{t('没放进来的，从搜索或首页进。默认按岗位给 4 个。')}</p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
