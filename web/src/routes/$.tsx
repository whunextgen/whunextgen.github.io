// 其余地址：由 native/registry.tsx 按地址选页，每页用到才载入
import { createFileRoute } from '@tanstack/react-router';
import { useRoute, useShell } from '../app/Shell';
import { nativePage } from '../native/registry';

function CatchAll() { return nativePage(useRoute(), useShell()); }

export const Route = createFileRoute('/$')({ component: CatchAll });
