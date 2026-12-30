// 投稿（12-30 起只剩这一页；研究单元的成果并进研究单元页「投稿和成果」）：/outcome/arr 各个投稿池和本人的投稿申请，见 ArrPane。
// 旧的 /outcome、/outcome/milestones 转到研究目录或「研究」（nav.ts 的 sideRoute），/outcome/<研究单元>/<编号> 转到研究单元页（main.tsx 的 movedRoute）。
import type { Me } from '../../api';
import { ArrCycleView, ArrOne, PoolPage } from './ArrPane';
import { Page } from '../kit';

export function NativeOutcome({ me, route = '/outcome/arr' }: { me: Me; route?: string }) {
  const [, , , item, pool = ''] = route.split('?')[0].split('/');
  if (item === 'p' && pool) { const name = decodeURIComponent(pool); return <Page wide><PoolPage key={name} me={me} name={name} /></Page>; }
  return <Page wide>{item && item !== 'p' ? <ArrOne key={item} me={me} id={item} /> : <ArrCycleView me={me} />}</Page>;
}
