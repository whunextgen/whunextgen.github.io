// 课题页「概况」里的徽章一组（改版 12-16）：按中心年度汇总名下研究单元的章和年章，读 api.topic_badge（native/badgePanels.tsx）。
// 研究单元页的「徽章」一段 12-23 撤掉，本人的在「我的」页「随单元」。
import { Group } from './group';
import { TopicBadgeWall } from './badgePanels';

export function TopicBadgesSlot({ topicId }: { topicId: string }) {
  return <Group data-badges-slot="" className="px-3.5 py-1"><TopicBadgeWall topicId={topicId} /></Group>;
}
