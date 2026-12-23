// 设置 › 参数、审计（12-23 重做）：一行一项。参数点一行就改（有 rule.param 权限的人）；审计按页看，点一行看改了什么。
import { useState } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { rpc, useViews, type Me, type RuleParam, type TaskType } from '../../api';
import { can, type Field } from '../../ui';
import { t } from '../../i18n';
import { DailyCardAdmin } from '../../pages/System';
import { ActDialog, Empty, Loading } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { DetailSheet, ListPage, NavRow } from '../list';
import { StackTables } from '../stack';

const show = (p: RuleParam) => {
  if (p.kind === 'bool') return p.value === true ? t('开') : t('关');
  if (p.kind === 'date') return typeof p.value === 'string' ? p.value.slice(0, 10) : t('未设');
  if (p.kind === 'time') return typeof p.value === 'string' ? new Date(p.value).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : t('未设');
  return String(p.value ?? '—');
};

export function NativeParams({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ params: RuleParam[]; types: TaskType[] }>({ params: ['rule_param'], types: ['task_type'] });
  const [act, setAct] = useState<{ title: string; hint?: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);
  const edit = can(me, 'rule.param');
  useToolbar({ status: edit ? t('改动留审计记录') : t('由中心负责人调整') }, [edit]);
  if (!data) return <Loading error={error} />;
  const params = [...data.params].sort((a, b) => a.sort - b.sort), groups = [...new Set(params.map((p) => p.grp))];
  const editParam = (p: RuleParam) => setAct({ title: t('修改：{0}', { 0: p.label }), hint: p.note ?? undefined,
    fields: [p.kind === 'bool' ? { name: 'v', label: p.label, type: 'check', value: String(p.value === true) }
      : p.kind === 'date' ? { name: 'v', label: p.label, type: 'date', value: typeof p.value === 'string' ? p.value.slice(0, 10) : '' }
      : p.kind === 'time' ? { name: 'v', label: t('{0}（北京时间，留空表示未设）', { 0: p.label }), required: false, value: typeof p.value === 'string' ? show(p) : '' }
      : { name: 'v', label: p.lo != null && p.hi != null ? t('{0}（{1} 到 {2}）', { 0: p.label, 1: Number(p.lo), 2: Number(p.hi) }) : p.label, type: 'number', value: String(p.value ?? '') }],
    run: (v) => rpc('set_rule_param', { key: p.key, value: p.kind === 'bool' ? v.v === 'true' : p.kind === 'date' ? (v.v || null) : p.kind === 'time' ? (v.v ? new Date(`${v.v.replace(' ', 'T')}+08:00`).toISOString() : null) : Number(v.v) }) });
  const editType = (x?: TaskType) => setAct({ title: x ? t('任务类型：{0}', { 0: x.label }) : t('新增任务类型'), hint: t('要领取的，建好后先待领取，可以不指定办理人；要验收的，办完先交指派人验收。'),
    fields: [...(x ? [] : [{ name: 'code', label: t('代码（小写字母、数字、下划线）') } as Field]), { name: 'label', label: t('名称'), value: x?.label ?? '' },
      { name: 'claim', label: t('要领取'), type: 'check', value: String(!!x?.need_claim) }, { name: 'accept', label: t('要验收'), type: 'check', value: String(!!x?.need_accept) },
      { name: 'coin', label: t('默认名义币（发币的规矩定下来之前不发）'), type: 'number', required: false, value: x ? String(Number(x.coin)) : '0' }],
    run: (v) => rpc('set_task_type', { code: x?.code ?? v.code, label: v.label, need_claim: v.claim === 'true', need_accept: v.accept === 'true', coin: v.coin || 0 }) });
  return (
    <ListPage>
      {groups.map((g) => <section key={g}><GroupHead>{g}</GroupHead><Group>{params.filter((p) => p.grp === g).map((p) => <NavRow key={p.key} title={p.label} sub={p.note} value={show(p)} onClick={edit ? () => editParam(p) : undefined} />)}</Group></section>)}
      <GroupHead>{t('任务类型')}</GroupHead>
      <Group>
        {[...data.types].sort((a, b) => a.sort - b.sort).map((x) => <NavRow key={x.code} title={x.label} sub={[x.need_claim && t('要领取'), x.need_accept && t('要验收')].filter(Boolean).join(' · ')} value={Number(x.coin) ? t('{0} 名义币', { 0: Number(x.coin) }) : ''} onClick={edit ? () => editType(x) : undefined} />)}
        {edit && <NavRow title={<span className="text-brand">{t('新增任务类型')}</span>} onClick={() => editType()} />}
      </Group>
      <div className="mt-4"><Legacy><StackTables><DailyCardAdmin me={me} /></StackTables></Legacy></div>
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={t('保存')} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </ListPage>
  );
}

// ---------- 审计：谁在什么时候改了哪张表的哪一行。只有有 audit.read 的人看得到；密文、证件、银行账号一类的字段不显示 ----------
interface AuditRow { id: number; at: string; actor_name: string | null; action: string; entity: string; entity_id: string | null; via: string | null; detail: unknown }
const at = (v: string) => new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16);
const ACTION: Record<string, string> = { INSERT: t('新增'), UPDATE: t('修改'), DELETE: t('删除'), LOGOUT: t('退出登录') };
const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v) ?? '—');
// 修改的只列变了的字段，其余列全部字段
function fieldsOf(d: unknown): [string, string][] {
  if (!d || typeof d !== 'object') return [];
  const { old: a, new: b } = d as { old?: Record<string, unknown>; new?: Record<string, unknown> };
  if (a && b && typeof a === 'object' && typeof b === 'object') return Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => [k, `${text(a[k])} → ${text(b[k])}`]);
  return Object.entries(d).map(([k, v]) => [k, text(v)]);
}
const PAGE = 50;

export function NativeAudit({ me }: { me: Me }) {
  const [entity, setEntity] = useState('');
  const [obj, setObj] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const filters: Record<string, string> = {};
  if (entity.trim()) filters.entity = entity.trim();
  if (/^[0-9a-f-]{36}$/.test(obj.trim())) filters.entity_id = obj.trim();
  const { data, error } = useViews<{ rows: AuditRow[] }>({ rows: ['audit_log', filters] }, JSON.stringify(filters));
  const n = data?.rows.length ?? 0;
  useToolbar({ status: data ? t('{0} 条', { 0: n }) : undefined }, [!!data, n]);
  if (!can(me, 'audit.read')) return <Empty>{t('审计日志由中心负责人查看。')}</Empty>;
  const pick = 'h-9 min-w-0 flex-1 rounded-full bg-[var(--zz-fill)] px-3 text-sub outline-none';
  const rows = (data?.rows ?? []).slice(page * PAGE, (page + 1) * PAGE), pages = Math.max(1, Math.ceil(n / PAGE));
  return (
    <ListPage>
      <div className="mb-3 flex gap-2">
        <input type="search" className={pick} value={entity} onChange={(e) => { setEntity(e.target.value); setPage(0); }} placeholder={t('表名')} aria-label={t('表名')} />
        <input type="search" className={pick} value={obj} onChange={(e) => { setObj(e.target.value); setPage(0); }} placeholder={t('对象编号')} aria-label={t('对象编号')} />
      </div>
      {!data ? <Loading error={error} /> : <Group>{rows.length === 0 ? <GroupNone>{t('没有记录。')}</GroupNone> : rows.map((r) => <NavRow key={r.id} title={`${r.actor_name ?? t('正则')} · ${ACTION[r.action] ?? r.action}`} sub={r.entity} value={at(r.at)} onClick={() => setOpen(r)} />)}</Group>}
      {pages > 1 && <div className="mt-3 flex items-center justify-center gap-3 text-sub text-muted-foreground tabular-nums">
        <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>{t('上一页')}</Button>{page + 1} / {pages}
        <Button variant="secondary" size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{t('下一页')}</Button></div>}
      {open && <DetailSheet title={`${ACTION[open.action] ?? open.action} · ${open.entity}`} facts={[[t('时间'), at(open.at)], [t('谁'), open.actor_name ?? t('正则')], [t('经由'), open.via ?? t('网页')], [t('对象编号'), open.entity_id], ...fieldsOf(open.detail)]} acts={[]} onClose={() => setOpen(null)} />}
    </ListPage>
  );
}
