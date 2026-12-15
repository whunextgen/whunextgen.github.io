// 我的 › 账号（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import { Legacy } from '@/components/legacy';
import { AccountPage } from '../../pages/MyAccount';
export function NativeAccount({ me }: { me: Me }) { return <Legacy><AccountPage me={me} /></Legacy>; }
