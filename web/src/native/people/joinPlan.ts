// 录用前填的：来了以后怎么参加（管招聘的填）、编内非编和是不是访问（中心负责人录用时定）。都选填，没填的入职时留空。
// 确认入职时照这些和申请里的资料开第一段学校身份、参与方式和聘期（0728）
import { rpc } from '../../api';
import { t } from '../../i18n';
import type { Field } from '../kit';

export interface JoinPlan { city?: string | null; tz?: string | null; join_mode?: string | null; join_city?: string | null; join_load?: string | null; join_roster?: string | null; join_visiting?: boolean | null }
const MODE: [string, string][] = [['offline', t('线下')], ['online', t('线上')], ['both', t('线上和线下')]];
const LOAD: [string, string][] = [['full', t('全职')], ['part', t('兼职')]];
const ROSTER: [string, string][] = [['on', t('编内')], ['off', t('非编')]];
const VISIT: [string, string][] = [['true', t('是')], ['false', t('不是')]];
const word = (xs: [string, string][], v: unknown) => xs.find(([k]) => k === String(v))?.[1];

export const joinFields = (c?: JoinPlan): Field[] => [
  { name: 'join_mode', label: t('来了以后线上还是线下'), options: MODE, value: c?.join_mode ?? '', required: false },
  { name: 'join_load', label: t('全职还是兼职'), options: LOAD, value: c?.join_load ?? '', required: false },
  { name: 'join_city', label: t('来了以后常驻的城市'), value: c?.join_city ?? '', required: false }];
export const termFields = (c?: JoinPlan): Field[] => [
  { name: 'join_roster', label: t('编内还是非编'), options: ROSTER, value: c?.join_roster ?? '', required: false },
  { name: 'join_visiting', label: t('是不是访问'), options: VISIT, value: c?.join_visiting == null ? '' : String(c.join_visiting), required: false }];
export const planText = (c: JoinPlan) => [word(MODE, c.join_mode), word(LOAD, c.join_load), c.join_city].filter(Boolean).join(' · ');
export const termText = (c: JoinPlan) => [word(ROSTER, c.join_roster), c.join_visiting && t('访问')].filter(Boolean).join(' · ');
// 只传表单里有的几项；一项也没填、原来也没有的不调
export const fillJoin = (id: string, v: Record<string, string>): Promise<unknown> => {
  const f = Object.fromEntries(Object.entries(v).filter(([k]) => k === 'city' || k.startsWith('join_')));
  return Object.values(f).some(Boolean) ? rpc('candidate_fill', { id, fields: f }) : Promise.resolve();
};
