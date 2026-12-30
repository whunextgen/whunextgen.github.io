import { type UnitStatus } from './api';
import { t } from './i18n';

// 研究单元的基本项（0300）：状态、绑定的 Aldine 项目（0370：一个研究单元绑一个，负责人设定）、代码仓库、目标会议。在研究单元主页页首；在招募的开关在「名单与招募」。
// 状态由待批、停用算出：申请中、进行中、已结束；投稿、录用不是状态。
export const UNIT_STATUS: Record<UnitStatus, string> = { applying: t('申请中'), active: t('进行中'), ended: t('已结束') };
// 研究单元主页的地址（Unit.tsx）；tab 为本期、迭代历史、里程碑与成果、成员、资源与代币之一
// badges：改版（12-16）研究单元页的「徽章」一段；roster 在改版后的页面里落到「概况」的名单一节
export type UnitTab = 'now' | 'history' | 'outcome' | 'roster' | 'resource' | 'badges' | 'basics';
// item：这一项里的下一层（一篇稿件、一轮投稿……），见 native/unit
export const unitHref = (id: string, tab?: UnitTab, item?: string) => `#/unit/${id}${tab && tab !== 'now' ? `/${tab}${item ? `/${item}` : ''}` : ''}`;
