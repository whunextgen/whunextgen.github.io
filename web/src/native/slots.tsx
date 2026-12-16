// 研究单元页「徽章」一段、课题页「概况」里的徽章一组（改版 12-16）：挂上徽章那一块的组件（native/badgePanels.tsx）。
//   研究单元：本单元十枚章，未得的是灰璧加进度，读 api.unit_badge；课题：按中心年度汇总名下研究单元的章和年章，读 api.topic_badge。
import { Group } from './group';
import { TopicBadgeWall, UnitBadges } from './badgePanels';

export function UnitBadgesSlot({ unitId }: { unitId: string }) {
  return <Group data-badges-slot="" className="px-2 py-2"><UnitBadges projectId={unitId} /></Group>;
}

export function TopicBadgesSlot({ topicId }: { topicId: string }) {
  return <Group data-badges-slot="" className="px-3.5 py-1"><TopicBadgeWall topicId={topicId} /></Group>;
}
