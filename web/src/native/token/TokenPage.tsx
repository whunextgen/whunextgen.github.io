// 财务 › 代币（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import { Legacy } from '@/components/legacy';
import { TokenSystem } from '../../token';
export function NativeToken({ me }: { me: Me }) { return <Legacy><TokenSystem me={me} /></Legacy>; }
