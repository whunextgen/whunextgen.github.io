import { routeHash } from '../bridge';
import { useEffect, useState } from 'react';
import { list, rpc, useViews, type Me, type Milestone } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day } from '../ui';
import { unitHref } from '../unitBasics';
import { t, tn } from '../i18n';

// 平行投稿报备（0277）：原飞书审批里的「平行投稿合作报备」，改在正则提交和受理。
// 章程第四十三条：中心学生、研究助理及研究实习生有平行投稿或其他合作的，须报备；第五十五条：秘书岗受理报备并登记。
// 任何在用的成员都可以提交；受理前可改、可撤回，被退回的改完即重新提交。科研助理（有 budget.evaluate 权限）和中心负责人受理登记或退回。
// 0303 起报备挂在研究单元的投稿点下：从研究单元主页「里程碑与成果」的投稿点进来（#/parallel-report/from/<投稿点>），表单带出那一轮投稿；
// 这里的入口保留，不挂投稿点的报备照旧在这里提交。
type Status = 'pending' | 'returned' | 'accepted' | 'withdrawn';
interface Row {
  id: string; seq: number; status: Status; status_label: string;
  project_name: string; partner: string; uses_center: boolean; corr: string; authors: string;
  doc_url: string | null; file_urls: string[]; note: string | null;
  submitted_at: string; created_at: string; updated_at: string; decided_at: string | null;
  user_name: string; decided_by_name: string | null; mine: boolean; can_edit: boolean; can_accept: boolean;
  milestone_id: string | null; unit_id: string | null; unit_code: string | null; unit_name: string | null; milestone_venue: string | null; milestone_cycle: string | null;
}
type RawRow = Omit<Row, 'file_urls'> & { file_urls: unknown };

const ST: Record<Status, [string, string]> = {
  pending: [t('待受理'), 'warn'], returned: [t('已退回'), 'bad'], accepted: [t('已受理'), 'ok'], withdrawn: [t('已撤回'), ''],
};
const FILTERS: ['' | Status, string][] = [['', t('全部')], ['pending', t('待受理')], ['returned', t('已退回')], ['accepted', t('已受理')], ['withdrawn', t('已撤回')]];
// 库里是 UTC，按北京时间显示
const when = (v: string | null | undefined) => {
  const tv = v ? Date.parse(v) : NaN;
  return Number.isNaN(tv) ? '—' : new Date(tv + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
};

export function ParallelReportPage({ me }: { me: Me }) {
  const acceptor = can(me, 'budget.evaluate') || me.role === 'director';
  // 从投稿点发起：#/parallel-report/from/<投稿点编号>
  const fromId = routeHash().match(/\/parallel-report\/from\/([0-9a-f-]{36})/)?.[1] ?? '';
  const { data, error, reload } = useViews<{ rows: RawRow[]; opts: { label: string; sort: number }[]; from: Milestone[] }>({ rows: ['parallel_report'], opts: ['parallel_report_option'],
    from: ['milestone', { id: fromId || '00000000-0000-0000-0000-000000000000' }] }, fromId);
  const [form, setForm] = useState<'' | 'new' | number>('');
  const [fromM, setFromM] = useState<Milestone | null>(null);
  useEffect(() => { const m = data?.from[0]; if (fromId && m && m.kind === 'submit' && !fromM) { setFromM(m); setForm('new'); } }, [data, fromId]);
  const [back, setBack] = useState<Row | null>(null);
  const [filter, setFilter] = useState<'' | Status>('pending');
  const [err, setErr] = useState('');
  if (!data) return <Loading error={error} />;
  const rows = data.rows.map((r): Row => ({ ...r, file_urls: list(r.file_urls) })).sort((a, b) => b.seq - a.seq);
  const corrOptions = [...data.opts].sort((a, b) => a.sort - b.sort).map((o): [string, string] => [o.label, o.label]);
  const mine = rows.filter((r) => r.mine);
  const shown = rows.filter((r) => !filter || r.status === filter);
  const editing = typeof form === 'number' ? rows.find((r) => r.seq === form) : undefined;
  const ok = (p: Promise<unknown>) => p.then(() => { setErr(''); reload(); });
  const run = (p: Promise<unknown>) => { setErr(''); p.then(reload).catch((e: Error) => setErr(e.message)); };
  const withdraw = (r: Row) => {
    if (window.confirm(t('确定撤回第 {seq} 号报备吗？撤回后不能恢复，要报备须重新提交。', { seq: r.seq }))) run(rpc('withdraw_parallel_report', { seq: r.seq }));
  };
  const accept = (r: Row) => {
    if (window.confirm(t('确定受理登记第 {seq} 号（{user_name}，项目「{project_name}」）吗？受理后提交人不能再改。', { seq: r.seq, user_name: r.user_name, project_name: r.project_name }))) run(rpc('accept_parallel_report', { seq: r.seq }));
  };

  const item = (r: Row) => (
    <section className="card" key={r.seq} style={{ marginBottom: 12 }}>
      <div className="actions" style={{ marginBottom: 6, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <b>{tn('第 {seq} 号', { seq: r.seq })}</b>
        <Badge tone={ST[r.status][1]}>{ST[r.status][0]}</Badge>
        <span className="sub2">{r.user_name} {tn('· {0} 提交', { 0: when(r.submitted_at) })}</span>
        {r.milestone_id && r.unit_id && <span className="sub2">{t('投稿点：')}<a href={unitHref(r.unit_id, 'outcome')}>{r.unit_code}</a> {r.milestone_venue} {r.milestone_cycle ? day(r.milestone_cycle).slice(0, 7) : ''}</span>}
      </div>
      <dl className="kv" style={{ margin: '0 0 8px' }}>
        <div><dt>{t('项目名称')}</dt><dd>{r.project_name}</dd></div>
        <div><dt>{t('合作单位')}</dt><dd>{r.partner}</dd></div>
        <div><dt>{t('是否使用中心资源产出')}</dt><dd>{r.uses_center ? t('是') : t('否')}</dd></div>
        <div><dt>{t('通讯归属情况')}</dt><dd>{r.corr}</dd></div>
        <div><dt>{t('完整作者列表')}</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{r.authors}</dd></div>
        <div><dt>{t('项目文档')}</dt><dd>{r.doc_url ? <a href={r.doc_url} target="_blank" rel="noreferrer">{t('打开')}</a> : '—'}</dd></div>
        <div><dt>{t('项目文件')}</dt><dd>{r.file_urls.length === 0 ? '—' : r.file_urls.map((u, i) => <span key={u}>{i ? t('、') : ''}<a href={u} target="_blank" rel="noreferrer">{t('文件')} {i + 1}</a></span>)}</dd></div>
      </dl>
      {r.note && r.status !== 'accepted' && (
        <p className={r.status === 'returned' ? 'msg bad' : 'sub2'} style={{ margin: '6px 0 0' }}>{r.status === 'returned' ? t('退回原因：') : t('上次退回原因：')}{r.note}</p>
      )}
      {r.decided_at && r.status !== 'pending' && r.status !== 'withdrawn' && (
        <p className="sub2" style={{ margin: '6px 0 0' }}>{r.decided_by_name ?? '—'} {t('于')} {when(r.decided_at)}{r.status === 'accepted' ? t('受理登记') : t('退回')}</p>
      )}
      <div className="actions" style={{ marginTop: 10, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        {r.can_accept && <>
          <button className="sm" onClick={() => accept(r)}>{t('受理登记')}</button>
          <button className="ghost sm" onClick={() => setBack(r)}>{t('退回')}</button>
        </>}
        {r.can_edit && <button className={r.status === 'returned' ? 'sm' : 'ghost sm'} onClick={() => setForm(r.seq)}>{r.status === 'returned' ? t('修改后重新提交') : t('修改')}</button>}
        {r.can_edit && <button className="ghost sm" onClick={() => withdraw(r)}>{t('撤回')}</button>}
      </div>
    </section>
  );

  return (
    <div className="wb">
      <h2>{t('平行投稿报备')}</h2>
      <p className="hint">
        {t('依据章程第四十三条，中心学生、研究助理及研究实习生有平行投稿或其他合作的，须报备；第五十五条，由秘书岗受理并登记。 原飞书审批里的「平行投稿合作报备」改在这里提交和受理。提交后正则私信科研助理和中心负责人；受理前可以修改、撤回，受理后不能再改。 被退回的按退回原因修改后重新提交。正则不存文件，项目文件请填链接。')}
      </p>
      <p className="hint">{tn('报备挂在研究单元的投稿点下：在研究单元主页「里程碑与成果」里，投稿点下有「报备平行投稿」，从那里提交会带出那一轮投稿，受理人也看得到是哪个研究单元的哪一轮。不属于哪个研究单元的合作，照旧在这里直接提交。全中心的投稿点在「{0}」。', { 0: <a href="#/outcome">{t('成果')}</a> })}</p>
      {err && <p className="err">{err}</p>}
      <div className="actions" style={{ margin: '0 0 16px', justifyContent: 'flex-start' }}>
        <button onClick={() => setForm('new')}>{t('提交报备')}</button>
      </div>

      <h3>{t('我的报备')}</h3>
      {mine.length === 0 ? <Empty>{t('还没有提交过平行投稿报备。')}</Empty> : mine.map(item)}

      {acceptor && <>
        <h3>{t('全部报备')}</h3>
        <div className="tabs" style={{ marginBottom: 12 }}>
          {FILTERS.map(([k, label]) => (
            <button key={k || 'all'} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {label}{tn('（{length}）', { length: rows.filter((r) => !k || r.status === k).length })}
            </button>
          ))}
        </div>
        {shown.length === 0 ? <Empty>{t('没有这一状态的报备。')}</Empty> : shown.map(item)}
      </>}

      {form !== '' && <ActionDialog
        title={form === 'new' ? t('提交平行投稿报备') : editing?.status === 'returned' ? t('修改后重新提交（第 {form} 号）', { form }) : t('修改报备（第 {form} 号）', { form })}
        submitLabel={form === 'new' || editing?.status === 'returned' ? t('提交') : t('保存')}
        hint={editing?.status === 'returned' && editing.note ? t('退回原因：{note}', { note: editing.note }) : form === 'new' && fromM ? t('挂在投稿点：{0} {1} {2}「{3}」。提交后正则私信科研助理和中心负责人受理；受理前可以修改、撤回。', { 0: fromM.code, 1: fromM.venue ?? '', 2: fromM.cycle ? day(fromM.cycle).slice(0, 7) : '', 3: fromM.submission_title ?? '' }) : t('提交后正则私信科研助理和中心负责人受理；受理前可以修改、撤回。')}
        fields={[
          { name: 'project', label: t('项目名称'), value: editing?.project_name ?? (form === 'new' && fromM ? fromM.submission_title ?? '' : '') },
          { name: 'partner', label: t('合作单位'), value: editing?.partner ?? '' },
          { name: 'uses_center', label: t('是否使用中心资源产出'), options: [['true', t('是')], ['false', t('否')]], value: editing ? String(editing.uses_center) : '' },
          { name: 'corr', label: t('通讯归属情况'), options: corrOptions, value: editing?.corr ?? '' },
          { name: 'authors', label: t('完整作者列表（按署名顺序）'), type: 'area', value: editing?.authors ?? '' },
          { name: 'doc_url', label: t('项目文档（选填，飞书云文档链接）'), required: false, value: editing?.doc_url ?? '' },
          { name: 'file_urls', label: t('项目文件链接（选填，每行一个，可填多个）'), type: 'area', required: false, value: editing?.file_urls.join('\n') ?? '' },
        ]}
        onSubmit={(v) => {
          const args = { project: v.project, partner: v.partner, uses_center: v.uses_center === 'true', corr: v.corr, authors: v.authors,
            doc_url: v.doc_url.trim() || null, file_urls: v.file_urls.trim() || null };
          return form === 'new' ? ok(rpc('submit_parallel_report', { ...args, milestone: fromM?.id ?? null })) : ok(rpc('update_parallel_report', { seq: form, ...args }));
        }}
        onClose={() => { setForm(''); if (fromM) { setFromM(null); history.replaceState(history.state, '', '#/parallel-report'); } }} />}

      {back && <ActionDialog
        title={t('退回第 {seq} 号', { seq: back.seq })}
        submitLabel={t('退回')}
        danger
        hint={t('提交人会收到这段话，按要求补充后重新提交。')}
        fields={[{ name: 'note', label: t('退回原因和要补充的内容'), type: 'area' }]}
        onSubmit={(v) => ok(rpc('return_parallel_report', { seq: back.seq, note: v.note }))}
        onClose={() => setBack(null)} />}
    </div>
  );
}
