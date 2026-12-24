// 侧栏（改版 12-16）：浮在窗口里的玻璃层。一级六项（首页、研究、成果、会议、人员、财务），当前所在的一项展开二级；
// 财务岗（看得到经费卡的人）的财务一项常开。下面是「我的」：本人负责的课题、参与的研究单元。最多两级，按权限显示（nav.ts sideNav）。
// 宽屏常开；iPad 宽度（768–1099）默认收起，工具栏左端的按钮或 ⌘B 展开；手机上从左侧滑出。
import { useEffect, type ComponentType } from 'react';
import { Award, Bot, Coins, FlaskConical, Home, Layers, Target, UsersRound, UserRound } from 'lucide-react';
import { cn } from 'cn';
import { t } from '../i18n';
import type { SideItem, SideKey } from '../nav';
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, useSidebar } from '@/components/ui/sidebar';

export const SIDE_ICON: Record<SideKey, ComponentType<{ className?: string }>> = {
  home: Home, agent: Bot, research: FlaskConical, outcome: Award, meet: UsersRound, people: UserRound, finance: Coins,
};
// 「我的」里的一项：课题或研究单元
export interface MineItem { href: string; label: string; kind: 'topic' | 'unit' }

export function AppSidebar({ items, owner, mine, mineOn, siteName, pageKey, financeOpen, mark }: {
  items: SideItem[]; owner: { top: SideKey | null; child: string | null }; mine: MineItem[]; mineOn: string | null;
  siteName: string | null; pageKey: string; financeOpen: boolean; mark: React.ReactNode;
}) {
  const { setOpenMobile } = useSidebar();
  useEffect(() => { setOpenMobile(false); }, [pageKey, setOpenMobile]);
  const top = mineOn ? null : owner.top;
  return (
    <Sidebar variant="floating" className="zz-side">
      <SidebarHeader className="px-3 pt-3.5 pb-1">
        <a href="/" className="flex items-center gap-2 rounded-md px-1 text-[15px] font-bold">
          <span className="flex size-[26px] shrink-0 items-center justify-center rounded-[7px] bg-brand text-white">{mark}</span>
          <span className="truncate">{siteName && siteName !== '正则' ? siteName : t('正则')}</span>
        </a>
      </SidebarHeader>
      <SidebarContent className="gap-0 px-1">
        <nav aria-label={t('导航')}>
          <SidebarGroup className="py-1">
            <SidebarMenu className="gap-0.5">
              {items.map((it) => {
                const Icon = SIDE_ICON[it.key];
                const on = top === it.key;
                const open = (on || (it.key === 'finance' && financeOpen)) && it.children.length > 0;
                const self = on && !owner.child;
                return (
                  <SidebarMenuItem key={it.key}>
                    <SidebarMenuButton asChild isActive={self || (on && !open)} className="zz-side-btn">
                      <a href={it.href} aria-current={self ? 'page' : undefined}><Icon className={cn('text-muted-foreground', on && 'text-brand')} />{it.label}</a>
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
              <SidebarGroupLabel className="h-7 text-small font-semibold text-[var(--zz-label-3)]">{t('我的')}</SidebarGroupLabel>
              <SidebarMenu className="gap-0.5">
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
