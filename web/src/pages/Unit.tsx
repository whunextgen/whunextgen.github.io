import { useEffect } from 'react';
import { useViews, type Me, type ResearchUnit } from '../api';
import { Loading } from '../ui';
import { unitHref, type UnitTab } from '../unitBasics';
import { t } from '../i18n';
import { researchHref } from '../nav';
import { go as navTo } from '../bridge';

// 研究单元主页（#/unit/<编号>/<标签>）。课题管钱（预算行只在课题上），研究单元管迭代：稿子、币、资源。
// 本页不显示课题的预算、上限、调剂，只留一栏只读的「用了课题多少元」；设备是课题出资的，列出注明在本单元用的（0302）。各节都取现有视图，数据可见性照各视图的规则。
const TABS: [UnitTab, string][] = [['now', t('本期')], ['history', t('迭代历史')], ['outcome', t('里程碑与成果')], ['roster', t('成员')], ['resource', t('资源与代币')]];

// #/unit/mine[/<标签>]：本人的研究单元。按本人在做的研究单元（负责人或名单里的人、进行中）：
// 一个的直接进它的主页（标签照带）；多个的到研究目录「我参与的」；一个也没有的到研究纵览
export function UnitMine({ me: _me, tab }: { me: Me; tab: string }) {
  const { data, error } = useViews<{ units: ResearchUnit[] }>({ units: ['research_unit', { mine: 'true' }] });
  const mine = data ? data.units.filter((u) => u.mine && u.unit_status === 'active') : null;
  const to = !mine ? null : mine.length === 1 ? unitHref(mine[0].id, tab === 'biweekly' ? 'history' : TABS.some(([k]) => k === tab) ? tab as UnitTab : undefined)
    : mine.length > 1 ? researchHref('dir', 'mine') : '#/s-research';
  useEffect(() => { if (to) navTo(to, true); }, [to]);
  return <Loading error={error} />;
}
