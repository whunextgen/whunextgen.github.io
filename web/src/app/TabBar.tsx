// 手机标签栏（改版 12-16，iOS 26 HIG）：浮动的玻璃条，按角色给 4 个入口，搜索是末端单独的圆钮。去掉了原来中间的「提交」。
// 长按标签栏（或头像菜单「标签栏」）自选入口：从侧栏的几项和「我的」里挑，最多 4 个，存在这台手机上（localStorage）。自选用 kit 的 FormSheet 和 CheckCircle。
// 原来「提交」里的几项回到对象页：支出申请在「财务 › 单据」页首、阶段稿在研究单元主页，也在「研究 › 迭代」，
// 反馈在头像菜单「反馈」（右下角的「遇到问题？」已去掉）。
import { useEffect, useRef, useState } from 'react';
import { Layers, Target } from 'lucide-react';
import { cn } from '@/lib/utils';
import { t } from '../i18n';
import type { Side, SideItem, SideKey } from '../nav';
import { SIDE_ICON, type MineItem } from './Sidebar';
import { TABS_EDIT, useSearch } from './Toolbar';
import { Button, CheckCircle, FormSheet } from '@/native/kit';
import { SearchIcon } from '@/native/icons';

export interface Tab { id: string; href: string; label: string; icon: React.ComponentType<{ className?: string }> }
const KEY = { front: 'zz-tabs', back: 'zz-tabs-back' } as const;   // 科研、后台各记各的
export const TABS_MAX = 4;

// 默认四项：科研人人是首页、智能体、研究、会议；后台是决定、研究、人事、财务里本人有的几项，不够的用设置补
export function defaultTabs(side: Side, items: SideItem[]): SideKey[] {
  const order: SideKey[] = side === 'back' ? ['decide', 'research', 'people', 'finance', 'settings'] : ['home', 'agent', 'research', 'meet'];
  return order.filter((k) => items.some((x) => x.key === k)).slice(0, TABS_MAX);
}
const read = (side: Side): string[] | null => {
  try { const v = JSON.parse(localStorage.getItem(KEY[side]) ?? 'null'); return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.slice(0, TABS_MAX) : null; } catch { return null; }
};
const write = (side: Side, ids: string[] | null) => { try { if (ids) localStorage.setItem(KEY[side], JSON.stringify(ids)); else localStorage.removeItem(KEY[side]); } catch { /* 无痕模式 */ } };

export function TabBar({ side, items, mine, active }: { side: Side; items: SideItem[]; mine: MineItem[]; active: string | null }) {
  const [, setSearch] = useSearch();
  // 可选的入口：侧栏的几项（id 是 key），「我的」里的课题和研究单元（id 是地址）
  const all: Tab[] = [
    ...items.map((it) => ({ id: it.key, href: it.href, label: it.label, icon: SIDE_ICON[it.key] })),
    ...mine.map((m) => ({ id: m.href, href: m.href, label: m.label, icon: m.kind === 'topic' ? Layers : Target })),
  ];
  const [saved, setSaved] = useState<string[] | null>(() => read(side));
  // 自选里有现在没有的入口（原来的「成果」「财务」「人员」），用默认的
  const ids = (saved?.every((id) => all.some((a) => a.id === id)) ? saved : defaultTabs(side, items)).slice(0, TABS_MAX);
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
      <nav data-tabbar="" aria-label={t('标签栏')} onPointerDown={down} onPointerUp={up} onPointerLeave={up} onPointerCancel={up}
        onContextMenu={(e) => { e.preventDefault(); setEditing(true); }}
        className="glass flex h-16 min-w-0 flex-1 items-stretch rounded-full p-1 select-none [-webkit-touch-callout:none]">
        {tabs.map((tb) => {
          const on = active === tb.id;
          const Icon = tb.icon;
          return (
            <a key={tb.id} href={tb.href} aria-current={on ? 'page' : undefined} draggable={false}
              onClick={(e) => { if (pressed.current) { e.preventDefault(); pressed.current = false; } }}
              className={cn('flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full text-small font-medium text-foreground', on && 'bg-fill-2 text-brand')}>
              <Icon className="size-5" />
              <span className="max-w-full truncate px-1">{tb.label}</span>
            </a>
          );
        })}
      </nav>
      <Button kind="quiet" size="icon" aria-label={t('搜索')} onClick={() => setSearch(true)} className="glass size-16 rounded-full max-md:size-16">
        <SearchIcon className="size-5" />
      </Button>
    </div>
    <TabsEditor open={editing} onClose={() => setEditing(false)} all={all} ids={ids} onSave={(next) => { const d = defaultTabs(side, items); const same = next.length === d.length && next.every((x, i) => x === d[i]); write(side, same ? null : next); setSaved(same ? null : next); }} />
  </>;
}

// 自选标签：放在标签栏的（最多 4 个，按点选的先后）和其他的两组；带抓手的表单，左取消、右完成
function TabsEditor({ open, onClose, all, ids, onSave }: { open: boolean; onClose: () => void; all: Tab[]; ids: string[]; onSave: (ids: string[]) => void }) {
  const [pick, setPick] = useState(ids);
  useEffect(() => { if (open) setPick(ids); }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= TABS_MAX ? p : [...p, id]));
  const row = (tb: Tab) => {
    const on = pick.includes(tb.id);
    return (
      <li key={tb.id} className="flex min-h-11 items-center gap-3 px-4">
        <CheckCircle checked={on} label={tb.label} disabled={!on && pick.length >= TABS_MAX} onChange={() => toggle(tb.id)} />
        <span className={cn('min-w-0 flex-1 truncate', !on && pick.length >= TABS_MAX && 'text-muted-foreground')}>{tb.label}</span>
      </li>
    );
  };
  const picked = pick.map((id) => all.find((a) => a.id === id)!).filter(Boolean);
  const rest = all.filter((a) => !pick.includes(a.id));
  return (
    <FormSheet open={open} onClose={onClose} title={t('标签栏')} detent="full" onDone={() => { onSave(pick); onClose(); }} doneDisabled={pick.length === 0}>
      <h3 className="mx-4 mt-2 mb-2 text-sub text-muted-foreground">{t('放在标签栏 · 最多 {n} 个', { n: TABS_MAX })}</h3>
      <ul className="divide-y divide-sep overflow-hidden rounded-xl bg-card ring-1 ring-sep">{picked.map(row)}</ul>
      {rest.length > 0 && <>
        <h3 className="mx-4 mt-6 mb-2 text-sub text-muted-foreground">{t('其他')}</h3>
        <ul className="divide-y divide-sep overflow-hidden rounded-xl bg-card ring-1 ring-sep">{rest.map(row)}</ul>
      </>}
      <p className="mx-4 mt-2 text-small text-muted-foreground">{t('没放进来的，从搜索或首页进。')}</p>
    </FormSheet>
  );
}
