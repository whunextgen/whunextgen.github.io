import { useState } from 'react';
import { rpc, useViews, type Me, type Release } from '../api';
import { ActionDialog, Badge, Empty, Loading, type Field } from '../ui';
import { t } from '../i18n';

// 反馈 › 版本（0401）：正则每次上线登记一条版本，列出这次带上的已合并 PR；更新说明待发、已发或不发。
// 发布流程用 scripts/release-record.mjs 登记；有 release.manage 权限的人可以在这里发更新说明或写明不发
const NOTE: Record<Release['note_status'], [string, string]> = { pending: [t('更新说明待发'), 'warn'], sent: [t('更新说明已发'), 'ok'], skipped: [t('不发更新说明'), ''] };
const at = (v: string | null) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');

export function ReleasesPage(_: { me: Me }) {
  const { data, error, reload } = useViews<{ rows: Release[] }>({ rows: ['release'] });
  const [act, setAct] = useState<{ title: string; hint: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> } | null>(null);
  if (!data) return <Loading error={error} />;
  const rows = [...data.rows].sort((a, b) => b.deployed_at.localeCompare(a.deployed_at));
  return (
    <div className="wb">
      <h2>{t('版本')}</h2>
      <p className="hint">{t('正则每次上线登记一条版本，列出这次带上的已合并 PR。修订版的更新说明发协助群，次版本及以上发全员群。')}</p>
      {rows.length === 0 ? <Empty>{t('还没有登记过版本。')}</Empty> : rows.map((r) => (
        <section className="card" key={r.id}>
          <h3>v{r.version}{r.codename ? `「${r.codename}」` : ''} <Badge tone={NOTE[r.note_status][1]}>{NOTE[r.note_status][0]}</Badge>
            <span className="h3sub">{at(r.deployed_at)}{r.commit_sha ? ` · ${r.commit_sha.slice(0, 7)}` : ''}{r.deployed_by_name ? ` · ${r.deployed_by_name}` : ''}</span></h3>
          {r.summary && <p className="sub2">{r.summary}</p>}
          {r.pr_list.length > 0
            ? <ul>{r.pr_list.map((p) => <li key={p.number}>{p.url ? <a href={p.url} target="_blank" rel="noreferrer">#{p.number}</a> : `#${p.number}`} {p.title}</li>)}</ul>
            : <p className="sub2">{t('这次没有记到合并的 PR。')}</p>}
          {r.note_status === 'sent' && r.note_body && <details><summary>{t('更新说明（{0}，{1}）', { 0: r.note_target === 'group' ? t('全员群') : t('协助群'), 1: at(r.note_at) })}</summary><p className="task-detail">{r.note_body}</p></details>}
          {r.note_status === 'skipped' && <p className="sub2">{t('不发的原因：{0}', { 0: r.note_skip_reason ?? '—' })}</p>}
          {r.can_manage && r.note_status === 'pending' && <div className="acts">
            <button className="sm" onClick={() => setAct({ title: t('发更新说明：v{0}', { 0: r.version }), label: t('发出'), hint: t('分新增、调整、说明三段，逐条编号，只写成员用得到的。由正则发出，一份只发一次。'),
              fields: [{ name: 'target', label: t('发到'), options: [['assist', t('协助群')], ['group', t('全员群')]], value: r.note_target }, { name: 'body', label: t('更新说明'), type: 'area' }],
              run: (v) => rpc('release_note_send', { version: r.version, body: v.body, target: v.target }) })}>{t('发更新说明')}</button>
            <button className="sm ghost" onClick={() => setAct({ title: t('不发更新说明：v{0}', { 0: r.version }), label: t('确定不发'), hint: t('只修了成员看不到的问题时可以不发，写明原因。'),
              fields: [{ name: 'note', label: t('原因') }], run: (v) => rpc('release_note_skip', { version: r.version, note: v.note }) })}>{t('不发')}</button>
          </div>}
        </section>
      ))}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </div>
  );
}
