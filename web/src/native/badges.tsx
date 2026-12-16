// 称号徽章（改版 12-16，第十一版概念稿）：每个称号一枚。页面只用 <TitleBadge code earned progress size />，图案都在这里，
// 以后换成每个称号专属的徽章只改这个文件。现在的画法：已得的是银白底朱红字；未得的是空心圆加朱红进度细环、字是灰的。
// 不用高光、渐变和立体效果；朱红只表示完成和进度。
import { cn } from 'cn';
import { t } from '../i18n';

// 称号的字（与 title_rule 的 code 对应；没登记的取名字第一个字）
const GLYPH: Record<string, string> = { draft: t('入'), answer: t('应'), four: t('四'), ten: t('解'), steady: t('守'), guide: t('引') };

export function TitleBadge({ code, earned, progress = 0, size = 52, name, className }: {
  code: string; earned: boolean; progress?: number; size?: number; name?: string; className?: string;
}) {
  const glyph = GLYPH[code] ?? (name ?? '').slice(0, 1);
  const v = earned ? 1 : Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const stroke = Math.max(2, Math.round(size / 17));
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <span aria-hidden className={cn('relative inline-flex shrink-0 items-center justify-center rounded-full font-bold', earned ? 'bg-[var(--zz-silver)] text-brand ring-1 ring-[var(--zz-sep)]' : 'text-[var(--zz-label-3)]', className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.37) }}>
      {!earned && (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--zz-fill-2)" strokeWidth={stroke} />
          {v > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--brand)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v)} />}
        </svg>
      )}
      <span className="relative">{glyph}</span>
    </span>
  );
}
