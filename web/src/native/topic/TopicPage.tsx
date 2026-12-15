// 课题页（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import type { TopicTab } from '../../nav';
import { Legacy } from '@/components/legacy';
import { TopicPage } from '../../pages/Project';
export function NativeTopic({ me, id, tab, start }: { me: Me; id: string; tab: TopicTab; start: string }) { return <Legacy><TopicPage me={me} id={id} tab={tab} start={start} /></Legacy>; }
