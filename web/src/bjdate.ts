// 日期一律按北京时间显示：带时区的时间先换到北京时间再取日期（直接截字符串，北京早上 8 点前的会差一天）；只有日期的原样
export const bjDate = (v: string): string => {
  if (!/\d[T ]\d\d:.*(Z|[+-]\d\d(:?\d\d)?)$/.test(v)) return v.slice(0, 10);
  const ms = Date.parse(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
  return Number.isNaN(ms) ? v.slice(0, 10) : new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
};
