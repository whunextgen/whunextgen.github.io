// 我的（原生页面，改版 12-16）：网页上是一页；手机上从头像菜单弹出表单（MineSheet），同一份内容
import { createFileRoute } from '@tanstack/react-router';
import { MinePage } from '../native/mine/MinePage';
import { useShell } from '../app/Shell';

function MineRoute() {
  return <MinePage me={useShell().me} />;
}

export const Route = createFileRoute('/mine')({ component: MineRoute });
