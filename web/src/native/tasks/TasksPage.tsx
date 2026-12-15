// 中心 › 任务（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import { Legacy } from '@/components/legacy';
import { Tasks } from '../../pages/Tasks';
export function NativeTasks({ me, only }: { me: Me; only?: string }) { return <Legacy className="in-tab"><Tasks me={me} only={only} /></Legacy>; }
