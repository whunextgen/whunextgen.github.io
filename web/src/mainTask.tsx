import { useState } from 'react';
import { rpc, useViews, type Me, type Project } from './api';
import { Button, Tag } from './native/kit';
import { t } from './i18n';
export interface ThesisUnit { id: string; code: string; name: string; owner_id: string; owner_name: string; owner_kind: string | null; parent_id: string | null; topic_owner_id: string | null; unit_status: string; thesis_at: string | null; need_senior: boolean }
export const bjAt = (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export const ITEM_STATUS: Record<string, [string, string]> = {
  open: [t('待完成'), 'warn'], done: [t('已完成'), 'ok'], overdue: [t('已逾期'), 'bad'], missed: [t('逾期未完成'), 'bad'], cancelled: [t('已撤销'), ''],
};

// 毕业论文研究单元的标记：基本项里一行，负责人本人可标记、取消；硕士负责的、名单里还没有博士研究生或博士后的，提示须有一位加入
export function UnitThesis({ unit, me, onChange }: { unit: Project; me: Me; onChange: () => void }) {
  const { data, reload } = useViews<{ th: ThesisUnit[] }>({ th: ['thesis_unit', { owner_id: unit.owner_id ?? '' }] }, unit.id);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!data || unit.layer !== 'paper') return null;
  const mineThesis = data.th.find((x) => x.owner_id === unit.owner_id);
  const on = mineThesis?.id === unit.id;
  const own = unit.owner_id === me.id && unit.unit_status !== 'ended';
  if (!on && !own) return null;
  const flip = (v: boolean) => rpc('set_unit_thesis', { unit: unit.id, on: v }).then((m) => { setMsg(String(m ?? '')); setErr(null); reload(); onChange(); }, (e) => setErr((e as Error).message));
  return <div><dt>{t('毕业论文')}</dt><dd>
    {on ? <Tag>{t('本人的毕业论文研究单元')}</Tag> : <span className="text-muted-foreground">{mineThesis ? t('本人已将「{name}」标记为毕业论文研究单元', { name: mineThesis.name }) : t('未标记')}</span>}
    {own && (on ? <Button size="sm" onClick={() => flip(false)}>{t('取消标记')}</Button> : !mineThesis && <Button size="sm" onClick={() => flip(true)}>{t('标记为毕业论文研究单元')}</Button>)}
    {on && mineThesis?.need_senior && <p className="w-full text-sub text-warn">{t('按章程第二十九条，硕士研究生负责的研究单元，名单中须有一位博士研究生或博士后。请在「成员」中加入。')}</p>}
    {msg && <p role="status" className="w-full text-sub text-ok">{msg}</p>}{err && <p role="alert" className="w-full text-sub text-bad">{err}</p>}
  </dd></div>;
}
