import { t } from './i18n';
import { type Slot } from './pages/hr/SlotGrid';

// 主线任务逾期后的面谈（0615）：「中心 › 任务 › 面谈」。面谈只是布置人跟进逾期的任务：不计入考勤，不扣名义币。
// 中心负责人设每周可预约时段（沿用招聘「选择可用时段」的方格，按周显示）；逾期时正则排最早的空闲时段。本人可在期限内改约一次。
// 可选时段由页面按每周时段和已排的面谈算出，提交时库里再核对。时间一律按北京时间
type Row = Record<string, any>;
interface Setting { on: boolean; window_days: number; minutes: number; rebook_days: number }
interface WeekSlot { id: string; host_id: string; dow: number; start_min: number; end_min: number }
// 方格按这一周（周一起）显示，只取星期几和时刻
export const WEEK0 = '2026-12-14';
export const MEET_STATUS: Record<string, [string, string]> = { booked: [t('已排定'), 'pri'], done: [t('已面谈'), 'ok'], cancelled: [t('已取消'), ''] };
const bjParts = (d: Date) => { const s = d.toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }); return { date: s.slice(0, 10), min: Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) }; };
const dowOf = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const atBj = (date: string, min: number) => new Date(`${date}T${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00+08:00`);
const addDay = (date: string, k: number) => new Date(Date.parse(`${date}T00:00:00Z`) + k * 864e5).toISOString().slice(0, 10);

export const toGrid = (rows: WeekSlot[]): Slot[] => rows.map((s) => { const d = addDay(WEEK0, s.dow - 1); return { start: atBj(d, s.start_min).toISOString(), end: atBj(d, s.end_min).toISOString() }; });
export const fromGrid = (slots: Slot[]) => slots.map((s) => { const a = bjParts(new Date(s.start)), b = bjParts(new Date(s.end)); return { dow: dowOf(a.date), start: a.min, end: b.date === a.date ? b.min : 1440 }; });

// 布置人窗口内的空闲时段：次日 0 时起 window_days 天，按每周时段切成 minutes 一段，去掉已排的（skip 为本人这一场）
export function freeStarts(slots: WeekSlot[], busy: Row[], set: Setting, skip?: Row): Date[] {
  const today = bjParts(new Date()).date, out: Date[] = [];
  const to = atBj(addDay(today, 1 + set.window_days), 0);
  for (let k = 1; k <= set.window_days; k++) {
    const d = addDay(today, k);
    for (const s of slots.filter((x) => x.dow === dowOf(d))) {
      for (let m = s.start_min; m + set.minutes <= s.end_min; m += set.minutes) {
        const st = atBj(d, m), en = new Date(+st + set.minutes * 6e4);
        if (en > to) continue;
        const clash = busy.some((b) => !(skip && b.starts_at === skip.starts_at && b.host_id === skip.host_id) && +new Date(b.starts_at) < +en && +st < +new Date(b.starts_at) + b.minutes * 6e4);
        if (!clash && !out.some((x) => +x === +st)) out.push(st);
      }
    }
  }
  return out.sort((a, b) => +a - +b);
}

