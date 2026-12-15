// 首页任务面板（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import { Legacy } from '@/components/legacy';
import { MyHome } from '../../pages/MyHome';
export function HomePage({ me, canUse }: { me: Me; canUse: boolean }) { return <Legacy><MyHome me={me} canUse={canUse} /></Legacy>; }
