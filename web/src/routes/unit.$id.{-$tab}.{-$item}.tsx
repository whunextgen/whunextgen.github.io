// 研究单元主页（原生页面）：/unit/<编号>[/<标签>[/<这一项里的下一层>]]；编号写 mine 的换成本人的研究单元（见 NativeUnitMine）
import { createFileRoute } from '@tanstack/react-router';
import { NativeUnitMine, NativeUnitPage } from '../native/unit/UnitPage';
import { LegacyPage } from '../main';
import { Legacy } from '../components/legacy';
import { useRoute, useShell } from '../app/Shell';

function UnitRoute() {
  const { id, tab, item } = Route.useParams();
  const s = useShell(), route = useRoute();
  if (id === 'mine') return <NativeUnitMine me={s.me} tab={tab ?? ''} />;
  if (!/^[0-9a-f-]{36}$/.test(id) || (tab && !/^[a-z]+$/.test(tab)) || (item && !/^[a-z0-9-]+$/.test(item))) return <Legacy><LegacyPage route={route} shell={s} /></Legacy>;
  return <NativeUnitPage me={s.me} id={id} tab={tab ?? 'now'} item={item} />;
}

export const Route = createFileRoute('/unit/$id/{-$tab}/{-$item}')({ component: UnitRoute });
