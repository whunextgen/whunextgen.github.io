// 库 › 一项资源（/res/<资源>、/resource/stock/<资源>）：左边是概况、当前分配、申领记录、入库记录、已回收的分配，右边是选中那一节。
// 概况是原生的，其余各节是 pages/ResourceOne.tsx 原来的内容，录入期初余额、更新汇率在「入库记录」里
import { useViews, type Me, type Resource } from '../../api';
import { ResourceOne } from '../../pages/ResourceOne';
import { KIND, qty } from '../../pages/Resource';
import { can, day, money, num } from '../../ui';
import { LOCALE, t } from '../../i18n';
import { Loading } from '../kit';
import { Blank, Btn, Facts, Stats } from '../split';
import { Bar, ObjTitle, useFinBar } from './kit';
import { Sections } from './Sections';

export function FinResource({ me, id }: { me: Me; id: string }) {
  const { data, error } = useViews<{ res: Resource[] }>({ res: ['resource', { id }] }, id);
  const r = data?.res[0], staff = can(me, 'read.resource');
  const total = r?.total != null ? num(r.total) : null, given = num(r?.allocated ?? 0) + num(r?.unit_granted ?? 0);
  const status = r ? (r.active ? t('在用') : t('已停用')) : undefined;
  useFinBar({ status }, [status]);
  if (!data) return <Loading error={error} />;
  if (!r) return <Blank action={<Btn href="#/resource">{t('返回库')}</Btn>}>{t('该资源不存在或无权查看。')}</Blank>;
  const back = staff ? { label: t('盘点'), href: '#/resource/stock' } : { label: t('库'), href: '#/resource' };
  const body = <>
    <Stats items={[{ label: total != null ? t('未分配') : t('已分配'), value: total != null ? qty(String(total - given), r.unit) : qty(String(given), r.unit) }, ...(total != null ? [{ label: t('已分配'), value: qty(String(given), r.unit) }, { label: t('总量'), value: qty(String(total), r.unit) }] : [])]} />
    {total != null && total > 0 && <Bar value={given} max={total} className="mt-3 mb-5" label={t('已分配占总量')} />}
    <Facts className="mt-4" rows={[
      [t('类别'), [KIND[r.kind], r.provider, r.model, r.category, r.spec].filter(Boolean).join(' · ')], [t('换给单元'), num(r.unit_granted) > 0 && qty(r.unit_granted ?? null, r.unit)], [t('已使用'), r.kind === 'api' && qty(r.used ?? '0', r.unit)],
      [t('账户余额'), r.balance != null && `${num(r.balance).toLocaleString(LOCALE)}${r.currency ? ` ${r.currency}` : ''}${r.balance_on ? t('（{0}）', { 0: day(r.balance_on) }) : ''}`],
      [t('折算汇率'), r.fx_rate != null && t('1 {unit} = {0} 元{1}', { unit: r.unit, 0: num(r.fx_rate), 1: r.fx_on ? t('（{0}）', { 0: day(r.fx_on) }) : '' })],
      [t('单价'), r.unit_price != null && money(r.unit_price)], [t('存放地点'), r.location]]} />
  </>;
  return (
    <div className="pb-8">
      <div className="mx-auto max-w-[1320px] max-md:hidden"><ObjTitle desk title={r.name} back={back} sub={[KIND[r.kind], r.active ? t('在用') : t('已停用')].join(' · ')} /></div>
      <Sections label={r.name} back={r.name} first={[{ key: t('概况'), body }]}><ResourceOne me={me} id={id} parts /></Sections>
    </div>
  );
}
