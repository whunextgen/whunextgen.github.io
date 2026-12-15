// 首页：任务面板（原生页面）
import { createFileRoute } from '@tanstack/react-router';
import { MyHome } from '../pages/MyHome';
import { useShell } from '../app/Shell';
import { navSees } from '../nav';

function HomeRoute() {
  const s = useShell();
  const { canUse } = navSees({ ...s.me, can_notice: s.canNotice, finmeet: s.finmeet }, s.inTopic);
  return <MyHome me={s.me} canUse={canUse} />;
}

export const Route = createFileRoute('/')({ component: HomeRoute });
