import { useState } from 'react';
import { list, rpc, useViews, type Me } from '../api';
import { ActionDialog, Badge, Empty, Loading, can } from '../ui';

// 平行投稿报备（0277）：原飞书审批里的「平行投稿合作报备」，改在正则提交和受理。
// 章程第四十三条：中心学生、研究助理及研究实习生有平行投稿或其他合作的，须报备；第五十五条：秘书岗受理报备并登记。
// 任何在用的成员都可以提交；受理前可改、可撤回，被退回的改完即重新提交。科研助理（有 budget.evaluate 权限）和中心负责人受理登记或退回。
type Status = 'pending' | 'returned' | 'accepted' | 'withdrawn';
interface Row {
  id: string; seq: number; status: Status; status_label: string;
  project_name: string; partner: string; uses_center: boolean; corr: string; authors: string;
  doc_url: string | null; file_urls: string[]; note: string | null;
  submitted_at: string; created_at: string; updated_at: string; decided_at: string | null;
  user_name: string; decided_by_name: string | null; mine: boolean; can_edit: boolean; can_accept: boolean;
}
type RawRow = Omit<Row, 'file_urls'> & { file_urls: unknown };

const ST: Record<Status, [string, string]> = {
  pending: ['待受理', 'warn'], returned: ['已退回', 'bad'], accepted: ['已受理', 'ok'], withdrawn: ['已撤回', ''],
};
const FILTERS: ['' | Status, string][] = [['', '全部'], ['pending', '待受理'], ['returned', '已退回'], ['accepted', '已受理'], ['withdrawn', '已撤回']];
// 库里是 UTC，按北京时间显示
const when = (v: string | null | undefined) => {
  const t = v ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? '—' : new Date(t + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
};

export function ParallelReportPage({ me }: { me: Me }) {
  const acceptor = can(me, 'budget.evaluate') || me.role === 'director';
  const { data, error, reload } = useViews<{ rows: RawRow[]; opts: { label: string; sort: number }[] }>({ rows: ['parallel_report'], opts: ['parallel_report_option'] });
  const [form, setForm] = useState<'' | 'new' | number>('');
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
    if (window.confirm(`确定撤回第 ${r.seq} 号报备吗？撤回后不能恢复，要报备须重新提交。`)) run(rpc('withdraw_parallel_report', { seq: r.seq }));
  };
  const accept = (r: Row) => {
    if (window.confirm(`确定受理登记第 ${r.seq} 号（${r.user_name}，项目「${r.project_name}」）吗？受理后提交人不能再改。`)) run(rpc('accept_parallel_report', { seq: r.seq }));
  };

  const item = (r: Row) => (
    <section className="card" key={r.seq} style={{ marginBottom: 12 }}>
      <div className="actions" style={{ marginBottom: 6, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <b>第 {r.seq} 号</b>
        <Badge tone={ST[r.status][1]}>{ST[r.status][0]}</Badge>
        <span className="sub2">{r.user_name} · {when(r.submitted_at)} 提交</span>
      </div>
      <dl className="kv" style={{ margin: '0 0 8px' }}>
        <div><dt>项目名称</dt><dd>{r.project_name}</dd></div>
        <div><dt>合作单位</dt><dd>{r.partner}</dd></div>
        <div><dt>是否使用中心资源产出</dt><dd>{r.uses_center ? '是' : '否'}</dd></div>
        <div><dt>通讯归属情况</dt><dd>{r.corr}</dd></div>
        <div><dt>完整作者列表</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{r.authors}</dd></div>
        <div><dt>项目文档</dt><dd>{r.doc_url ? <a href={r.doc_url} target="_blank" rel="noreferrer">打开</a> : '—'}</dd></div>
        <div><dt>项目文件</dt><dd>{r.file_urls.length === 0 ? '—' : r.file_urls.map((u, i) => <span key={u}>{i ? '、' : ''}<a href={u} target="_blank" rel="noreferrer">文件 {i + 1}</a></span>)}</dd></div>
      </dl>
      {r.note && r.status !== 'accepted' && (
        <p className={r.status === 'returned' ? 'msg bad' : 'sub2'} style={{ margin: '6px 0 0' }}>{r.status === 'returned' ? '退回原因：' : '上次退回原因：'}{r.note}</p>
      )}
      {r.decided_at && r.status !== 'pending' && r.status !== 'withdrawn' && (
        <p className="sub2" style={{ margin: '6px 0 0' }}>{r.decided_by_name ?? '—'} 于 {when(r.decided_at)}{r.status === 'accepted' ? '受理登记' : '退回'}</p>
      )}
      <div className="actions" style={{ marginTop: 10, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        {r.can_accept && <>
          <button className="sm" onClick={() => accept(r)}>受理登记</button>
          <button className="ghost sm" onClick={() => setBack(r)}>退回</button>
        </>}
        {r.can_edit && <button className={r.status === 'returned' ? 'sm' : 'ghost sm'} onClick={() => setForm(r.seq)}>{r.status === 'returned' ? '修改后重新提交' : '修改'}</button>}
        {r.can_edit && <button className="ghost sm" onClick={() => withdraw(r)}>撤回</button>}
      </div>
    </section>
  );

  return (
    <div className="wb">
      <h2>平行投稿报备</h2>
      <p className="hint">
        依据章程第四十三条，中心学生、研究助理及研究实习生有平行投稿或其他合作的，须报备；第五十五条，由秘书岗受理并登记。
        原飞书审批里的「平行投稿合作报备」改在这里提交和受理。提交后正则私信科研助理和中心负责人；受理前可以修改、撤回，受理后不能再改。
        被退回的按退回原因修改后重新提交。正则不存文件，项目文件请填链接。
      </p>
      {err && <p className="err">{err}</p>}
      <div className="actions" style={{ margin: '0 0 16px', justifyContent: 'flex-start' }}>
        <button onClick={() => setForm('new')}>提交报备</button>
      </div>

      <h3>我的报备</h3>
      {mine.length === 0 ? <Empty>还没有提交过平行投稿报备。</Empty> : mine.map(item)}

      {acceptor && <>
        <h3>全部报备</h3>
        <div className="tabs" style={{ marginBottom: 12 }}>
          {FILTERS.map(([k, label]) => (
            <button key={k || 'all'} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {label}（{rows.filter((r) => !k || r.status === k).length}）
            </button>
          ))}
        </div>
        {shown.length === 0 ? <Empty>没有这一状态的报备。</Empty> : shown.map(item)}
      </>}

      {form !== '' && <ActionDialog
        title={form === 'new' ? '提交平行投稿报备' : editing?.status === 'returned' ? `修改后重新提交（第 ${form} 号）` : `修改报备（第 ${form} 号）`}
        submitLabel={form === 'new' || editing?.status === 'returned' ? '提交' : '保存'}
        hint={editing?.status === 'returned' && editing.note ? `退回原因：${editing.note}` : '提交后正则私信科研助理和中心负责人受理；受理前可以修改、撤回。'}
        fields={[
          { name: 'project', label: '项目名称', value: editing?.project_name ?? '' },
          { name: 'partner', label: '合作单位', value: editing?.partner ?? '' },
          { name: 'uses_center', label: '是否使用中心资源产出', options: [['true', '是'], ['false', '否']], value: editing ? String(editing.uses_center) : '' },
          { name: 'corr', label: '通讯归属情况', options: corrOptions, value: editing?.corr ?? '' },
          { name: 'authors', label: '完整作者列表（按署名顺序）', type: 'area', value: editing?.authors ?? '' },
          { name: 'doc_url', label: '项目文档（选填，飞书云文档链接）', required: false, value: editing?.doc_url ?? '' },
          { name: 'file_urls', label: '项目文件链接（选填，每行一个，可填多个）', type: 'area', required: false, value: editing?.file_urls.join('\n') ?? '' },
        ]}
        onSubmit={(v) => {
          const args = { project: v.project, partner: v.partner, uses_center: v.uses_center === 'true', corr: v.corr, authors: v.authors,
            doc_url: v.doc_url.trim() || null, file_urls: v.file_urls.trim() || null };
          return form === 'new' ? ok(rpc('submit_parallel_report', args)) : ok(rpc('update_parallel_report', { seq: form, ...args }));
        }}
        onClose={() => setForm('')} />}

      {back && <ActionDialog
        title={`退回第 ${back.seq} 号`}
        submitLabel="退回"
        danger
        hint="提交人会收到这段话，按要求补充后重新提交。"
        fields={[{ name: 'note', label: '退回原因和要补充的内容', type: 'area' }]}
        onSubmit={(v) => ok(rpc('return_parallel_report', { seq: back.seq, note: v.note }))}
        onClose={() => setBack(null)} />}
    </div>
  );
}
