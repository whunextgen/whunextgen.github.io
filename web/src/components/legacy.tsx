// 旧页面的容器：里面的内容按改版前的样式显示（styles.css 只在 [data-legacy] 里生效，Tailwind 的重置样式不进来，见 scripts/legacy-css.mjs）。
// className 加在里面一层上（旧样式的选择器都写成「[data-legacy] 的后代」）
import type { ReactNode } from 'react';

export function Legacy({ children, className }: { children: ReactNode; className?: string }) {
  return <div data-legacy="">{className ? <div className={className}>{children}</div> : children}</div>;
}

// 旧组件挂到 body 上的弹层（createPortal）也要在 [data-legacy] 里，才有旧样式
let root: HTMLElement | null = null;
export function legacyPortalRoot(): HTMLElement {
  if (root && root.isConnected) return root;
  root = document.createElement('div');
  root.setAttribute('data-legacy', '');
  root.id = 'legacy-portal';
  document.body.appendChild(root);
  return root;
}
