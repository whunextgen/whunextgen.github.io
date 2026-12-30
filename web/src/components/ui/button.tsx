// 全站唯一的按钮。kind 说明它是干什么的，高度、字号、内边距由它自己定，页面不再写。
// 手机上一律不小于 44px；放进工具栏（app/Toolbar.tsx）里自动变成胶囊
import type { ComponentProps, ReactNode } from 'react';
import { Slot } from 'radix-ui';
import { cn } from '@/lib/utils';

// primary 主操作（朱红，一屏一个）；normal 一般；quiet 没有底色，只在工具栏和弹层里；danger 样子与 normal 相同，点了必须先确认（红色不表示危险）；
// link 行文里的文字按钮；bare 只有点按和焦点，样子由里面的内容决定（表格里能改的格子、整块可点的内容）
export type ButtonKind = 'primary' | 'normal' | 'quiet' | 'danger' | 'link' | 'bare';
export type ButtonSize = 'md' | 'sm' | 'icon';

const BASE = "inline-flex shrink-0 items-center justify-center gap-2 border-0 text-sub font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";
const NORMAL = 'rounded-lg bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]';
const KIND: Record<ButtonKind, string> = {
  primary: 'rounded-lg bg-primary text-primary-foreground hover:bg-primary/80',
  normal: NORMAL,
  danger: NORMAL,
  quiet: 'rounded-lg text-foreground hover:bg-fill aria-expanded:bg-fill',
  link: 'relative rounded-sm text-brand underline-offset-4 hover:underline max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3',
  bare: 'justify-start rounded-lg text-left font-normal whitespace-normal text-inherit [font-size:inherit] select-auto',
};
const SIZE: Record<ButtonSize, string> = { md: 'h-8 px-3 max-md:h-11 max-md:px-4', sm: 'h-7 px-3 max-md:h-11', icon: 'size-8 max-md:size-11' };

export interface ButtonLook { kind?: ButtonKind; size?: ButtonSize; main?: boolean }
export const buttonClass = ({ kind, size = 'md', main }: ButtonLook = {}, className?: string) => {
  const k = kind ?? (main ? 'primary' : 'normal');
  return cn(BASE, KIND[k], k !== 'link' && k !== 'bare' && SIZE[size], main && 'rounded-full px-4', className);
};

// main：这一屏的主操作，⌘↩ 点的就是它。href：去别的页面的写成链接，站外的开新窗口，站内要开新窗口的写 target
export type ButtonProps = Omit<ComponentProps<'button'>, 'children'> & ButtonLook & { children?: ReactNode; href?: string; download?: string | boolean; target?: '_blank'; asChild?: boolean };
export function Button({ kind, size, main, href, download, target, asChild, className, type = 'button', disabled, ...props }: ButtonProps) {
  const shared = { 'data-slot': 'button', 'data-kind': kind ?? (main ? 'primary' : 'normal'), ...(main ? { 'data-primary-action': '' } : {}), className: buttonClass({ kind, size, main }, className) };
  if (href != null && !disabled) return <a {...(props as object)} {...shared} href={href} download={download} {...(target || /^https?:/.test(href) ? { target: '_blank', rel: 'noreferrer' } : {})} />;
  const Comp = asChild ? Slot.Root : 'button';
  return <Comp type={asChild ? undefined : type} disabled={disabled} {...props} {...shared} />;
}
