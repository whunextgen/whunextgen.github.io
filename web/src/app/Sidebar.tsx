// 侧栏（改版 12-16，1.20.35 起分科研、后台两份）：浮在窗口里的玻璃层，二级一直展开。只有「决定」带数。
// 科研一边下面是「我的」：本人负责的课题、参与的研究单元。最多两级，按权限显示（nav.ts sideNav）。
// 宽屏常开；iPad 宽度（768–1099）默认收起，工具栏左端的按钮或 ⌘B 展开；手机上从左侧滑出。
import { useEffect, type ComponentType } from 'react';
import { Bot, Coins, FlaskConical, Home, Layers, LayoutDashboard, ReceiptText, Settings, Sparkles, Stamp, Target, UsersRound, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { t } from '../i18n';
import type { SideItem, SideKey } from '../nav';
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, useSidebar } from '@/components/ui/sidebar';

export const SIDE_ICON: Record<SideKey, ComponentType<{ className?: string }>> = {
  home: Home, agent: Bot, research: FlaskConical, meet: UsersRound, docs: ReceiptText, overview: LayoutDashboard, decide: Stamp, people: UserRound, finance: Coins, settings: Settings, year: Sparkles,
};
// 「我的」里的一项：课题或研究单元
export interface MineItem { href: string; label: string; kind: 'topic' | 'unit' }

export function AppSidebar({ items, owner, mine, mineOn, home, count, siteName, pageKey, mark }: {
  items: SideItem[]; owner: { top: SideKey | null; child: string | null }; mine: MineItem[]; mineOn: string | null;
  home: string; count: Partial<Record<SideKey, number>>; siteName: string | null; pageKey: string; mark: React.ReactNode;
}) {
  const { setOpenMobile } = useSidebar();
  useEffect(() => { setOpenMobile(false); }, [pageKey, setOpenMobile]);
  const top = mineOn ? null : owner.top;
  return (
    <Sidebar variant="floating" className="zz-side">
      <SidebarHeader className="px-3 pt-4 pb-1">
        <a href={home} className="flex items-center gap-2 rounded-md px-1 text-body font-bold">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-brand text-white">{mark}</span>
          <span className="truncate">{siteName && siteName !== '正则' ? siteName : t('正则')}</span>
        </a>
      </SidebarHeader>
      <SidebarContent className="gap-0 px-1">
        <nav aria-label={t('导航')}>
          <SidebarGroup className="py-1">
            <SidebarMenu className="gap-1">
              {items.map((it) => {
                const Icon = SIDE_ICON[it.key];
                const on = top === it.key;
                const open = it.children.length > 0, n = count[it.key] ?? 0;
                const self = on && !owner.child;
                return (
                  <SidebarMenuItem key={it.key}>
                    <SidebarMenuButton asChild isActive={self || (on && !open)} className="zz-side-btn">
                      <a href={it.href} aria-current={self ? 'page' : undefined}><Icon className={cn('text-muted-foreground', on && 'text-brand')} />{it.label}{n > 0 && <span className="ml-auto text-sub text-muted-foreground tabular-nums" aria-label={t('{0} 件', { 0: n })}>{n}</span>}</a>
                    </SidebarMenuButton>
                    {open && (
                      <SidebarMenuSub className="mx-0 border-0 px-0">
                        {it.children.map((c) => {
                          const cur = on && owner.child === c.href;
                          return (
                            <SidebarMenuSubItem key={c.href}>
                              <SidebarMenuSubButton asChild isActive={cur} className="zz-side-btn pl-8">
                                <a href={c.href} aria-current={cur ? 'page' : undefined}>{c.label}</a>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          );
                        })}
                      </SidebarMenuSub>
                    )}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
          {mine.length > 0 && (
            <SidebarGroup className="py-1">
              <SidebarGroupLabel className="h-7 text-small font-semibold text-label-3">{t('我的')}</SidebarGroupLabel>
              <SidebarMenu className="gap-1">
                {mine.map((m) => {
                  const cur = mineOn === m.href;
                  const Icon = m.kind === 'topic' ? Layers : Target;
                  return (
                    <SidebarMenuItem key={m.href}>
                      <SidebarMenuButton asChild isActive={cur} className="zz-side-btn" tooltip={m.label}>
                        <a href={m.href} aria-current={cur ? 'page' : undefined}><Icon className={cn('text-muted-foreground', cur && 'text-brand')} /><span className="truncate">{m.label}</span></a>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroup>
          )}
        </nav>
      </SidebarContent>
    </Sidebar>
  );
}
