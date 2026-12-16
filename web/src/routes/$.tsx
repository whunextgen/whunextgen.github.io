// 兜底：已改写成原生页面的地址用原生页面（native/registry.tsx）；其余按原来的选页规则放旧页面（main.tsx LegacyPage），
// 旧页面放在 Legacy 容器里，按改版前的样式显示。每页用到才载入
import { createFileRoute } from '@tanstack/react-router';
import { LegacyPage } from '../main';
import { useRoute, useShell } from '../app/Shell';
import { Legacy } from '../components/legacy';
import { nativePage } from '../native/registry';

function CatchAll() {
  const route = useRoute(), shell = useShell();
  return nativePage(route, shell) ?? <Legacy><LegacyPage route={route} shell={shell} /></Legacy>;
}

export const Route = createFileRoute('/$')({ component: CatchAll });
