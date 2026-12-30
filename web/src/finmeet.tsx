import { rpc, type PeoplePick } from './api';
import type { Act } from './pages/Caps';
import { bjAt } from './schedule';
import { t } from './i18n';

// 财务人事会议（0324）：中心负责人、财务岗、秘书岗每周一次。议程四部分由正则按数据生成：
// 一、上次分工的执行情况；二、财务；三、人事；四、决策与分工（自动列入的、会前提交的、本次分工）。
// 交办事项会上或会后由秘书岗或中心负责人记录，负责人在「任务」里看到并更新进度。时间一律按北京时间。
export interface Line { line: string; kind?: string; task_id?: string; state?: string }
export interface FinParts { window: string; review: Line[]; finance: Line[]; hr: Line[]; decide: Line[] }
export interface FinSession { id: string; held_on: string; starts_at: string | null; minutes: number; status: 'scheduled' | 'open' | 'done' | 'cancelled' | 'missed'; event_id: string | null;
  meet_url: string | null; note: string | null; submit_until: string | null; can_submit: boolean; can_record: boolean; can_run: boolean; notice_sent: boolean; agenda_parts: FinParts | null }
export interface FinItem { id: string; session_id: string; session_on: string; title: string; detail: string | null; owner_id: string; owner_name: string | null; due_date: string | null;
  status: 'open' | 'done' | 'cancelled'; state: 'open' | 'overdue' | 'done' | 'cancelled'; line: string; progress: string | null; progress_at: string | null; close_note: string | null;
  closed_at: string | null; recorded_by_name: string | null; created_at: string; mine: boolean; can_update: boolean }
export interface FinTopic { id: string; session_id: string; title: string; body: string | null; by_name: string; at: string; withdrawn_at: string | null; mine: boolean; can_withdraw: boolean }

export const ST: Record<FinSession['status'], [string, string]> = { scheduled: ['', t('待开')], open: ['pri', t('开会中')], done: ['', t('已开')], cancelled: ['', t('已取消')], missed: ['warn', t('未开')] };
export const ITEM_ST: Record<FinItem['state'], [string, string]> = { open: ['pri', t('进行中')], overdue: ['bad', t('已逾期')], done: ['ok', t('已办结')], cancelled: ['', t('已撤销')] };

export const assignAct = (s: FinSession, people: PeoplePick[]): Act => ({ title: t('记交办事项'), submitLabel: t('记下'),
  hint: t('会上或会后记下每项决定：事项、负责人、完成日期。负责人收到正则私信，在「任务」里看到；下一次财务人事会议的第一部分列出执行情况。'),
  fields: [{ name: 'title', label: t('事项') }, { name: 'owner', label: t('负责人'), options: [...people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name]) },
    { name: 'due', label: t('完成日期'), type: 'date' }, { name: 'note', label: t('说明（选填）'), type: 'area', required: false }],
  run: (v) => rpc('finmeet_assign', { session: s.id, title: v.title, owner: v.owner, due: v.due, note: v.note || null }) });
export const submitAct = (s: FinSession): Act => ({ title: t('会前提交事项'), submitLabel: t('提交'),
  hint: s.submit_until ? t('{0}（北京时间）截止，列入议程第四部分。', { 0: bjAt(s.submit_until) }) : undefined,
  fields: [{ name: 'title', label: t('事项') }, { name: 'body', label: t('说明（选填）'), type: 'area', required: false }],
  run: (v) => rpc('finmeet_submit', { session: s.id, title: v.title, body: v.body || null }) });
export const itemUpdateAct = (x: { id: string; title: string; progress: string | null }): Act => ({ title: t('更新进度：{title}', { title: x.title }), submitLabel: t('保存'),
  hint: t('写明进度；办完的选「已办结」。下一次财务人事会议按这里的状态通报。'),
  fields: [{ name: 'done', label: t('状态'), options: [['false', t('进行中')], ['true', t('已办结')]], value: 'false' },
    { name: 'note', label: t('进度'), type: 'area', value: x.progress ?? '', required: false }],
  run: (v) => rpc('finmeet_item_update', { task: x.id, done: v.done === 'true', note: v.note || null }) });

