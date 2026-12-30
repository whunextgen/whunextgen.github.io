// 设置 › 参数、审计。参数按组分栏：左边是组，右边一行一项，有 rule.param 权限的人每行有「修改」；审计是一张表，点一行进这一条看改了什么。选中的组、打开的一条写在地址里。
import { useState, type ReactNode } from 'react';
import { useRoute } from '@/app/Shell';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { rpc, useViews, type Me, type RuleParam, type TaskType } from '../../api';
import { can, type Field } from '../../ui';
import { t } from '../../i18n';
import { NoticeLevelStat } from '../../pages/System';
import { ActDialog, Loading } from '../kit';
import { Group, GroupRow } from '../group';
import { Btn, Blank } from '../split';
import { DataTable } from '../table';
import { ListGroup, ListRow, ObjTitle, PrimaryBtn, Split, useFinBar, useKeep } from '../finance/kit';
import { ObjPage, Wide } from '../bits';
import { StackTables } from '../stack';

const show = (p: RuleParam) => {
  if (p.kind === 'bool') return p.value === true ? t('开') : t('关');
  if (p.kind === 'date') return typeof p.value === 'string' ? p.value.slice(0, 10) : t('未设');
  if (p.kind === 'time') return typeof p.value === 'string' ? new Date(p.value).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : t('未设');
  if (p.kind === 'list') return Array.isArray(p.value) ? p.value.join(t('、')) : t('未设');
  if (p.kind === 'map') return t('{n} 个', { n: Object.keys(p.value ?? {}).length });
  return String(p.value ?? '—');
};

const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);

// 一项设置：名字、说明、现在的值，能改的右边有按钮
const Line = ({ title, sub, value, onEdit }: { title: string; sub?: ReactNode; value: ReactNode; onEdit?: () => void }) => (
  <GroupRow className="gap-4 py-3"><span className="min-w-0 flex-1"><span className="block">{title}</span>{sub && <span className="mt-0.5 block text-small text-muted-foreground">{sub}</span>}</span>
    <span className="shrink-0 text-right font-medium tabular-nums">{value}</span>{onEdit && <Btn onClick={onEdit}>{t('修改')}</Btn>}</GroupRow>
);
const TYPES = 'types', CARD = 'card';

export function NativeParams({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ params: RuleParam[]; types: TaskType[] }>({ params: ['rule_param'], types: ['task_type'] });
  const [act, setAct] = useState<{ title: string; hint?: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);
  const edit = can(me, 'rule.param');
  const mobile = useIsMobile(), want = new URLSearchParams(useRoute().split('?')[1] ?? '').get('s');
  useFinBar({ status: edit ? t('改动留审计记录') : t('由中心负责人调整'), primary: edit && data && want === TYPES ? <PrimaryBtn onClick={() => editType()}>{t('新增任务类型')}</PrimaryBtn> : undefined }, [edit, want, !!data]);
  if (!data) return <Loading error={error} />;
  const params = [...data.params].sort((a, b) => a.sort - b.sort), groups = [...new Set(params.map((p) => p.grp))];
  const editParam = (p: RuleParam) => setAct({ title: t('修改：{0}', { 0: p.label }), hint: p.note ?? undefined,
    fields: [p.kind === 'list' || p.kind === 'map' ? { name: 'v', label: p.label, type: 'area', value: p.kind === 'list' ? (Array.isArray(p.value) ? p.value.join('\n') : '') : Object.entries((p.value ?? {}) as Record<string, string>).map((x) => x.join(' ')).join('\n') }
      : p.kind === 'bool' ? { name: 'v', label: p.label, type: 'check', value: String(p.value === true) }
      : p.kind === 'date' ? { name: 'v', label: p.label, type: 'date', value: typeof p.value === 'string' ? p.value.slice(0, 10) : '' }
      : p.kind === 'time' ? { name: 'v', label: t('{0}（北京时间，留空表示未设）', { 0: p.label }), required: false, value: typeof p.value === 'string' ? show(p) : '' }
      : { name: 'v', label: p.lo != null && p.hi != null ? t('{0}（{1} 到 {2}）', { 0: p.label, 1: Number(p.lo), 2: Number(p.hi) }) : p.label, type: 'number', value: String(p.value ?? '') }],
    run: (v) => rpc('set_rule_param', { key: p.key, value: p.kind === 'list' ? lines(v.v) : p.kind === 'map' ? Object.fromEntries(lines(v.v).map((x) => { const i = x.search(/\s\S+$/); return i < 0 ? [x, ''] : [x.slice(0, i).trim(), x.slice(i).trim()]; })) : p.kind === 'bool' ? v.v === 'true' : p.kind === 'date' ? (v.v || null) : p.kind === 'time' ? (v.v ? new Date(`${v.v.replace(' ', 'T')}+08:00`).toISOString() : null) : Number(v.v) }) });
  function editType(x?: TaskType) { setAct({ title: x ? t('任务类型：{0}', { 0: x.label }) : t('新增任务类型'), hint: t('要领取的，建好后先待领取，可以不指定办理人；要验收的，办完先交指派人验收。'),
    fields: [...(x ? [] : [{ name: 'code', label: t('代码（小写字母、数字、下划线）') } as Field]), { name: 'label', label: t('名称'), value: x?.label ?? '' },
      { name: 'claim', label: t('要领取'), type: 'check', value: String(!!x?.need_claim) }, { name: 'accept', label: t('要验收'), type: 'check', value: String(!!x?.need_accept) },
      { name: 'coin', label: t('默认名义币（发币的规矩定下来之前不发）'), type: 'number', required: false, value: x ? String(Number(x.coin)) : '0' }],
    run: (v) => rpc('set_task_type', { code: x?.code ?? v.code, label: v.label, need_claim: v.claim === 'true', need_accept: v.accept === 'true', coin: v.coin || 0 }) }); }
  const items: [string, string, number | undefined][] = [...groups.map((g): [string, string, number] => [g, g, params.filter((p) => p.grp === g).length]), [TYPES, t('任务类型'), data.types.length], ...(me.role === 'director' ? [[CARD, t('通知级别'), undefined] as [string, string, undefined]] : [])];
  const cur = items.find(([k]) => k === want) ?? (mobile ? undefined : items[0]), back = { label: t('规则参数'), href: '#/admin/params' };
  return (
    <>
      <Split slim open={!!cur} list={<ListGroup>{items.map(([k, l, n]) => <ListRow key={k} title={l} value={n} selected={k === cur?.[0]} href={`#/admin/params?s=${encodeURIComponent(k)}`} />)}</ListGroup>}
        detail={cur && <><ObjTitle title={cur[1]} back={back} />
          {cur[0] === CARD ? <Legacy className="in-tab"><StackTables><NoticeLevelStat me={me} /></StackTables></Legacy>
            : <Group>{cur[0] === TYPES ? [...data.types].sort((a, b) => a.sort - b.sort).map((x) => <Line key={x.code} title={x.label} sub={[x.need_claim && t('要领取'), x.need_accept && t('要验收')].filter(Boolean).join(' · ')} value={Number(x.coin) ? t('{0} 名义币', { 0: Number(x.coin) }) : ''} onEdit={edit ? () => editType(x) : undefined} />)
              : params.filter((p) => p.grp === cur[0]).map((p) => <Line key={p.key} title={p.label} sub={p.note} value={show(p)} onEdit={edit ? () => editParam(p) : undefined} />)}</Group>}</>} />
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={t('保存')} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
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
  const [entity, setEntity] = useKeep('audit.entity', '');
  const [obj, setObj] = useKeep('audit.obj', '');
  const [page, setPage] = useKeep('audit.page', 0);
  const want = new URLSearchParams(useRoute().split('?')[1] ?? '').get('x');
  const filters: Record<string, string> = {};
  if (entity.trim()) filters.entity = entity.trim();
  if (/^[0-9a-f-]{36}$/.test(obj.trim())) filters.entity_id = obj.trim();
  const { data, error } = useViews<{ rows: AuditRow[] }>({ rows: ['audit_log', filters] }, JSON.stringify(filters));
  const n = data?.rows.length ?? 0;
  useFinBar({ status: data ? t('{0} 条', { 0: n }) : undefined }, [!!data, n]);
  if (!can(me, 'audit.read')) return <Blank action={<Btn href="#/admin">{t('回设置')}</Btn>}>{t('审计日志由中心负责人查看。')}</Blank>;
  const pick = 'h-9 min-w-0 flex-1 rounded-xl bg-[var(--zz-fill)] px-3 text-sub outline-none max-md:h-11';
  const rows = (data?.rows ?? []).slice(page * PAGE, (page + 1) * PAGE), pages = Math.max(1, Math.ceil(n / PAGE));
  const one = want ? data?.rows.find((r) => String(r.id) === want) : undefined;
  if (one) return <ObjPage title={`${ACTION[one.action] ?? one.action} · ${one.entity}`} back={{ label: t('审计'), href: '#/admin/audit' }} facts={[[t('时间'), at(one.at)], [t('谁'), one.actor_name ?? t('正则')], [t('经由'), one.via ?? t('网页')], [t('对象编号'), one.entity_id], ...fieldsOf(one.detail)]} acts={[]} />;
  return (
    <Wide>
      <div className="mb-3 flex gap-2">
        <input type="search" className={pick} value={entity} onChange={(e) => { setEntity(e.target.value); setPage(0); }} placeholder={t('表名')} aria-label={t('表名')} />
        <input type="search" className={pick} value={obj} onChange={(e) => { setObj(e.target.value); setPage(0); }} placeholder={t('对象编号')} aria-label={t('对象编号')} />
      </div>
      {!data ? <Loading error={error} /> : rows.length === 0 ? <Blank>{t('没有记录。')}</Blank> : <DataTable label={t('审计')} rows={rows} id={(r) => String(r.id)} href={(r) => `#/admin/audit?x=${r.id}`} cols={[
        { key: 'who', label: t('谁'), main: true, cell: (r) => r.actor_name ?? t('正则'), sort: (r) => r.actor_name }, { key: 'act', label: t('动作'), cell: (r) => ACTION[r.action] ?? r.action, sort: (r) => r.action },
        { key: 'ent', label: t('表名'), cell: (r) => r.entity, sort: (r) => r.entity }, { key: 'via', label: t('经由'), wide: true, cell: (r) => r.via ?? t('网页'), sort: (r) => r.via }, { key: 'at', label: t('时间'), right: true, cell: (r) => at(r.at), sort: (r) => r.at },
      ]} phone={(r) => ({ title: `${r.actor_name ?? t('正则')} · ${ACTION[r.action] ?? r.action}`, sub: `${r.entity} · ${at(r.at)}` })} />}
      {pages > 1 && <div className="mt-3 flex items-center justify-center gap-3 text-sub text-muted-foreground tabular-nums">
        <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>{t('上一页')}</Button>{page + 1} / {pages}
        <Button variant="secondary" size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{t('下一页')}</Button></div>}
    </Wide>
  );
}
