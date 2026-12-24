// 我的（原生页面）：/mine[/<一项>[/<这一项里的下一层>]]，手机和网页同一份内容
import { createFileRoute } from '@tanstack/react-router';
import { NativeMine } from '../native/mine/MinePage';
import { useShell } from '../app/Shell';

function MineRoute() {
  const { tab, item } = Route.useParams();
  return <NativeMine me={useShell().me} tab={tab} item={item} />;
}

export const Route = createFileRoute('/mine/{-$tab}/{-$item}')({ component: MineRoute });
