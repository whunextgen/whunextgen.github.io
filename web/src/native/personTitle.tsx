// 姓名旁的佩戴称号（小字）：读 api.person_title（别人只读得到这一枚，读不到计数和日期）。同一页多处用时共用一次读取（useViews 的缓存）
import { useViews } from '../api';
import { t } from '../i18n';
import { WornTitle, type PersonTitle } from './badges';

export function usePersonTitles() {
  const { data } = useViews<{ pt: PersonTitle[] }>({ pt: ['person_title'] }, 'person-title');
  return new Map((data?.pt ?? []).map((x) => [x.user_id, x]));
}
/** 名单、评论里接在姓名后面 */
export function NameTitle({ userId, className }: { userId: string | null | undefined; className?: string }) {
  const m = usePersonTitles();
  return userId ? <WornTitle title={m.get(userId)} className={className} /> : null;
}
// 本人填的谷歌学术主页，跟在姓名后面
export const ScholarLink = ({ url }: { url?: string | null }) => (url ? <a className="text-small text-muted-foreground underline underline-offset-2 hover:text-foreground" href={url} target="_blank" rel="noreferrer">{t('学术主页')}</a> : null);
