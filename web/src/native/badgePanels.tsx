// 研究单元和课题页上的徽章（docs/zhengze-badge-system.md 第三、四节）。研究单元页、课题页属于对象页第二块，本组件先交出来、留好接口，页面改版时挂上：
//   <UnitBadges projectId>  研究单元主页的「徽章」分段：本单元十枚章，未得的是灰璧加进度（如推进 4 / 6 期），毕业论文单元带「论」角标。读 api.unit_badge，能看单元的人都看得到
//   <TopicBadgeWall topicId> 课题页「概况」：徽章墙按中心年度汇总名下研究单元的章，年度结束、有成果的发年章（银鼎）。读 api.topic_badge
//   <MintPrompt me>          铸币提示：成果核对通过、铸实际币后，本人下次打开时弹一次，上面是对应等级的成果章，再写铸了多少实际币
import { useEffect, useState } from 'react';
import { useViews, type Me } from '../api';
import { day, num } from '../ui';
import { t } from '../i18n';
import { Button } from '@/components/ui/button';
import { FormSheet, Loading } from './kit';
import { TopicDing, UnitBi, tierName, unitBiProps, type TopicBadge, type UnitBadge } from './badges';

const Cell = ({ children, title, sub }: { children: React.ReactNode; title: string; sub?: string }) =>
  <div className="flex min-w-0 flex-col items-center px-1 py-2 text-center">{children}<b className="mt-1 block max-w-full truncate text-small font-semibold">{title}</b>{sub && <small className="block max-w-full truncate text-[11px] text-muted-foreground tabular-nums">{sub}</small>}</div>;

/** 研究单元主页「徽章」分段 */
export function UnitBadges({ projectId, size = 72 }: { projectId: string; size?: number }) {
  const { data, error } = useViews<{ b: UnitBadge[] }>({ b: ['unit_badge', { project_id: projectId }] }, `unit-badge-${projectId}`);
  if (!data) return <Loading error={error} rows={2} />;
  const rows = [...data.b].sort((a, b) => a.seq - b.seq);
  if (!rows.length) return <p className="py-3 text-sub text-muted-foreground">{t('立项以后才有徽章。')}</p>;
  return <div className="grid grid-cols-3 gap-1 sm:grid-cols-5">{rows.map((b) => {
    const tiered = ['push', 'submit', 'accept'].includes(b.code);
    const name = b.tier > 0 && tiered ? `${b.name} · ${tierName(b.tier)}` : b.name;
    const sub = b.tier > 0 ? (b.earned_on ? day(b.earned_on).slice(5) : t('已得')) : tiered && b.next_need ? t('{0} / {1}{2}', { 0: b.n, 1: b.next_need, 2: b.code === 'push' ? t(' 期') : t(' 次') }) : t('未得');
    return <Cell key={b.code} title={name} sub={sub}><UnitBi {...unitBiProps(b)} size={size} label={b.name} /></Cell>;
  })}</div>;
}

const LV = ['', t('一级'), t('二级'), t('三级'), t('四级')];
/** 课题页「概况」：徽章墙与年章 */
export function TopicBadgeWall({ topicId, size = 64 }: { topicId: string; size?: number }) {
  const { data, error } = useViews<{ w: TopicBadge[] }>({ w: ['topic_badge', { topic_id: topicId }] }, `topic-badge-${topicId}`);
  if (!data) return <Loading error={error} rows={2} />;
  const years = [...data.w].sort((a, b) => b.year - a.year);
  if (!years.length) return <p className="py-3 text-sub text-muted-foreground">{t('名下研究单元还没有取得徽章。')}</p>;
  return <ul className="divide-y divide-[var(--zz-sep)]">{years.map((y) => <li key={y.year} className="flex items-center gap-3 py-2.5">
    {y.year_done && y.top_level ? <TopicDing year={y.year} level={y.top_level} size={size} /> : <span aria-hidden style={{ width: size }} className="shrink-0" />}
    <div className="min-w-0 flex-1"><b className="block text-body font-semibold tabular-nums">{t('{0} 年度', { 0: y.year })}{!y.year_done && <small className="ml-1.5 font-normal text-muted-foreground">{t('进行中')}</small>}</b>
      <small className="text-small text-muted-foreground">{[t('{0} 个单元', { 0: y.units }), y.founds && t('立项 {0}', { 0: y.founds }), y.submits && t('投稿 {0}', { 0: y.submits }),
        y.accepts && t('录用 {0}', { 0: y.accepts }), y.publishes && t('发表 {0}', { 0: y.publishes }), y.top_level && t('最高成果 {0}', { 0: LV[y.top_level] })].filter(Boolean).join(' · ')}</small></div>
  </li>)}</ul>;
}

// ---------- 铸币提示 ----------
interface MintRow { id: string; user_id: string; kind: string; amount: string; project_id: string | null; project_name: string | null; level: number | null; note: string | null; created_at: string }
const SEEN = (uid: string) => `zz-mint-seen:${uid}`;
const seen = (uid: string) => { try { return new Set<string>(JSON.parse(localStorage.getItem(SEEN(uid)) ?? '[]')); } catch { return new Set<string>(); } };
/** 本人下次打开时弹一次：对应等级的成果章（玉璧）加实际币数。看过的记在这台设备上，不再弹 */
export function MintPrompt({ me }: { me: Me }) {
  const { data } = useViews<{ l: MintRow[] }>({ l: ['coin_ledger', { user_id: me.id, kind: 'mint' }] }, 'mint-prompt');
  const [cur, setCur] = useState<MintRow | null>(null);
  useEffect(() => {
    if (!data || cur) return;
    const s = seen(me.id);
    const since = Date.now() - 60 * 864e5;
    setCur(data.l.filter((x) => x.user_id === me.id && x.kind === 'mint' && !s.has(x.id) && Date.parse(x.created_at) >= since).sort((a, b) => a.created_at.localeCompare(b.created_at))[0] ?? null);
  }, [data, me.id, cur]);
  const close = () => {
    if (cur) { const s = seen(me.id); s.add(cur.id); try { localStorage.setItem(SEEN(me.id), JSON.stringify([...s].slice(-200))); } catch { /* 存不下就下次再弹 */ } }
    setCur(null);
  };
  if (!cur) return null;
  const lv = Math.max(1, Math.min(4, cur.level ?? 1));
  return <FormSheet open onClose={close} title={t('成果核对通过')} footer={<Button type="button" className="w-full" onClick={close}>{t('知道了')}</Button>}>
    <div className="space-y-2 pb-2 text-center">
      <div className="flex justify-center"><UnitBi ch={['', '一', '二', '三', '四'][lv]} rings={lv} size={128} label={LV[lv]} /></div>
      <b className="block text-body font-semibold">{t('「{0}」{1}成果', { 0: cur.project_name ?? '', 1: LV[lv] })}</b>
      <p className="text-large font-bold tabular-nums text-gold">{t('+{0} 实际币', { 0: num(cur.amount).toLocaleString() })}</p>
      <p className="text-small text-muted-foreground">{t('按你投给这个研究单元的份额 × 铸造率 × {0}系数铸造，实际币不过期。', { 0: LV[lv] })}</p>
      <p className="text-small text-muted-foreground">{t('这枚成果章收进你的徽章册「随单元」一栏。')}</p>
    </div>
  </FormSheet>;
}
