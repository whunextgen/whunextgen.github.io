// 研究 › 研究目录（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import type { ResearchTab } from '../../nav';
import { Legacy } from '@/components/legacy';
import { ResearchDir } from '../../pages/Research';
export function NativeResearch({ me, tab, arg }: { me: Me; tab: ResearchTab; arg: string }) { return <Legacy><ResearchDir me={me} tab={tab} arg={arg} /></Legacy>; }
