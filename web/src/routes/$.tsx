// 兜底：原生页面以外的地址都到旧页面的选页规则（main.tsx LegacyPage），每页用到才载入
import { createFileRoute } from '@tanstack/react-router';
import { LegacyPage } from '../main';
import { useRoute, useShell } from '../app/Shell';

function Legacy() {
  return <LegacyPage route={useRoute()} shell={useShell()} />;
}

export const Route = createFileRoute('/$')({ component: Legacy });
