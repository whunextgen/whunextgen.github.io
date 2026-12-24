// 约时间时两边的当地时间（0728）：对方所在城市的钟点和北京不同，就把两边都写出来，带日期。
// 时区由库按城市给出，按那一刻换算（夏令时由浏览器自带的时区库算），这里不写任何偏移。城市没填的不在 places 里，只写北京时间
import { bjAt } from './mainTask';
import { t } from './i18n';

export interface Place { name?: string | null; city: string; tz: string }
type At = string | number | Date | null | undefined;
const wall = (d: Date, tz: string) => d.toLocaleString('sv-SE', { timeZone: tz });
const at = (d: Date, tz: string) => d.toLocaleString('zh-CN', { timeZone: tz, hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

// 各城市的当地时间，如「伦敦 12/24 12:00–12:30」；钟点和北京一样的、重复的城市不列
export function localTimes(v: At, places: (Place | null | undefined)[] | null | undefined, end?: At): string[] {
  const d = v == null || v === '' ? null : new Date(v), e = end == null || end === '' ? null : new Date(end), out: string[] = [];
  if (!d || Number.isNaN(+d)) return out;
  for (const p of places ?? []) {
    if (!p?.tz) continue;
    let s: string;
    try {
      if (wall(d, p.tz) === wall(d, 'Asia/Shanghai')) continue;
      const b = e && at(e, p.tz);
      s = `${p.city} ${at(d, p.tz)}${b ? `–${b.slice(0, 5) === at(d, p.tz).slice(0, 5) ? b.slice(6) : b}` : ''}`;
    } catch { continue; }   // 浏览器不认识的时区，只写北京时间
    if (!out.includes(s)) out.push(s);
  }
  return out;
}
// 北京时间和各地时间写成一行；没有别的时区就只有原来那句。sep 给换行的，一个城市一行
export const bothTimes = (v: At, places: (Place | null | undefined)[] | null | undefined, text?: string, end?: At, sep = ' · '): string => {
  const xs = localTimes(v, places, end), bj = text ?? (v == null ? '' : bjAt(new Date(v).toISOString()));
  return xs.length ? [t('北京 {0}', { 0: bj }), ...xs].join(sep) : bj;
};
