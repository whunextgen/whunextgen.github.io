// 财务 › 支出（支出申请、备用金、报销咨询）与单笔申请页（原生页面，待改写）：暂时沿用旧组件
import type { Me } from '../../api';
import { Legacy } from '@/components/legacy';
import { Requests } from '../../pages/Requests';
import { RequestPage } from '../../pages/Request';
import { PettyPage } from '../../pages/Petty';
import { Ask } from '../../pages/Ask';
export function NativeRequests({ me, start }: { me: Me; start: string }) { return <Legacy className="in-tab"><Requests me={me} start={start} /></Legacy>; }
export function NativeRequest({ me, id }: { me: Me; id: string }) { return <Legacy><RequestPage me={me} id={id} /></Legacy>; }
export function NativePetty({ me, only }: { me: Me; only?: string }) { return <Legacy className={only ? undefined : 'in-tab'}><PettyPage me={me} only={only} /></Legacy>; }
export function NativeAsk({ me }: { me: Me }) { return <Legacy className="in-tab"><Ask me={me} /></Legacy>; }
