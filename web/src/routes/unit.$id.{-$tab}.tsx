// 研究单元主页（原生页面）：/unit/<编号>[/<标签>]；编号写 mine 的换成本人的研究单元（见 UnitMine）
import { createFileRoute } from '@tanstack/react-router';
import { UnitMine, UnitPage } from '../pages/Unit';
import { LegacyPage } from '../main';
import { useRoute, useShell } from '../app/Shell';

function UnitRoute() {
  const { id, tab } = Route.useParams();
  const s = useShell(), route = useRoute();
  if (id === 'mine') return <UnitMine me={s.me} tab={tab ?? ''} />;
  if (!/^[0-9a-f-]{36}$/.test(id) || (tab && !/^[a-z]+$/.test(tab))) return <LegacyPage route={route} shell={s} />;
  return <UnitPage me={s.me} id={id} tab={tab ?? 'now'} />;
}

export const Route = createFileRoute('/unit/$id/{-$tab}')({ component: UnitRoute });
