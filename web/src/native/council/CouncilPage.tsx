// 中心 › 联席会议（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import { Legacy } from '@/components/legacy';
import { CouncilPage } from '../../council';
export function NativeCouncil({ me }: { me: Me }) { return <Legacy><CouncilPage me={me} /></Legacy>; }
