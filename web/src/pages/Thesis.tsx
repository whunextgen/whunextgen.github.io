import { useState } from 'react';
import { useViews, type ThesisRow } from '../api';
import { Badge, Empty, Loading, day } from '../ui';
import { unitHref } from '../unitBasics';
import { aldineProjectPath } from '../aldine-core';
import { t } from '../i18n';

// 「研究 › 毕业论文总览」（0613）：在读硕士、博士每人一行，看谁建了毕业论文研究单元、谁绑了 Aldine、谁交过阶段稿。
// 只有中心负责人和有人员维护权限（people.manage）的人能进；数据来自 api.thesis_overview，权限也在视图里判断。
type F = 'all' | 'none' | 'unbound' | 'bound' | 'draft';
const FILTERS: [F, string][] = [['all', t('全部')], ['none', t('未建')], ['unbound', t('已建未绑 Aldine')], ['bound', t('已绑未交阶段稿')], ['draft', t('已交')]];
const STATE: Record<ThesisRow['state'], [string, 'ok' | 'bad' | 'warn' | 'pri']> = {
  none: [t('未建'), 'bad'], unbound: [t('已建未绑 Aldine'), 'warn'], bound: [t('已绑未交阶段稿'), 'pri'], draft: [t('已交'), 'ok'],
};

export function ThesisPage() {
  const { data, error } = useViews<{ rows: ThesisRow[] }>({ rows: ['thesis_overview'] });
  const [f, setF] = useState<F>('all');
  if (!data) return <Loading error={error} />;
  const rows = data.rows.filter((r) => f === 'all' || r.state === f);
  const count = (k: F) => (k === 'all' ? data.rows.length : data.rows.filter((r) => r.state === k).length);
  return (
    <>
      <div className="top"><h2>{t('毕业论文总览')}</h2></div>
      <p className="lede">{t('在读硕士、博士研究生的学位论文在 Aldine 撰写，并以本人学位论文成立一个研究单元、标为毕业论文。这里列出全部在读硕士、博士研究生：谁还没有建毕业论文研究单元、谁建了还没绑 Aldine、谁绑了还没交阶段稿。最近一次阶段稿取本研究单元交的最后一期。是否使用武汉大学模板不在这里检查。')}</p>
      <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>{FILTERS.map(([k, label]) => <button key={k} role="tab" aria-selected={f === k} aria-pressed={f === k} onClick={() => setF(k)}>{label} <span className="sub2">{count(k)}</span></button>)}</div>
      {rows.length === 0 ? <Empty>{t('没有符合这一状态的在读硕士、博士研究生。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('姓名')}</th><th>{t('身份')}</th><th>{t('所在课题')}</th><th>{t('毕业论文研究单元')}</th><th>{t('Aldine 项目')}</th><th>{t('最近阶段稿')}</th><th>{t('情况')}</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.person_id}>
              <td>{r.name}</td>
              <td>{r.kind === 'phd' ? t('博士') : t('硕士')}</td>
              <td className="wrap">{r.topics ?? <span className="sub2">{t('未加入课题')}</span>}</td>
              <td className="wrap">{r.unit_id ? <a href={unitHref(r.unit_id)}>{r.unit_name}</a> : <span className="sub2" style={{ marginLeft: 0 }}>{t('未建')}</span>}</td>
              <td>{r.aldine_project ? <a href={aldineProjectPath(r.aldine_project)} target="_blank" rel="noreferrer">{r.aldine_project}</a> : <span className="sub2">{t('未绑')}</span>}</td>
              <td>{r.last_snapshot_on ? day(r.last_snapshot_on) : <span className="sub2">{t('未交')}</span>}</td>
              <td><Badge tone={STATE[r.state][1]}>{STATE[r.state][0]}</Badge></td>
            </tr>))}</tbody>
        </table></div>
      )}
    </>
  );
}
