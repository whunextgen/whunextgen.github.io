// 研究单元主页（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import { Legacy } from '@/components/legacy';
import { UnitMine, UnitPage } from '../../pages/Unit';
export function NativeUnitPage({ me, id, tab }: { me: Me; id: string; tab: string }) { return <Legacy><UnitPage me={me} id={id} tab={tab} /></Legacy>; }
export function NativeUnitMine({ me, tab }: { me: Me; tab: string }) { return <Legacy><UnitMine me={me} tab={tab} /></Legacy>; }
