// 研讨会（原生页面，待改写）：暂时沿用旧组件
import { Legacy } from '@/components/legacy';
import { SeminarPage } from '../../objects';
export function NativeSeminar({ code }: { code: string }) { return <Legacy><SeminarPage code={code} /></Legacy>; }
