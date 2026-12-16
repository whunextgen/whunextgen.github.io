// 徽章的占位（改版 12-16）：研究单元页「徽章」一段、课题页「概况」里的徽章一组，先只显示「即将上线」。
// 徽章组件由徽章那一块（native/badges.tsx）提供，合并后把这里换成它；接口先按对象编号留好。
import { Award } from 'lucide-react';
import { t } from '../i18n';
import { Group } from './group';

function ComingSoon({ what }: { what: string }) {
  return (
    <Group data-badges-slot="" className="flex flex-col items-center gap-2 px-6 py-8 text-center">
      <span aria-hidden className="flex size-11 items-center justify-center rounded-full bg-[var(--zz-fill)] text-muted-foreground"><Award className="size-5" /></span>
      <b className="text-body font-semibold">{t('即将上线')}</b>
      <p className="max-w-sm text-sub text-muted-foreground">{what}</p>
    </Group>
  );
}

export function UnitBadgesSlot({ unitId }: { unitId: string }) {
  void unitId;
  return <ComingSoon what={t('这个研究单元得到的徽章会列在这里。')} />;
}

export function TopicBadgesSlot({ topicId }: { topicId: string }) {
  void topicId;
  return <ComingSoon what={t('这个课题下各研究单元得到的徽章会汇总在这里。')} />;
}
