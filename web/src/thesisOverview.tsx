import { useState } from 'react';
import { list, useViews } from './api';
import { Badge, day, Empty, Loading } from './ui';
import { t } from './i18n';
import { unitHref, UNIT_STATUS } from './unitBasics';

// 毕业论文总览（0660）：「研究 › 毕业论文总览」。只读，中心负责人和有人员维护权限的人看全体在读硕士、博士的毕业论文进度。
// 每人一行：姓名、身份、所在课题、毕业论文研究单元（申请中/进行中，链接到研究单元主页）、是否已绑定 Aldine、最近一次阶段稿，按状态筛选。
type Row = Record<string, any>;
const KIND: Record<string, string> = { phd: t('博士研究生'), master: t('硕士研究生') };
const ORDER = ['none', 'applying', 'built', 'bound', 'draft'] as const;
const STATUS: Record<string, [string, string]> = {
  none: [t('未建'), ''], applying: [t('申请中'), 'warn'], built: [t('已建未绑 Aldine'), 'bad'],
  bound: [t('已绑未交阶段稿'), 'warn'], draft: [t('已交阶段稿'), 'ok'],
};

export function ThesisOverviewPage() {
  const { data, error } = useViews<{ rows: Row[] }>({ rows: ['thesis_overview'] });
  const [st, setSt] = useState('');
  if (!data) return <Loading error={error} />;
  const rows = data.rows.filter((r) => !st || r.status === st).sort((a, b) => (ORDER.indexOf(a.status) - ORDER.indexOf(b.status)) || String(a.name).localeCompare(String(b.name), 'zh'));
  return <div className="wb">
    <div className="top"><h2>{t('毕业论文总览')}</h2></div>
    <p className="hint">{t('列出全体在读硕士研究生、博士研究生，看每人的毕业论文研究单元建到哪一步：未建、申请中、已建未绑 Aldine、已绑未交阶段稿、已交阶段稿。')}</p>
    <label>{t('只看')} <select value={st} onChange={(e) => setSt(e.target.value)}>
      <option value="">{t('全部')}</option>{ORDER.map((k) => <option key={k} value={k}>{STATUS[k][0]}</option>)}
    </select></label>
    {rows.length === 0 ? <Empty>{t('还没有在读硕士、博士研究生。')}</Empty> : <div className="scroll"><table>
      <thead><tr><th>{t('姓名')}</th><th>{t('学校身份')}</th><th>{t('所在课题')}</th><th>{t('毕业论文研究单元')}</th><th>{t('Aldine')}</th><th>{t('最近阶段稿')}</th><th>{t('状态')}</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.user_id}>
        <td>{r.name}</td>
        <td>{KIND[r.kind] ?? r.kind}</td>
        <td className="wrap">{list(r.topics).join(t('、')) || '—'}</td>
        <td>{r.unit_id ? <><a href={unitHref(r.unit_id)}>{r.unit_code} {r.unit_name}</a>{r.unit_status ? <span className="sub2">{UNIT_STATUS[r.unit_status as 'applying'] ?? r.unit_status}</span> : null}</> : '—'}</td>
        <td>{r.unit_id ? (r.aldine_bound ? t('已绑定') : t('未绑定')) : '—'}</td>
        <td>{r.last_snapshot_at ? day(r.last_snapshot_at) : '—'}</td>
        <td><Badge tone={STATUS[r.status]?.[1]}>{STATUS[r.status]?.[0] ?? r.status}</Badge></td>
      </tr>)}</tbody></table></div>}
  </div>;
}
